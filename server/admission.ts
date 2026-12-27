// The online application, the student's own status page, and seats. Answers are encrypted, because they hold family and marks details.
import type { FastifyInstance } from 'fastify'
import { all, asSystem, audit, one, sys, type Q } from './db.ts'
import { PUBLIC_URL } from './config.ts'
import { changed } from './bus.ts'
import { Refused } from './gate.ts'
import { addEvent, newLink, optOut, sendLink, wrote } from './gateway.ts'
import { age, checkAnswers, fields, type Answers } from './admitrules.ts'
import { redact } from './redact.ts'
import { STAGES, topicOf } from './rules.ts'
import { seal, unseal } from './vault.ts'
import { bad, countView, mayContact, mine, on, str, WORK } from './staff.ts'
import { byKey, linkGiver, limit } from './public.ts'
import { roomFor } from './video.ts'
import { mode, settings } from './settings.ts'
import { ownOnly, portalSteps } from './universities.ts'

/** The only way into Offer or Enrolled. A seat is taken under a lock, so two people cannot give away the last one. */
export async function moveStage(q: Q, lead: number, stage: string, reason: string | null = null) {
  const l = await one(q, 'select course,stage from leads where id=$1 for update', [lead]), i = STAGES.indexOf(stage as any)
  if (mode.uni) { if (i >= 3 && STAGES.indexOf(l.stage) < 3 && !await one(q, 'select 1 from portal where lead_id=$1 and applied_at is not null', [lead])) throw new Refused(409, 'input', 'Record the application on the university’s portal first, under University.') }
  else if (i >= 4 && STAGES.indexOf(l.stage) < 4) {
    const c = await one(q, 'select seats from courses where name=$1 for update', [l.course])
    if (c?.seats != null && (await held(q, l.course)) >= c.seats) throw new Refused(409, 'full', `All ${c.seats} ${l.course} seats are taken. Ask the manager before you make an offer.`)
  }
  await q.query('update leads set stage=$2, lost_reason=$3, furthest=greatest(furthest,$4) where id=$1', [lead, stage, reason, Math.max(i, 0)])
}
const REAL = 'is_decoy=false and merged_into is null and erased_at is null'
const held = async (q: Q, course: string) => (await one(q, `select count(*)::int n from leads where course=$1 and stage in ('Offer','Enrolled') and ${REAL}`, [course])).n as number
export const seats = () => all(sys, `select c.name, c.seats, (select count(*)::int from leads where course=c.name and stage='Offer' and ${REAL}) as offers, (select count(*)::int from leads where course=c.name and stage='Enrolled' and ${REAL}) as enrolled, (select count(*)::int from leads where course=c.name and stage='Applied' and ${REAL}) as applied from courses c order by c.name`)
const left = async (course: string) => { const c = await one(sys, 'select seats from courses where name=$1', [course]); return c?.seats == null ? null : Math.max(0, c.seats - await held(sys, course)) }
const needsDegree = async (course: string) => /degree|graduat/i.test((await one(sys, 'select eligibility from courses where name=$1', [course]))?.eligibility ?? '')
const NEEDED = ['Marksheet', 'Photo ID', 'Passport photo']

export async function staffAdmission(app: FastifyInstance) {
  app.get('/api/seats', on(['counsellor', 'teamlead', 'manager']), seats)
  app.post('/api/seats', on(['manager']), async r => {
    const b = r.body as any, n = b?.seats === null ? null : Number(b?.seats); if (n !== null && !(Number.isInteger(n) && n >= 0 && n <= 10000)) bad('Seats must be a whole number.')
    const c = await one(sys, 'update courses set seats=$2 where name=$1 returning name', [str(b?.name, 60, 'Course'), n]) ?? bad('That course was not found.', 404)
    await audit(r.user, `Set ${c.name} seats to ${n ?? 'no limit'}`, 'Saved'); changed(); return { ok: true }
  })
  app.get('/api/leads/:id/application', on(WORK), async r => { const l = await mine(r), a = await one(sys, 'select status,updated_at,submitted_at,note from applications where lead_id=$1', [l.id])
    return { application: a ?? null, left: await left(l.course) } })
  app.post('/api/leads/:id/application/open', on(WORK), async r => {
    const l = await mine(r); await countView(r, l)
    const a = await one(sys, 'select answers,status from applications where lead_id=$1', [l.id]); if (!a || a.status === 'draft') bad('The student has not sent it yet.', 409)
    const v = JSON.parse(unseal(a.answers)) as Answers; await audit(r.user, 'Read an application', 'Allowed', l.ref)
    return { rows: fields(true).filter(f => v[f.key]).map(f => ({ section: f.section, label: f.label.split(/[,.]/)[0], value: f.type === 'percent' ? `${v[f.key]}%` : v[f.key] })) }
  })
  app.post('/api/leads/:id/application', on(WORK), async r => {
    await ownOnly(); const l = await mine(r), b = r.body as any; await mayContact(r, l, 'send an application form')
    const a = await one(sys, 'select status from applications where lead_id=$1', [l.id]); let note = ''
    if (b?.action === 'return') { if (a?.status !== 'sent') bad('There is no application to send back.', 409); note = redact(str(b.note, 300, 'What to change')).text }
    else if (a?.status === 'sent') bad('The student has already applied.', 409)
    const s = await sendLink(l.id, `${note ? `Your application needs a change. ${note} Open it here` : `Your ${l.course} application form is ready. You can stop and come back to it`}: ${PUBLIC_URL}/apply#${await newLink(sys, l.id)}`)
    await asSystem(async q => {
      if (note) await q.query(`update applications set status='returned', note=$2, updated_at=now() where lead_id=$1`, [l.id, note])
      else await q.query(`insert into applications (lead_id,answers) values ($1,$2) on conflict (lead_id) do update set updated_at=now()`, [l.id, seal('{}')])
      await addEvent(q, { lead: l.id, channel: s.channel, direction: 'out', title: note ? 'Sent the application back' : 'Sent the application form', body: note, providerId: s.providerId, simulated: s.simulated, actor: r.user.id })
    })
    await audit(r.user, note ? 'Sent an application back' : 'Sent an application form', 'Sent', l.ref); changed(); return { ok: true }
  })
}

export async function publicAdmission(app: FastifyInstance) {
  const parentFirst = (l: any) => { if (l.under18 && !l.parent_consent_at) bad('You are under 18, so a parent must agree first. We will send you a link for them. You can also visit our reception together.', 409) }
  // The student's own page: where they stand, and what is left to do.
  app.post('/p/my', async r => {
    limit(r, 'mine', 60); const l = await byKey((r.body as any)?.key), [a, docs, pay, visit] = await Promise.all([
      one(sys, 'select status,submitted_at,note from applications where lead_id=$1', [l.id]), all(sys, 'select kind,status from documents where lead_id=$1', [l.id]),
      all(sys, `select amount,status from payments where lead_id=$1 and status<>'cancelled'`, [l.id]), one(sys, `select s.kind,s.starts_at from bookings b join slots s on s.id=b.slot_id where b.lead_id=$1 and b.status='booked' and s.starts_at > now() order by s.starts_at limit 1`, [l.id])])
    const waiting = docs.filter(d => ['asked', 'again'].includes(d.status)).length, due = pay.filter(p => p.status === 'due'), n = STAGES.indexOf(l.stage)
    await settings(); const base = { first: l.name.split(' ')[0], course: l.course, closed: l.stage === 'Lost', parent: l.under18 && !l.parent_consent_at, visit: visit ?? null }
    if (mode.uni) { const x = await portalSteps(l); return { ...base, ...x, share: base.closed || base.parent ? null : x.share, steps: docs.length ? [...x.steps.slice(0, 3), { name: 'Documents', state: waiting ? 'todo' : 'done', words: waiting ? `${waiting} still to send` : docs.some(d => d.status === 'received') ? 'Sent. We are checking them' : 'Checked', link: 'documents' }, ...x.steps.slice(3)] : x.steps } }
    return { ...base, steps: [
      { name: 'Application', state: a?.status === 'sent' ? 'done' : a?.status === 'returned' ? 'again' : a ? 'started' : 'todo', words: a?.status === 'sent' ? 'Sent' : a?.status === 'returned' ? `Needs a change. ${a.note}` : a ? 'Started, not sent yet' : 'Not started', link: 'apply' },
      { name: 'Documents', state: waiting ? 'todo' : docs.length ? 'done' : 'later', words: waiting ? `${waiting} still to send` : docs.some(d => d.status === 'received') ? 'Sent. We are checking them' : docs.length ? 'Checked' : 'Nothing needed yet', link: 'documents' },
      { name: 'Decision', state: n >= 4 ? 'done' : 'later', words: n >= 4 ? 'You have an offer' : n === 3 || a?.status === 'sent' ? 'We are reading your application' : 'After you apply' },
      { name: 'Payment', state: due.length ? 'todo' : pay.length ? 'done' : 'later', words: due.length ? `₹${due.reduce((t, p) => t + p.amount, 0).toLocaleString('en-IN')} to pay` : pay.length ? 'Paid. Receipts are inside' : 'Nothing to pay now', link: 'pay' },
      { name: 'Enrolled', state: n === 5 ? 'done' : 'later', words: n === 5 ? 'Welcome! You are enrolled' : 'The last step' }] }
  })
  // Messages on the student's own page. They need no WhatsApp, SMS or email account.
  app.post('/p/my/messages', async r => { limit(r, 'poll', 600); const l = await byKey((r.body as any)?.key)
    return { stopped: !!l.opted_out_at, video: roomFor(l.id), list: (await all(sys, `select id,direction,title,body,at,title like 'AI assistant%' as ai from events where lead_id=$1 and channel='webchat' and direction in ('in','out') and title<>'Web chat started' order by at desc, id desc limit 60`, [l.id])).reverse().map(({ title, ...m }) => ({ ...m, body: m.body || title })) } })
  app.post('/p/my/send', async r => {
    limit(r, 'chat', 60); const b = r.body as any, l = await byKey(b?.key), t = str(b.text, 1000, 'Message'), first = l.name.split(' ')[0]
    if (l.opted_out_at) bad('You asked us to stop contact. Allow it again under your data, then write to us.', 409)
    if (/^\s*(stop|unsubscribe|band karo|बंद करो)[\s.!]*$/i.test(t)) await asSystem(q => optOut(q, l.id, 'Message on the student’s page saying stop'))
    else await asSystem(q => wrote(q, l.id, `Message from ${first}`, t, topicOf(t)))
    const by = await linkGiver(b.key); await audit({ name: 'Student', device: by ? `Link given by ${by}` : 'Private link' }, 'Wrote on their page', 'Saved', l.ref)
    if (redact(t).hidden) await audit({ name: 'System', device: 'Gateway' }, 'Hid a contact detail in a message on the student’s page', 'Hidden', l.ref); changed(); return { ok: true }
  })
  app.post('/p/apply', async r => {
    limit(r, 'mine', 60); const l = await byKey((r.body as any)?.key); await ownOnly(); parentFirst(l)
    const a = await one(sys, 'select answers,status,note from applications where lead_id=$1', [l.id])
    return { first: l.name.split(' ')[0], course: l.course, fields: fields(await needsDegree(l.course)), status: a?.status ?? 'draft', note: a?.note ?? null, full: (await left(l.course)) === 0,
      // A sent application is not shown again, so a lost phone does not reveal it.
      values: !a || a.status === 'sent' ? {} : JSON.parse(unseal(a.answers)) }
  })
  app.post('/p/apply/save', async r => {
    limit(r, 'apply', 60); const b = r.body as any, l = await byKey(b?.key), final = b?.final === true; await ownOnly(); parentFirst(l)
    if (l.stage === 'Lost') bad('This inquiry is closed. Contact us to open it again.', 409)
    const { values, problems } = checkAnswers(fields(await needsDegree(l.course)), b.values, final)
    if (final && problems.length) throw new Refused(400, 'input', problems[0]!.why)
    if (final && b.sure !== true) bad('Please confirm that your answers are true.')
    const minor = !!values.dob && age(values.dob) < 18
    const done = await asSystem(async q => {
      const a = await one(q, `insert into applications (lead_id,answers) values ($1,$2) on conflict (lead_id) do update set answers=excluded.answers, updated_at=now() where applications.status<>'sent' returning id`, [l.id, seal(JSON.stringify(values))])
      if (!a) bad('You have already sent this application.', 409)
      // The date of birth wins over the box they ticked earlier.
      if (minor && !l.under18) { await q.query('update leads set under18=true where id=$1', [l.id]); await addEvent(q, { lead: l.id, channel: 'system', direction: 'none', title: 'Marked as under 18', body: 'The date of birth in the application shows it. A parent must agree first.' }); return false }
      if (!final) return true
      await q.query(`update applications set status='sent', submitted_at=now(), note=null where lead_id=$1`, [l.id])
      for (const k of NEEDED) await q.query('insert into documents (lead_id,kind) values ($1,$2) on conflict do nothing', [l.id, k])
      if (STAGES.indexOf(l.stage) < 3) await moveStage(q, l.id, 'Applied')
      await q.query(`update leads set inquiry_at=now(), unanswered_since=coalesce(unanswered_since,now()), unanswered_topic='Application to check', last_contact='Application', last_contact_at=now() where id=$1`, [l.id])
      await addEvent(q, { lead: l.id, channel: 'website', direction: 'in', title: 'Application sent', body: `Applied for ${l.course}.` }); return true
    })
    if (!done) { changed(); bad('You are under 18, so a parent must agree first. Your answers are saved. We will send you a link for your parent.', 409) }
    if (final) { await audit({ name: 'Student', device: 'Private link' }, 'Sent their application', 'Saved', l.ref); changed() }
    return { ok: true, problems }
  })
}
