// Attacks a running EduCRM. It changes data and pauses a user, so reset the sample data afterwards.
import { test, before } from 'node:test'
import assert from 'node:assert/strict'
import https from 'node:https'
import { readFileSync } from 'node:fs'
const root = process.env.SECRETS_ROOT ?? 'secrets', pass = readFileSync(`${root}/app/demo_password`, 'utf8').trim()
const [STAFF, PUBLIC, SMTP] = (process.env.PORTS ?? '8443,8444,2525').split(',').map(Number) as [number, number, number]
type Res = { status: number; body: any; raw: string; cookie?: string }
const agents = new Map<string, https.Agent>()
function agent(device?: string) {
  const k = device ?? 'none'
  if (!agents.has(k)) agents.set(k, new https.Agent({ rejectUnauthorized: false, keepAlive: true, ...(device ? { cert: readFileSync(`${root}/devices/${device}.crt`), key: readFileSync(`${root}/devices/${device}.key`) } : {}) }))
  return agents.get(k)!
}
function call(o: { port?: number; device?: string; method?: string; path: string; body?: any; cookie?: string; headers?: Record<string, string> }): Promise<Res> {
  return new Promise((ok, no) => {
    const data = o.body === undefined ? undefined : typeof o.body === 'string' ? o.body : JSON.stringify(o.body)
    const r = https.request({ host: 'localhost', port: o.port ?? STAFF, path: o.path, method: o.method ?? (data ? 'POST' : 'GET'), agent: agent(o.device),
      headers: { 'x-educrm': '1', ...(data ? { 'content-type': 'application/json', 'content-length': Buffer.byteLength(data) } : {}), ...(o.cookie ? { cookie: o.cookie } : {}), ...o.headers } }, res => {
      let raw = ''; res.on('data', d => (raw += d)); res.on('end', () => { let body: any = null; try { body = JSON.parse(raw) } catch {} ; ok({ status: res.statusCode!, body, raw, cookie: res.headers['set-cookie']?.[0]?.split(';')[0] }) })
    }); r.on('error', no); r.end(data)
  })
}
const login = async (who: string, device: string) => { const r = await call({ device, path: '/api/login', body: { email: `${who}@educrm.test`, password: pass } }); assert.equal(r.status, 200, r.raw); return (path: string, body?: any, headers?: any) => call({ device, path, body, cookie: r.cookie, headers }) }
const pub = (path: string, body?: any, headers?: any) => call({ port: PUBLIC, path, body, headers })
const wait = (ms: number) => new Promise(r => setTimeout(r, ms))
let priya: any, kavya: any, sameer: any, neha: any, vikram: any, ananya: any
before(async () => {
  [priya, kavya, sameer, neha, vikram] = await Promise.all([login('priya', 'desk-4-pc'), login('kavya', 'desk-7-pc'), login('sameer', 'desk-1-pc'), login('neha', 'desk-2-pc'), login('vikram', 'desk-3-pc')])
  const on = (await priya('/api/me')).body.live; if (on.whatsapp || on.email) { console.error('Stopped: real email or WhatsApp is connected, and these tests type invented numbers. Clear the settings in .env first.'); process.exit(1) }
  ananya = (await priya('/api/leads?q=Ananya+Kulkarni')).body.rows[0]
})

test('a correct password on an unregistered device is refused and logged, without confirming the password', async () => {
  const good = await call({ path: '/api/login', body: { email: 'priya@educrm.test', password: pass } }), wrong = await call({ path: '/api/login', body: { email: 'priya@educrm.test', password: 'nope' } })
  assert.equal(good.status, 403); assert.equal(good.body.code, 'device'); assert.match(good.body.ref, /^R-\d+$/); assert.equal(good.cookie, undefined); assert.equal(good.body.message, wrong.body.message)
  const log = (await neha('/api/audit')).body; assert.ok(log.some((x: any) => `R-${x.id}` === good.body.ref && x.result === 'Refused' && /correct password/.test(x.action)))
})
test('forged device and address headers are ignored', async () => {
  const fp = JSON.parse(readFileSync(`${root}/app/devices.json`, 'utf8'))[0].fingerprint
  assert.equal((await call({ path: '/api/hello', headers: { 'x-device-fingerprint': fp, 'x-client-ip': '10.0.0.1' } })).body.device, null)
})
test('a session cannot move to another device', async () => {
  const r = await call({ device: 'desk-4-pc', path: '/api/login', body: { email: 'priya@educrm.test', password: pass } })
  assert.equal((await call({ device: 'desk-4-pc', path: '/api/me', cookie: r.cookie })).status, 200); assert.equal((await call({ device: 'desk-7-pc', path: '/api/me', cookie: r.cookie })).status, 401); assert.equal((await call({ path: '/api/me', cookie: r.cookie })).status, 403)
})
test('every staff route refuses a visitor with no device', async () => {
  for (const p of ['/api/me', '/api/queue', '/api/leads', '/api/leads/1', '/api/inbox', '/api/team', '/api/admissions', '/api/audit', '/api/alerts', '/api/people', '/api/devices', '/api/stream', '/api/reports', '/api/settings']) assert.equal((await call({ path: p })).status, 403, p)
  for (const p of ['/api/me', '/api/leads']) assert.equal((await pub(p)).status, 404, p)
})
test('roles are enforced by the server', async () => {
  for (const p of ['/api/leads', '/api/queue', `/api/leads/${ananya.id}`, '/api/admissions', '/api/alerts', '/api/inbox']) assert.equal((await vikram(p)).status, 403, p)
  for (const p of ['/api/admissions', '/api/audit', '/api/people', '/api/team', '/api/devices', '/api/reports', '/api/settings']) assert.equal((await priya(p)).status, 403, p)
  assert.equal((await neha(`/api/leads/${ananya.id}/call`, {})).status, 403)
  assert.ok(!/Kulkarni/.test((await vikram('/api/audit')).raw))
})
test('a counsellor cannot open another counsellor’s student', async () => { assert.equal((await kavya(`/api/leads/${ananya.id}`)).status, 404); assert.equal((await kavya(`/api/leads/${ananya.id}/message`, { channel: 'sms', text: 'hi' })).status, 404) })
test('no staff response contains a full number, email or decoy marker', async () => {
  const seen = await Promise.all([priya(`/api/leads/${ananya.id}`), priya('/api/leads'), priya('/api/queue'), priya('/api/inbox'), sameer('/api/duplicates'), sameer('/api/team'), neha('/api/audit'), neha('/api/leads')])
  for (const r of seen) { assert.equal(r.status, 200, r.raw); assert.doesNotMatch(r.raw, /(?<![\d-])[6-9]\d{9}(?!\d)|ananya\.kulkarni|decoy|98220/) }
  assert.match(seen[0]!.raw, /\[number hidden\]/); assert.match(seen[0]!.raw, /98••••••10/)
})
test('there is no export, and pages stay small', async () => { for (const p of ['/api/export', '/api/leads/export', '/api/leads.csv']) assert.notEqual((await neha(p)).status, 200, p); const r = await neha('/api/leads?pageSize=9999&limit=9999'); assert.equal(r.body.rows.length, 25) })
test('another website cannot act for a signed-in user', async () => assert.equal((await priya(`/api/leads/${ananya.id}/stop`, {}, { 'x-educrm': '' })).status, 403))
test('unsigned provider messages are refused', async () => { assert.equal((await pub('/hooks/whatsapp', { entry: [] })).status, 401); assert.equal((await pub('/hooks/sms', { from: '9876543210', text: 'x', id: '1' }, { 'x-hub-signature-256': 'sha256=00' })).status, 401) })
test('WhatsApp, SMS, email, missed call and walk-in all land on one record, with numbers hidden', async () => {
  const phone = '9876543210'
  for (const channel of ['whatsapp', 'sms', 'call']) assert.equal((await pub('/p/demo/send', { channel, phone, text: `Call papa on 98765 11111 ${channel}` })).status, 200)
  assert.equal((await pub('/p/demo/send', { channel: 'email', email: 'ananya.kulkarni@example.com', text: 'Mail me at other@example.com' })).status, 200)
  assert.equal((await pub('/p/inquiry', { name: 'Ananya Kulkarni', phone, course: 'MBA', adult: true, agree: true, channel: 'walkin' })).status, 200)
  await wait(400)
  const r = await priya(`/api/leads/${ananya.id}`), ch = new Set(r.body.events.slice(0, 7).map((e: any) => e.channel))
  for (const c of ['whatsapp', 'sms', 'email', 'call', 'walkin']) assert.ok(ch.has(c), c)
  assert.doesNotMatch(r.raw, /11111|other@/)
})
test('an HTML-only email with thousands of nested tags is read safely', async () => {
  const { createTransport } = await import('nodemailer'), t = Date.now()
  await createTransport({ host: '127.0.0.1', port: SMTP, ignoreTLS: true }).sendMail({ from: 'ananya.kulkarni@example.com', to: 'admissions@example.test', subject: 'Hostel', html: '<p>Is the hostel open? 98765 22222</p>' + '<div>'.repeat(60000) })
  assert.ok(Date.now() - t < 3000); const r = await priya(`/api/leads/${ananya.id}`); assert.match(r.raw, /Is the hostel open\? \[number hidden\]/)
})
test('a new web inquiry is allocated with a reason, and three steps log the call', async () => {
  const name = `Isha Test${Date.now() % 1e5}`.replace(/\d/g, d => 'abcdefghij'[+d]!)
  assert.equal((await pub('/p/inquiry', { name, phone: '9000055501', course: 'MBA', languages: ['Marathi'], adult: true, agree: true })).status, 200)
  const l = (await priya(`/api/leads?q=${encodeURIComponent(name)}`)).body.rows[0]; assert.ok(l, 'allocated to Priya')
  const d = (await priya(`/api/leads/${l.id}`)).body; assert.match(d.allocation, /MBA and Marathi match/)
  const c = (await priya(`/api/leads/${l.id}/call`, {})).body; assert.equal(c.phone, undefined, 'the number stays hidden unless the manager allows it')
  assert.equal((await priya(`/api/calls/${c.id}/confirm`, { note: 'no answer to: what happened?' })).status, 400); assert.equal((await kavya(`/api/calls/${c.id}/confirm`, { talked: true, minutes: 4 })).status, 404)
  assert.equal((await priya(`/api/calls/${c.id}/confirm`, { talked: true, minutes: 4, note: 'ok 9876500000', stage: 'Contacted', followup: new Date(Date.now() + 86400e3).toISOString() })).status, 200)
  const after = await priya(`/api/leads/${l.id}`); assert.equal(after.body.stage, 'Contacted'); assert.doesNotMatch(after.raw, /9876500000/)
})
test('under-18 students stay locked until a parent agrees', async () => {
  const m = (await priya('/api/leads?q=Meera+Pillai')).body.rows.find((x: any) => x.stage === 'New')
  assert.equal((await priya(`/api/leads/${m.id}/call`, {})).status, 409); assert.equal((await priya(`/api/leads/${m.id}/message`, { channel: 'whatsapp', text: 'hi' })).status, 409)
  await priya(`/api/leads/${m.id}/parent`, { how: 'request' })
  const key = (await pub('/p/demo/received', { phone: '8800012307' })).body.at(-1).text.split('#')[1]
  assert.equal((await pub('/p/parent', { key, action: 'digilocker' })).body.done, false); assert.equal((await priya(`/api/leads/${m.id}/parent`, { how: 'video' })).status, 409, 'nobody has agreed yet')
  assert.equal((await pub('/p/parent', { key, action: 'agree', name: 'Rekha Pillai', as: 'mother', sure: true })).body.asked, true); assert.equal((await priya(`/api/leads/${m.id}/call`, {})).status, 409, 'a click alone does not unlock')
  assert.equal((await priya(`/api/leads/${m.id}/parent`, { how: 'reception' })).status, 200); assert.equal((await priya(`/api/leads/${m.id}/call`, {})).status, 200)
})
test('a full number needs two different approvers and opens once', async () => {
  const waiting = (await sameer('/api/team')).body.reveals[0], lead = (await priya('/api/leads?q=Ishita+Bose')).body.rows[0]
  assert.equal((await neha(`/api/reveals/${waiting.id}/decide`, { approve: true })).status, 409); assert.equal((await priya(`/api/reveals/${waiting.id}/open`, {})).status, 409)
  assert.equal((await sameer(`/api/reveals/${waiting.id}/decide`, { approve: true })).status, 200); assert.equal((await neha(`/api/reveals/${waiting.id}/decide`, { approve: true })).status, 200)
  assert.equal((await priya(`/api/reveals/${waiting.id}/open`, {})).body.phone, '8300012319'); assert.equal((await priya(`/api/reveals/${waiting.id}/open`, {})).status, 409); void lead
})
test('a merge keeps both timelines and can be undone', async () => {
  const d = (await sameer('/api/duplicates')).body.find((x: any) => x.a.ref === 'S-2041'); const n = (await sameer(`/api/leads/${ananya.id}`)).body.events.length
  assert.equal((await sameer(`/api/duplicates/${d.id}`, { action: 'merge' })).status, 200); assert.ok((await sameer(`/api/leads/${ananya.id}`)).body.events.length > n)
  assert.equal((await sameer(`/api/duplicates/${d.id}`, { action: 'undo' })).status, 200)
})
test('saying stop blocks all contact', async () => {
  const l = (await priya('/api/leads?q=Rohit+Verma')).body.rows.find((x: any) => x.phone === '70••••••46')
  await pub('/p/demo/send', { channel: 'sms', phone: '7000012346', text: 'STOP' }); await wait(200)
  assert.equal((await priya(`/api/leads/${l.id}/call`, {})).status, 409); assert.equal((await priya(`/api/leads/${l.id}/message`, { channel: 'sms', text: 'hello' })).status, 409)
})
test('fast browsing pauses viewing, a decoy pauses the account, and the manager can clear both', async () => {
  const rows = (await kavya('/api/leads')).body.rows
  const codes = (await Promise.all(rows.map((l: any) => kavya(`/api/leads/${l.id}`)))).map((x: any) => x.status) // all at once
  assert.equal(codes.filter(c => c === 200).length, 15); assert.equal(codes.filter(c => c === 429).length, 10)
  const decoy = (await kavya('/api/leads?q=Zoya+Contractor')).body.rows[0], r = await kavya(`/api/leads/${decoy.id}`)
  assert.equal(r.status, 403); assert.equal(r.body.code, 'paused'); assert.equal((await kavya('/api/me')).status, 401)
  const al = (await neha('/api/alerts')).body.alerts.filter((a: any) => a.status === 'open'); assert.deepEqual(al.map((a: any) => a.kind).sort(), ['decoy', 'speed'])
  assert.ok((await neha(`/api/alerts/${al[0].id}`)).body.affected.length >= 15)
  for (const a of al) assert.equal((await neha(`/api/alerts/${a.id}`, { action: 'clear', finding: 'Test' })).status, 200)
  kavya = await login('kavya', 'desk-7-pc')
})
test('removing a device ends its session at once', async () => {
  const d = (await neha('/api/devices')).body.find((x: any) => x.name === 'Desk 7 PC')
  await neha(`/api/devices/${d.id}`, { allow: false }); assert.equal((await kavya('/api/me')).status, 403); await neha(`/api/devices/${d.id}`, { allow: true })
})
test('the same form sent eight times at once makes one student', async () => {
  const b = { name: 'Double Click', phone: '9000088899', course: 'MBA', languages: ['Marathi'], adult: true, agree: true }
  const rs = await Promise.all(Array.from({ length: 8 }, () => call({ port: PUBLIC, path: '/p/inquiry', body: b }))); assert.ok(rs.every(r => r.status === 200))
  assert.equal((await sameer('/api/leads?q=Double%20Click')).body.rows.length, 1)
})
test('the audit log chain is whole', async () => assert.equal((await neha('/api/audit/check')).body.broken, null))
