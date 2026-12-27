// Calls, SMS and missed calls through a stand-in for Exotel. Run: npm run test:exotel
import { before, test } from 'node:test'
import assert from 'node:assert/strict'
import https from 'node:https'
import { readFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
const [STAFF, PUBLIC] = process.env.PORTS!.split(',').map(Number) as [number, number], pass = readFileSync('secrets/app/demo_password', 'utf8').trim()
function call(port: number, path: string, body?: any, device?: string, cookie?: string): Promise<{ status: number; body: any; cookie?: string }> {
  return new Promise((ok, no) => { const data = body === undefined ? undefined : Buffer.from(JSON.stringify(body)), d = `secrets/devices/${device}`
    const r = https.request({ host: 'localhost', port, path, method: data ? 'POST' : 'GET', rejectUnauthorized: false, ...(device ? { cert: readFileSync(`${d}.crt`), key: readFileSync(`${d}.key`) } : {}), headers: { 'x-educrm': '1', ...(data ? { 'content-type': 'application/json', 'content-length': data.length } : {}), ...(cookie ? { cookie } : {}) } }, s => { let t = ''; s.on('data', x => (t += x)); s.on('end', () => { let b: any = null; try { b = JSON.parse(t) } catch {} ; ok({ status: s.statusCode!, body: b, cookie: s.headers['set-cookie']?.[0]?.split(';')[0] }) }) })
    r.on('error', no); r.end(data) })
}
const login = async (who: string, device: string) => { const r = await call(STAFF, '/api/login', { email: `${who}@educrm.test`, password: pass }, device); assert.equal(r.status, 200); return (p: string, b?: any) => call(STAFF, p, b, device, r.cookie) }
const pub = (p: string, b?: any) => call(PUBLIC, p, b), sent = async () => (await (await fetch(`http://127.0.0.1:${process.env.CHECK_META}/phone`)).json()) as any[]
const find = async (name: string) => Number(execFileSync('docker', ['exec', `${process.env.CHECK_NAME}-db-1`, 'psql', '-U', 'educrm_owner', '-d', 'educrm', '-Atc', `select id from leads where name='${name}'`]).toString().trim())
async function until<T>(f: () => Promise<T>, what: string, ms = 30e3): Promise<NonNullable<T>> { const end = Date.now() + ms; for (;;) { const x = await f().catch(() => null); if (x) return x as NonNullable<T>; if (Date.now() > end) throw new Error(`Timed out: ${what}`); await new Promise(r => setTimeout(r, 300)) } }
let priya: any, vikram: any, sameer: any
const lead = async (id: number) => (await priya(`/api/leads/${id}`)).body, state = async (id: string) => (await priya(`/api/calls/${id}`)).body
const inquire = async (name: string, phone: string) => { const r = await pub('/p/inquiry', { name, phone, course: 'MBA', languages: ['Marathi'], adult: true, agree: true }); assert.equal(r.status, 200, JSON.stringify(r.body)); const id = await until(() => find(name), name); const me = (await vikram('/api/people')).body.people.find((p: any) => p.name === 'Priya Nair').id; const a = await sameer(`/api/leads/${id}/assign`, { to: me }); assert.equal(a.status, 200, JSON.stringify(a.body)); return id }
const ring = (x: any) => fetch(`http://127.0.0.1:${process.env.CHECK_META}/exotel-in`, { method: 'POST', body: JSON.stringify({ Direction: 'inbound', ...x }) })
before(async () => { [sameer, priya, vikram] = await Promise.all([login('sameer', 'desk-1-pc'), login('priya', 'desk-4-pc'), login('vikram', 'desk-3-pc')]) })

test('a call rings the counsellor first, is never recorded, and is logged with its length', async () => {
  const me = (await vikram('/api/people')).body.people.find((p: any) => p.name === 'Priya Nair'), id = await inquire('Esha Exotel', '9000055501'); assert.equal((await vikram(`/api/people/${me.id}/phone`, { phone: '9000066601' })).status, 200)
  const c = (await priya(`/api/leads/${id}/call`, {})).body; assert.equal(c.hand, false); assert.equal(c.phone, undefined)
  const k = (await sent()).at(-1); assert.equal(k.From, '+919000066601'); assert.equal(k.To, '+919000055501'); assert.equal(k.CallerId, '08000000001'); assert.equal(k.Record, 'false'); assert.equal(k.CallType, 'trans')
  await until(async () => (await state(c.id)).state === 'going', 'going', 10e3)
  const over = await until(async () => { const x = await state(c.id); return x.state === 'ended' && x }, 'end'); assert.equal(over.ask, true, 'the length is not known yet'); assert.equal(over.real, true)
  assert.equal((await priya(`/api/calls/${c.id}/confirm`, { note: 'x' })).status, 400, 'nothing is guessed while the length is unknown')
  assert.equal((await until(async () => { const x = await state(c.id); return !x.ask && x }, 'length')).seconds, 75)
  assert.equal((await priya(`/api/calls/${c.id}/confirm`, { note: 'Talked fees', stage: 'Contacted' })).status, 200); assert.ok((await lead(id)).events.some((e: any) => e.title === 'Call, 1 min 15 sec'))
})
test('no answer, a slow length and a refusal are all handled', async () => {
  const [a, b, x] = [await inquire('Nita Noanswer', '9000055508'), await inquire('Sana Slow', '9000055507'), await inquire('Rahul Refused', '9000055509')]
  const m = (await priya(`/api/leads/${a}/call`, {})).body; assert.equal((await until(async () => { const s = await state(m.id); return s.state === 'ended' && s }, 'no answer')).seconds, 0)
  await priya(`/api/calls/${m.id}/confirm`, { note: '' }); assert.ok((await lead(a)).events.some((e: any) => e.title === 'Called, no answer'))
  const s = (await priya(`/api/leads/${b}/call`, {})).body; await until(async () => (await state(s.id)).state === 'ended', 'slow end')
  assert.equal((await priya(`/api/calls/${s.id}/confirm`, { note: 'Spoke', talked: true, minutes: 3 })).status, 200); assert.ok((await lead(b)).events.some((e: any) => e.title === 'Call, 3 min'))
  const r = await priya(`/api/leads/${x}/call`, {}); assert.equal(r.status, 502); assert.match(JSON.stringify(r.body), /KYC/); assert.match(r.body.message, /Exotel says: .* is not whitelisted/); assert.doesNotMatch(JSON.stringify(r.body), /55509/)
})
test('SMS carries the DLT details and is followed to delivery', async () => {
  const id = await find('Esha Exotel'), r = await priya(`/api/leads/${id}/message`, { channel: 'sms', text: 'Hello by SMS' }); assert.equal(r.status, 200, JSON.stringify(r.body)); assert.equal(r.body.simulated, false)
  const s = (await sent()).at(-1); assert.equal(s.To, '+919000055501'); assert.equal(s.From, 'TESTED'); assert.equal(s.DltEntityId, '110011'); assert.equal(s.DltTemplateId, '220022')
  await until(async () => (await lead(id)).events.some((e: any) => e.body === 'Hello by SMS' && e.delivery === 'delivered'), 'delivery')
})
test('missed calls come in once; old, answered and running calls do not', async () => {
  const listed = async () => JSON.stringify((await priya('/api/inbox')).body), calls = (x: string) => x.match(/Missed call/g)?.length ?? 0, had = calls(await listed()) // the sample data has one
  const id = await inquire('Mira Missed', '9000055511'), old = await inquire('Omar Old', '9000055512'), at = '2026-12-27 10:00:00', From = '09000055511'
  await ring({ Sid: 'run1', DateCreated: '2026-12-27 09:59:00', Status: 'in-progress', From }); await ring({ Sid: 'ans1', DateCreated: at, Status: 'completed', From, Details: { ConversationDuration: 40, Leg1Status: 'completed', Leg2Status: 'completed' } })
  await ring({ Sid: 'miss1', DateCreated: at, Status: 'no-answer', From, Details: { ConversationDuration: 0, Leg1Status: 'completed', Leg2Status: 'no-answer' } }); await ring({ Sid: 'miss2', DateCreated: at, Status: 'no-answer', From: '09000055599' })
  const missed = async () => (await lead(id)).events.filter((e: any) => /Missed call from Mira/.test(e.title)).length
  await until(async () => (await missed()) === 1, 'missed call', 45e3); await new Promise(r => setTimeout(r, 22e3)); assert.equal(await missed(), 1)
  assert.ok(!(await lead(old)).events.some((e: any) => /Missed/.test(e.title))); const inbox = await listed(); assert.equal(calls(inbox), had + 1); assert.doesNotMatch(inbox, /9000055599/)
})
