// The parts of a CRM that need no outside service: adding and correcting students, notes, courses, teams, reports and college settings.
import type { FastifyInstance } from 'fastify'
import QRCode from 'qrcode'
import { all, asSystem, audit, one, sys, type Q } from './db.ts'
import { PUBLIC_URL } from './config.ts'
import { changed, endSessions } from './bus.ts'
import { addEvent, newLink, NOTICE_VERSION, people } from './gateway.ts'
import { allocate, STAGES } from './rules.ts'
import { maskEmail, maskPhone, normalEmail, normalPhone, redact } from './redact.ts'
import { mode, settings, START } from './settings.ts'
import { choose } from './universities.ts'
import { bad, countView, mine, num, on, str, WORK } from './staff.ts'
import { hashPassword, keyedHash, putContact, token } from './vault.ts'

export const LANGUAGES = ['Hindi', 'English', 'Marathi', 'Urdu', 'Malayalam', 'Tamil', 'Telugu', 'Bengali', 'Gujarati', 'Kannada', 'Punjabi']
const UPI = /^[\w.-]{2,60}@[a-z][a-z0-9]{2,30}$/i
const taken = (q: Q, kind: 'phone' | 'email', value: string, not = 0) => one(q, 'select 1 from contact_vault v join leads l on l.id=v.lead_id where v.keyed_hash=$1 and l.erased_at is null and l.merged_into is null and l.id<>$2', [keyedHash(kind, value), not])
const phoneOf = (v: unknown) => { const s = String(v ?? '').trim(), p = s && normalPhone(s); if (s && !p) bad('Enter a 10-digit Indian mobile number.'); return p as string }
const emailOf = (v: unknown) => { const s = String(v ?? '').trim(), e = s && normalEmail(s); if (s && !e) bad('Check the email address.'); return e as string }
const listOf = (v: unknown, from: string[]) => (Array.isArray(v) ? from.filter(x => v.includes(x)) : [])

export async function collegeRoutes(app: FastifyInstance) {
  // A student met in person or on the office phone
  app.post('/api/leads', on(WORK), async r => {
    const b = r.body as any, name = redact(str(b?.name, 80, 'Name')).text, phone = phoneOf(b.phone), email = emailOf(b.email), source = redact(str(b.source, 40, 'Where they heard about us')).text, proof = redact(str(b.proof, 200, 'How they agreed')).text
    if (!phone && !email) bad('Add a phone number or an email.'); if (typeof b.under18 !== 'boolean') bad('Choose whether they are 18 or older.')
    const languages = listOf(b.languages, LANGUAGES), city = b.city ? redact(String(b.city).slice(0, 60)).text : null
    const l = await asSystem(async q => {
      if (!await one(q, 'select 1 from courses where name=$1 and open', [str(b.course, 60, 'Course')])) bad('Choose a course.')
      await q.query(`select pg_advisory_xact_lock(hashtext($1))`, [keyedHash(phone ? 'phone' : 'email', phone || email)])
      if ((phone && await taken(q, 'phone', phone)) || (email && await taken(q, 'email', email))) bad('A student with this number or email is already in EduCRM. Ask your team lead to find them.', 409)
      const to = r.user.role === 'counsellor' ? { id: r.user.id, reason: `Added by ${r.user.name}` } : allocate(await people(q, r.user.team_id), b.course, languages.length ? languages : ['Hindi', 'English'])
      const l = await one(q, `insert into leads (name,course,intake,city,languages,source,phone_mask,email_mask,owner_id,team_id,allocation_reason,under18,last_contact,last_contact_at) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,'Added by staff',now()) returning id,ref`,
        [name, b.course, (await settings(q)).intake, city, languages, source, phone ? maskPhone(phone) : null, email ? maskEmail(email) : null, to?.id ?? null, r.user.team_id, to?.reason ?? 'Everyone is full or away. Waiting for the team lead.', b.under18])
      if (phone) await putContact(q, l.id, 'phone', phone); if (email) await putContact(q, l.id, 'email', email)
      for (const kind of ['data', 'telecom']) await q.query(`insert into consents (lead_id,kind,granted,version,wording,proof) values ($1,$2,true,$3,'Agreed before a member of staff added them. See the proof.',$4)`, [l.id, kind, NOTICE_VERSION, `Added by ${r.user.name}. ${proof}`])
      await addEvent(q, { lead: l.id, channel: 'system', direction: 'none', title: `Added by ${r.user.name}`, body: `Source: ${source}. ${proof}${b.note ? `\n${String(b.note).slice(0, 1000)}` : ''}`, actor: r.user.id }); return l
    })
    await audit(r.user, 'Added a student', 'Saved', l.ref); changed(); return { id: l.id }
  })
  app.post('/api/leads/:id/details', on(WORK), async r => {
    const l = await mine(r), b = r.body as any, phone = phoneOf(b?.phone), email = emailOf(b?.email), name = redact(str(b?.name, 80, 'Name')).text, course = str(b.course, 60, 'Course'), lead = r.user.role === 'teamlead'
    // Swapping a saved number would let one person redirect a student's private links, so it needs the team lead.
    if (!lead && ((phone && l.phone_mask) || (email && l.email_mask))) bad('Only your team lead can replace a saved number or email. The student can also correct it on their own page.', 403)
    if (!mode.uni && course !== l.course && STAGES.indexOf(l.stage) >= 4) bad('This student holds a seat. Move them back to Applied before you change the course.', 409)
    await asSystem(async q => {
      if (course !== l.course && !await one(q, 'select 1 from courses where name=$1 and open', [course])) bad('Choose a course.')
      if ((phone && await taken(q, 'phone', phone, l.id)) || (email && await taken(q, 'email', email, l.id))) bad('Another student already has this number or email. See Duplicates.', 409)
      await q.query('update leads set name=$2, course=$3, city=$4, languages=$5, intake=$6, phone_mask=coalesce($7,phone_mask), email_mask=coalesce($8,email_mask) where id=$1', [l.id, name, course, b.city ? redact(String(b.city).slice(0, 60)).text : null, listOf(b.languages, LANGUAGES), str(b.intake, 40, 'Intake'), phone ? maskPhone(phone) : null, email ? maskEmail(email) : null])
      if (course !== l.course) await choose(q, { id: l.id, course }, null) // the old university may not teach the new course
      if (phone) await putContact(q, l.id, 'phone', phone); if (email) await putContact(q, l.id, 'email', email)
      const what = [name !== l.name && 'name', course !== l.course && `course to ${course}`, phone && 'phone', email && 'email', String(b.city ?? '') !== (l.city ?? '') && 'city', b.intake !== l.intake && 'intake'].filter(Boolean)
      if (what.length) await addEvent(q, { lead: l.id, channel: 'system', direction: 'none', title: 'Details changed', body: `Changed ${what.join(', ')}.`, actor: r.user.id })
    })
    await audit(r.user, 'Changed a student’s details', 'Saved', l.ref); changed(); return { ok: true }
  })
  app.post('/api/leads/:id/note', on(WORK), async r => {
    const l = await mine(r), text = str((r.body as any)?.text, 2000, 'Note')
    await asSystem(q => addEvent(q, { lead: l.id, channel: 'system', direction: 'none', title: `Note by ${r.user.name}`, body: text, actor: r.user.id })); await audit(r.user, 'Added a note', 'Saved', l.ref); changed(); return { ok: true }
  })
  // The student's own page, handed over at the desk. What is done with this link says who gave it out.
  app.post('/api/leads/:id/link', on(WORK), async r => {
    const l = await mine(r); await countView(r, l); const key = await newLink(sys, l.id, r.user.id), url = `${PUBLIC_URL}/my#${key}`
    await asSystem(q => addEvent(q, { lead: l.id, channel: 'walkin', direction: 'none', title: `Page link given by ${r.user.name}`, actor: r.user.id })); await audit(r.user, 'Gave a student their page link', 'Saved', l.ref); changed()
    return { url, qr: await QRCode.toDataURL(url, { margin: 1, width: 240 }) }
  })

  // Settings, spending and teams
  app.get('/api/settings', on(['manager']), () => settings())
  app.post('/api/settings', on(['manager']), async r => {
    const b = r.body as any, was = await settings(), upi = String(b?.upi ?? '').trim(), payee = redact(String(b?.payee ?? '').trim().slice(0, 60)).text
    if (upi && !UPI.test(upi)) bad('Check the UPI ID. It looks like name@bank.'); if (upi && !payee) bad('Add the account name students will see.')
    const next = { college: str(b.college, 60, 'College name'), intake: str(b.intake, 40, 'Intake'), upi, payee, handcall: b.handcall === 'on' ? 'on' : 'off', fees: ['own', 'university'].includes(b.fees) ? b.fees as string : was.fees }
    for (const k of Object.keys(START) as (keyof typeof START)[]) if (next[k] !== was[k]) {
      await sys.query('insert into settings (key,value) values ($1,$2) on conflict (key) do update set value=$2', [k, next[k]])
      await audit(r.user, { college: 'Changed the college name', intake: 'Changed the intake', upi: 'Changed the UPI ID for fees', payee: 'Changed the UPI account name', handcall: `Switched ${next.handcall} showing numbers for calls by hand`, fees: next.fees === 'own' ? 'Set fees to be paid to us' : 'Set fees to be paid to the university' }[k], 'Saved')
    }
    changed(); return { ok: true }
  })
  app.post('/api/spend', on(['manager']), async r => {
    const b = r.body as any, n = Number(b?.amount), source = str(b?.source, 40, 'Source'); if (!Number.isInteger(n) || n < 0 || n > 1e9) bad('Enter the amount in whole rupees.')
    await sys.query('insert into spend (source,amount) values ($1,$2) on conflict (source) do update set amount=$2', [source, n]); await audit(r.user, `Set the spending on ${source}`, 'Saved'); changed(); return { ok: true }
  })
  app.post('/api/teams', on(['admin']), async r => {
    const name = str((r.body as any)?.name, 40, 'Team name'); if (await one(sys, 'select 1 from teams where lower(name)=lower($1)', [name])) bad('A team already has this name.', 409)
    await asSystem(async q => { await q.query('select pg_advisory_xact_lock(7002)'); await q.query('insert into teams (id,name) select coalesce(max(id),0)+1,$1 from teams', [name]) }); await audit(r.user, `Added the team ${name}`, 'Saved'); changed(); return { ok: true }
  })
  /** What a person needs for work: team, and for a counsellor also courses, languages and how many students they can hold. */
  const job = async (b: any, role: string) => {
    const team = await one(sys, 'select id from teams where id=$1', [num(b?.team)]) ?? bad('Choose a team.'), limit = Number(b.limit ?? 40), courses = listOf(b.courses, (await all(sys, 'select name from courses')).map(c => c.name))
    if (!Number.isInteger(limit) || limit < 1 || limit > 1000) bad('The student limit must be from 1 to 1,000.'); return { team: team.id as number, limit, courses, languages: listOf(b.languages, LANGUAGES), role }
  }
  app.post('/api/people', on(['admin']), async r => {
    const b = r.body as any, name = str(b?.name, 80, 'Name'), role = str(b?.role, 20, 'Role'), email = emailOf(b.email) || bad('Add their work email.')
    if (!['counsellor', 'teamlead', 'manager', 'admin'].includes(role)) bad('Choose a role.')
    const j = await job(b, role), temp = token().slice(0, 14)
    if (!await one(sys, `insert into users (name,email,pass_hash,role,temp_pass,team_id,languages,courses,lead_limit) values ($1,$2,$3,$4,true,$5,$6,$7,$8) on conflict (email) do nothing returning id`, [name, email, hashPassword(temp), role, j.team, j.languages, j.courses, j.limit])) bad('Someone already signs in with this email.', 409)
    await audit(r.user, `Added ${name} as ${role}`, 'Saved'); changed(); return { email, temp }
  })
  app.post('/api/people/:id/job', on(['admin']), async r => {
    const id = num((r.params as any).id), u = await one(sys, 'select id,name,role,team_id from users where id=$1', [id]) ?? bad('That person was not found.', 404), j = await job(r.body, u.role)
    if (j.team !== u.team_id && await one(sys, `select 1 from leads where owner_id=$1 and merged_into is null and erased_at is null and stage not in ('Enrolled','Lost')`, [id])) bad('Their open students belong to the old team. The team lead must give those to someone else first.', 409)
    await sys.query('update users set team_id=$2, languages=$3, courses=$4, lead_limit=$5 where id=$1', [id, j.team, j.languages, j.courses, j.limit])
    if (j.team !== u.team_id) { await sys.query('delete from sessions where user_id=$1', [id]); endSessions({ user: id }, 'signout') }
    await audit(r.user, `Changed the work details of ${u.name}`, 'Saved'); changed(); return { ok: true }
  })

  // Reports: counts only, worked out by the database
  app.get('/api/reports', on(['teamlead', 'manager']), async r => {
    const q = r.query as any, date = (v: unknown, or: string) => { const s = String(v ?? ''); if (!s) return or; return /^\d{4}-\d\d-\d\d$/.test(s) && !Number.isNaN(+new Date(s)) ? s : bad('Check the dates.') }, args = [r.user.role === 'teamlead' ? r.user.team_id : null, date(q.from, '2000-01-01'), date(q.to, '2100-01-01')]
    const india = (c: string) => `(${c} at time zone 'Asia/Kolkata')::date`, real = `l.is_decoy=false and l.merged_into is null and l.erased_at is null and ($1::int is null or l.team_id=$1)`, where = `${real} and ${india('l.created_at')} between $2 and $3`
    const count = `count(*)::int as leads, count(*) filter (where l.furthest>=3)::int as applied, count(*) filter (where l.stage='Offer')::int as offers, count(*) filter (where l.stage='Enrolled')::int as enrolled, count(*) filter (where l.stage='Lost')::int as lost`, get = (s: string) => all(sys, s, args)
    const [total, course, source, city, month, uni, lost, who, money] = await Promise.all([
      get(`select ${count} from leads l where ${where}`), ...['l.course', 'l.source', `coalesce(l.city,'Not given')`, `to_char(${india('l.created_at')},'YYYY-MM')`, `coalesce((select name from universities where id=l.university_id),'Not chosen yet')`].map((by, i) => get(`select ${by} as name, ${count} from leads l where ${where} group by 1 order by ${i === 3 ? '1 desc' : '2 desc, 1'} limit 15`)),
      get(`select coalesce(l.lost_reason,'No reason given') as name, count(*)::int as leads from leads l where ${where} and l.stage='Lost' group by 1 order by 2 desc limit 15`),
      get(`select u.name, ${count}, round(extract(epoch from percentile_cont(0.5) within group (order by l.first_reply_at-l.created_at) filter (where l.first_reply_at is not null))/60)::int as reply from leads l join users u on u.id=l.owner_id where ${where} group by u.id,u.name order by 2 desc`),
      get(`select coalesce(sum(p.amount) filter (where not p.simulated),0)::float as received from payments p join leads l on l.id=p.lead_id where ${real} and p.status='paid' and ${india('p.paid_at')} between $2 and $3`)]) as any[][]
    return { total: total![0], received: money![0].received, groups: { Course: course, ...(mode.uni ? { University: uni } : {}), Source: source, Counsellor: who, Month: month, City: city }, lost }
  })
}
