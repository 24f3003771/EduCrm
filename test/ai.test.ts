// Every AI tool against a stand-in that sometimes lies. It also shows exactly what would leave the PC. Run: npm run test:ai
import { before, test } from 'node:test'
import assert from 'node:assert/strict'
import https from 'node:https'
import { readFileSync } from 'node:fs'
const [STAFF, PUBLIC] = (process.env.PORTS ?? '28443,28444').split(',').map(Number) as [number, number]
const pass = readFileSync('secrets/app/demo_password', 'utf8').trim(), wait = (ms: number) => new Promise(r => setTimeout(r, ms))
function call(port: number, path: string, body?: any, o: { device?: string; cookie?: string; raw?: Buffer; headers?: any } = {}): Promise<{ status: number; body: any; cookie?: string }> {
  return new Promise((ok, no) => { const data = o.raw ?? (body === undefined ? undefined : Buffer.from(JSON.stringify(body))), d = `secrets/devices/${o.device}`
    const r = https.request({ host: 'localhost', port, path, method: data ? 'POST' : 'GET', rejectUnauthorized: false, ...(o.device ? { cert: readFileSync(`${d}.crt`), key: readFileSync(`${d}.key`) } : {}), headers: { 'x-educrm': '1', ...(data ? { 'content-type': o.raw ? 'image/jpeg' : 'application/json', 'content-length': data.length } : {}), ...(o.cookie ? { cookie: o.cookie } : {}), ...o.headers } }, s => { let t = ''; s.on('data', x => (t += x)); s.on('end', () => { let b: any = null; try { b = JSON.parse(t) } catch {} ; ok({ status: s.statusCode!, body: b, cookie: s.headers['set-cookie']?.[0]?.split(';')[0] }) }) })
    r.on('error', no); r.end(data) })
}
const login = async (who: string, device: string) => { const r = await call(STAFF, '/api/login', { email: `${who}@educrm.test`, password: pass }, { device }); assert.equal(r.status, 200); return (p: string, b?: any) => call(STAFF, p, b, { device, cookie: r.cookie }) }

const pub = (p: string, b?: any) => call(PUBLIC, p, b), asked = async () => (await (await fetch(`http://127.0.0.1:${process.env.CHECK_META ?? 29090}/asked`)).json()) as any[]
async function until<T>(f: () => Promise<T>, what: string, ms = 15e3) { const end = Date.now() + ms; for (;;) { const x = await f(); if (x) return x; if (Date.now() > end) throw new Error(`Timed out: ${what}`); await wait(200) } }
let priya: any, kavya: any, sameer: any, neha: any, vikram: any, id = 0
const find = async (who: any, name: string) => (await who(`/api/leads?q=${encodeURIComponent(name)}`)).body.rows[0]?.id as number
before(async () => { [priya, kavya, sameer, neha, vikram] = await Promise.all([login('priya', 'desk-4-pc'), login('kavya', 'desk-7-pc'), login('sameer', 'desk-1-pc'), login('neha', 'desk-2-pc'), login('vikram', 'desk-3-pc')]); id = await find(priya, 'Ananya Kulkarni') })

test('the brief hides who it is about and drops a point nobody said', async () => {
  const r = await priya(`/api/leads/${id}/ai/brief`, {}); assert.equal(r.status, 200, JSON.stringify(r.body)); assert.match(r.body.summary, /^Ananya wants/); assert.match(r.body.say, /this is Priya/); assert.equal(r.body.points.length, 1); assert.equal(r.body.dropped, 1)
  const q = (await asked()).at(-1); assert.equal(q.model, 'claude-opus-5-6'); assert.doesNotMatch(q.text, /Ananya|Kulkarni|Priya|Nair|•|@|[6-9]\d{9}/); assert.match(q.text, /\[Student\]/)
})
test('a drafted reply is never sent, and invented amounts and promises are flagged', async () => {
  const n = (await priya(`/api/leads/${id}`)).body.events.length, a = await priya(`/api/leads/${id}/ai/reply`, { wish: '', language: 'Hindi', channel: 'whatsapp' }); assert.equal(a.status, 200); assert.match(a.body.text, /Ananya.*₹2,33,500/); assert.deepEqual(a.body.warnings, [])
  assert.match((await asked()).at(-1).system, /in Hindi/); const b = await priya(`/api/leads/${id}/ai/reply`, { wish: 'TRAP call 98765 01234' }); assert.equal(b.body.warnings.length, 2, JSON.stringify(b.body)); assert.doesNotMatch((await asked()).at(-1).text, /98765/)
  assert.equal((await priya(`/api/leads/${id}`)).body.events.length, n)
})
test('a message is translated only for its own student', async () => {
  const e = (await priya(`/api/leads/${id}`)).body.events.find((x: any) => x.direction === 'in' && x.body); assert.equal((await priya(`/api/leads/${id}/ai/translate`, { event: e.id, to: 'English' })).body.text, 'Can you send the fee details?')
  const other = (await priya('/api/leads')).body.rows.find((x: any) => x.id !== id && x.clock.allowed).id; assert.equal((await priya(`/api/leads/${other}/ai/translate`, { event: e.id })).status, 404)
})
test('AI is no way around who may see a student', async () => {
  for (const p of ['brief', 'reply', 'translate']) { assert.equal((await kavya(`/api/leads/${id}/ai/${p}`, {})).status, 404); assert.equal((await vikram(`/api/leads/${id}/ai/${p}`, {})).status, 403); assert.equal((await neha(`/api/leads/${id}/ai/${p}`, {})).status, 403) }
  assert.equal((await call(STAFF, `/api/leads/${id}/ai/brief`, {})).status, 403)
  await pub('/p/inquiry', { name: 'Young Person', phone: '9000088801', course: 'MBA', languages: ['Marathi'], adult: false, agree: true }); const y = await find(sameer, 'Young Person'), n = (await asked()).length; assert.equal((await sameer(`/api/leads/${y}/ai/brief`, {})).status, 409); assert.equal((await asked()).length, n)
})
test('web chat: answers in chat, hands over, and an amount off the sheet never reaches a student', async () => {
  const c = (await pub('/p/inquiry', { name: 'Chat Visitor', phone: '9000088802', course: 'BBA', adult: true, agree: true, channel: 'webchat' })).body, read = async () => (await pub('/p/chat/read', c)).body.filter((m: any) => m.direction === 'out')
  const say = async (text: string) => { const n = (await read()).length; await pub('/p/chat', { chat: c.chat, text }); return until(async () => { const x = await read(); return x.length > n && x.at(-1) }, text) as Promise<any> }
  const a = await say('BBA ki fees kitni hai?'); assert.ok(a.ai); assert.match(a.body, /₹3,00,000/); assert.doesNotMatch((await asked()).at(-1).text, /Chat Visitor|9000088802/)
  assert.match((await say('Any discount?')).body, /counsellor will answer/)
  const t = await say('TRAP what is the total fee'); assert.equal(t.ai, false); assert.match(t.body, /₹3,00,000/, 'the plain course sheet answer is used instead')
  const b = await say('BREAK-AI fees?'); assert.equal(b.ai, false); assert.match(b.body, /₹3,00,000/, 'an AI failure falls back too')
  const l = await find(sameer, 'Chat Visitor'); assert.ok((await sameer(`/api/leads/${l}`)).body.events.some((e: any) => e.title === 'AI assistant asked for a counsellor'))
  await sameer(`/api/leads/${l}/message`, { channel: 'webchat', text: 'Hello, I am here' }); const n = (await asked()).length; await pub('/p/chat', { chat: c.chat, text: 'fees again?' }); await wait(1500); assert.equal((await asked()).length, n, 'AI stays quiet while a person is answering')
})
test('someone typing a known student’s number gets nothing from the old conversation', async () => {
  await pub('/p/inquiry', { name: 'Known One', phone: '9000088803', course: 'MBA', adult: true, agree: true, text: 'SECRET-HISTORY' }); const c = (await pub('/p/inquiry', { name: 'Known One', phone: '9000088803', course: 'BBA', adult: true, agree: true, channel: 'webchat' })).body
  await pub('/p/chat', { chat: c.chat, text: 'fees?' }); await until(async () => (await pub('/p/chat/read', c)).body.some((m: any) => m.ai), 'answer'); const q = (await asked()).at(-1).text; assert.doesNotMatch(q, /SECRET-HISTORY/)
})
test('document checks are off at first, then work only on photos sent after the student was told', async () => {
  await pub('/p/inquiry', { name: 'Doc Person', phone: '9000088804', course: 'MBA', adult: true, agree: true }); const l = await find(sameer, 'Doc Person'); assert.equal((await sameer(`/api/leads/${l}/documents`, { kinds: ['Marksheet'] })).status, 200)
  const key = await until(async () => JSON.stringify((await pub('/p/demo/received', { phone: '9000088804' })).body).match(/documents#([\w-]+)/)?.[1], 'link') as string, page = async () => (await pub('/p/documents', { key })).body, d = (await page()).list[0].id, ask = () => sameer(`/api/documents/${d}/ai`, {})
  const send = (told: boolean) => call(PUBLIC, `/p/documents/${d}`, undefined, { raw: Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(5000, 7)]), headers: { 'x-link-key': key, ...(told ? { 'x-ai-told': '1' } : {}) } }), set = (k: string, enabled: boolean) => vikram('/api/ai/feature', { key: k, enabled })
  assert.equal((await ask()).status, 404); assert.equal((await page()).ai, false); assert.equal((await send(false)).status, 200)
  assert.equal((await priya('/api/ai/feature', { key: 'documents', enabled: true })).status, 403); assert.equal((await set('documents', true)).status, 200); assert.equal((await page()).ai, true); assert.equal((await ask()).status, 409, 'the older photo stays private')
  assert.equal((await send(true)).status, 200); const r = await ask(); assert.equal(r.status, 200, JSON.stringify(r.body)); assert.deepEqual([r.body.right, r.body.readable, r.body.uncovered], [true, true, true]); assert.equal((await asked()).at(-1).messages[0].content[0].source.media_type, 'image/jpeg')
  await set('documents', false); assert.equal((await ask()).status, 409); await set('brief', false); assert.equal((await priya(`/api/leads/${id}/ai/brief`, {})).status, 409); await set('brief', true)
})
test('the admin sees use and cost, and the daily limit really stops requests', async () => {
  assert.equal((await vikram('/api/ai/check', {})).body.health, 'Connected'); const a = (await vikram('/api/ai')).body, b = a.list.find((x: any) => x.key === 'brief'); assert.ok(b.month >= 1 && b.cost > 0); assert.ok(a.list.find((x: any) => x.key === 'chat').failed >= 1); assert.equal((await priya('/api/ai')).status, 403)
  const rs = await Promise.all(Array.from({ length: a.limit }, () => priya(`/api/leads/${id}/ai/brief`, {}))); assert.ok(rs.some(r => r.status === 429)); assert.ok((await vikram('/api/ai')).body.today <= a.limit)
})
