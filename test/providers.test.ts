// Real email and WhatsApp code against a local mail server and a stand-in for Meta. Run: npm run test:providers
import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import https from 'node:https'
import { execFile } from 'node:child_process'
import { createHash, createHmac } from 'node:crypto'
import { createServer } from 'node:http'
import { readFileSync } from 'node:fs'
import { promisify } from 'node:util'
import { ImapFlow } from 'imapflow'
import { simpleParser } from 'mailparser'
import nodemailer from 'nodemailer'
const run = promisify(execFile), dc = (...a: string[]) => run('docker', ['compose', '--project-directory', '.', '-f', 'docker-compose.yml', '-f', 'test/providers.compose.yml', ...a], { timeout: 110e3 })
const pass = readFileSync('secrets/app/demo_password', 'utf8').trim(), wait = (ms: number) => new Promise(r => setTimeout(r, ms))
async function until<T>(f: () => Promise<T>, what: string, ms = 20e3): Promise<NonNullable<T>> { const end = Date.now() + ms; for (;;) { const x = await f().catch(() => null); if (x) return x as NonNullable<T>; if (Date.now() > end) throw new Error(`Timed out: ${what}`); await wait(250) } }
function call(port: number, path: string, body?: any, o: { device?: string; headers?: any } = {}): Promise<{ status: number; body: any; raw: string; cookie?: string }> {
  return new Promise((ok, no) => { const data = body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body), d = `secrets/devices/${o.device}`
    const http = port === 18445
    const r = (http ? httpRequest : https.request)({ host: 'localhost', port, path, method: data ? 'POST' : 'GET', rejectUnauthorized: false, ...(o.device ? { cert: readFileSync(`${d}.crt`), key: readFileSync(`${d}.key`) } : {}), headers: { 'x-educrm': '1', ...(data ? { 'content-type': 'application/json', 'content-length': Buffer.byteLength(data) } : {}), ...o.headers } } as any, (s: any) => {
      let raw = ''; s.on('data', (x: any) => (raw += x)); s.on('end', () => { let b: any = null; try { b = JSON.parse(raw) } catch {} ; ok({ status: s.statusCode, body: b, raw, cookie: s.headers['set-cookie']?.[0]?.split(';')[0] }) }) })
    r.on('error', no); r.end(data) })
}
import { request as httpRequest } from 'node:http'
const login = async (who: string, device: string) => { const r = await call(18443, '/api/login', { email: `${who}@educrm.test`, password: pass }, { device }); assert.equal(r.status, 200, r.raw); return (p: string, b?: any) => call(18443, p, b, { device, headers: { cookie: r.cookie } }) }
const pub = (p: string, b?: any) => call(18444, p, b), net = (p: string, b?: any, headers?: any) => call(18445, p, b, { headers })
const mail = nodemailer.createTransport({ host: '127.0.0.1', port: 13465, secure: true, tls: { rejectUnauthorized: false } })
async function box(user: string) {
  const c = new ImapFlow({ host: '127.0.0.1', port: 13993, secure: true, tls: { rejectUnauthorized: false }, auth: { user: `${user}@mail.test`, pass: 'pw' }, logger: false }); await c.connect()
  try { const m = await c.mailboxOpen('INBOX', { readOnly: true }); if (!m.exists) return []; const out = []; for await (const x of c.fetch('1:*', { source: true, flags: true })) out.push({ seen: x.flags!.has('\\Seen'), ...(await simpleParser(x.source!)) }); return out } finally { await c.logout() }
}
const sent = async () => (await (await fetch('http://127.0.0.1:19090/sent')).json()) as any[]
const hook = (value: any, key = 'test-app-secret') => { const b = JSON.stringify({ entry: [{ changes: [{ value: { metadata: { phone_number_id: '555' }, ...value } }] }] }); return net('/hooks/whatsapp', b, { 'x-hub-signature-256': 'sha256=' + createHmac('sha256', key).update(b).digest('hex') }) }
let priya: any, vikram: any, kavya: any, sameer: any, neha: any, id = 0
const lead = async () => (await priya(`/api/leads/${id}`)).body, find = async (name: string) => (await priya(`/api/leads?q=${encodeURIComponent(name)}`)).body.rows[0]

before(async () => {
  await dc('down', '-v', '-t', '1'); await dc('up', '-d', 'mail', 'meta', 'migrate')
  await until(async () => { await mail.sendMail({ from: 'stranger@mail.test', to: 'admissions@mail.test', subject: 'Old', text: 'Mail from before EduCRM' }); return true }, 'mail server', 40e3)
  await dc('up', '-d'); priya = await until(() => login('priya', 'desk-4-pc'), 'app', 30e3); [vikram, kavya, sameer, neha] = await Promise.all([login('vikram', 'desk-3-pc'), login('kavya', 'desk-7-pc'), login('sameer', 'desk-1-pc'), login('neha', 'desk-2-pc')])
  const own = (await neha('/api/settings')).body; assert.equal((await neha('/api/settings', { ...own, fees: 'own' })).status, 200) // this suite also checks payments, which only a college with its own fees has
}, { timeout: 160e3 })
after(async () => { console.log((await dc('logs', '--no-log-prefix', 'app')).stdout); await dc('down', '-v', '-t', '1') })

test('the office admin sees that everything is connected', async () => { await until(async () => { const h = (await vikram('/api/people')).body.rules.health; return h.emailIn === 'Connected' && h.emailOut === 'Connected' && h.whatsapp === 'Connected' && h.phone === 'Connected' }, 'connected') })
test('a new inquiry gets a real email with the private link', async () => {
  assert.equal((await pub('/p/inquiry', { name: 'Tara Provider', phone: '9000055501', email: 'student@mail.test', course: 'MBA', languages: ['Marathi'], adult: true, agree: true })).status, 200)
  id = (await until(() => find('Tara Provider'), 'lead')).id
  const m = await until(async () => (await box('student'))[0], 'email'); assert.match(m.text!, /Thank you, Tara[\s\S]*my-data#/); assert.equal(m.from!.value[0]!.address, 'admissions@mail.test'); assert.match(String(m.html), /Open my page/); assert.equal(m.subject, 'We have your admission inquiry')
})
let studentMail = ''
test('the student’s email reply lands on the timeline without the old text, and stays unread in the mailbox', async () => {
  studentMail = (await mail.sendMail({ from: 'student@mail.test', to: 'admissions@mail.test', subject: 'Re: Your admission inquiry', text: 'Is hostel included? Call 98765 22222\n\nOn Thu, 24 Dec 2026, Admissions office wrote:\n> Thank you, Tara' })).messageId
  const e = await until(async () => (await lead()).events.find((x: any) => x.channel === 'email' && x.direction === 'in'), 'reply')
  assert.equal(e.body, 'Is hostel included? Call [number hidden]'); assert.equal(e.simulated, false); assert.ok((await box('admissions')).every(x => !x.seen))
})
test('the counsellor’s answer goes out as a reply in the same conversation', async () => {
  const r = await priya(`/api/leads/${id}/message`, { channel: 'email', text: 'Yes, it is.' }); assert.equal(r.status, 200, r.raw); assert.equal(r.body.simulated, false)
  const m = await until(async () => (await box('student')).find(x => /Yes, it is/.test(x.text ?? '')), 'answer'); assert.equal(m.inReplyTo, studentMail)
})
test('old mail and newsletters are skipped, and unknown people go to the inbox', async () => {
  await mail.sendMail({ from: 'shop@mail.test', to: 'admissions@mail.test', subject: 'Big sale', text: 'Buy', list: { unsubscribe: 'https://mail.test/u' } })
  await mail.sendMail({ from: 'stranger@mail.test', to: 'admissions@mail.test', subject: 'BBA', text: 'Please tell me more' })
  await until(async () => /Please tell me more/.test((await priya('/api/inbox')).raw), 'inbox'); assert.doesNotMatch((await priya('/api/inbox')).raw, /Big sale|before EduCRM|stranger@/)
})
test('WhatsApp text is refused until the student writes, then really sent', async () => {
  const no = await priya(`/api/leads/${id}/message`, { channel: 'whatsapp', text: 'Hello' }); assert.equal(no.status, 409); assert.match(no.body.message, /24 hours/); assert.equal((await sent()).length, 0)
  assert.equal((await lead()).whatsappUntil, null); assert.equal((await pub('/p/start')).body.whatsapp, '15550100555')
  assert.equal((await hook({ messages: [{ id: 'wamid.in1', from: '919000055501', type: 'text', text: { body: 'Hi, fees?' } }] })).status, 200); assert.equal((await hook({ messages: [{ id: 'wamid.in1', from: '919000055501', type: 'text', text: { body: 'Hi, fees?' } }] })).status, 200)
  assert.equal((await lead()).events.filter((e: any) => e.body === 'Hi, fees?').length, 1)
  const r = await priya(`/api/leads/${id}/message`, { channel: 'whatsapp', text: 'The fee is ₹6,40,000' }); assert.equal(r.status, 200, r.raw); assert.equal(r.body.simulated, false)
  const s = (await sent()).at(-1); assert.equal(s.url, '/v/555/messages'); assert.equal(s.to, '919000055501'); assert.equal(s.text.body, 'The fee is ₹6,40,000')
  const h = (Date.parse((await lead()).whatsappUntil) - Date.now()) / 3600e3; assert.ok(h > 23 && h < 24, `${h}`)
})
test('delivery news is shown, never goes backwards, and a failure returns to the queue', async () => {
  const state = async (b: string) => (await lead()).events.find((e: any) => e.body === b)
  for (const status of ['read', 'delivered']) assert.equal((await hook({ statuses: [{ id: 'wamid.1', status }] })).status, 200)
  assert.equal((await state('The fee is ₹6,40,000')).delivery, 'read')
  await priya(`/api/leads/${id}/message`, { channel: 'whatsapp', text: 'Second' }); await hook({ statuses: [{ id: 'wamid.2', status: 'failed', errors: [{ code: 131026 }] }] })
  const e = await state('Second'); assert.equal(e.delivery, 'failed'); assert.match(e.delivery_note, /cannot receive/); assert.match((await priya('/api/queue')).raw, /Undelivered message/)
})
test('the internet address refuses forged messages and hides the demo phone and staff pages', async () => {
  assert.equal((await hook({ messages: [] }, 'wrong')).status, 401)
  assert.equal((await net('/hooks/whatsapp?hub.verify_token=test-verify&hub.challenge=42')).raw, '42'); assert.equal((await net('/hooks/whatsapp?hub.verify_token=x&hub.challenge=42')).status, 403)
  for (const p of ['/p/demo/received', '/p/%64emo/send', '/p/demo/send']) assert.equal((await net(p, { phone: '9876543210' })).status, 404, p)
  for (const p of ['/demo-phone', '/api/me', '/api/leads']) assert.equal((await net(p)).status, 404, p)
  assert.equal((await net('/')).status, 200)
  const p = await net('/privacy'); assert.equal(p.status, 200); assert.match(p.raw, /<h1>Privacy policy<\/h1>[\s\S]*Reply STOP/)
})
test('a message for another number is ignored, and the office admin is told', async () => {
  const state = async () => (await vikram('/api/people')).body.rules.health.whatsapp, msg = (id: string) => [{ id, from: '919000055888', type: 'text', text: { body: 'Hello other' } }]
  assert.equal((await hook({ metadata: { phone_number_id: '777' }, messages: msg('wamid.other') })).status, 200); assert.match(await state(), /another number/)
  assert.equal((await hook({ statuses: [] })).status, 200); assert.match(await state(), /another number/)
})
test('invented people are never messaged for real', async () => {
  const n = (await sent()).length, a = await find('Ananya Kulkarni')
  assert.equal((await priya(`/api/leads/${a.id}/message`, { channel: 'whatsapp', text: 'x' })).body.simulated, true)
  await pub('/p/demo/send', { channel: 'whatsapp', phone: '9000055777', text: 'From the demo phone' })
  const i = await until(async () => (await priya('/api/inbox')).body.find((x: any) => x.body === 'From the demo phone'), 'demo inbox'); await priya(`/api/inbox/${i.id}`, { action: 'new', name: 'Demo Person', course: 'MBA' })
  assert.equal((await priya(`/api/leads/${(await find('Demo Person')).id}/message`, { channel: 'whatsapp', text: 'x' })).body.simulated, true); assert.equal((await sent()).length, n)
})
test('typing someone’s number with another email does not send out their private link', async () => {
  await pub('/p/inquiry', { name: 'Tara Provider', phone: '9000055501', email: 'stranger@mail.test', course: 'MBA', adult: true, agree: true }); await wait(1500); assert.equal((await box('stranger')).length, 0)
})
test('Meta’s refusal is explained without showing the number', async () => {
  await pub('/p/inquiry', { name: 'Blocked Person', phone: '9000055509', course: 'MBA', languages: ['Marathi'], adult: true, agree: true }); await hook({ messages: [{ id: 'wamid.in9', from: '919000055509', type: 'text', text: { body: 'hi' } }] })
  const r = await priya(`/api/leads/${(await find('Blocked Person')).id}/message`, { channel: 'whatsapp', text: 'x' }); assert.equal(r.status, 502); assert.match(r.body.message, /test list/); assert.doesNotMatch(r.raw, /55509/)
})
const phone = async () => (await (await fetch('http://127.0.0.1:19090/phone')).json()) as any[]
const inquire = async (name: string, number: string, more = {}) => { assert.equal((await pub('/p/inquiry', { name, phone: number, course: 'MBA', languages: ['Marathi'], adult: true, agree: true, ...more })).status, 200); return (await until(() => find(name), name)).id as number }
const twilio = (path: string, form: Record<string, string>, token = 'tw-token') => { const f = new URLSearchParams(form), text = 'https://localhost:18444' + path + [...f.keys()].sort().map(k => k + f.get(k)).join(''); return net(path, f.toString(), { 'content-type': 'application/x-www-form-urlencoded', 'x-twilio-signature': createHmac('sha1', token).update(text).digest('base64') }) }
test('SMS is really sent, followed to delivery, and answered on the timeline', async () => {
  const r = await priya(`/api/leads/${id}/message`, { channel: 'sms', text: 'Hello by SMS' }); assert.equal(r.status, 200, r.raw); assert.equal(r.body.simulated, false)
  const s = (await phone()).at(-1); assert.equal(s.To, '+919000055501'); assert.equal(s.Body, 'Hello by SMS')
  await until(async () => (await lead()).events.some((e: any) => e.body === 'Hello by SMS' && e.delivery === 'delivered'), 'delivery', 25e3)
  assert.equal((await twilio('/hooks/twilio/sms', { From: '+919000055501', Body: 'SMS reply 98765 33333', MessageSid: 'SMin' }, 'wrong')).status, 401); assert.equal((await twilio('/hooks/twilio/sms', { From: '+919000055501', Body: 'SMS reply 98765 33333', MessageSid: 'SMin' })).status, 200)
  assert.ok((await lead()).events.some((e: any) => e.body === 'SMS reply [number hidden]')); const v = await twilio('/hooks/twilio/voice', { From: '+919000055501', CallSid: 'CAin' }); assert.match(v.raw, /<Say>/); assert.ok((await lead()).events.some((e: any) => /Missed call from Tara/.test(e.title)))
})
test('a real call rings the counsellor first, then the student, and is logged with its length', async () => {
  assert.match((await priya(`/api/leads/${id}/call`, {})).body.message, /phone is not set/)
  const me = (await vikram('/api/people')).body.people.find((p: any) => p.name === 'Priya Nair'); assert.equal((await vikram(`/api/people/${me.id}/phone`, { phone: '9000066601' })).status, 200); assert.doesNotMatch((await vikram('/api/people')).raw, /9000066601/)
  const missed = await inquire('Never Answers', '9000055508')
  const c = (await priya(`/api/leads/${id}/call`, {})).body; assert.equal(c.hand, false); assert.equal(c.phone, undefined); const k = (await phone()).at(-1); assert.equal(k.To, '+919000066601'); assert.match(k.Twiml, /callerId="\+15550001111".*\+919000055501/)
  const seen = new Set<string>(), end = await until(async () => { const x = (await priya(`/api/calls/${c.id}`)).body; seen.add(x.state); return x.state === 'ended' && x }, 'call end', 30e3) as any
  assert.ok(seen.has('desk') && seen.has('connected'), [...seen].join()); assert.equal(end.seconds, 75); assert.equal((await priya(`/api/calls/${c.id}/confirm`, { note: 'Talked fees', stage: 'Contacted' })).status, 200); assert.ok((await lead()).events.some((e: any) => e.title === 'Call, 1 min 15 sec' && !e.simulated))
  const m = (await priya(`/api/leads/${missed}/call`, {})).body; await until(async () => (await priya(`/api/calls/${m.id}`)).body.state === 'ended', 'missed end', 30e3); await priya(`/api/calls/${m.id}/confirm`, { note: '' }); assert.ok((await priya(`/api/leads/${missed}`)).body.events.some((e: any) => e.title === 'Called, no answer'))
})
test('documents: asked for, sent from the private link, viewed, sent back and checked', async () => {
  const send = (d: number, key: string, b: Buffer) => new Promise<number>((ok, no) => { const r = https.request({ host: 'localhost', port: 18444, path: `/p/documents/${d}`, method: 'POST', rejectUnauthorized: false, headers: { 'content-type': 'image/jpeg', 'x-link-key': key, 'content-length': b.length } }, s => { s.resume(); s.on('end', () => ok(s.statusCode!)) }); r.on('error', no); r.end(b) })
  const mailKey = async () => (await box('student')).map(m => m.text!.match(/documents#(\S+)/)?.[1]).filter(Boolean).at(-1)!
  const first = (await sent()).length; assert.equal((await priya(`/api/leads/${id}/documents`, { kinds: ['Marksheet', 'Photo ID'] })).status, 200)
  const key = (await until(async () => (await sent()).slice(first).map(s => s.text?.body.match(/documents#(\S+)/)?.[1]).find(Boolean) ?? (await mailKey()), 'link')) as string
  const list = (await pub('/p/documents', { key })).body.list; assert.deepEqual(list.map((x: any) => x.status), ['asked', 'asked'])
  const jpg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(5000, 7)]), d = list[0].id
  assert.equal(await send(d, 'x'.repeat(43), jpg), 404); assert.equal(await send(d, key, Buffer.from('<html><script>alert(1)</script>'.repeat(20))), 400); for (let i = 0; i < 5; i++) assert.equal(await send(d, key, Buffer.concat([jpg, Buffer.alloc(7e6)])), 413); assert.equal(await send(d, key, jpg), 200)
  assert.equal((await kavya(`/api/documents/${d}/image`)).status, 404); assert.equal((await vikram(`/api/documents/${d}/image`)).status, 403); assert.equal((await priya(`/api/documents/${d}/image`)).status, 200)
  assert.equal((await priya(`/api/documents/${d}`, { action: 'again', note: 'Blurred' })).status, 200); assert.equal((await priya(`/api/documents/${d}/image`)).status, 404); assert.equal(await send(d, key, jpg), 200, 'the first link still works'); assert.equal((await priya(`/api/documents/${d}`, { action: 'check' })).status, 200); assert.equal(await send(d, key, jpg), 409)
  const stored = (await dc('exec', '-T', 'db', 'psql', '-U', 'educrm_owner', 'educrm', '-Atc', `select encode(substring(file for 4),'hex') from documents where id=${d}`)).stdout.trim(); assert.notEqual(stored, 'ffd8ffe0')
})
test('asking for deletion removes the photos at once, and old links follow a merged record', async () => {
  const sql = async (q: string) => (await dc('exec', '-T', 'db', 'psql', '-U', 'educrm_owner', 'educrm', '-Atc', q)).stdout.trim(), a = await inquire('Erase Me', '9000055541'), b = await inquire('Merged Twin', '9000055542'), key = 'k'.repeat(43)
  await sql(`insert into links (hash,lead_id) values ('${createHash('sha256').update(key).digest('hex')}',${b}); insert into documents (lead_id,kind,status) values (${a},'Marksheet','received'); update leads set merged_into=${a} where id=${b}`)
  assert.equal((await pub('/p/documents', { key })).body.first, 'Erase'); assert.equal((await pub('/p/my-data/act', { key, action: 'delete' })).status, 200)
  assert.equal(await sql(`select count(*) from documents where lead_id=${a}`), '0'); assert.equal((await pub('/p/documents', { key })).status, 404); assert.equal((await priya(`/api/leads/${a}`)).status, 404)
})
test('the chat assistant answers from the course sheet, follows a price change, and leaves the rest to people', async () => {
  const c = (await pub('/p/inquiry', { name: 'Chat Person', phone: '9000055511', course: 'BCA', adult: true, agree: true, channel: 'webchat' })).body, ask = async (text: string) => { await pub('/p/chat', { chat: c.chat, text }); return (await pub('/p/chat/read', c)).body.filter((m: any) => m.direction === 'out').map((m: any) => m.body) }
  assert.match((await ask('BCA ki fees kitni hai?')).at(-1), /₹3,60,000/); assert.equal((await ask('Can I get a discount?')).length, 1)
  assert.equal((await priya('/api/courses', { name: 'BCA' })).status, 403); assert.equal((await neha('/api/courses', { name: 'BCA', length: '3 years', total_fee: 370000, first_payment: 61000, eligibility: 'Class 12 with maths' })).status, 200); assert.match((await ask('total fee?')).at(-1), /₹3,70,000/)
})
test('a chosen call time becomes a follow-up, and follow-ups can be added by hand', async () => {
  const l = await inquire('Slot Person', '9000055512', { slot: 'evening' }); assert.ok((await priya('/api/followups')).body.some((f: any) => f.lead_id === l && new Date(f.due_at).getUTCHours() === 12))
  assert.equal((await priya(`/api/leads/${l}/followup`, { what: 'Send brochure', due: new Date(Date.now() + 3600e3) })).status, 200); assert.equal((await priya(`/api/leads/${l}/followup`, { what: 'x', due: '2020-01-01' })).status, 400)
})
test('uploaded leads are checked, added once, and nobody is messaged', async () => {
  const today = new Date().toISOString().slice(0, 10), text = `Name,Phone,Email,Course,City,Source,Inquiry_date,Consent_proof,Under_18\n"Rao, Upload",9000055521,u@mail.test,MBA,Pune,School fair,${today},Signed form 12,no\nNo Proof,9000055522,,MBA,,Fair,${today},,no\nBad Phone,123,,MBA,,Fair,${today},x,no\nTara Again,9000055501,,MBA,,Fair,${today},x,no\nSame,9000055521,,MBA,,Fair,${today},x,no`
  const n = [(await sent()).length, (await phone()).length], a = (await sameer('/api/leads/upload', { text })).body; assert.equal(a.ready, 1); assert.deepEqual(a.problems.map((p: any) => p.line), [3, 4, 5, 6]); assert.equal((await priya('/api/leads/upload', { text })).status, 403)
  assert.equal((await sameer('/api/leads/upload', { text, save: true })).body.added, 1); assert.equal((await sameer('/api/leads/upload', { text, save: true })).status, 400); assert.equal((await sameer('/api/leads?q=Upload')).body.total, 1); assert.deepEqual([(await sent()).length, (await phone()).length], n)
})
test('a counsellor on leave gets no new leads that day', async () => {
  const l = (await sameer('/api/leave')).body, p = l.staff.find((x: any) => x.name === 'Priya Nair'); assert.equal((await sameer('/api/leave', { user: p.id, day: l.days[0], off: true })).status, 200)
  await pub('/p/inquiry', { name: 'Leave Day', phone: '9000055531', course: 'MBA', languages: ['Marathi'], adult: true, agree: true }); const x = await until(async () => (await sameer('/api/leads?q=Leave+Day')).body.rows[0], 'lead'); assert.notEqual((await sameer(`/api/leads/${(x as any).id}`)).body.owner, 'Priya Nair'); await sameer('/api/leave', { user: p.id, day: l.days[0], off: false })
})
test('an inbox message can be matched to a known student', async () => {
  await hook({ messages: [{ id: 'wamid.in77', from: '919000055577', type: 'text', text: { body: 'New number, same Tara' } }] }); const i = (await priya('/api/inbox')).body.find((x: any) => /same Tara/.test(x.body)); assert.equal((await kavya(`/api/inbox/${i.id}/attach`, { lead: id })).status, 404)
  assert.equal((await priya(`/api/inbox/${i.id}/attach`, { lead: id })).status, 200); assert.ok((await lead()).events.some((e: any) => e.body === 'New number, same Tara'))
})
test('a reset password works once and must be replaced first', async () => {
  const k = (await vikram('/api/people')).body.people.find((p: any) => p.name === 'Kavya Menon'), t = (await vikram(`/api/people/${k.id}/reset`, {})).body.temp; assert.equal((await kavya('/api/me')).status, 401); assert.equal((await priya(`/api/people/${k.id}/reset`, {})).status, 403)
  const go = async (password: string) => { const r = await call(18443, '/api/login', { email: 'kavya@educrm.test', password }, { device: 'desk-7-pc' }); return { status: r.status, api: (p: string, b?: any) => call(18443, p, b, { device: 'desk-7-pc', headers: { cookie: r.cookie } }) } }
  assert.equal((await go(pass)).status, 401); const s = await go(t); assert.equal(s.status, 200); assert.equal((await s.api('/api/me')).body.mustChange, true); assert.equal((await s.api('/api/leads')).status, 403)
  assert.equal((await s.api('/api/password', { now: t, next: 'short' })).status, 400); assert.equal((await s.api('/api/password', { now: 'wrong', next: 'four random words here' })).status, 403); assert.equal((await s.api('/api/password', { now: t, next: 'four random words here' })).status, 200); assert.equal((await s.api('/api/leads')).status, 200); assert.equal((await go(t)).status, 401); assert.equal((await go('four random words here')).status, 200)
})
test('video gets connection help only with a valid link', async () => { const v = (await priya(`/api/leads/${id}/video`, {})).body; assert.match(v.ice[0].urls, /^stun:/); assert.equal((await pub('/p/video/ice', { key: 'nope' })).status, 404) })
test('backups are encrypted, proved by a restore, and really bring the data back', async () => {
  const b = await until(async () => (await vikram('/api/people')).body.backups[0], 'first backup', 40e3) as any; assert.equal(b.ok, true, b.detail)
  const run1 = (...a: string[]) => dc('exec', '-T', 'backup', ...a), sql = async (q: string) => (await dc('exec', '-T', 'db', 'psql', '-U', 'educrm_owner', 'educrm', '-Atc', q)).stdout.trim()
  await run1('node', 'server/backup.ts', 'now'); const file = (await run1('sh', '-c', 'ls /backups | tail -1')).stdout.trim(), before = await sql('select count(*) from leads'); assert.equal((await run1('sh', '-c', `strings /backups/${file} | grep -cE 'Kulkarni|PGDMP' || true`)).stdout.trim(), '0')
  await run1('sh', '-c', `cp /backups/${file} /backups/educrm-1.backup && printf X | dd of=/backups/educrm-1.backup bs=1 seek=5000 conv=notrunc 2>/dev/null`); await assert.rejects(run1('node', 'server/backup.ts', 'restore', 'educrm-1.backup'), /damaged/); assert.equal(await sql('select count(*) from leads'), before)
  await sql('delete from leads where id in (select id from leads limit 50)'); assert.notEqual(await sql('select count(*) from leads'), before)
  await run1('node', 'server/backup.ts', 'restore', file); assert.equal(await sql('select count(*) from leads'), before); assert.equal((await until(async () => { const r = await priya(`/api/leads/${id}`); return r.status === 200 && r }, 'app after restore') as any).body.name, 'Tara Provider')
})
test('mail that arrives while EduCRM is off is picked up later', async () => {
  await dc('stop', '-t', '2', 'app'); await mail.sendMail({ from: 'student@mail.test', to: 'admissions@mail.test', subject: 'Re: Your admission inquiry', text: 'Sent while you were closed' }); await dc('start', 'app')
  await until(async () => (await lead()).events.some((e: any) => e.body === 'Sent while you were closed'), 'late mail', 30e3)
})
test('replying stop by email blocks all contact', async () => {
  await mail.sendMail({ from: 'student@mail.test', to: 'admissions@mail.test', subject: 'Re: Your admission inquiry', text: 'Stop\n\nOn Thu, Admissions office wrote:\n> hi' })
  await until(async () => !(await lead()).clock.allowed, 'stop'); assert.equal((await priya(`/api/leads/${id}/message`, { channel: 'email', text: 'hi' })).status, 409)
})
test('outside 24 hours an approved template is used, in one line', async () => {
  let got: any; const s = createServer((q, r) => { let d = ''; q.on('data', x => (d += x)); q.on('end', () => { got = JSON.parse(d); r.end('{"messages":[{"id":"t1"}]}') }) }); await new Promise<void>(ok => s.listen(19191, '127.0.0.1', ok))
  Object.assign(process.env, { SECRETS_DIR: 'secrets/app', WHATSAPP_API: 'http://127.0.0.1:19191/v', WHATSAPP_TOKEN: 't', WHATSAPP_PHONE_ID: '5', WHATSAPP_APP_SECRET: 's', WHATSAPP_TEMPLATE: 'admission_update' })
  const { deliver } = await import('../server/providers.ts'); await deliver('whatsapp', '9000055501', 'Line one\n\nline two', { sample: false, first: 'Tara' }); s.close(); s.closeAllConnections()
  assert.equal(got.template.name, 'admission_update'); assert.deepEqual(got.template.components[0].parameters.map((p: any) => p.text), ['Tara', 'Line one line two'])
})
const links = async () => (await (await fetch('http://127.0.0.1:19090/links')).json()) as any[], sign = (k: string, b: string) => createHmac('sha256', k).update(b).digest('hex')
const linkKey = async (lead: number) => { const key = 'z' + createHash('sha256').update(`${lead}`).digest('hex'); await dc('exec', '-T', 'db', 'psql', '-U', 'educrm_owner', 'educrm', '-Atc', `insert into links (hash,lead_id) values ('${createHash('sha256').update(key).digest('hex')}',${lead}) on conflict do nothing`); return key }
test('Razorpay: one link per payment, a forged notice changes nothing, and a real payment is counted once', async () => {
  const lead = await inquire('Fee Payer', '9000055561', { email: 'student@mail.test' }), key = await linkKey(lead), due = new Date(Date.now() + 5 * 86400e3).toISOString().slice(0, 10)
  assert.equal((await priya(`/api/leads/${lead}/payments`, { purpose: 'First payment', amount: 160000, due })).status, 200)
  const p = (await pub('/p/pay', { key })).body.list[0]; assert.equal(p.simulated, false); assert.equal((await pub('/p/demo/pay', { key, id: p.id })).status, 409)
  const [a, b] = await Promise.all([pub('/p/pay/open', { key, id: p.id }), pub('/p/pay/open', { key, id: p.id })]); assert.match(a.body.url, /^https:\/\/rzp\.io/); assert.equal(a.body.url, b.body.url)
  const l = await links(); assert.equal(l.length, 1); assert.equal(l[0].amount, 16000000); assert.equal(l[0].currency, 'INR'); assert.doesNotMatch(JSON.stringify(l), /Fee Payer|55561|student@/)
  const news = JSON.stringify({ event: 'payment_link.paid', payload: { payment_link: { entity: { id: l[0].id, status: 'paid' } } } }), tell = (k: string) => net('/hooks/pay', news, { 'x-razorpay-signature': sign(k, news) }), state = async () => (await priya(`/api/leads/${lead}/payments`)).body.list[0].status
  assert.equal((await tell('wrong')).status, 401); assert.equal((await tell('rzp-hook')).status, 200); assert.equal(await state(), 'due', 'signed but not really paid')
  await fetch(`http://127.0.0.1:19090/rzp/payment_links/pay-now/${l[0].id}`); await Promise.all([tell('rzp-hook'), tell('rzp-hook')]); assert.equal(await state(), 'paid')
  assert.equal((await priya(`/api/leads/${lead}`)).body.events.filter((e: any) => /^Paid ₹1,60,000/.test(e.title)).length, 1)
  await priya(`/api/leads/${lead}/payments`, { purpose: 'Other fee', amount: 500, due }); const q = (await pub('/p/pay', { key })).body.list.find((x: any) => x.status === 'due'); await pub('/p/pay/open', { key, id: q.id }); assert.equal((await priya(`/api/payments/${q.id}`, { action: 'cancel' })).status, 200); assert.equal((await links()).at(-1).status, 'cancelled')
})
test('Meta ad leads: checked, fetched, retried, never doubled, and unclear ones wait for a person', async () => {
  const ad = (id: string, page = '777', k = 'test-app-secret') => { const b = JSON.stringify({ object: 'page', entry: [{ changes: [{ field: 'leadgen', value: { leadgen_id: id, page_id: page } }] }] }); return net('/hooks/leads', b, { 'x-hub-signature-256': 'sha256=' + sign(k, b) }) }, named = async (n: string) => (await neha(`/api/leads?q=${encodeURIComponent(n)}`)).body.rows
  assert.equal((await net('/hooks/leads?hub.verify_token=ads-verify&hub.challenge=7')).raw, '7'); assert.equal((await net('/hooks/leads?hub.verify_token=test-verify&hub.challenge=7')).status, 403)
  assert.equal((await ad('ad001', '777', 'wrong')).status, 401); await ad('ad001', '666'); assert.equal((await named('Ad ad001')).length, 0)
  await Promise.all([ad('ad001'), ad('ad001')]); await ad('ad001'); const l = await named('Ad ad001'); assert.equal(l.length, 1); assert.equal(l[0].course, 'BBA'); assert.ok((await neha(`/api/leads/${l[0].id}`)).body.events.some((e: any) => e.title === 'Inquiry from Instagram ads'))
  await ad('unclear1'); assert.equal((await named('Unclear')).length, 0); assert.match((await priya('/api/inbox')).raw, /Unclear Ad\. Did not clearly agree/)
  await ad('slow1'); assert.equal((await named('Ad slow1')).length, 0); await dc('exec', '-T', 'db', 'psql', '-U', 'educrm_owner', 'educrm', '-Atc', `update ad_leads set next_at=null where id='slow1'`); await ad('ad001'); await until(async () => (await named('Ad slow1')).length === 1, 'retry')
  const h = (await vikram('/api/people')).body.rules.health; assert.equal(h.ads, 'Connected'); assert.match(h.pay, /test mode/)
})
