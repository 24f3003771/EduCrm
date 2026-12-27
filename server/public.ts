// Student and provider routes, on their own listener. Nothing here returns another person's data,
// and nothing here can reach the staff routes.
import { randomUUID } from 'node:crypto'
import type { FastifyInstance, FastifyRequest } from 'fastify'
import nodemailer from 'nodemailer'
import { all, asSystem, audit, one, sys } from './db.ts'
import { DEMO, RULES, env } from './config.ts'
import { changed } from './bus.ts'
import { Refused } from './gate.ts'
import { addEvent, inquiry, NOTICE_VERSION, optOut, receipt, receive, SLOTS, WORDING, wordsFor, wrote } from './gateway.ts'
import { canSend, demoOutbox, fakePayload, noteWhatsApp, parseReceipts, parseTelecom, parseWhatsApp, signature, signed, whatsapp } from './providers.ts'
import { maskPhone, normalEmail, normalPhone, redact } from './redact.ts'
import * as ai from './ai.ts'
import { chatAnswer, saveAnswer } from './aiwork.ts'
import { answer, answerUni } from './assistant.ts'
import { publicAdmission } from './admission.ts'
import * as ads from './ads.ts'
import { publicAds } from './ads.ts'
import { agentOf, publicAgents } from './agents.ts'
import * as pay from './pay.ts'
import { privacyPage } from './privacy.ts'
import { publicPayments } from './pay.ts'
import { forgetVisits, publicVisits } from './visits.ts'
import { publicDocuments } from './documents.ts'
import { COURSES } from './unisetup.ts'
import { UNSURE } from './settings.ts'
import { programmes, publicUniversities, sharedWith, unshare } from './universities.ts'
import * as twilio from './twilio.ts'
import { settings } from './settings.ts'
import { putContact, safeEqual, sha, token } from './vault.ts'
import { drain, iceServers, push, roomByKey } from './video.ts'

const bad = (m: string, code = 400): never => { throw new Refused(code, 'input', m) }
const text = (v: unknown, max: number, what: string) => (typeof v === 'string' && v.trim() && v.length <= max ? v.trim() : bad(`${what} is missing or too long.`)) as string
const hits = new Map<string, number>()
setInterval(() => hits.clear(), 60e3).unref()
export const limit = (r: FastifyRequest, bucket: string, max: number) => { const k = `${bucket}|${r.headers['x-client-ip']}`, n = (hits.get(k) ?? 0) + 1; hits.set(k, n); if (n > max) bad('Too many requests. Please wait a minute.', 429) }

type ChatRoom = { lead: number; until: number; course: string; since: Date; n: number }
const chats = new Map<string, ChatRoom>()
export const byKey = async (key: unknown) => (typeof key === 'string' && key.length > 20 && await one(sys, `select * from leads where erased_at is null and (link_hash=$1 or id=(select coalesce(x.merged_into, x.id) from links k join leads x on x.id=k.lead_id where k.hash=$1 and k.at > now()-interval '90 days'))`, [sha(key)])) || bad('This link has ended. Ask us for a new one.', 404)
/** Who on the staff handed this link over, if anyone. */
export const linkGiver = async (key: string) => (await one(sys, 'select u.name from links k join users u on u.id=k.given_by where k.hash=$1', [sha(key)]))?.name as string | undefined

export async function publicRoutes(app: FastifyInstance) {
  await publicDocuments(app); await publicAdmission(app); await publicPayments(app); await publicVisits(app); await publicAgents(app); await publicAds(app); await publicUniversities(app)
  app.get('/privacy', async (_r, reply) => reply.type('text/html; charset=utf-8').send(await privacyPage()))
  app.get('/p/start', async () => ({ uni: (await settings()).fees !== 'own', demo: DEMO, college: (await settings()).college, sends: canSend.whatsapp || canSend.email, whatsapp: whatsapp.number, courses: (await all(sys, 'select name from courses where open order by array_position($1::text[],name), total_fee desc nulls last, name', [COURSES.map(c => c[0])])).map(c => c.name), wording: wordsFor((await settings()).college), hindi: wordsFor((await settings()).college, 'hi'), ai: (await ai.features()).chat }))
  app.post('/p/inquiry', async r => {
    limit(r, 'inquiry', 30)
    const b = r.body as any, phone = normalPhone(String(b?.phone ?? '')), email = b?.email ? normalEmail(String(b.email)) : ''
    if (!phone) bad('Enter a 10-digit Indian mobile number.')
    if (b.email && !email) bad('Check the email address.')
    if (b.agree !== true) bad('Please tick the box so we may contact you.')
    if (typeof b.adult !== 'boolean') bad('Tell us whether you are 18 or older.')
    const course = text(b.course, 60, 'Course')
    if (!(course === UNSURE && (await settings()).fees !== 'own') && !await one(sys, 'select 1 from courses where name=$1 and open', [course])) bad('Choose a course.')
    const channel = ['website', 'webchat', 'walkin'].includes(b.channel) ? b.channel : 'website', uni = b.university ? (await programmes(course)).find(p => p.uni === Number(b.university)) ?? bad('That university does not offer this course on our list.') : null
    const compared = Array.isArray(b.compared) && uni ? (await programmes(course)).filter(p => p.uni !== uni.uni && b.compared.includes(p.uni)).slice(0, 2).map(p => p.name) : []
    const x = await inquiry({ compared, university: uni ? { id: uni.uni, name: uni.name } : undefined, lang: b.lang === 'hi' ? 'hi' : 'en', name: text(b.name, 80, 'Your name'), phone, email: email || undefined, course, city: typeof b.city === 'string' ? b.city.slice(0, 60) : undefined,
      languages: Array.isArray(b.languages) ? b.languages.filter((l: unknown) => ['English', 'Hindi', 'Marathi', 'Urdu', 'Malayalam', 'Tamil', 'Bengali'].includes(l as string)).slice(0, 4) : [],
      under18: !b.adult, ongoing: b.ongoing === true, channel, slot: Object.hasOwn(SLOTS, String(b.slot)) ? b.slot : undefined, text: typeof b.text === 'string' ? b.text.slice(0, 1000) : undefined, agent: await agentOf(b.ref), proof: `${channel} form, box ticked, notice ${NOTICE_VERSION}` })
    // Whether we already knew this person is never revealed, and an existing record's link is not given to whoever typed the number.
    if (channel !== 'webchat') return { ok: true }
    const chat = token(); if (chats.size > 5000) chats.clear(); chats.set(sha(chat), { lead: x.id, until: Date.now() + 3600e3, course, since: new Date(), n: 0 })
    return { ok: true, chat, since: new Date().toISOString() }
  })
  const chatOf = (k: unknown) => { const c = typeof k === 'string' ? chats.get(sha(k)) : null; return (c && c.until > Date.now() ? c : bad('This chat has ended.', 404)) as ChatRoom }
  app.post('/p/chat', async r => { limit(r, 'chat', 60); const b = r.body as any, c = chatOf(b?.chat), t = text(b.text, 1000, 'Message')
    const red = redact(t), reply = (await settings()).fees === 'own' ? answer(t, await all(sys, 'select * from courses where open and total_fee is not null'), c.course) : answerUni(t, await programmes(), await all(sys, 'select name,length,eligibility from courses where open'), c.course), smart = (await ai.features()).chat && c.n < 25, turn = ++c.n
    await asSystem(async q => { const l = await one(q, 'select name from leads where id=$1', [c.lead]); await wrote(q, c.lead, `Web chat from ${l.name.split(' ')[0]}`, t)
      // An answer from the sheet is shown to the counsellor too. The question stays in their queue, so a person always follows up.
      if (reply && !smart) await addEvent(q, { lead: c.lead, channel: 'webchat', direction: 'out', title: 'Assistant replied from the course sheet', body: reply }) })
    if (red.hidden) await audit({ name: 'System', device: 'Gateway' }, 'Hid a contact detail in a Web chat message', 'Hidden', (await one(sys, 'select ref from leads where id=$1', [c.lead])).ref)
    changed()
    // The visitor sees their message at once. The answer follows, unless a counsellor is already in the chat.
    if (smart) void (async () => {
      const person = () => one(sys, `select 1 from events where lead_id=$1 and channel='webchat' and direction='out' and actor is not null and at > now()-interval '10 minutes'`, [c.lead])
      if (await person()) return
      const a = await chatAnswer(c.lead, c.course, c.since).catch(e => { console.error('Chat assistant:', e.message); return null })
      if (turn !== c.n || await person()) return
      if (a) await saveAnswer(c.lead, a.handed ? 'AI assistant asked for a counsellor' : 'AI assistant replied', a.text)
      else if (reply) await saveAnswer(c.lead, 'Assistant replied from the course sheet', reply)
      else return
      changed()
    })().catch(e => console.error('Chat assistant:', e.message))
    return { ok: true } })
  app.post('/p/chat/read', async r => { limit(r, 'poll', 600); const b = r.body as any, c = chatOf(b?.chat), since = new Date(b.since); if (Number.isNaN(+since)) bad('This chat has ended.')
    return all(sys, `select id,direction,body,at,title like 'AI assistant%' as ai from events where lead_id=$1 and channel='webchat' and at > $2 and title not like 'Web chat started' order by id limit 100`, [c.lead, since]) })

  // The student's own private link
  app.post('/p/my-data', async r => { limit(r, 'mine', 60); const l = await byKey((r.body as any)?.key)
    return { name: l.name, phone: l.phone_mask, email: l.email_mask, course: l.course, city: l.city, stopped: !!l.opted_out_at, ongoing: !!l.ongoing_consent_at, shared: await sharedWith(l) } })
  app.post('/p/my-data/act', async r => {
    limit(r, 'mine', 60)
    const b = r.body as any, l = await byKey(b?.key), given = await linkGiver(b.key)
    // A link handed over by staff is marked, so nobody can quietly make a student's choices for them.
    const from = given ? `Student’s page, link given by ${given}` : 'Student’s private link', who = { name: 'Student', device: given ? `Link given by ${given}` : 'Private link' }
    const consent = (kind: string, granted: boolean, wording: string) => sys.query('insert into consents (lead_id,kind,granted,version,wording,proof) values ($1,$2,$3,$4,$5,$6)', [l.id, kind, granted, NOTICE_VERSION, wording, from])
    if (b.action === 'stop') { await asSystem(q => optOut(q, l.id, from)); await audit(who, 'Stopped all contact', 'Saved', l.ref) }
    else if (b.action === 'ongoing') { const yes = b.on === true; await consent('ongoing', yes, WORDING.ongoing); await sys.query(`update leads set ongoing_consent_at=${yes ? 'now()' : 'null'}, opted_out_at=${yes ? 'null' : 'opted_out_at'} where id=$1`, [l.id]); await audit(who, yes ? 'Gave ongoing consent' : 'Withdrew ongoing consent', 'Saved', l.ref) }
    else if (b.action === 'unshare') { await unshare(l, from); await audit(who, 'Stopped sharing with a university', 'Saved', l.ref) }
    else if (b.action === 'correct') {
      const v = text(b.value, 80, 'New value')
      if (b.field === 'phone') { if (!normalPhone(v)) bad('Enter a 10-digit Indian mobile number.'); await asSystem(async q => { await putContact(q, l.id, 'phone', v); await q.query('update leads set phone_mask=$2 where id=$1', [l.id, maskPhone(v)]) }) }
      else if (b.field === 'name' || b.field === 'city') await sys.query(`update leads set ${b.field}=$2 where id=$1`, [l.id, redact(v).text])
      else bad('Choose what to correct.')
      await sys.query('insert into rights_requests (lead_id,kind,detail,done_at) values ($1,$2,$3,now())', [l.id, 'Correction', `Changed ${b.field}`]); await audit(who, `Corrected their ${b.field}`, 'Saved', l.ref)
    } else if (b.action === 'delete') {
      // Hidden from every staff screen at once, then deleted when the legal minimum ends.
      await sys.query(`update leads set erased_at=now(), opted_out_at=coalesce(opted_out_at,now()), delete_after=now()+make_interval(days=>$2) where id=$1`, [l.id, RULES.eraseAfterDays])
      await sys.query('delete from documents where lead_id=$1', [l.id]); await sys.query('delete from applications where lead_id=$1', [l.id]); await sys.query('delete from portal where lead_id=$1', [l.id]); await forgetVisits(l.id); await pay.forgetPayments(l.id)
      await sys.query(`insert into rights_requests (lead_id,kind,detail) values ($1,'Deletion','Hidden from staff now. Deleted after the one-year minimum.')`, [l.id]); await audit(who, 'Asked for deletion. Record hidden', 'Saved', l.ref)
    } else bad('Choose what to do.')
    changed(); return { ok: true }
  })
  app.post('/p/parent', async r => { limit(r, 'mine', 60); const b = r.body as any, l = await byKey(b?.key)
    if (!l.under18) bad('This link has ended.', 404)
    // This records what the parent says. The lock opens only after a person has seen their ID.
    if (b.action === 'agree') {
      const name = redact(text(b.name, 80, 'Your name')).text, as = ['mother', 'father', 'guardian'].includes(b.as) ? b.as : bad('Choose how you are related.'); if (b.sure !== true) bad('Please tick the box to agree.'); if (l.parent_consent_at) return { done: true }
      const note = `${name}, ${as}, agreed on the student’s page.`
      await asSystem(async q => { await q.query('update leads set parent_note=$2 where id=$1', [l.id, note]); await addEvent(q, { lead: l.id, channel: 'website', direction: 'in', title: 'A parent agreed. ID not checked yet', body: note }) })
      await audit({ name: 'Parent', device: 'Private link' }, 'Agreed on the page. ID not checked yet', 'Saved', l.ref); changed(); return { first: l.name.split(' ')[0], asked: true, done: false }
    }
    return { first: l.name.split(' ')[0], asked: !!l.parent_note, done: !!l.parent_consent_at } })

  // Student side of a video session
  const room = (k: unknown) => (typeof k === 'string' && roomByKey(k)) || bad('This session has ended.', 404)
  app.post('/p/video', async r => { limit(r, 'poll', 600); const b = r.body as any, x = room(b?.key); if (b.message) { x.joined = true; push(x.staff, b.message) } return drain(x.student) })
  app.post('/p/video/ice', async r => { limit(r, 'poll', 600); room((r.body as any)?.key); return iceServers() })

  // Provider webhooks: signature checked over the raw body, before anything is read
  app.register(async h => {
    h.removeAllContentTypeParsers(); h.addContentTypeParser('*', { parseAs: 'string' }, (_r, body, done) => done(null, body))
    for (const path of ['/hooks/whatsapp', '/hooks/leads']) h.get(path, async (r, reply) => { const q = r.query as any
      const want = path === '/hooks/leads' ? env.META_VERIFY_TOKEN || env.WHATSAPP_VERIFY_TOKEN : env.WHATSAPP_VERIFY_TOKEN
      return want && safeEqual(String(q['hub.verify_token'] ?? ''), want) ? reply.type('text/plain').send(String(q['hub.challenge'] ?? '')) : bad('Not allowed.', 403) })
    // Twilio: SMS and calls coming in. A caller hears a short message and is logged as a missed call.
    h.post('/hooks/twilio/:kind', async (r, reply) => {
      const form = new URLSearchParams(String(r.body ?? '')), kind = (r.params as any).kind
      if (!twilio.signed(r.url, form, r.headers['x-twilio-signature'])) { limit(r, 'badhook', 20); await audit({ name: 'Unknown', device: 'Provider route', ip: String(r.headers['x-client-ip'] ?? '-') }, 'Unsigned phone message', 'Refused'); bad('Signature does not match.', 401) }
      const from = { kind: 'phone' as const, value: form.get('From') ?? '' }
      if (kind === 'sms') await receive({ channel: 'sms', from, text: form.get('Body') ?? '', providerId: form.get('MessageSid') ?? '', simulated: false })
      else if (kind === 'voice') await receive({ channel: 'call', from, text: '', type: 'missed', providerId: form.get('CallSid') ?? '', simulated: false })
      else bad('Not found.', 404)
      return reply.type('text/xml').send(kind === 'voice' ? '<Response><Say>Thank you for calling admissions. A counsellor will call you back soon.</Say></Response>' : '<Response/>')
    })
    // Payments and ad leads: each only says "look now". The facts are then read from the provider itself.
    const hint = (path: string, what: string, good: (raw: string, r: FastifyRequest) => boolean, then: (raw: string) => Promise<void>) => h.post(path, async r => {
      const raw = String(r.body ?? ''); if (!good(raw, r)) { limit(r, 'badhook', 20); await audit({ name: 'Unknown', device: 'Provider route', ip: String(r.headers['x-client-ip'] ?? '-') }, `Unsigned ${what}`, 'Refused'); bad('Signature does not match.', 401) }
      try { JSON.parse(raw) } catch { bad('Not valid JSON.') }
      await then(raw); return { ok: true } })
    hint('/hooks/pay', 'payment message', (raw, r) => pay.signed(raw, r.headers['x-razorpay-signature']), pay.news)
    hint('/hooks/leads', 'ad lead', (raw, r) => ads.signed(raw, r.headers['x-hub-signature-256']), ads.news)
    h.post('/hooks/:channel', async r => {
      const ch = (r.params as any).channel, raw = String(r.body ?? '')
      if (!['whatsapp', 'sms', 'call'].includes(ch)) bad('Not found.', 404)
      if (!signed(ch, raw, r.headers['x-hub-signature-256'])) { limit(r, 'badhook', 20); await audit({ name: 'Unknown', device: 'Provider route', ip: String(r.headers['x-client-ip'] ?? '-') }, `Unsigned ${ch} message`, 'Refused'); bad('Signature does not match.', 401) }
      let p: any; try { p = JSON.parse(raw) } catch { bad('Not valid JSON.') }
      if (ch === 'whatsapp' && !raw.includes('"sim-')) noteWhatsApp(p)
      for (const m of ch === 'whatsapp' ? parseWhatsApp(p) : parseTelecom(ch, p)) await receive(m)
      if (ch === 'whatsapp') for (const s of parseReceipts(p)) await receipt(s)
      return { ok: true }
    })
  })

  // Demo phone: acts as the student's handset. It posts through the same signed route a provider would use.
  if (DEMO) {
    const local = nodemailer.createTransport({ host: '127.0.0.1', port: 2525, secure: false, ignoreTLS: true })
    app.post('/p/demo/send', async r => { limit(r, 'demo', 60)
      const b = r.body as any, t = text(b?.text || (b?.channel === 'call' ? 'Missed call' : ''), 1000, 'Message')
      if (b.channel === 'email') { const from = normalEmail(String(b.email ?? '')) || bad('Enter the student’s email address.'); await local.sendMail({ messageId: `<sim-${randomUUID()}@demo.phone>`, from, to: 'admissions@example.test', subject: 'Admission question', text: t }); return { ok: true } }
      const from = normalPhone(String(b.phone ?? '')) || bad('Enter the student’s 10-digit number.')
      if (!['whatsapp', 'sms', 'call'].includes(b.channel)) bad('Choose a channel.')
      const body = JSON.stringify(fakePayload(b.channel, from, t))
      const x = await app.inject({ method: 'POST', url: `/hooks/${b.channel}`, headers: { 'content-type': 'application/json', 'x-hub-signature-256': b.channel === 'whatsapp' ? signature.whatsapp(body) : signature.other(body) }, payload: body })
      return x.statusCode === 200 ? { ok: true } : bad('The message was not accepted.', 502) })
    app.post('/p/demo/received', async r => { limit(r, 'poll', 600); const b = r.body as any, p = normalPhone(String(b?.phone ?? '')), e = normalEmail(String(b?.email ?? ''))
      return [...(p ? demoOutbox('phone', p) : []), ...(e ? demoOutbox('email', e) : [])].sort((x, y) => x.at.localeCompare(y.at)) })
  }
}
