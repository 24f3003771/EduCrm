// Applications, seats, payments, visits, automatic follow-ups, agents and ad leads, on a separate copy. Run: npm run test:admission
import { before, test } from 'node:test'
import assert from 'node:assert/strict'
import https from 'node:https'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
const [STAFF, PUBLIC] = (process.env.PORTS ?? '28443,28444').split(',').map(Number) as [number, number]
const pass = readFileSync('secrets/app/demo_password', 'utf8').trim(), wait = (ms: number) => new Promise(r => setTimeout(r, ms))
type Res = { status: number; body: any; raw: string; cookie?: string }
function call(port: number, path: string, body?: any, device?: string, cookie?: string): Promise<Res> {
  return new Promise((ok, no) => { const data = body === undefined ? undefined : JSON.stringify(body), d = `secrets/devices/${device}`
    const r = https.request({ host: 'localhost', port, path, method: data ? 'POST' : 'GET', rejectUnauthorized: false, ...(device ? { cert: readFileSync(`${d}.crt`), key: readFileSync(`${d}.key`) } : {}), headers: { 'x-educrm': '1', ...(cookie ? { cookie } : {}), ...(data ? { 'content-type': 'application/json', 'content-length': Buffer.byteLength(data) } : {}) } }, s => { let raw = ''; s.on('data', x => (raw += x)); s.on('end', () => { let b: any = null; try { b = JSON.parse(raw) } catch {} ; ok({ status: s.statusCode!, body: b, raw, cookie: s.headers['set-cookie']?.[0]?.split(';')[0] }) }) })
    r.on('error', no); r.end(data) })
}
const login = async (who: string, device: string) => { const r = await call(STAFF, '/api/login', { email: `${who}@educrm.test`, password: pass }, device); assert.equal(r.status, 200, r.raw); return (p: string, b?: any) => call(STAFF, p, b, device, r.cookie) }
const pub = (p: string, b?: any) => call(PUBLIC, p, b), good = (r: Res) => { assert.equal(r.status, 200, r.raw); return r.body }
const dc = (...a: string[]) => execFileSync('docker', ['compose', '-p', process.env.CHECK_NAME ?? 'educrm-check', '--project-directory', '.', '-f', 'docker-compose.yml', '-f', 'test/clean.compose.yml', ...a], { stdio: ['ignore', 'pipe', 'pipe'] }).toString().trim()
const sql = (q: string) => dc('exec', '-T', 'db', 'psql', '-U', 'educrm_owner', 'educrm', '-Atc', q)
/** Runs the follow-up job as if it were noon in India, some days from now. */
const auto = (days: number, hour = 12) => { const d = new Date(Date.now() + 5.5 * 3600e3 + days * 86400e3).toISOString().slice(0, 10); return Number(dc('exec', '-T', 'app', 'node', '--input-type=module', '-e', `const m=await import('/app/server/auto.ts'); console.log('n='+await m.runAuto(new Date('${d}T${String(hour).padStart(2, '0')}:00:00+05:30'))); process.exit(0)`).match(/n=(\d+)/)![1]) }
const day = (n: number) => new Date(Date.now() + 5.5 * 3600e3 + n * 86400e3).toISOString().slice(0, 10)
let priya: any, kavya: any, sameer: any, neha: any, vikram: any, n = 9000044000
const person = async (name: string, more: any = {}) => { const phone = String(n++); good(await pub('/p/inquiry', { name, phone, course: 'MBA', languages: ['Marathi'], adult: true, agree: true, ...more })); await wait(150); sql(`update leads set team_id=(select team_id from users where email='sameer@educrm.test'), owner_id=(select id from users where email='priya@educrm.test') where name='${name}'`); return { name, phone, id: Number(sql(`select id from leads where name='${name}'`)), key: good(await pub('/p/demo/received', { phone })).map((m: any) => m.text.match(/my#(\S+)/)?.[1]).find(Boolean) as string } }
const lead = async (id: number) => good(await sameer(`/api/leads/${id}`))
const full = { dob: '2005-03-02', address: '12 MG Road, Pune', pin: '411001', parent: 'Suresh', school10: 'City School', marks10: '82', school12: 'City College', stream: 'Commerce with maths', marks12: '78.5', degree: 'BCom, Pune', marksdegree: '66' }
before(async () => { [priya, kavya, sameer, neha, vikram] = await Promise.all([login('priya', 'desk-4-pc'), login('kavya', 'desk-7-pc'), login('sameer', 'desk-1-pc'), login('neha', 'desk-2-pc'), login('vikram', 'desk-3-pc')]) })

test('new staff pages check device and role', async () => {
  for (const p of ['/api/seats', '/api/payments', '/api/slots', '/api/auto', '/api/agents']) { assert.equal((await call(STAFF, p)).status, 403, p); assert.equal((await vikram(p)).status, 403, p); assert.equal((await pub(p)).status, 404, p) }
  for (const p of ['/api/auto', '/api/agents']) for (const w of [priya, sameer]) assert.equal((await w(p)).status, 403, p)
  assert.equal((await priya('/api/seats', { name: 'MBA', seats: 1 })).status, 403); assert.equal((await priya('/api/slots', {})).status, 403); assert.equal((await pub('/p/my', { key: 'x'.repeat(43) })).status, 404)
})
test('application: saved half-way, sent once, encrypted, readable only by its own team', async () => {
  const s = await person('Apply Person'); assert.equal(good(await pub('/p/my', { key: s.key })).steps[0].state, 'todo')
  const half = good(await pub('/p/apply/save', { key: s.key, values: { address: full.address, pin: '12' } })); assert.equal(half.problems[0].key, 'pin'); assert.equal(good(await pub('/p/apply', { key: s.key })).values.address, full.address)
  assert.equal((await pub('/p/apply/save', { key: s.key, values: { address: 'x' }, final: true, sure: true })).status, 400); assert.equal((await pub('/p/apply/save', { key: s.key, values: full, final: true })).status, 400)
  const r = await Promise.all([1, 2].map(() => pub('/p/apply/save', { key: s.key, values: full, final: true, sure: true }))); assert.deepEqual(r.map(x => x.status).sort(), [200, 409])
  const l = await lead(s.id); assert.equal(l.stage, 'Applied'); assert.equal(l.events.filter((e: any) => e.title === 'Application sent').length, 1); assert.equal(good(await sameer(`/api/leads/${s.id}/documents`)).list.length, 3)
  assert.deepEqual(good(await pub('/p/apply', { key: s.key })).values, {}); assert.equal(sql(`select position('MG Road'::bytea in answers) from applications where lead_id=${s.id}`), '0')
  assert.match((await sameer(`/api/leads/${s.id}/application/open`, {})).raw, /12 MG Road/); assert.equal((await neha(`/api/leads/${s.id}/application/open`, {})).status, 403)
  const other = [priya, kavya][(await priya(`/api/leads/${s.id}`)).status === 200 ? 1 : 0]; assert.equal((await other(`/api/leads/${s.id}/application/open`, {})).status, 404); assert.equal((await other(`/api/leads/${s.id}/payments`)).status, 404)
  good(await sameer(`/api/leads/${s.id}/application`, { action: 'return', note: 'Check marks, call 98765 43210' })); const a = good(await pub('/p/apply', { key: s.key })); assert.equal(a.status, 'returned'); assert.match(a.note, /number hidden/); assert.equal(a.values.pin, '411001'); good(await pub('/p/apply/save', { key: s.key, values: full, final: true, sure: true }))
})
test('a date of birth under 18 locks the application until a parent agrees', async () => {
  const s = await person('Young Person', { course: 'BBA' }), r = await pub('/p/apply/save', { key: s.key, values: { ...full, dob: `${new Date().getFullYear() - 16}-01-01` }, final: true, sure: true }); assert.equal(r.status, 409); assert.match(r.body.message, /parent/)
  assert.equal(sql(`select under18 from leads where id=${s.id}`), 't'); assert.equal((await pub('/p/apply', { key: s.key })).status, 409); assert.equal((await pub('/p/book', { key: s.key })).status, 409); assert.equal((await sameer(`/api/leads/${s.id}/application`, {})).status, 409)
})
test('the last seat cannot be given away twice', async () => {
  const [a, b] = [await person('Seat One'), await person('Seat Two')], c = good(await neha('/api/seats')).find((x: any) => x.name === 'MBA'); good(await neha('/api/seats', { name: 'MBA', seats: c.offers + c.enrolled + 1 }))
  const r = await Promise.all([a, b].map(x => sameer(`/api/leads/${x.id}/stage`, { stage: 'Offer' }))); assert.deepEqual(r.map(x => x.status).sort(), [200, 409]); assert.match(r.find(x => x.status === 409)!.body.message, /seats are taken/)
  const won = r[0]!.status === 200 ? a : b, lost = won === a ? b : a; good(await sameer(`/api/leads/${won.id}/stage`, { stage: 'Enrolled' })); good(await sameer(`/api/leads/${won.id}/stage`, { stage: 'Lost', reason: 'Fees too high' })); good(await sameer(`/api/leads/${lost.id}/stage`, { stage: 'Offer' })); good(await neha('/api/seats', { name: 'MBA', seats: null }))
})
test('payments: never above the course fee, paid once, and the first one enrols', async () => {
  const s = await person('Paying Person'), ask = (b: any, w = sameer) => w(`/api/leads/${s.id}/payments`, { due: day(5), ...b }), list = async () => good(await sameer(`/api/leads/${s.id}/payments`)).list
  good(await sameer(`/api/leads/${s.id}/stage`, { stage: 'Offer' }))
  for (const b of [{ purpose: 'First payment', amount: 640001 }, { purpose: 'First payment', amount: -5 }, { purpose: 'First payment', amount: 1.5 }, { purpose: 'Bribe', amount: 5 }, { purpose: 'Instalment', amount: 100, parts: 40 }, { purpose: 'First payment', amount: 100, due: '2020-01-01' }]) assert.ok((await ask(b)).status >= 400, JSON.stringify(b))
  good(await ask({ purpose: 'First payment', amount: 160000 })); const r = await Promise.all([1, 2].map(() => ask({ purpose: 'Instalment', amount: 480000, parts: 4 }))); assert.deepEqual(r.map(x => x.status).sort(), [200, 409])
  const all = await list(); assert.equal(all.length, 5); assert.equal(all.reduce((t: number, p: any) => t + p.amount, 0), 640000); assert.ok(all.every((p: any) => p.simulated))
  const first = all.find((p: any) => p.purpose === 'First payment'), other = await person('Other Payer'); assert.equal((await pub('/p/demo/pay', { key: other.key, id: first.id })).status, 404)
  const paid = await Promise.all([1, 2].map(() => pub('/p/demo/pay', { key: s.key, id: first.id }))); assert.deepEqual(paid.map(x => x.status).sort(), [200, 409]); const l = await lead(s.id); assert.equal(l.stage, 'Enrolled'); assert.equal(l.events.filter((e: any) => /^Paid/.test(e.title)).length, 1)
  const next = (await list()).find((p: any) => p.status === 'due'), who = (await priya(`/api/leads/${s.id}`)).status === 200 ? priya : kavya; assert.notEqual((await who(`/api/payments/${next.id}`, { action: 'office', note: 'S-1' })).status, 200); good(await sameer(`/api/payments/${next.id}`, { action: 'office', note: 'S-1' })); assert.equal((await sameer(`/api/payments/${next.id}`, { action: 'cancel' })).status, 409)
  assert.match(good(await pub('/p/pay', { key: s.key })).list.find((p: any) => p.id === first.id).receipt, /^EC-\d+/); assert.ok(good(await neha('/api/payments')).sum.paid >= 280000); assert.doesNotMatch((await neha('/api/payments')).raw, /90000440/)
})
test('a student who finds no time says when to call, and asking again moves it', async () => {
  const a = await person('Call Asker'), open = () => sql(`select count(*) from followups where lead_id=${a.id} and done_at is null and what like 'Counselling call, asked%'`)
  assert.ok(good(await pub('/p/book', { key: a.key })).slots.some((x: any) => x.kind === 'Counselling call'), 'sample times are open')
  for (const slot of ['morning', 'evening']) { const at = new Date(good(await pub('/p/book/act', { key: a.key, action: 'ask', slot })).at); assert.ok(+at > Date.now() && +at < Date.now() + 2 * 86400e3); assert.equal(open(), '1') }
  assert.equal((await pub('/p/book/act', { key: a.key, action: 'ask', slot: 'toString' })).status, 400)
})
test('visits: one place goes to one student, reception checks in, closing frees and tells', async () => {
  const [a, b] = [await person('Visit One'), await person('Visit Two')]; assert.equal(good(await sameer('/api/slots', { kind: 'Campus visit', day: day(2), from: '10:00', to: '12:00', minutes: 60, places: 1, place: 'Main gate' })).added, 2); assert.equal((await sameer('/api/slots', { kind: 'Campus visit', day: day(2), from: '10:00', to: '12:00', minutes: 60, places: 1, place: 'Main gate' })).status, 409)
  const slot = good(await pub('/p/book', { key: a.key })).slots.find((x: any) => x.place === 'Main gate').id, r = await Promise.all([a, b].map(x => pub('/p/book/act', { key: x.key, id: slot }))); assert.deepEqual(r.map(x => x.status).sort(), [200, 409])
  const won = r[0]!.status === 200 ? a : b, lost = won === a ? b : a, mine = good(await pub('/p/book', { key: won.key })).mine[0]; assert.match(mine.qr, /^data:image/); assert.equal((await pub('/p/book/act', { key: won.key, id: slot + 1 })).status, 409, 'one of a kind'); assert.equal((await pub('/p/book/act', { key: lost.key, action: 'cancel', id: mine.id })).status, 409)
  assert.match((await priya('/api/bookings/checkin', { code: mine.code })).body.message, /booking is for/); sql(`update slots set starts_at=now() where id=${slot}`); const c = good(await priya('/api/bookings/checkin', { code: mine.code.toLowerCase() })); assert.equal(c.first, 'Visit'); assert.equal(c.again, false); assert.doesNotMatch(JSON.stringify(c), /One|Two/); assert.equal(good(await priya('/api/bookings/checkin', { code: mine.code })).again, true); assert.equal((await priya('/api/bookings/checkin', { code: 'AAAAAAAA' })).status, 404)
  good(await pub('/p/book/act', { key: lost.key, id: slot + 1 })); assert.equal(good(await sameer(`/api/slots/${slot + 1}/cancel`, {})).told, 1); await wait(500); assert.ok(good(await pub('/p/demo/received', { phone: lost.phone })).some((m: any) => /cancelled/.test(m.text))); assert.equal(good(await pub('/p/book', { key: lost.key })).mine.length, 0)
})
test('automatic follow-up: right day, daytime only, stops on a reply, a stop request and switch-off', async () => {
  const quiet = good(await neha('/api/auto'))[0], put = (b: any) => neha('/api/auto', { key: 'quiet', steps: quiet.steps, on: true, ...b })
  good(await put({ on: false })) // the browser walk may have left it on
  for (const text of ['Call 9876543210', 'See https://evil.test', 'Your placement is guaranteed']) assert.equal((await put({ steps: [{ days: 1, text }] })).status, 400, text)
  assert.equal((await put({ steps: [{ days: 3, text: 'a' }, { days: 2, text: 'b' }] })).status, 400)
  const before = await person('Old Quiet'); good(await sameer(`/api/leads/${before.id}/message`, { channel: 'whatsapp', text: 'Hello' })); good(await put({}))
  const [a, b, c] = [await person('Quiet A'), await person('Quiet B'), await person('Quiet C')]; for (const x of [a, b, c]) good(await sameer(`/api/leads/${x.id}/message`, { channel: 'whatsapp', text: 'Hello' }))
  const got = async (id: number) => (await lead(id)).events.filter((e: any) => e.title === 'Automatic follow-up').length
  auto(0); good(await pub('/p/demo/send', { channel: 'whatsapp', phone: b.phone, text: 'Yes, I saw it' })); good(await pub('/p/my-data/act', { key: c.key, action: 'stop' }))
  assert.equal(auto(2, 21), 0, 'not at night'); assert.equal(auto(2), 1); assert.equal(auto(2), 0); assert.deepEqual([await got(a.id), await got(b.id), sql(`select count(*) from events where lead_id=${c.id} and title='Automatic follow-up'`), await got(before.id)], [1, 0, '0', 0])
  assert.ok(!(await lead(a.id)).events.some((e: any) => /#\S{20}/.test(e.body))); assert.equal(auto(4), 1); assert.equal(auto(5), 0); assert.equal(good(await neha('/api/auto'))[0].replied, quiet.replied + 1)
  const d = await person('Quiet D'); good(await sameer(`/api/leads/${d.id}/message`, { channel: 'whatsapp', text: 'Hello' })); auto(0); good(await put({ on: false })); assert.equal(auto(2), 0)
})
test('agents: first touch gets the credit, the rate is fixed then, and no names are shared', async () => {
  const m = good(await neha('/api/agents', { name: 'Ravi Classes', rate: 5000 })), code = m.link.split('ref=')[1], id = good(await neha('/api/agents')).list.find((x: any) => x.name === 'Ravi Classes').id, page = () => pub('/p/agent', { key: m.page.split('#')[1] })
  const s = await person('Agent Student', { ref: code }), direct = await person('Direct Student'); good(await pub('/p/inquiry', { name: 'Direct Student', phone: direct.phone, course: 'MBA', adult: true, agree: true, ref: code })); await person('Bad Code', { ref: 'ZZZZZZ' })
  assert.equal(good(await page()).leads, 1); assert.equal((await lead(s.id)).agent, 'Ravi Classes'); good(await neha(`/api/agents/${id}`, { action: 'rate', rate: 9000 })); good(await sameer(`/api/leads/${s.id}/stage`, { stage: 'Enrolled' }))
  const p = await page(); assert.equal(p.body.earned, 5000); assert.doesNotMatch(p.raw, /Student|9000044/)
  const r = await Promise.all([1, 2].map(() => neha(`/api/agents/${id}`, { action: 'paid', amount: 4000, note: 'N1' }))); assert.deepEqual(r.map(x => x.status).sort(), [200, 409]); assert.equal((await neha(`/api/agents/${id}`, { action: 'paid', amount: 1001, note: 'N2' })).status, 409)
  good(await neha(`/api/agents/${id}`, { action: 'page' })); assert.equal((await page()).status, 404); good(await neha(`/api/agents/${id}`, { action: 'active', on: false })); await person('Late Ref', { ref: code }); assert.equal(good(await neha('/api/agents')).list.find((x: any) => x.name === 'Ravi Classes').leads, 1)
})
test('ad leads: a clear one becomes a lead, an unclear one waits in the inbox', async () => {
  good(await pub('/p/demo/ad', { where: 'ig', name: 'Insta Person', phone: '9000043001', city: 'Pune', course: 'BBA', adult: true, agree: true })); assert.equal(good(await neha('/api/leads?q=Insta+Person')).rows.length, 1)
  assert.equal(sql(`select l.source||'|'||(select proof from consents where lead_id=l.id limit 1) from leads l where name='Insta Person'`).split(',')[0], 'Instagram ads|Instagram ads')
  good(await pub('/p/demo/ad', { where: 'fb', name: 'No Consent', phone: '9000043002', course: 'BBA', adult: true, agree: false })); assert.equal(sql(`select count(*) from leads where name='No Consent'`), '0'); const i = await priya('/api/inbox'); assert.match(i.raw, /No Consent\. Did not clearly agree/); assert.doesNotMatch(i.raw, /9000043002/)
})
test('merging moves the application and payments, undo returns them, and deletion clears them', async () => {
  const a = await person('Twin First'); good(await pub('/p/inquiry', { name: 'Completely Different', phone: a.phone, course: 'MBA', languages: ['Marathi'], adult: true, agree: true })); const b = Number(sql(`select coalesce((select id from leads where name='Completely Different'),0)`)); assert.ok(b, 'a second record')
  sql(`insert into applications (lead_id,answers) values (${b},'x'); insert into payments (lead_id,purpose,amount,due_on) values (${b},'Other fee',5,current_date)`)
  const d = sql(`select id from duplicates where a=${a.id} and b=${b}`), at = () => sql(`select (select lead_id from applications where answers='x'::bytea)||','||(select lead_id from payments where amount=5)`); good(await sameer(`/api/duplicates/${d}`, { action: 'merge' })); assert.equal(at(), `${a.id},${a.id}`); good(await sameer(`/api/duplicates/${d}`, { action: 'undo' })); assert.equal(at(), `${b},${b}`)
  const s = await person('Forget Me'); good(await pub('/p/apply/save', { key: s.key, values: { address: 'Secret lane' } })); good(await sameer(`/api/leads/${s.id}/payments`, { purpose: 'Other fee', amount: 77, due: day(3) })); good(await pub('/p/my-data/act', { key: s.key, action: 'delete' }))
  assert.equal(sql(`select (select count(*) from applications where lead_id=${s.id})||','||(select status from payments where amount=77)`), '0,cancelled'); for (const p of ['/p/my', '/p/pay', '/p/apply', '/p/book']) assert.equal((await pub(p, { key: s.key })).status, 404, p)
})
test('costs: only real use is billed, sample use is apart, and only the manager sees or changes it', async () => {
  const a = good(await neha('/api/costs')), of = (x: any, k: string) => x.list.find((y: any) => y.key === k); assert.ok(of(a, 'server').cost > 0); assert.equal((await sameer('/api/costs')).status, 403)
  const who = await person('Cost Person'); sql(`insert into events (lead_id,channel,direction,title,simulated,delivery) values (${who.id},'whatsapp','out','x',false,'sent'),(${who.id},'whatsapp','out','x',false,'failed'),(${who.id},'whatsapp','out','x',true,null)`); sql(`insert into calls (id,lead_id,user_id,provider_id,seconds,ended_at) select 'cost1',${who.id},id,'cost1',61,now() from users where role='teamlead' limit 1`)
  const b = good(await neha('/api/costs')); assert.equal(of(b, 'first').used, of(a, 'first').used + 1); assert.ok(of(b, 'first').sample > of(a, 'first').sample); assert.equal(of(b, 'call').used, of(a, 'call').used + 2)
  const next = Object.fromEntries(b.prices.map((p: any) => [p.key, p.value])); assert.equal((await neha('/api/costs', { ...next, call: -1 })).status, 400); good(await neha('/api/costs', { ...next, call: 1.5 })); assert.equal(of(good(await neha('/api/costs')), 'call').price, 1.5); assert.equal(good(await neha('/api/costs?month=2026-01')).month, '2026-01')
})
