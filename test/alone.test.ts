// The whole CRM with nothing connected, nothing simulated and no sample data: from an empty database to a paid, enrolled student.
// Run: npm run test:alone
import { before, test } from 'node:test'
import assert from 'node:assert/strict'
import https from 'node:https'
import { readFileSync } from 'node:fs'
const [STAFF, PUBLIC] = (process.env.PORTS ?? '28483,28484').split(',').map(Number) as [number, number]
const pass = readFileSync('secrets/app/demo_password', 'utf8').trim(), mine = `${pass} own`
type Res = { status: number; body: any; raw: string; cookie?: string }
function call(port: number, path: string, body?: any, device?: string, cookie?: string): Promise<Res> {
  return new Promise((ok, no) => { const data = body === undefined ? undefined : JSON.stringify(body), d = `secrets/devices/${device}`
    const r = https.request({ host: 'localhost', port, path, method: data ? 'POST' : 'GET', rejectUnauthorized: false, ...(device ? { cert: readFileSync(`${d}.crt`), key: readFileSync(`${d}.key`) } : {}), headers: { 'x-educrm': '1', ...(cookie ? { cookie } : {}), ...(data ? { 'content-type': 'application/json', 'content-length': Buffer.byteLength(data) } : {}) } }, s => { let raw = ''; s.on('data', x => (raw += x)); s.on('end', () => { let b: any = null; try { b = JSON.parse(raw) } catch {} ; ok({ status: s.statusCode!, body: b, raw, cookie: s.headers['set-cookie']?.[0]?.split(';')[0] }) }) })
    r.on('error', no); r.end(data) })
}
const good = (r: Res) => { assert.equal(r.status, 200, r.raw); return r.body }, pub = (p: string, b?: any) => call(PUBLIC, p, b)
async function first(email: string, temp: string, device: string) {
  let r = await call(STAFF, '/api/login', { email, password: temp }, device); assert.equal(r.status, 200, r.raw)
  assert.equal((await call(STAFF, '/api/me', undefined, device, r.cookie)).body.mustChange, true); good(await call(STAFF, '/api/password', { now: temp, next: mine }, device, r.cookie))
  r = await call(STAFF, '/api/login', { email, password: mine }, device); assert.equal(r.status, 200, r.raw); return (p: string, b?: any) => call(STAFF, p, b, device, r.cookie)
}
const day = (n: number) => new Date(Date.now() + 5.5 * 3600e3 + n * 86400e3).toISOString().slice(0, 10)
let admin: any, boss: any, lead: any, asha: any, bela: any, id = 0, key = '', team = 0
const see = async (x = id, who = asha) => good(await who(`/api/leads/${x}`))
before(async () => { [admin, boss] = await Promise.all([first('admin@educrm.test', pass, 'desk-3-pc'), first('manager@educrm.test', pass, 'desk-2-pc')]) })

test('it starts empty, and nothing pretends to be connected', async () => {
  const me = good(await boss('/api/me')); assert.equal(me.sample, false); assert.equal(me.demo, false); assert.deepEqual(me.canSend, { whatsapp: false, sms: false, email: false, webchat: true })
  assert.equal(good(await boss('/api/leads')).total, 0); assert.equal(good(await boss('/api/courses')).length, 8); good(await boss('/api/admissions')); assert.equal(good(await boss('/api/reports')).total.leads, 0)
  assert.equal((await pub('/p/demo/send', { channel: 'sms', phone: '9000000001', text: 'x' })).status, 404); assert.equal((await pub('/p/demo/pay', {})).status, 404)
})
test('the manager sets up the college and its courses', async () => {
  const course = { create: true, name: 'BSc Physics', length: '3 years', total_fee: 90000, first_payment: 30000, eligibility: 'Class 12 with maths' }
  good(await boss('/api/courses', course)); assert.equal((await boss('/api/courses', { ...course, name: 'bsc physics' })).status, 409); good(await boss('/api/courses', { ...course, name: 'BA History', total_fee: 60000, first_payment: 20000 }))
  const set = { college: 'Sunrise College', intake: 'June 2027', upi: '', payee: '', handcall: 'off', fees: 'own' }; good(await boss('/api/settings', set)); assert.equal((await boss('/api/settings', { ...set, upi: 'not an id', payee: 'X' })).status, 400); assert.equal((await boss('/api/settings', { ...set, upi: 'sunrise@bank' })).status, 400); assert.equal((await admin('/api/settings', set)).status, 403)
  const s = good(await pub('/p/start')); assert.equal(s.college, 'Sunrise College'); assert.match(s.wording.data, /^Sunrise College uses/); assert.equal(s.uni, false); assert.deepEqual(s.courses.slice(8), ['BSc Physics', 'BA History'])
})
test('the office admin adds a team and people', async () => {
  good(await admin('/api/teams', { name: 'Science desk' })); assert.equal((await admin('/api/teams', { name: 'science DESK' })).status, 409); team = good(await admin('/api/people')).teams.find((t: any) => t.name === 'Science desk').id
  const add = async (name: string, role: string, device: string) => { const r = good(await admin('/api/people', { name, role, team, email: `${name.split(' ')[0]!.toLowerCase()}@sunrise.test`, courses: ['BSc Physics'], languages: ['Hindi'], limit: 25 })); return first(r.email, r.temp, device) }
  lead = await add('Lina Das', 'teamlead', 'desk-1-pc'); asha = await add('Asha Rao', 'counsellor', 'desk-4-pc'); bela = await add('Bela Sen', 'counsellor', 'desk-7-pc')
  assert.equal((await admin('/api/people', { name: 'Again', role: 'counsellor', team, email: 'asha@sunrise.test' })).status, 409); assert.equal((await boss('/api/people', { name: 'X' })).status, 403); assert.equal((await admin('/api/people', { name: 'X', role: 'counsellor', team: 999, email: 'x@sunrise.test' })).status, 400)
})
test('a counsellor adds a student by hand, once, with proof of consent', async () => {
  const s = { name: 'Ravi Test', phone: '9000011101', course: 'BSc Physics', source: 'Phone call', proof: 'Said yes on the office phone', under18: false, languages: ['Hindi'], note: 'Likes labs. Father is on 98765 43210' }
  assert.equal((await asha('/api/leads', { ...s, proof: '' })).status, 400); assert.equal((await asha('/api/leads', { ...s, under18: null })).status, 400); assert.equal((await asha('/api/leads', { ...s, course: 'Magic' })).status, 400); assert.equal((await boss('/api/leads', s)).status, 403)
  const r = await Promise.all([asha('/api/leads', s), asha('/api/leads', s)]); assert.deepEqual(r.map(x => x.status).sort(), [200, 409]); id = r.find(x => x.status === 200)!.body.id
  const l = await see(); assert.equal(l.owner, 'Asha Rao'); assert.equal(l.intake, 'June 2027'); assert.equal(l.consents.length, 2); assert.doesNotMatch(JSON.stringify(l), /9000011101|43210/); assert.equal((await bela(`/api/leads/${id}`)).status, 404)
})
test('details can be corrected, but only the team lead can replace a number', async () => {
  const d = { name: 'Ravi Kumar', course: 'BSc Physics', intake: 'June 2027', city: 'Pune', languages: ['Hindi', 'Tamil'] }
  good(await asha(`/api/leads/${id}/details`, { ...d, email: 'ravi@example.test' })); assert.equal((await asha(`/api/leads/${id}/details`, { ...d, phone: '9000011109' })).status, 403); assert.equal((await bela(`/api/leads/${id}/details`, d)).status, 404)
  good(await lead(`/api/leads/${id}/details`, { ...d, phone: '9000011102' })); const l = await see(); assert.equal(l.name, 'Ravi Kumar'); assert.equal(l.phone, '90••••••02'); assert.equal(l.city, 'Pune')
  good(await asha(`/api/leads/${id}/note`, { text: 'Met the head of physics' })); assert.ok((await see()).events.some((e: any) => e.title === 'Note by Asha Rao'))
})
test('nothing claims to be sent when no service is connected', async () => {
  for (const channel of ['whatsapp', 'sms', 'email']) { const r = await asha(`/api/leads/${id}/message`, { channel, text: 'Hello' }); assert.equal(r.status, 409, channel); assert.match(r.body.message, /not connected/) }
  assert.ok(!(await see()).events.some((e: any) => e.simulated || ['whatsapp', 'sms', 'email'].includes(e.channel)))
})
test('a call by hand is recorded, and the number shows only if the manager allows it', async () => {
  const a = good(await asha(`/api/leads/${id}/call`, {})); assert.equal(a.hand, true); assert.equal(a.phone, undefined); assert.equal(good(await asha(`/api/leads/${id}/call`, {})).id, a.id, 'pressing twice does not make two calls'); good(await asha(`/api/calls/${a.id}/cancel`, {}))
  const set = good(await boss('/api/settings')); good(await boss('/api/settings', { ...set, handcall: 'on' })); const c = good(await asha(`/api/leads/${id}/call`, {})); assert.equal(c.phone, '9000011102')
  good(await asha(`/api/calls/${c.id}/confirm`, { talked: true, minutes: 6, note: 'Wants the fee plan', stage: 'Counselled', followup: new Date(Date.now() + 86400e3).toISOString() })); assert.equal((await asha(`/api/calls/${c.id}/confirm`, { talked: true, minutes: 6 })).status, 409); assert.equal((await asha(`/api/calls/${c.id}/cancel`, {})).status, 409)
  const l = await see(); assert.equal(l.stage, 'Counselled'); assert.ok(l.events.some((e: any) => e.title === 'Call, 6 min')); assert.ok(good(await asha('/api/followups')).some((f: any) => f.lead_id === id)); assert.ok(good(await boss('/api/audit')).some((x: any) => x.action === 'Saw a full number to call by hand')); good(await boss('/api/settings', { ...set, handcall: 'off' }))
})
test('the student and the college write to each other on the student’s page', async () => {
  const r = good(await asha(`/api/leads/${id}/link`, {})); key = r.url.split('#')[1]; assert.match(r.qr, /^data:image/); good(await asha(`/api/leads/${id}/message`, { channel: 'webchat', text: 'Welcome Ravi' }))
  good(await pub('/p/my/send', { key, text: 'What are the hostel fees? 98765 43210' })); const m = good(await pub('/p/my/messages', { key })).list; assert.deepEqual(m.map((x: any) => x.direction), ['out', 'in']); assert.match(m[1].body, /number hidden/)
  assert.ok(good(await asha('/api/queue')).next.some((x: any) => x.id === id)); assert.ok(!m.some((x: any) => /head of physics/.test(x.body)), 'staff notes stay private'); assert.equal((await pub('/p/my/messages', { key: 'x'.repeat(43) })).status, 404)
  assert.ok(good(await boss('/api/audit')).some((x: any) => x.device === 'Link given by Asha Rao'), 'the log says who handed the link over')
  const v = good(await asha(`/api/leads/${id}/video`, {})); assert.equal(v.page, true); assert.equal(typeof good(await pub('/p/my/messages', { key })).video, 'string'); good(await asha(`/api/video/${v.room}/end`, { note: 'ok' }))
})
test('application, offer and a fee paid straight to the college by UPI', async () => {
  const pay = async () => good(await pub('/p/pay', { key })).list[0]; good(await asha(`/api/leads/${id}/application`, {}))
  good(await pub('/p/apply/save', { key, final: true, sure: true, values: { dob: '2005-03-02', address: '12 MG Road', pin: '411001', parent: 'Suresh', school10: 'City School', marks10: '82', school12: 'City College', stream: 'Science with maths', marks12: '78' } }))
  good(await asha(`/api/leads/${id}/stage`, { stage: 'Offer' })); assert.equal((await lead(`/api/leads/${id}/details`, { name: 'Ravi Kumar', course: 'BA History', intake: 'June 2027', languages: [] })).status, 409, 'a held seat keeps its course')
  good(await asha(`/api/leads/${id}/payments`, { purpose: 'First payment', amount: 30000, due: day(5) })); let p = await pay(); assert.equal(p.simulated, false); assert.equal((await pub('/p/pay/open', { key, id: p.id })).status, 503, 'no UPI ID yet')
  good(await boss('/api/settings', { ...good(await boss('/api/settings')), upi: 'sunrise.fees@bank', payee: 'Sunrise College' })); const u = good(await pub('/p/pay/open', { key, id: p.id })).upi; assert.match(u.link, /^upi:\/\/pay\?pa=sunrise\.fees%40bank&pn=Sunrise%20College&am=30000\.00&cu=INR&tn=EC-\d+$/)
  assert.equal((await pub('/p/pay/claim', { key, id: p.id, ref: '12' })).status, 400); good(await pub('/p/pay/claim', { key, id: p.id, ref: '412345678901' })); p = await pay(); assert.equal(p.status, 'due', 'a claim is not a payment')
  assert.notEqual((await asha(`/api/payments/${p.id}`, { action: 'office', note: p.claim })).status, 200); assert.equal((await asha(`/api/payments/${p.id}`, { action: 'cancel' })).status, 409)
  good(await lead(`/api/payments/${p.id}`, { action: 'notfound' })); assert.equal((await pay()).claim, null); assert.match(good(await pub('/p/my/messages', { key })).list.at(-1).body, /could not find/); good(await pub('/p/pay/claim', { key, id: p.id, ref: '4123 4567 8902' }))
  const r = await Promise.all([1, 2].map(() => lead(`/api/payments/${p.id}`, { action: 'office', note: '412345678902' }))); assert.deepEqual(r.map(x => x.status).sort(), [200, 409]); p = await pay(); assert.equal(p.method, 'By UPI, checked by the office'); assert.match(p.receipt, /^EC-/); assert.equal((await see()).stage, 'Enrolled')
  const again = good(await lead('/api/leads', { name: 'Uma Second', phone: '9000011103', course: 'BSc Physics', source: 'Friend', proof: 'Form 2', under18: false })).id, k2 = good(await lead(`/api/leads/${again}/link`, {})).url.split('#')[1]; good(await lead(`/api/leads/${again}/payments`, { purpose: 'Other fee', amount: 100, due: day(2) })); const q = good(await pub('/p/pay', { key: k2 })).list[0]
  assert.equal((await pub('/p/pay/claim', { key: k2, id: q.id, ref: '412345678902' })).status, 409, 'one bank transfer pays for one thing')
})
test('a parent agrees on the page, and a person checks their ID on video', async () => {
  const y = good(await asha('/api/leads', { name: 'Young Test', phone: '9000011104', course: 'BA History', source: 'Walk-in', proof: 'Came with mother', under18: true })).id; assert.equal((await asha(`/api/leads/${y}/call`, {})).status, 409); assert.equal((await asha(`/api/leads/${y}/video`, {})).status, 409)
  const k = good(await asha(`/api/leads/${y}/link`, {})).url.split('#')[1]; good(await asha(`/api/leads/${y}/parent`, { how: 'request' })); assert.equal((await pub('/p/parent', { key: k, action: 'agree', name: 'Rekha', as: 'mother' })).status, 400); good(await pub('/p/parent', { key: k, action: 'agree', name: 'Rekha', as: 'mother', sure: true }))
  assert.equal((await asha(`/api/leads/${y}/call`, {})).status, 409); const v = good(await asha(`/api/leads/${y}/video`, {})); good(await asha(`/api/leads/${y}/parent`, { how: 'video' })); good(await asha(`/api/video/${v.room}/end`, {})); good(await asha(`/api/leads/${y}/call`, {}))
  assert.match((await see(y)).consents.find((c: any) => c.kind === 'parent').proof, /Rekha, mother.*ID seen on a video call by Asha Rao/)
})
test('web inquiry, walk-in and chat need nothing else, and give no link to a stranger', async () => {
  const r = await pub('/p/inquiry', { name: 'Web Person', phone: '9000011105', course: 'BSc Physics', languages: ['Hindi'], adult: true, agree: true }); assert.deepEqual(good(r), { ok: true })
  const l = good(await lead('/api/leads?q=Web+Person')).rows[0]; assert.ok(l); const e = (await see(l.id, lead)).events; assert.equal(e.length, 1, 'no invented reply'); assert.equal((await pub('/p/inquiry', { name: 'Closed', phone: '9000011106', course: 'Nope', adult: true, agree: true })).status, 400)
  const c = good(await pub('/p/inquiry', { name: 'Chat Person', phone: '9000011107', course: 'BSc Physics', adult: true, agree: true, channel: 'webchat' })); good(await pub('/p/chat', { chat: c.chat, text: 'What are the fees?' })); assert.ok(good(await pub('/p/chat/read', c)).some((m: any) => /₹90,000/.test(m.body)))
})
test('closing a course hides it from new students only', async () => {
  const c = good(await boss('/api/courses')).find((x: any) => x.name === 'BA History'); good(await boss('/api/courses', { ...c, open: false })); assert.deepEqual(good(await pub('/p/start')).courses.slice(8), ['BSc Physics']); assert.equal((await pub('/p/inquiry', { name: 'Late', phone: '9000011108', course: 'BA History', adult: true, agree: true })).status, 400); good(await boss('/api/courses', { ...c, open: true }))
})
test('reports, spending and handing a student over', async () => {
  const r = good(await boss('/api/reports')); assert.equal(r.received, 30000); assert.equal(r.total.enrolled, 1); assert.equal(r.groups.Source.reduce((n: number, x: any) => n + x.leads, 0), r.total.leads); assert.equal(r.groups.Counsellor.find((x: any) => x.name === 'Asha Rao').enrolled, 1)
  assert.equal(good(await boss(`/api/reports?from=${day(1)}`)).total.leads, 0); assert.equal(good(await boss(`/api/reports?from=${day(0)}&to=${day(0)}`)).total.leads, r.total.leads); assert.equal((await boss("/api/reports?from=2027-01-01'--")).status, 400); assert.equal((await asha('/api/reports')).status, 403); assert.doesNotMatch(JSON.stringify(r), /Ravi|90000/)
  good(await boss('/api/spend', { source: 'Phone call', amount: 500 })); assert.equal(good(await boss('/api/admissions')).sources.find((x: any) => x.source === 'Phone call').spend, 500); assert.equal((await lead('/api/spend', { source: 'x', amount: 1 })).status, 403)
  const s = good(await lead('/api/team')).staff.find((x: any) => x.name === 'Bela Sen'); good(await lead(`/api/leads/${id}/assign`, { to: s.id })); assert.equal((await asha(`/api/leads/${id}`)).status, 404); good(await bela(`/api/leads/${id}`)); good(await lead(`/api/leads/${id}/assign`, { to: good(await lead('/api/team')).staff.find((x: any) => x.name === 'Asha Rao').id }))
  const a = good(await admin('/api/people')).people.find((u: any) => u.name === 'Asha Rao'); assert.equal((await admin(`/api/people/${a.id}/job`, { team: 1, limit: 10, courses: [], languages: [] })).status, 409, 'open students must be handed over first'); good(await admin(`/api/people/${a.id}/job`, { team, limit: 30, courses: ['BSc Physics', 'BA History'], languages: ['Hindi'] }))
  assert.equal(good(await boss('/api/audit/check')).broken, null)
})
