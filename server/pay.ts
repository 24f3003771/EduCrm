// Fees through Razorpay payment links, which take UPI, cards and net banking. EduCRM never sees card or bank details.
// The student's name, phone and email are not sent to Razorpay by us. Only the amount and our own reference are.
import { createHmac, randomUUID } from 'node:crypto'
import type { FastifyInstance } from 'fastify'
import { all, asSystem, asUser, audit, one, sys } from './db.ts'
import { DEMO, PUBLIC_URL, env } from './config.ts'
import { changed } from './bus.ts'
import { addEvent, newLink, sendLink } from './gateway.ts'
import { moveStage } from './admission.ts'
import { ownOnly } from './universities.ts'
import { plan } from './admitrules.ts'
import { contact } from './rules.ts'
import { redact } from './redact.ts'
import { bad, mayContact, mine, num, on, SEE, str, WORK } from './staff.ts'
import { byKey, limit } from './public.ts'
import { safeEqual } from './vault.ts'
import { settings } from './settings.ts'
import QRCode from 'qrcode'

export const live = !!(env.RAZORPAY_KEY_ID && env.RAZORPAY_KEY_SECRET)
export let health = live ? 'Connecting' : ''
const base = env.RAZORPAY_API || 'https://api.razorpay.com/v1', money = (n: number) => `₹${n.toLocaleString('en-IN')}`, today = () => new Date(Date.now() + 5.5 * 3600e3).toISOString().slice(0, 10)
export const PURPOSE = ['Application fee', 'First payment', 'Instalment', 'Other fee'], TUITION = ['First payment', 'Instalment']
async function ask(path: string, body?: unknown): Promise<any> {
  const r = await fetch(base + path, { method: body ? 'POST' : 'GET', signal: AbortSignal.timeout(10e3), headers: { authorization: 'Basic ' + Buffer.from(`${env.RAZORPAY_KEY_ID}:${env.RAZORPAY_KEY_SECRET}`).toString('base64'), ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined })
    .catch(() => { throw Object.assign(new Error('The payment service could not be reached. Nothing was charged. Try again.'), { statusCode: 502 }) })
  const x: any = await r.json().catch(() => null)
  if (!r.ok) throw Object.assign(new Error(r.status === 401 ? 'The payment service sign-in failed. Ask the office admin to check the key.' : 'The payment service did not accept this. Try again, or pay at our office.'), { statusCode: 502 })
  return x
}
export async function check() { if (live) await ask('/payment_links?count=1').then(() => { health = env.RAZORPAY_KEY_ID!.startsWith('rzp_test_') ? 'Connected in test mode. No real money moves' : 'Connected' }, e => { health = e.message }) }
export const signed = (raw: string, given: unknown) => !!env.RAZORPAY_WEBHOOK_SECRET && typeof given === 'string' && safeEqual(given, createHmac('sha256', env.RAZORPAY_WEBHOOK_SECRET).update(raw).digest('hex'))

/** Marks a payment as paid once. Repeated news from the provider changes nothing. */
async function settle(id: number, how: string, o: { late?: boolean; actor?: number } = {}) {
  const done = await asSystem(async q => {
    const p = await one(q, `update payments set status='paid', paid_at=now(), method=$2 where id=$1 and (status='due' or ($3 and status='cancelled')) returning *`, [id, how, o.late === true]); if (!p) return null
    const l = await one(q, 'select * from leads where id=$1', [p.lead_id]); if (!l) return null
    await addEvent(q, { lead: l.id, channel: o.actor ? 'walkin' : 'website', direction: 'in', title: `Paid ${money(p.amount)}, ${p.purpose.toLowerCase()}`, body: `${how}. Receipt ${receiptNo(p)}.`, simulated: p.simulated, actor: o.actor })
    // The first payment confirms the seat the offer was holding.
    let enrolled = false; if (p.purpose === 'First payment' && l.stage === 'Offer') { await moveStage(q, l.id, 'Enrolled'); await addEvent(q, { lead: l.id, channel: 'system', direction: 'none', title: 'Moved to Enrolled', body: 'The first payment arrived.' }); enrolled = true }
    return { p, l, enrolled }
  })
  if (!done) return false
  await audit({ name: 'System', device: 'Payments' }, `Recorded a payment of ${money(done.p.amount)}`, 'Saved', done.l.ref); changed()
  if (contact(done.l).allowed) void sendLink(done.l.id, `We received ${money(done.p.amount)} for your ${done.p.purpose.toLowerCase()}. Receipt ${receiptNo(done.p)}.${done.enrolled ? ' You are enrolled. Welcome!' : ''}`)
    .then(s => asSystem(q => addEvent(q, { lead: done.l.id, channel: s.channel, direction: 'out', title: 'Receipt sent', providerId: s.providerId, simulated: s.simulated }))).then(() => changed(), e => console.error('Receipt:', e.message))
  return true
}
export const receiptNo = (p: { id: number }) => `EC-${String(p.id).padStart(5, '0')}`

/** Asks Razorpay itself. A webhook is only a hint to look, so a forged or replayed one can never mark anything as paid. */
async function refresh(p: any) {
  await sys.query('update payments set checked_at=now() where id=$1', [p.id])
  const x = await ask(`/payment_links/${encodeURIComponent(p.provider_id)}`)
  if (x?.status === 'paid' && x.amount === p.amount * 100 && x.amount_paid >= x.amount && x.currency === 'INR') return void await settle(p.id, 'Paid online', { late: true })
  if (x?.status === 'expired' || x?.status === 'cancelled') await sys.query(`update payments set provider_id=null, url=null where id=$1 and status='due' and provider_id=$2`, [p.id, p.provider_id])
}
export async function news(raw: string) {
  const id = JSON.parse(raw)?.payload?.payment_link?.entity?.id, p = typeof id === 'string' && await one(sys, `select * from payments where provider_id=$1 and status<>'paid'`, [id]); if (p) await refresh(p)
}
export async function followPayments() {
  if (!live) return
  for (const p of await all(sys, `select * from payments where provider_id is not null and status<>'paid' and created_at > now()-interval '180 days' and coalesce(checked_at,'epoch') < now()-interval '50 seconds' order by (opened_at > now()-interval '1 hour') desc nulls last, checked_at nulls first limit 20`)) await refresh(p).catch(e => console.error('Payments:', e.message))
}
async function cancel(p: any) {
  if (p.provider_id) { await refresh(p); if ((await one(sys, 'select status from payments where id=$1', [p.id])).status === 'paid') bad('The student has just paid this.', 409); const now = await one(sys, 'select provider_id from payments where id=$1', [p.id]); if (now.provider_id) await ask(`/payment_links/${encodeURIComponent(now.provider_id)}/cancel`, {}) }
  return !!await one(sys, `update payments set status='cancelled' where id=$1 and status='due' returning id`, [p.id])
}
/** When a student asks for deletion, nothing stays open to pay. */
export async function forgetPayments(lead: number) { for (const p of await all(sys, `select * from payments where lead_id=$1 and status='due'`, [lead])) await cancel(p).catch(e => console.error('Payments:', e.message)) }

const VIEW = `p.id,p.purpose,p.amount,p.status,to_char(p.due_on,'YYYY-MM-DD') as due,p.paid_at,p.method,p.simulated,p.claim`
export async function staffPayments(app: FastifyInstance) {
  app.get('/api/leads/:id/payments', on(WORK), async r => { const l = await mine(r)
    return { course: await one(sys, 'select total_fee,first_payment from courses where name=$1', [l.course]) ?? null, purposes: PURPOSE, list: await asUser(r.user, q => all(q, `select ${VIEW} from payments p where p.lead_id=$1 order by p.due_on,p.id`, [l.id])) } })
  app.post('/api/leads/:id/payments', on(WORK), async r => { await ownOnly()
    const l = await mine(r), b = r.body as any, purpose = PURPOSE.includes(b?.purpose) ? b.purpose as string : bad('Choose what it is for.'), due = String(b?.due ?? '')
    if (!/^\d{4}-\d\d-\d\d$/.test(due) || Number.isNaN(+new Date(due)) || due < today() || +new Date(due) > Date.now() + 400 * 86400e3) bad('Choose a due date from today up to a year ahead.')
    const course = await one(sys, 'select total_fee from courses where name=$1', [l.course]) ?? bad('This course is not on the course sheet.', 409), _ = course.total_fee ?? bad('Ask the manager to add the fee of this course first.', 409), parts = purpose === 'Instalment' ? Number(b.parts ?? 1) : 1
    if (!Number.isInteger(parts) || parts < 1 || parts > 12) bad('Choose 1 to 12 instalments.')
    const amount = Number(b.amount); if (!Number.isInteger(amount) || amount < 1 || amount > 1e7) bad('Enter the amount in whole rupees.')
    await mayContact(r, l, 'ask for a payment')
    const room = async (q: any) => course.total_fee - (await one(q, `select coalesce(sum(amount),0)::int n from payments where lead_id=$1 and status<>'cancelled' and purpose = any($2)`, [l.id, TUITION])).n
    if (TUITION.includes(purpose)) { const n = await room(sys); if (amount > n) bad(n > 0 ? `Only ${money(n)} of the course fee is left to ask for.` : 'The full course fee has already been asked for.', 409) }
    const list = plan(amount, parts, due); if (list.some(x => x.amount < 1)) bad('The amount is too small to split.')
    const sample = (await one(sys, 'select is_sample from leads where id=$1', [l.id])).is_sample || (DEMO && !live && !(await settings()).upi)
    const s = await sendLink(l.id, `${purpose === 'Instalment' && parts > 1 ? `Your fee plan has ${parts} instalments. The first is ${money(list[0]!.amount)}` : `Your ${purpose.toLowerCase()} is ${money(amount)}`}, due on ${day(list[0]!.due)}. See and pay here: ${PUBLIC_URL}/pay#${await newLink(sys, l.id)}`)
    await asSystem(async q => {
      await one(q, 'select id from leads where id=$1 for update', [l.id]); if (TUITION.includes(purpose) && amount > await room(q)) bad('Someone else has just asked for this fee.', 409)
      for (const x of list) await q.query('insert into payments (lead_id,purpose,amount,due_on,created_by,simulated) values ($1,$2,$3,$4,$5,$6)', [l.id, purpose, x.amount, x.due, r.user.id, sample])
      await addEvent(q, { lead: l.id, channel: s.channel, direction: 'out', title: 'Asked for a payment', body: `${purpose}: ${money(amount)}${parts > 1 ? ` in ${parts} monthly parts` : ''}.`, providerId: s.providerId, simulated: s.simulated, actor: r.user.id })
    })
    await audit(r.user, `Asked for a payment of ${money(amount)}`, 'Sent', l.ref); changed(); return { ok: true }
  })
  app.post('/api/payments/:id', on(WORK), async r => {
    const b = r.body as any, p = await asUser(r.user, q => one(q, 'select id,lead_id from payments where id=$1', [num((r.params as any).id)])) ?? bad('That payment was not found.', 404), l = await mine(r, p.lead_id), full = await one(sys, 'select * from payments where id=$1', [p.id])
    if (full.status !== 'due') bad('That payment is already closed.', 409)
    if (b?.action === 'cancel') { if (full.claim) bad('The student says they paid this by UPI. A team lead must check it first.', 409); if (!await cancel(full)) bad('That payment is already closed.', 409); await audit(r.user, `Cancelled a payment request of ${money(full.amount)}`, 'Done', l.ref) }
    else if (b?.action === 'office') {
      // Cash at the desk is recorded by a team lead, never by the counsellor who asked for it.
      if (r.user.role !== 'teamlead') bad('Only a team lead can record money taken at the office.', 403)
      const byUpi = !!full.claim && b.note === full.claim, slip = byUpi ? '' : redact(str(b.note, 60, 'Office receipt number')).text; if (full.provider_id) await cancel(full)
      if (!await settle(full.id, byUpi ? 'By UPI, checked by the office' : `At the office, slip ${slip}`, { actor: r.user.id, late: true })) bad('That payment is already closed.', 409)
      await audit(r.user, `Recorded ${money(full.amount)} ${byUpi ? 'received by UPI' : 'taken at the office'}`, 'Saved', l.ref)
    } else if (b?.action === 'notfound') {
      if (r.user.role !== 'teamlead') bad('Only a team lead can check UPI payments.', 403); if (!full.claim) bad('The student has not said they paid.', 409)
      await asSystem(async q => { await q.query('update payments set claim=null where id=$1', [full.id]); await addEvent(q, { lead: l.id, channel: 'webchat', direction: 'out', title: 'Payment not found', body: `We could not find your UPI payment of ${money(full.amount)}. Check the reference number and send it again, or visit our office.`, actor: r.user.id }) }); await audit(r.user, 'Could not find a UPI payment', 'Done', l.ref)
    } else bad('Choose what to do.')
    changed(); return { ok: true }
  })
  app.get('/api/payments', on(SEE), r => asUser(r.user, async q => ({ live, upi: !!(await settings()).upi,
    sum: await one(q, `select coalesce(sum(p.amount) filter (where p.status='paid'),0)::float paid, coalesce(sum(p.amount) filter (where p.status='due'),0)::float due, coalesce(sum(p.amount) filter (where p.status='due' and p.due_on < (now() at time zone 'Asia/Kolkata')::date),0)::float late from payments p join leads l on l.id=p.lead_id`),
    list: await all(q, `select ${VIEW},l.id as lead,l.name,l.course from payments p join leads l on l.id=p.lead_id where p.status<>'cancelled' order by (p.status='paid'), case when p.status='due' then p.due_on end, p.paid_at desc limit 100`) })))
}
const day = (d: string) => new Date(d).toLocaleDateString('en-IN', { timeZone: 'UTC', day: 'numeric', month: 'long' })

const opening = new Map<number, Promise<string>>()
export async function publicPayments(app: FastifyInstance) {
  const own = async (r: any) => { const b = r.body as any, l = await byKey(b?.key); return { l, p: await one(sys, 'select * from payments where id=$1 and lead_id=$2', [num(b?.id), l.id]) ?? bad('That payment was not found.', 404) } }
  app.post('/p/pay', async r => {
    limit(r, 'mine', 60); const l = await byKey((r.body as any)?.key)
    // They may have just come back from the payment page.
    if (live) await Promise.all((await all(sys, `select * from payments where lead_id=$1 and status='due' and provider_id is not null and coalesce(checked_at,'epoch') < now()-interval '4 seconds' limit 4`, [l.id])).map(p => refresh(p).catch(() => {})))
    return { first: l.name.split(' ')[0], course: l.course, online: live || !!(await settings()).upi, list: (await all(sys, `select ${VIEW} from payments p where p.lead_id=$1 and p.status<>'cancelled' order by (p.status='paid'), p.due_on, p.id`, [l.id])).map(p => ({ ...p, receipt: p.status === 'paid' ? receiptNo(p) : null })) }
  })
  app.post('/p/pay/open', async r => {
    limit(r, 'pay', 20); const { p } = await own(r); if (p.status !== 'due') bad('This is already paid or cancelled.', 409)
    if (p.simulated) return DEMO ? { demo: true } : bad('This is a sample payment.', 409)
    if (!live) { const s = await settings(); if (!s.upi) bad('Online payment is not open yet. Please pay at our office.', 503)
      const link = `upi://pay?pa=${encodeURIComponent(s.upi)}&pn=${encodeURIComponent(s.payee)}&am=${p.amount}.00&cu=INR&tn=${receiptNo(p)}`; await sys.query('update payments set opened_at=now() where id=$1', [p.id])
      return { upi: { id: s.upi, name: s.payee, link, qr: await QRCode.toDataURL(link, { margin: 1, width: 240 }) } } }
    if (!opening.has(p.id)) opening.set(p.id, (async () => {
      if (p.url) return p.url as string
      const x = await ask('/payment_links', { amount: p.amount * 100, currency: 'INR', description: `${p.purpose}, ${receiptNo(p)}`, reference_id: `${receiptNo(p)}-${randomUUID().slice(0, 8)}`, reminder_enable: false })
      if (typeof x?.short_url !== 'string' || !x.short_url.startsWith('https://')) bad('The payment service did not answer properly. Try again.', 502)
      await sys.query('update payments set provider_id=$2, url=$3 where id=$1', [p.id, x.id, x.short_url]); return x.short_url as string
    })().finally(() => opening.delete(p.id)))
    const url = await opening.get(p.id)!; await sys.query('update payments set opened_at=now() where id=$1', [p.id]); return { url }
  })
  // UPI straight to the college. The student gives the reference, and a team lead checks the bank before it counts.
  app.post('/p/pay/claim', async r => {
    limit(r, 'pay', 20); const { l, p } = await own(r), ref = String((r.body as any)?.ref ?? '').replace(/\s/g, ''); if (!/^\d{12}$/.test(ref)) bad('Enter the 12-digit UPI reference number from your payment app.')
    if (p.simulated || live || !(await settings()).upi) bad('This payment cannot be paid by UPI here.', 409)
    await asSystem(async q => { await q.query('select pg_advisory_xact_lock(7003)'); if (await one(q, 'select 1 from payments where claim=$1 and id<>$2', [ref, p.id])) bad('This reference number was already used for another payment.', 409)
      if (!await one(q, `update payments set claim=$2 where id=$1 and status='due' returning id`, [p.id, ref])) bad('This is already paid or cancelled.', 409)
      await addEvent(q, { lead: l.id, channel: 'website', direction: 'in', title: `Says they paid ${money(p.amount)} by UPI`, body: 'A team lead must check the bank, then record it.' }) })
    await audit({ name: 'Student', device: 'Private link' }, 'Sent a UPI reference', 'Saved', l.ref); changed(); return { ok: true }
  })
  if (DEMO) app.post('/p/demo/pay', async r => { limit(r, 'pay', 20); const { p } = await own(r); if (!p.simulated) bad('This is a real payment.', 409); if (!await settle(p.id, 'Paid online (simulated)')) bad('This is already paid or cancelled.', 409); return { ok: true } })
}
