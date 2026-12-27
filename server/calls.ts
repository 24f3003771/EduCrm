// Click to call. With a phone service the server rings both sides and the browser never gets the number.
// Without one, and for sample students, the counsellor calls by hand and records what happened.
import { all, asSystem, one, sys } from './db.ts'
import { changed } from './bus.ts'
import { getContact, unseal } from './vault.ts'
import * as exotel from './exotel.ts'
import { receive } from './gateway.ts'
import * as phone from './phone.ts'
import { randomUUID } from 'node:crypto'

export async function startCall(leadId: number, userId: number) {
  const x = await asSystem(async q => {
    const to = await getContact(q, leadId, 'phone'), l = await one(q, 'select is_sample from leads where id=$1', [leadId]), u = await one(q, 'select phone_cipher from users where id=$1', [userId])
    if (!to) throw Object.assign(new Error('No phone number is saved for this student.'), { statusCode: 409 })
    const real = phone.callOn && !l.is_sample // sample students are never rung
    if (!real) return { to, desk: '', open: (await one(q, 'select id from calls where lead_id=$1 and user_id=$2 and provider_id is null and confirmed_at is null order by started_at desc limit 1', [leadId, userId]))?.id as string | undefined }
    if (!u.phone_cipher) throw Object.assign(new Error('Your phone is not set, so we cannot ring you. Ask the office admin to add it.'), { statusCode: 409 })
    if (await one(q, `select 1 from calls where user_id=$1 and ended_at is null and started_at > now()-interval '1 minute' and provider_id is not null`, [userId])) throw Object.assign(new Error('You already have a call in progress.'), { statusCode: 409 })
    return { to, desk: unseal(u.phone_cipher) }
  })
  const id = randomUUID()
  if (x.desk) await sys.query(`insert into calls (id,lead_id,user_id,provider_id,state) values ($1,$2,$3,$4,'desk')`, [id, leadId, userId, await phone.call(x.desk, x.to)])
  else if (x.open) return { id: x.open, hand: true }
  else await sys.query('insert into calls (id,lead_id,user_id,ended_at) values ($1,$2,$3,now())', [id, leadId, userId])
  return { id, hand: !x.desk }
}
export const callState = (c: { ended_at: Date | null; state: string | null }) => (c.ended_at ? 'ended' : c.state ?? 'ringing')

/** Follows real calls until they end. Runs from the server, so closing the screen loses nothing. */
export async function followCalls() {
  for (const c of await all(sys, `select * from calls where provider_id is not null and confirmed_at is null and (ended_at is null or (seconds is null and ended_at > now()-interval '10 minutes'))`)) {
    const now = await phone.callState(c.provider_id).catch(() => null)
    const lost = Date.now() - c.started_at > 3 * 3600e3
    if (!now ? !lost : now.state !== 'ended') { if (now && now.state !== c.state) { await sys.query('update calls set state=$2 where id=$1', [c.id, now.state]); changed() } continue }
    const seconds = now ? now.seconds : 0
    if (seconds === null) { if (!c.ended_at) { await sys.query('update calls set ended_at=now() where id=$1 and ended_at is null', [c.id]); changed() } continue } // the length comes later, or the counsellor says it
    if (!await one(sys, `update calls set ended_at=coalesce(ended_at,now()), seconds=$2 where id=$1 and seconds is null and confirmed_at is null returning id`, [c.id, seconds])) continue
    if (seconds) await sys.query(`update leads set first_reply_at=coalesce(first_reply_at,now()), reply_due_at=null, last_contact='Call', last_contact_at=now(), unanswered_since=null, unanswered_topic=null where id=$1`, [c.lead_id])
    else await sys.query(`update leads set last_contact='Call, no answer', last_contact_at=now(), reply_due_at=null where id=$1`, [c.lead_id])
    changed()
  }
}

const KEY = 'exotel/calls', since = new Map<string, number>(), done = new Set<string>()
/** Puts missed calls to the Exotel number on the timeline. Calls from before the first connection are left alone, and so are answered ones. */
export async function followMissed() {
  if (!exotel.on) return
  const calls = await exotel.inbound(), save = (at: string) => sys.query('insert into mail_cursor (mailbox,validity,uid) values ($1,$2,0) on conflict (mailbox) do update set validity=excluded.validity', [KEY, at])
  const last = (await one(sys, 'select validity from mail_cursor where mailbox=$1', [KEY]))?.validity as string | undefined
  if (last === undefined) return void await save((calls.at(-1)?.at ?? '0') + '~') // ~ sorts after the time itself, so that call counts as old
  let hold = false // the place is not moved past a call that is still open, but later calls are not kept waiting
  for (const c of calls.filter(x => x.at >= last)) {
    if (!done.has(c.id)) {
      const age = Date.now() - (since.get(c.id) ?? (since.set(c.id, Date.now()), Date.now()))
      const picked = c.over ? await exotel.answered(c.id) : null
      if (picked === null && age < (c.over ? 3 * 60e3 : 2 * 3600e3)) { hold = true; continue }
      if (!picked && c.over && !await one(sys, `select 1 from inbox where channel='call' and provider_id=$1`, [c.id])) await receive({ channel: 'call', from: { kind: 'phone', value: c.from }, text: '', type: 'missed', providerId: c.id, simulated: false })
      done.add(c.id); since.delete(c.id)
    }
    if (!hold && c.at > last) await save(c.at)
  }
}
