// Campus visits and appointments. The team lead opens times, students book from their private link, and reception checks them in.
import { randomInt } from 'node:crypto'
import type { FastifyInstance } from 'fastify'
import QRCode from 'qrcode'
import { all, asSystem, asUser, audit, one, sys } from './db.ts'
import { PUBLIC_URL } from './config.ts'
import { changed } from './bus.ts'
import { addEvent, newLink, sendLink, SLOTS, slotTime, type Slot } from './gateway.ts'
import { times } from './admitrules.ts'
import { contact } from './rules.ts'
import { redact } from './redact.ts'
import { bad, mayContact, mine, num, on, str, WORK } from './staff.ts'
import { byKey, limit } from './public.ts'

export const KINDS = ['Campus visit', 'Counselling call', 'Video session']
const words = (d: Date) => d.toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', weekday: 'long', day: 'numeric', month: 'long', hour: 'numeric', minute: '2-digit' })
const CODE = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789', code = () => Array.from({ length: 8 }, () => CODE[randomInt(CODE.length)]).join('')
async function tell(lead: number, title: string, text: string) {
  const l = await one(sys, 'select * from leads where id=$1 and erased_at is null and merged_into is null', [lead]); if (!l || !contact(l).allowed) return
  const s = await sendLink(lead, text).catch(e => { console.error('Visits:', e.message); return null })
  if (s) await asSystem(q => addEvent(q, { lead, channel: s.channel, direction: 'out', title, providerId: s.providerId, simulated: s.simulated }))
}
export async function staffVisits(app: FastifyInstance) {
  app.get('/api/slots', on(WORK), async r => {
    const slots = await all(sys, `select s.id,s.kind,s.starts_at,s.minutes,s.places,s.place,(select count(*)::int from bookings b where b.slot_id=s.id and b.status<>'cancelled') as taken from slots s where s.team_id=$1 and s.cancelled_at is null and s.starts_at > now()-interval '12 hours' order by s.starts_at limit 200`, [r.user.team_id])
    const who = await asUser(r.user, q => all(q, `select b.id,b.slot_id,b.status,l.id as lead,l.name,l.course from bookings b join leads l on l.id=b.lead_id where b.slot_id = any($1) and b.status<>'cancelled' order by b.id`, [slots.map(s => s.id)]))
    return { kinds: KINDS, slots: slots.map(s => ({ ...s, who: who.filter(w => w.slot_id === s.id) })) }
  })
  app.post('/api/slots', on(['teamlead']), async r => {
    const b = r.body as any, every = Number(b?.minutes), places = Number(b?.places), list = times(String(b?.day), String(b?.from), String(b?.to), every).filter(t => +t > Date.now())
    if (!KINDS.includes(b?.kind)) bad('Choose what it is.'); if (!Number.isInteger(places) || places < 1 || places > 200) bad('Places must be from 1 to 200.'); if (!Number.isInteger(every) || every > 480) bad('Choose a length from 10 minutes to 8 hours.')
    if (!list.length) bad('No time fits. Check the date, the times and the length.'); if (+list[0]! > Date.now() + 120 * 86400e3) bad('Choose a day in the next four months.')
    const place = b.kind === 'Campus visit' ? redact(str(b.place, 120, 'Where to come')).text : ''
    const n = await asSystem(async q => { let n = 0; for (const t of list) n += (await q.query('insert into slots (team_id,kind,starts_at,minutes,places,place,created_by) values ($1,$2,$3,$4,$5,$6,$7) on conflict do nothing', [r.user.team_id, b.kind, t, every, places, place, r.user.id])).rowCount ?? 0; return n })
    if (!n) bad('These times are already open.', 409)
    await audit(r.user, `Opened ${n} ${n === 1 ? 'time' : 'times'} for ${b.kind.toLowerCase()}`, 'Saved'); changed(); return { added: n }
  })
  app.post('/api/slots/:id/cancel', on(['teamlead']), async r => {
    const s = await one(sys, 'update slots set cancelled_at=now() where id=$1 and team_id=$2 and cancelled_at is null returning *', [num((r.params as any).id), r.user.team_id]) ?? bad('That time is already closed.', 404)
    const gone = await asSystem(async q => { const g = await all(q, `update bookings set status='cancelled' where slot_id=$1 and status='booked' returning lead_id,followup_id`, [s.id]); await q.query('update followups set done_at=now() where id = any($1) and done_at is null', [g.map(x => x.followup_id).filter(Boolean)]); for (const x of g) await addEvent(q, { lead: x.lead_id, channel: 'system', direction: 'none', title: `${s.kind} cancelled by the office`, actor: r.user.id }); return g })
    await audit(r.user, `Closed a ${s.kind.toLowerCase()} time with ${gone.length} booked`, 'Done'); changed()
    void (async () => { for (const x of gone) await tell(x.lead_id, 'Told about the cancelled time', `We are sorry. Your ${s.kind.toLowerCase()} on ${words(s.starts_at)} is cancelled. Choose another time: ${PUBLIC_URL}/book#${await newLink(sys, x.lead_id)}`); changed() })().catch(e => console.error('Visits:', e.message))
    return { told: gone.length }
  })
  app.post('/api/leads/:id/invite', on(WORK), async r => {
    const l = await mine(r); await mayContact(r, l, 'send a booking link')
    if (!await one(sys, 'select 1 from slots where team_id=$1 and cancelled_at is null and starts_at > now()', [l.team_id])) bad('No times are open. Your team lead can open some in Visits.', 409)
    const s = await sendLink(l.id, `Choose a time to visit us or talk to us: ${PUBLIC_URL}/book#${await newLink(sys, l.id)}`)
    await asSystem(q => addEvent(q, { lead: l.id, channel: s.channel, direction: 'out', title: 'Sent the booking link', providerId: s.providerId, simulated: s.simulated, actor: r.user.id })); await audit(r.user, 'Sent a booking link', 'Sent', l.ref); changed(); return { ok: true }
  })
  // Anyone on the team can greet a visitor, but sees only a first name and who to call.
  app.post('/api/bookings/checkin', on(WORK), async r => {
    const c = String((r.body as any)?.code ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '')
    const b = c.length === 8 && await one(sys, `select b.id,b.status,b.lead_id,s.kind,s.starts_at,l.ref,l.name,u.name as counsellor from bookings b join slots s on s.id=b.slot_id join leads l on l.id=b.lead_id left join users u on u.id=l.owner_id where b.code=$1 and s.team_id=$2 and l.erased_at is null`, [c, r.user.team_id]) || bad('No booking has this code.', 404)
    if (b.status === 'cancelled') bad('This booking was cancelled.', 409)
    if (Math.floor((+b.starts_at + 5.5 * 3600e3) / 86400e3) !== Math.floor((Date.now() + 5.5 * 3600e3) / 86400e3)) bad(`This booking is for ${words(b.starts_at)}.`, 409)
    const now = await one(sys, `update bookings set status='came', came_at=now() where id=$1 and status='booked' returning id`, [b.id])
    if (now) { await asSystem(async q => { await addEvent(q, { lead: b.lead_id, channel: 'walkin', direction: 'in', title: `Arrived for the ${b.kind.toLowerCase()}`, actor: r.user.id }); await q.query(`update leads set last_contact='Reception', last_contact_at=now() where id=$1`, [b.lead_id]) }); await audit(r.user, 'Checked in a visitor', 'Saved', b.ref); changed() }
    return { first: b.name.split(' ')[0], kind: b.kind, at: b.starts_at, counsellor: b.counsellor, again: !now }
  })
}

export async function publicVisits(app: FastifyInstance) {
  const open = (l: any) => { if (l.under18 && !l.parent_consent_at) bad('You are under 18, so a parent must agree first. Please visit our reception together.', 409); return l }
  app.post('/p/book', async r => {
    limit(r, 'mine', 60); const l = open(await byKey((r.body as any)?.key))
    const mine = await all(sys, `select b.id,b.code,s.kind,s.starts_at,s.minutes,s.place from bookings b join slots s on s.id=b.slot_id where b.lead_id=$1 and b.status='booked' and s.starts_at > now()-interval '2 hours' order by s.starts_at`, [l.id])
    return { first: l.name.split(' ')[0], mine: await Promise.all(mine.map(async b => ({ ...b, qr: b.kind === 'Campus visit' ? await QRCode.toDataURL(b.code, { margin: 1, width: 200 }) : null }))),
      slots: await all(sys, `select s.id,s.kind,s.starts_at,s.minutes,s.place,s.places-(select count(*)::int from bookings b where b.slot_id=s.id and b.status<>'cancelled') as left from slots s where s.team_id=$1 and s.cancelled_at is null and s.starts_at > now()+interval '30 minutes' and s.starts_at < now()+interval '60 days' and s.places > (select count(*) from bookings b where b.slot_id=s.id and b.status<>'cancelled') order by s.starts_at limit 120`, [l.team_id]) }
  })
  app.post('/p/book/act', async r => {
    limit(r, 'book', 20); const b = r.body as any, l = open(await byKey(b?.key))
    if (b.action === 'cancel') {
      const x = await asSystem(async q => { const x = await one(q, `update bookings b set status='cancelled' from slots s where b.id=$1 and b.lead_id=$2 and b.status='booked' and s.id=b.slot_id returning b.followup_id,s.kind`, [num(b.id), l.id]) ?? bad('That booking is already closed.', 409); if (x.followup_id) await q.query('update followups set done_at=now() where id=$1 and done_at is null', [x.followup_id]); await addEvent(q, { lead: l.id, channel: 'website', direction: 'in', title: `Cancelled their ${x.kind.toLowerCase()}` }); return x })
      await audit({ name: 'Student', device: 'Private link' }, `Cancelled a ${x.kind.toLowerCase()}`, 'Saved', l.ref); changed(); return { ok: true }
    }
    // No open time suits them, so they say when to call. Asking again moves the call instead of adding one.
    if (b.action === 'ask') {
      if (!Object.hasOwn(SLOTS, String(b.slot))) bad('Choose morning, afternoon or evening.')
      const at = slotTime(b.slot as Slot), what = 'Counselling call, asked by the student'
      await asSystem(async q => {
        await q.query('update followups set done_at=now() where lead_id=$1 and what=$2 and done_at is null', [l.id, what]); await q.query('insert into followups (lead_id,due_at,what) values ($1,$2,$3)', [l.id, at, what])
        await addEvent(q, { lead: l.id, channel: 'website', direction: 'in', title: 'Asked for a counselling call', body: words(at) }); await q.query('update leads set inquiry_at=now() where id=$1', [l.id])
      })
      await audit({ name: 'Student', device: 'Private link' }, 'Asked for a counselling call', 'Saved', l.ref); changed(); return { ok: true, at }
    }
    const s = await asSystem(async q => {
      const s = await one(q, `select * from slots where id=$1 and team_id=$2 and cancelled_at is null and starts_at > now() for update`, [num(b.id), l.team_id]) ?? bad('That time is no longer open. Choose another.', 409)
      if ((await one(q, `select count(*)::int n from bookings where slot_id=$1 and status<>'cancelled'`, [s.id])).n >= s.places) bad('Someone has just taken the last place. Choose another time.', 409)
      if (await one(q, `select 1 from bookings b join slots x on x.id=b.slot_id where b.lead_id=$1 and b.status='booked' and x.starts_at > now() and x.kind=$2`, [l.id, s.kind])) bad(`You already have a ${s.kind.toLowerCase()} booked. Cancel it first.`, 409)
      const f = (await one(q, 'insert into followups (lead_id,due_at,what) values ($1,$2,$3) returning id', [l.id, s.starts_at, `${s.kind}, booked by the student`])).id
      await q.query(`insert into bookings (slot_id,lead_id,code,followup_id) values ($1,$2,$3,$4) on conflict (slot_id,lead_id) do update set status='booked', code=excluded.code, followup_id=excluded.followup_id, reminded_at=null, created_at=now()`, [s.id, l.id, code(), f])
      await addEvent(q, { lead: l.id, channel: 'website', direction: 'in', title: `Booked a ${s.kind.toLowerCase()}`, body: words(s.starts_at) }); await q.query('update leads set inquiry_at=now() where id=$1', [l.id]); return s
    })
    await audit({ name: 'Student', device: 'Private link' }, `Booked a ${s.kind.toLowerCase()}`, 'Saved', l.ref); changed()
    void tell(l.id, 'Booking confirmed', `Your ${s.kind.toLowerCase()} is booked for ${words(s.starts_at)}.${s.place ? ` Come to ${s.place}.` : ''} See or change it: ${PUBLIC_URL}/book#${b.key}`).then(() => changed(), e => console.error('Visits:', e.message))
    return { ok: true }
  })
}
/** One reminder, up to a day before. Someone who booked in the last three hours does not need it. */
export async function remindVisits() {
  for (const b of await all(sys, `update bookings b set reminded_at=now() from slots s where s.id=b.slot_id and b.status='booked' and b.reminded_at is null and s.cancelled_at is null and s.starts_at between now()+interval '1 hour' and now()+interval '24 hours' and b.created_at < now()-interval '3 hours' returning b.lead_id,s.kind,s.starts_at,s.place`))
    await tell(b.lead_id, 'Reminder sent', `A reminder: your ${b.kind.toLowerCase()} is on ${words(b.starts_at)}.${b.place ? ` Come to ${b.place}.` : ''} Change it here: ${PUBLIC_URL}/book#${await newLink(sys, b.lead_id)}`)
}
/** Deletion frees the places at once. */
export const forgetVisits = (lead: number) => sys.query(`update bookings set status='cancelled' where lead_id=$1 and status='booked'`, [lead])
