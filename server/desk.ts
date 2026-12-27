// Everyday office work: passwords, days off, uploading leads, the course sheet and the inbox.
import type { FastifyInstance } from 'fastify'
import { all, asSystem, asUser, audit, one, sys } from './db.ts'
import { changed, endSessions } from './bus.ts'
import { addEvent, NOTICE_VERSION, people } from './gateway.ts'
import { allocate, istAt } from './rules.ts'
import { maskEmail, maskPhone, normalEmail, normalPhone, redact } from './redact.ts'
import { settings } from './settings.ts'
import { bad, mine, num, on, str, WORK } from './staff.ts'
import { checkPassword, getContact, hashPassword, keyedHash, normal, putContact, seal, sha, token, unseal } from './vault.ts'

const DATE = /^\d{4}-\d{2}-\d{2}$/
/** Reads CSV, including quoted commas and line breaks. */
export function csv(text: string) {
  const rows: string[][] = [[]]; let cell = '', quoted = false
  const t = text.replace(/^\ufeff/, '')
  const sep = (t.split(/\r?\n/, 1)[0]!.match(/;/g)?.length ?? 0) > (t.split(/\r?\n/, 1)[0]!.match(/,/g)?.length ?? 0) ? ';' : ','
  for (let i = 0; i < t.length; i++) {
    const c = t[i]!
    if (quoted) { if (c === '"' && t[i + 1] === '"') { cell += '"'; i++ } else if (c === '"') quoted = false; else cell += c }
    else if (c === '"' && !cell.trim()) { quoted = true; cell = '' }
    else if (c === sep) { rows.at(-1)!.push(cell.trim()); cell = '' }
    else if (c === '\n') { rows.at(-1)!.push(cell.trim()); cell = ''; rows.push([]) }
    else if (c !== '\r') cell += c
  }
  rows.at(-1)!.push(cell.trim())
  return rows.filter(r => r.some(Boolean))
}
const day = (v: string) => { const m = v.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/), iso = m ? `${m[3]}-${m[2]!.padStart(2, '0')}-${m[1]!.padStart(2, '0')}` : v, d = new Date(iso + 'T06:30:00Z'); return DATE.test(iso) && !Number.isNaN(+d) && d.toISOString().startsWith(iso) ? d : null }
export type Row = { line: number; name: string; phone: string; email: string; course: string; city: string; source: string; date: Date; proof: string; under18: boolean }
/** Checks every row before anything is added. */
export function checkRows(text: string, courses: string[], now = new Date()): { good: Row[]; problems: { line: number; why: string }[] } {
  const [head = [], ...rows] = csv(text), at = (n: string) => head.findIndex(h => h.toLowerCase().replace(/[^a-z0-9]/g, '') === n)
  const col = { name: at('name'), phone: at('phone'), email: at('email'), course: at('course'), city: at('city'), source: at('source'), date: at('inquirydate'), proof: at('consentproof'), minor: at('under18') }
  const missing = Object.entries({ name: 'name', phone: 'phone', course: 'course', source: 'source', date: 'inquiry_date', proof: 'consent_proof', minor: 'under_18' }).filter(([k]) => col[k as 'name'] < 0).map(([, v]) => v)
  if (missing.length) return { good: [], problems: [{ line: 1, why: `Missing column: ${missing.join(', ')}` }] }
  const good: Row[] = [], problems: { line: number; why: string }[] = [], seen = new Set<string>()
  rows.forEach((r, i) => {
    const v = (k: keyof typeof col) => (col[k] < 0 ? '' : r[col[k]] ?? '').slice(0, 200), line = i + 2, phone = normalPhone(v('phone')), email = v('email') ? normalEmail(v('email')) : '', course = courses.find(c => c.toLowerCase() === v('course').toLowerCase()), date = day(v('date')), minor = v('minor').toLowerCase()
    const why = !v('name') ? 'No name' : !phone ? 'Phone is not a 10-digit Indian mobile' : v('email') && !email ? 'Email is not valid' : !course ? 'Course is not on the course sheet' : !v('source') ? 'No source' : !date || +date > +now + 86400e3 ? 'Inquiry date is missing or not valid' : !v('proof') ? 'No proof that they agreed to be contacted' : !/^(yes|no|y|n)$/.test(minor) ? 'Under 18 must be yes or no' : seen.has(phone) ? 'Same phone as an earlier row' : ''
    if (why) return void problems.push({ line, why })
    seen.add(phone); good.push({ line, name: v('name').slice(0, 80), phone, email, course: course!, city: v('city').slice(0, 60), source: v('source').slice(0, 40), date: date!, proof: v('proof'), under18: minor.startsWith('y') })
  })
  return { good, problems }
}

export async function deskRoutes(app: FastifyInstance) {
  // Passwords. A temporary one must be changed before anything else opens.
  const tries = new Map<number, number>()
  app.post('/api/password', on(['counsellor', 'teamlead', 'manager', 'admin']), async r => {
    const b = r.body as any, next = str(b?.next, 200, 'New password'), u = await one(sys, 'select pass_hash from users where id=$1', [r.user.id])
    if ((tries.get(r.user.id) ?? 0) >= 5) bad('Too many attempts. Ask the office admin to reset your password.', 429)
    if (!checkPassword(String(b?.now ?? '').slice(0, 200), u.pass_hash)) { tries.set(r.user.id, (tries.get(r.user.id) ?? 0) + 1); await audit(r.user, 'Tried to change a password with the wrong one', 'Refused'); bad('Your current password does not match.', 403) }
    if (next.length < 12) bad('Use at least 12 characters. Four random words work well.')
    if (checkPassword(next, u.pass_hash)) bad('Choose a password you have not just used.')
    await sys.query('update users set pass_hash=$2, temp_pass=false where id=$1', [r.user.id, hashPassword(next)])
    await sys.query('delete from sessions where user_id=$1 and token_hash<>$2', [r.user.id, sha(r.cookies['__Host-educrm']!)]); tries.delete(r.user.id)
    await audit(r.user, 'Changed their password', 'Saved'); return { ok: true }
  })
  app.post('/api/people/:id/reset', on(['admin']), async r => {
    const id = num((r.params as any).id), temp = token().slice(0, 14)
    if (id === r.user.id) bad('Use Change password for your own account.', 409)
    const u = await one(sys, 'update users set pass_hash=$2, temp_pass=true where id=$1 returning name,email', [id, hashPassword(temp)]) ?? bad('That person was not found.', 404)
    await sys.query('delete from sessions where user_id=$1', [id]); endSessions({ user: id }, 'signout'); tries.delete(id)
    await audit(r.user, `Reset the password for ${u.name}`, 'Done'); return { email: u.email, temp }
  })
  app.post('/api/people/:id/phone', on(['admin']), async r => {
    const raw = String((r.body as any)?.phone ?? ''), p = normalPhone(raw); if (raw && !p) bad('Enter a 10-digit Indian mobile number.')
    const u = await one(sys, 'update users set phone_cipher=$2, phone_mask=$3 where id=$1 returning name', [num((r.params as any).id), p ? seal(p) : null, p ? maskPhone(p) : null]) ?? bad('That person was not found.', 404)
    await audit(r.user, `${p ? 'Set' : 'Removed'} the call phone for ${u.name}`, 'Saved'); changed(); return { ok: true }
  })

  // Days off
  app.get('/api/leave', on(['teamlead']), async r => ({
    days: Array.from({ length: 14 }, (_, i) => new Date(+istAt(i, 12)).toISOString().slice(0, 10)),
    staff: await all(sys, `select u.id,u.name,coalesce((select json_agg(to_char(day,'YYYY-MM-DD')) from leave v where v.user_id=u.id and v.day >= (now() at time zone 'Asia/Kolkata')::date),'[]') as off from users u where role='counsellor' and team_id=$1 and status<>'suspended' order by u.id`, [r.user.team_id]) }))
  app.post('/api/leave', on(['teamlead']), async r => {
    const b = r.body as any, d = String(b?.day); if (!DATE.test(d) || Number.isNaN(+new Date(d)) || +new Date(d) < Date.now() - 2 * 86400e3 || +new Date(d) > Date.now() + 60 * 86400e3) bad('Choose a day in the next two weeks.')
    const u = await one(sys, `select id,name from users where id=$1 and team_id=$2 and role='counsellor'`, [num(b.user), r.user.team_id]) ?? bad('That person is not in your team.', 404)
    await sys.query(b.off === true ? 'insert into leave (user_id,day) values ($1,$2) on conflict do nothing' : 'delete from leave where user_id=$1 and day=$2', [u.id, d])
    await audit(r.user, `${b.off === true ? 'Marked leave for' : 'Removed leave for'} ${u.name} on ${d}`, 'Saved'); changed(); return { ok: true }
  })

  // Leads from a spreadsheet, saved as CSV
  app.post('/api/leads/upload', { ...on(['teamlead']), bodyLimit: 2 * 1024 * 1024 }, async r => {
    const b = r.body as any, text = str(b?.text, 1_500_000, 'File'), courses = (await all(sys, 'select name from courses')).map(c => c.name)
    const { good, problems } = checkRows(text, courses)
    if (good.length + problems.length > 1000) bad('Upload up to 1,000 rows at a time.')
    const known = new Set((await all(sys, `select v.keyed_hash h from contact_vault v join leads l on l.id=v.lead_id where v.kind='phone' and l.erased_at is null and v.keyed_hash = any($1)`, [good.map(g => keyedHash('phone', g.phone))])).map(x => x.h))
    const fresh = good.filter(g => { const dup = known.has(keyedHash('phone', g.phone)); if (dup) problems.push({ line: g.line, why: 'Already in EduCRM' }); return !dup })
    problems.sort((a, b) => a.line - b.line)
    if (b.save !== true) return { ready: fresh.length, problems: problems.slice(0, 100), more: Math.max(0, problems.length - 100) }
    if (!fresh.length) bad('No row is ready to add.')
    await asSystem(async q => {
      const ppl = await people(q, r.user.team_id), { intake } = await settings(q)
      for (const g of fresh) {
        const to = allocate(ppl, g.course, ['Hindi', 'English']); if (to) ppl.find(p => p.id === to.id)!.open++
        const name = redact(g.name).text, source = redact(g.source).text
        const l = await one(q, `insert into leads (name,course,city,languages,source,phone_mask,email_mask,owner_id,team_id,allocation_reason,under18,inquiry_at,last_contact,last_contact_at,intake) values ($1,$2,$3,'{Hindi,English}',$4,$5,$6,$7,$8,$9,$10,$11,$4,$11,$12) returning id`,
          [name, g.course, g.city ? redact(g.city).text : null, source, maskPhone(g.phone), g.email ? maskEmail(g.email) : null, to?.id ?? null, r.user.team_id, to?.reason ?? 'Everyone is full or away. Waiting for the team lead.', g.under18, g.date, intake])
        await putContact(q, l.id, 'phone', g.phone); if (g.email) await putContact(q, l.id, 'email', g.email)
        const proof = `Uploaded by ${r.user.name}. ${redact(g.proof).text}`
        for (const kind of ['data', 'telecom']) await q.query(`insert into consents (lead_id,kind,granted,version,wording,proof) values ($1,$2,true,$3,'Agreed before upload. See the proof.',$4)`, [l.id, kind, NOTICE_VERSION, proof])
        await addEvent(q, { lead: l.id, channel: 'system', direction: 'none', title: 'Uploaded from a file', body: `Source: ${source}. ${proof}`, actor: r.user.id })
      }
    })
    await audit(r.user, `Uploaded ${fresh.length} leads from a file`, 'Saved'); changed(); return { added: fresh.length }
  })

  // The course sheet: the only source for fee replies and the assistant
  app.post('/api/courses', on(['manager']), async r => {
    const b = r.body as any, money = (v: unknown, w: string) => { const n = Number(v); return Number.isInteger(n) && n >= 0 && n < 1e8 ? n : bad(`${w} is not a valid amount.`) }
    const total = money(b?.total_fee, 'Total fee'), first = money(b?.first_payment, 'First payment'); if (first > total) bad('The first payment cannot be more than the total.')
    const name = str(b.name, 60, 'Course'), make = b.create === true; if (make && await one(sys, 'select 1 from courses where lower(name)=lower($1)', [name])) bad('This course is already on the sheet.', 409)
    const c = await one(sys, make ? `insert into courses (name,length,total_fee,first_payment,eligibility,open,checked_on) values ($1,$2,$3,$4,$5,$6,(now() at time zone 'Asia/Kolkata')::date) returning name` : `update courses set length=$2,total_fee=$3,first_payment=$4,eligibility=$5,open=$6,checked_on=(now() at time zone 'Asia/Kolkata')::date where name=$1 returning name`, [name, str(b.length, 40, 'Length'), total, first, str(b.eligibility, 200, 'Who can apply'), b.open !== false]) ?? bad('That course was not found.', 404)
    await audit(r.user, `${make ? 'Added to' : 'Updated'} the course sheet: ${c.name}`, 'Saved'); changed(); return { ok: true }
  })

  app.post('/api/leads/:id/followup', on(WORK), async r => {
    const l = await mine(r), b = r.body as any, due = new Date(b?.due); if (Number.isNaN(+due) || +due < Date.now() - 60e3) bad('Choose a time in the future.')
    await sys.query('insert into followups (lead_id,due_at,what) values ($1,$2,$3)', [l.id, due, redact(str(b.what, 80, 'What to do')).text]); await audit(r.user, 'Added a follow-up', 'Saved', l.ref); changed(); return { ok: true }
  })
  // An unknown sender who turns out to be a student we already know
  app.post('/api/inbox/:id/attach', on(WORK), async r => {
    const l = await mine(r, num((r.body as any)?.lead)), id = num((r.params as any).id)
    const kept = await asSystem(async q => {
      const i = await one(q, 'update inbox set done_at=now() where id=$1 and done_at is null returning *', [id]) ?? bad('Someone else has handled this.', 409)
      await addEvent(q, { lead: l.id, channel: ['whatsapp', 'sms', 'email', 'webchat', 'call'].includes(i.channel) ? i.channel : 'system', direction: 'in', title: `${i.title}, matched by ${r.user.name}`, body: i.body, providerId: i.provider_id ?? undefined, simulated: !i.provider_id || /^<?sim-/.test(i.provider_id), at: i.at })
      await q.query(`update leads set unanswered_since=coalesce(unanswered_since,$2), unanswered_topic=coalesce(unanswered_topic,'Message') where id=$1`, [l.id, i.at])
      // Their address is saved only if the record has none, so nobody's saved number is replaced.
      if (i.sender_cipher && !await getContact(q, l.id, i.sender_kind)) { const v = normal(i.sender_kind, unseal(i.sender_cipher)); await putContact(q, l.id, i.sender_kind, v); await q.query(`update leads set ${i.sender_kind === 'phone' ? 'phone_mask' : 'email_mask'}=$2 where id=$1`, [l.id, i.sender_mask]); return true }
      return false
    })
    await audit(r.user, 'Matched an inbox message to a student', 'Saved', l.ref); changed(); return { ok: true, kept }
  })
}
