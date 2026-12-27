// Counselling for many universities: the fee sheet, the student's choice, their permission to share, and what happened on the university's portal.
// The university decides admission and takes the fee. EduCRM only keeps the record.
import { existsSync } from 'node:fs'
import type { FastifyInstance } from 'fastify'
import { all, asSystem, audit, one, sys, type Q } from './db.ts'
import { PUBLIC_URL } from './config.ts'
import { changed } from './bus.ts'
import { addEvent, newLink, NOTICE_VERSION, sendLink, wrote } from './gateway.ts'
import { Refused } from './gate.ts'
import { redact } from './redact.ts'
import { STAGES } from './rules.ts'
import { mode, settings } from './settings.ts'
import { bad, mayContact, mine, num, on, SEE, str, WORK } from './staff.ts'
import { byKey, limit, linkGiver } from './public.ts'
import { moveStage } from './admission.ts'

const LIST = `select p.id,p.university_id as uni,u.slug,u.facts,p.facts as more,u.name,u.city,u.status,u.status_source,u.intakes,u.site,p.course,p.length,p.fee,p.total,p.source,p.checked_on,p.open from programmes p join universities u on u.id=p.university_id`
/** A logo shows once its file is in web/public/uni. Until then the page shows the short name. */
const logos = new Map<string, boolean>(), withLogo = (rows: any[]) => rows.map(p => { if (!logos.has(p.slug)) logos.set(p.slug, existsSync(new URL(`../web/dist/uni/${p.slug}.png`, import.meta.url))); return { ...p, logo: logos.get(p.slug)! } })
export const programmes = async (course: string | null = null) => withLogo(await all(sys, `${LIST} where p.open and ($1::text is null or p.course=$1) order by p.total nulls last, u.name`, [course]))
const portalOf = (lead: number, q: Q = sys) => one(q, 'select * from portal where lead_id=$1', [lead])
const nameOf = async (id: number | null, q: Q = sys) => (id ? (await one(q, 'select name from universities where id=$1', [id]))?.name ?? null : null) as string | null
const shareWords = (us: string, uni: string) => `${us} may share my name, phone, email and course with ${uni} for my application. I can withdraw at any time.`
/** Fees and applications that a college takes itself. They are off while students pay and apply at the university. */
export async function ownOnly() { await settings(); if (mode.uni) bad('Students apply and pay on the university’s own portal, not here.', 409) }

/** A permission belongs to one university, so a new choice starts again. */
export async function choose(q: Q, l: { id: number; course: string }, uni: number | null) {
  const p = await one(q, 'select applied_at,paid_at,university_id from portal where lead_id=$1 for update', [l.id])
  if (p?.paid_at) bad('This student has already paid a university.', 409)
  if (uni && !await one(q, 'select 1 from programmes where university_id=$1 and course=$2 and open', [uni, l.course])) bad(`That university does not offer ${l.course} on our sheet.`)
  if (p && p.university_id !== uni) { await q.query('delete from portal where lead_id=$1', [l.id]); if (p.applied_at) await moveStage(q, l.id, 'Counselled') }
  await q.query('update leads set university_id=$2 where id=$1', [l.id, uni])
}

export async function staffUniversities(app: FastifyInstance) {
  app.get('/api/universities', on(SEE), async () => withLogo(await all(sys, `${LIST} order by p.course, p.total nulls last, u.name`)))
  app.post('/api/universities', on(['manager']), async r => {
    const b = r.body as any, name = str(b?.name, 120, 'University'), course = str(b.course, 60, 'Course'), total = Number(b.total), source = str(b.source, 400, 'Link to the official fee page')
    if (!Number.isInteger(total) || total <= 0 || total > 1e8) bad('Enter the total fee in whole rupees.'); if (!/^https:\/\/[^\s"'<>]+$/.test(source)) bad('The link must start with https://.')
    if (!await one(sys, 'select 1 from courses where name=$1', [course])) bad('Choose a course.')
    const fee = `₹${total.toLocaleString('en-IN')} total${b.about ? ` · ${redact(str(b.about, 80, 'About the fee')).text}` : ''}`
    await asSystem(async q => {
      const u = await one(q, 'select id from universities where lower(name)=lower($1)', [name]) ?? await one(q, `insert into universities (slug,name,city,status) values ($1,$2,$3,'Check on the UGC-DEB website before you suggest it.') returning id`, [name.toLowerCase().replace(/[^a-z0-9]+/g, '-'), name, str(b.city, 80, 'City')])
      await q.query(`insert into programmes (university_id,course,length,fee,total,source,open,checked_on) values ($1,$2,$3,$4,$5,$6,$7,(now() at time zone 'Asia/Kolkata')::date)
        on conflict (university_id,course) do update set length=excluded.length, fee=excluded.fee, total=excluded.total, source=excluded.source, open=excluded.open, checked_on=excluded.checked_on`, [u.id, course, str(b.length, 40, 'Length'), fee, total, source, b.open !== false])
    })
    await audit(r.user, `Updated the ${course} fee of ${name}`, 'Saved'); changed(); return { ok: true }
  })
  app.get('/api/leads/:id/portal', on(SEE), async r => { const l = await mine(r), p = await portalOf(l.id)
    return { id: l.university_id, university: await nameOf(l.university_id), site: l.university_id ? (await one(sys, 'select site from universities where id=$1', [l.university_id])).site : null, asked: p?.asked_at ?? null, agreed: p?.agreed_at ?? null, deb: p?.deb_at ?? null, applied: p?.applied_at ?? null, accepted: p?.accepted_at ?? null, paid: p?.paid_at ?? null, reference: p?.reference ?? null, options: await programmes(l.course) } })
  app.post('/api/leads/:id/portal', on(WORK), async r => {
    const l = await mine(r), b = r.body as any, first = l.name.split(' ')[0], note = (q: Q, title: string, body = '') => addEvent(q, { lead: l.id, channel: 'system', direction: 'none', title, body, actor: r.user.id })
    if (b?.action === 'choose') {
      const id = num(b.university), name = await nameOf(id) ?? bad('Choose a university.')
      if (id !== l.university_id) await asSystem(async q => { await choose(q, l, id); await note(q, `University chosen: ${name}`) })
      await audit(r.user, 'Chose a university with a student', 'Saved', l.ref); changed(); return { ok: true }
    }
    const uni = await nameOf(l.university_id) ?? bad('Choose a university first.', 409)
    if (b.action === 'ask') {
      await mayContact(r, l, 'ask for permission to share')
      if ((await portalOf(l.id))?.agreed_at) bad(`${first} has already agreed.`, 409)
      const s = await sendLink(l.id, `Hello ${first}, to help you apply to ${uni} we need your permission to share your details with it. See what we share, then agree or say no: ${PUBLIC_URL}/my#${await newLink(sys, l.id)}`)
      await asSystem(async q => { await q.query('insert into portal (lead_id,university_id,asked_at) values ($1,$2,now()) on conflict (lead_id) do update set asked_at=now()', [l.id, l.university_id])
        await addEvent(q, { lead: l.id, channel: s.channel, direction: 'out', title: `Asked to share details with ${uni}`, providerId: s.providerId, simulated: s.simulated, actor: r.user.id }) })
      await audit(r.user, 'Asked a student for permission to share', 'Sent', l.ref); changed(); return { ok: true }
    }
    await asSystem(async q => {
      const p = await one(q, 'select * from portal where lead_id=$1 for update', [l.id]), need = (ok: unknown, m: string) => { if (!ok) bad(m, 409) }, set = (sql: string, ...a: any[]) => q.query(`update portal set ${sql} where lead_id=$1`, [l.id, ...a])
      if (b.action === 'deb') { need(p?.agreed_at, `${first} must agree to share their details first.`); await set('deb_at=now()'); await note(q, 'DEB ID is ready') }
      else if (b.action === 'applied') {
        need(p?.agreed_at, `${first} must agree to share their details first.`); need(p.deb_at, 'The DEB ID must be ready first. The portal asks for it.'); need(!p.applied_at, 'This is already recorded.')
        const ref = b.reference ? String(b.reference).trim() : ''; if (ref && !/^[\w/-]{3,40}$/.test(ref)) bad('Use only letters, numbers, / and - in the application number.')
        await set('applied_at=now(), reference=$2', ref || null); if (STAGES.indexOf(l.stage) < 3) await moveStage(q, l.id, 'Applied'); await note(q, `Applied to ${uni}`, 'On the university’s own portal.')
      } else if (b.action === 'accepted') { need(p?.applied_at, 'Record the application first.'); await set('accepted_at=now()'); if (STAGES.indexOf(l.stage) < 4) await moveStage(q, l.id, 'Offer'); await note(q, `${uni} said yes`) }
      else if (b.action === 'paid') { need(p?.accepted_at, 'Record the university’s answer first.'); await set('paid_at=now()'); await moveStage(q, l.id, 'Enrolled'); await note(q, `Paid ${uni}`, 'The student paid on the university’s own portal. We took no money.') }
      else bad('Choose what happened.')
    })
    await audit(r.user, `Recorded a portal step: ${b.action}`, 'Saved', l.ref); changed(); return { ok: true }
  })
}

/** What the student sees on their own page while a university decides. */
export async function portalSteps(l: any) {
  const p = await portalOf(l.id), uni = await nameOf(l.university_id), n = STAGES.indexOf(l.stage), site = l.university_id ? (await one(sys, 'select site from universities where id=$1', [l.university_id])).site : null
  const waiting = !!p?.asked_at && !p.agreed_at
  return { uni: true, university: uni, site: p?.agreed_at ? site : null, share: waiting ? { university: uni, words: shareWords((await settings()).college, uni!) } : null, steps: [
    { name: 'Counselling', state: n >= 2 ? 'done' : 'todo', words: n >= 2 ? 'Done. Ask us anything, any time' : 'A counsellor will call you' },
    { name: 'Your university', state: uni ? 'done' : 'todo', words: uni ?? 'Compare fees, then decide with your counsellor', link: 'universities' },
    { name: 'Permission to share', state: p?.agreed_at ? 'done' : waiting ? 'todo' : 'later', words: p?.agreed_at ? `You agreed for ${uni}` : waiting ? 'Please answer above' : 'We ask before we share anything' },
    { name: 'DEB ID', state: p?.deb_at ? 'done' : p?.agreed_at ? 'todo' : 'later', words: p?.deb_at ? 'Ready' : p?.agreed_at ? 'Make it on deb.ugc.ac.in with your ABC ID. We can help on a call' : 'UGC asks every online student for one' },
    { name: 'Application', state: p?.applied_at ? 'done' : p?.deb_at ? 'todo' : 'later', words: p?.applied_at ? `Sent on the university’s portal${p.reference ? `, number ${p.reference}` : ''}` : 'On the university’s own portal' },
    { name: 'Fee', state: p?.paid_at ? 'done' : p?.accepted_at ? 'todo' : 'later', words: p?.paid_at ? 'Paid to the university' : 'Pay only on the university’s portal, never to us' },
    { name: 'Enrolled', state: n === 5 ? 'done' : 'later', words: n === 5 ? 'Welcome! Your degree begins' : 'The last step' }] }
}
export async function publicUniversities(app: FastifyInstance) {
  app.get('/p/universities', async r => { limit(r, 'sheet', 120); await settings(); if (!mode.uni) return { list: [] }
    return { list: (await programmes()).map(({ open: _, id: __, ...p }) => p) } })
  // A student we already know likes a university. It becomes their choice only if none is set, so it never undoes what was agreed with a counsellor.
  app.post('/p/my/interest', async r => {
    limit(r, 'mine', 60); const b = r.body as any, l = await byKey(b?.key), p = (await programmes(str(b.course, 60, 'Course'))).find(x => x.uni === Number(b.university)) ?? bad('That university does not offer this course on our list.')
    if (l.stage === 'Lost' || l.opted_out_at) bad('Contact is stopped or closed. Send us a new inquiry to start again.', 409)
    const first = l.name.split(' ')[0], title = `${first} is interested in ${p.name}`
    const chosen = await asSystem(async q => {
      const now = await one(q, 'select course,university_id from leads where id=$1 for update', [l.id]), take = !now.university_id && now.course === p.course
      if (await one(q, `select 1 from events where lead_id=$1 and title=$2 and at > now()-interval '1 day'`, [l.id, title])) return now.university_id === p.uni
      if (take) await choose(q, { id: l.id, course: p.course }, p.uni)
      await wrote(q, l.id, title, `Interested in ${p.name} for the online ${p.course}. ${(p.fee ?? 'The fee is not published').replace(/\.$/, '')}.${take || !now.university_id || now.university_id === p.uni ? '' : ' The university chosen earlier has not changed.'}`, 'University interest')
      return take || now.university_id === p.uni
    })
    const by = await linkGiver(b.key); await audit({ name: 'Student', device: by ? `Link given by ${by}` : 'Private link' }, 'Showed interest in a university', 'Saved', l.ref); changed(); return { ok: true, chosen }
  })
  app.post('/p/my/share', async r => {
    limit(r, 'mine', 60); const b = r.body as any, l = await byKey(b?.key), uni = await nameOf(l.university_id), us = (await settings()).college; if (typeof b.agree !== 'boolean') bad('Choose yes or no.')
    if (l.under18 && !l.parent_consent_at) bad('You are under 18, so a parent must agree first.', 409)
    const by = await linkGiver(b.key), from = by ? `Student’s page, link given by ${by}` : 'Student’s private link'
    await asSystem(async q => {
      const p = await one(q, 'select * from portal where lead_id=$1 for update', [l.id])
      if (!uni || !p?.asked_at || p.agreed_at || b.university !== uni) throw new Refused(409, 'input', 'This question has changed. Reload the page.')
      await q.query(`update portal set agreed_at=${b.agree ? 'now()' : 'null'}, asked_at=${b.agree ? 'asked_at' : 'null'} where lead_id=$1`, [l.id])
      await q.query(`insert into consents (lead_id,kind,granted,version,wording,proof) values ($1,'share',$2,$3,$4,$5)`, [l.id, b.agree, NOTICE_VERSION, shareWords(us, uni), from])
      await q.query(`update leads set unanswered_since=coalesce(unanswered_since,now()), unanswered_topic='Answer about sharing' where id=$1`, [l.id])
      await addEvent(q, { lead: l.id, channel: 'website', direction: 'in', title: b.agree ? `Agreed to share details with ${uni}` : `Said no to sharing with ${uni}` })
    })
    await audit({ name: 'Student', device: by ? `Link given by ${by}` : 'Private link' }, b.agree ? 'Agreed to share with a university' : 'Refused to share with a university', 'Saved', l.ref); changed(); return { ok: true }
  })
}
export const sharedWith = async (l: any) => ((await portalOf(l.id))?.agreed_at ? await nameOf(l.university_id) : null)
/** The student takes the permission back. If the application has gone, a counsellor must tell the university. */
export async function unshare(l: any, proof: string) {
  await asSystem(async q => {
    const p = await one(q, 'select * from portal where lead_id=$1 for update', [l.id]), uni = await nameOf(l.university_id, q); if (!p?.agreed_at || !uni) bad('Nothing is being shared.', 409)
    await q.query('update portal set agreed_at=null, asked_at=null where lead_id=$1', [l.id])
    await q.query(`insert into consents (lead_id,kind,granted,version,wording,proof) values ($1,'share',false,$2,$3,$4)`, [l.id, NOTICE_VERSION, `Stop sharing my details with ${uni}.`, proof])
    if (p.applied_at) await q.query(`insert into followups (lead_id,due_at,what) values ($1,now(),$2)`, [l.id, `Ask ${uni} to stop using their details`.slice(0, 200)])
    await addEvent(q, { lead: l.id, channel: 'website', direction: 'in', title: `Stopped sharing with ${uni}` })
  })
}
