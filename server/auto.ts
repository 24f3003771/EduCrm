// Automatic follow-ups. The manager writes the messages and switches them on. A reply from the student stops them at once,
// and the same contact rules apply as for a person: opt-out, the seven-day clock and the under-18 lock.
import type { FastifyInstance } from 'fastify'
import { all, asSystem, audit, one, sys } from './db.ts'
import { PUBLIC_URL } from './config.ts'
import { changed } from './bus.ts'
import { addEvent, newLink, sendLink } from './gateway.ts'
import { daytime, fill, nextAt, type Step } from './admitrules.ts'
import { contact } from './rules.ts'
import { PROMISE } from './aitext.ts'
import { redact } from './redact.ts'
import { mode } from './settings.ts'
import { bad, on, str } from './staff.ts'

/** Each kind finds who it is for. `ref` separates two payments of one student. `began` is when the days start counting. */
const FIND: Record<string, string> = {
  quiet: `select l.id as lead, 0 as ref, e.at as began from leads l join lateral (select at,direction,actor from events where lead_id=l.id and direction in ('in','out') order by at desc, id desc limit 1) e on true where l.stage in ('New','Contacted') and e.direction='out' and e.actor is not null and e.at > $1`,
  application: `select a.lead_id as lead, 0 as ref, a.updated_at as began from applications a join leads l on l.id=a.lead_id where a.status in ('draft','returned') and l.stage not in ('Lost','Enrolled') and a.updated_at > $1`,
  payment: `select p.lead_id as lead, p.id as ref, (p.due_on + time '11:00') at time zone 'Asia/Kolkata' as began from payments p where p.status='due' and p.claim is null and p.created_at > $1`,
}
const STILL: Record<string, string> = {
  quiet: `select 1 from leads where id=$1 and stage in ('New','Contacted') and $2::int=0`,
  application: `select 1 from applications a join leads l on l.id=a.lead_id where a.lead_id=$1 and a.status in ('draft','returned') and l.stage not in ('Lost','Enrolled') and $2::int=0`,
  payment: `select 1 from payments where lead_id=$1 and id=$2 and status='due' and claim is null`,
}
const LINK: Record<string, string> = { quiet: 'my', application: 'apply', payment: 'pay' }
export const START = [
  { key: 'quiet', name: 'No reply yet', what: 'After a counsellor writes and the student does not answer. Days count from that message.', steps: [{ days: 1, text: 'Hello {name}, did you get a chance to look at the {course} details? Everything is here: {link}' }, { days: 3, text: 'Hello {name}, would a short call help you decide about {course}? You can pick a time here: {link}' }] },
  { key: 'application', name: 'Application not finished', what: 'When a form is started but not sent. Days count from the last change.', steps: [{ days: 1, text: 'Hello {name}, your {course} application is saved. You can finish it here: {link}' }, { days: 4, text: 'Hello {name}, your {course} application is still open. Reply here if you need help: {link}' }] },
  { key: 'payment', name: 'Payment reminder', what: 'Days count from the due date. Minus 2 means two days before.', steps: [{ days: -2, text: 'Hello {name}, a small reminder that your payment is due soon: {link}' }, { days: 1, text: 'Hello {name}, your payment was due yesterday. You can pay here, or reply if you need more time: {link}' }] },
]
export async function runAuto(now = new Date()) {
  const flows = await all(sys, 'select * from sequences where enabled_at is not null'); let sent = 0
  for (const f of flows) for (const x of await all(sys, `select x.* from (${FIND[f.key]}) x where not exists (select 1 from sequence_runs r where r.sequence=$2 and r.lead_id=x.lead and r.ref=x.ref and (r.began=x.began or r.state='on')) limit 200`, [f.enabled_at, f.key])) {
    const n = nextAt(f.steps, 0, x.began, now); if (n) await sys.query(`insert into sequence_runs (sequence,lead_id,ref,began,step,next_at) values ($1,$2,$3,$4,$5,$6) on conflict do nothing`, [f.key, x.lead, x.ref, x.began, n.step, n.at])
  }
  if (!daytime(now)) return sent
  const stop = (id: number, why: string) => sys.query(`update sequence_runs set state='stopped', why=$2 where id=$1`, [id, why])
  for (const r of await all(sys, `select r.*, s.steps, s.enabled_at from sequence_runs r join sequences s on s.key=r.sequence where r.state='on' and r.next_at <= $1 order by r.next_at limit 30`, [now])) {
    const l = await one(sys, 'select * from leads where id=$1 and erased_at is null and merged_into is null', [r.lead_id])
    if (!r.enabled_at) { await stop(r.id, 'Switched off'); continue }
    if (!l || !contact(l, now).allowed) { await stop(r.id, l ? contact(l, now).words : 'Record closed'); continue }
    if (!await one(sys, STILL[r.sequence]!, [l.id, r.ref])) { await stop(r.id, 'No longer needed'); continue }
    if (await one(sys, `select 1 from events where lead_id=$1 and direction='in' and at > $2`, [l.id, r.sequence === 'payment' ? r.created_at : r.began])) { await stop(r.id, 'The student replied'); continue }
    const step = r.steps[r.step] as Step | undefined; if (!step) { await stop(r.id, 'Finished'); continue }
    // At most one automatic message a day for one student, whichever flow it comes from.
    if (await one(sys, `select 1 from sequence_runs where lead_id=$1 and sent_at > $2::timestamptz-interval '20 hours'`, [l.id, now])) { await sys.query(`update sequence_runs set next_at=$2::timestamptz+interval '6 hours' where id=$1`, [r.id, now]); continue }
    // Moved on before sending, so a crash can never send the same message twice.
    const n = nextAt(r.steps, r.step + 1, r.began, now); await sys.query(`update sequence_runs set step=$2, next_at=$3, state=$4, why=$5, sent_at=$6 where id=$1`, [r.id, n?.step ?? r.step + 1, n?.at ?? null, n ? 'on' : 'done', n ? null : 'Finished', now])
    const text = fill(step.text, l.name.split(' ')[0], l.course, `${PUBLIC_URL}/${LINK[r.sequence]}#${await newLink(sys, l.id)}`)
    const s = await sendLink(l.id, text).catch(e => ({ error: e.message as string }))
    if ('error' in s) { await stop(r.id, s.error); continue }
    await asSystem(q => addEvent(q, { lead: l.id, channel: s.channel, direction: 'out', title: 'Automatic follow-up', body: text.replace(/https?:\S+/, '(private link)'), providerId: s.providerId, simulated: s.simulated })); sent++
    await audit({ name: 'System', device: 'Automatic follow-up' }, `Sent: ${START.find(x => x.key === r.sequence)!.name.toLowerCase()}`, 'Sent', l.ref)
  }
  if (sent) changed(); return sent
}
export async function autoRoutes(app: FastifyInstance) {
  app.get('/api/auto', on(['manager']), async () => { const saved = await all(sys, 'select * from sequences'), n = await all(sys, `select sequence, count(*) filter (where state='on')::int as waiting, count(*) filter (where sent_at is not null)::int as sent, count(*) filter (where why='The student replied')::int as replied from sequence_runs group by 1`)
    return START.filter(s => !mode.uni || s.key === 'quiet').map(s => { const x = saved.find(y => y.key === s.key), c = n.find(y => y.sequence === s.key); return { ...s, steps: x?.steps ?? s.steps, on: !!x?.enabled_at, waiting: c?.waiting ?? 0, sent: c?.sent ?? 0, replied: c?.replied ?? 0 } }) })
  app.post('/api/auto', on(['manager']), async r => {
    const b = r.body as any, s = START.find(x => x.key === b?.key) ?? bad('Choose a follow-up.'); if (!Array.isArray(b.steps) || b.steps.length < 1 || b.steps.length > 4) bad('Write one to four messages.')
    const steps: Step[] = b.steps.map((x: any) => { const days = Number(x?.days), text = str(x?.text, 400, 'Message'); if (!Number.isInteger(days) || days < (s.key === 'payment' ? -14 : 1) || days > 30) bad(s.key === 'payment' ? 'Days must be from -14 to 30.' : 'Days must be from 1 to 30.')
      if (redact(text).hidden) bad('Leave out phone numbers and emails.'); if (/https?:|www\./i.test(text)) bad('Use {link} for the student’s own link. Other links are not allowed.'); if (PROMISE.test(text)) bad('This sounds like a guarantee. Please change it.'); return { days, text } })
    if (steps.some((x, i) => i && x.days <= steps[i - 1]!.days)) bad('Each message needs a later day than the one before.')
    // Only things that happen after switching on are followed up, so old students never get a sudden wave of messages.
    await sys.query(`insert into sequences (key,steps,enabled_at) values ($1,$2,case when $3 then now() end) on conflict (key) do update set steps=excluded.steps, enabled_at=case when $3 then coalesce(sequences.enabled_at,now()) end`, [s.key, JSON.stringify(steps), b.on === true])
    if (b.on !== true) await sys.query(`update sequence_runs set state='stopped', why='Switched off' where sequence=$1 and state='on'`, [s.key])
    await audit(r.user, `${b.on === true ? 'Switched on' : 'Switched off'} automatic follow-up: ${s.name.toLowerCase()}`, 'Saved'); changed(); return { ok: true }
  })
}
