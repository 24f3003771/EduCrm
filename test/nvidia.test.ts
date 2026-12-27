// The free NVIDIA key against a stand-in: sample students work, real ones never leave the PC. Run: npm run test:nvidia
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
const pub = (p: string, b?: any) => call(PUBLIC, p, b), asked = async () => (await (await fetch(`http://127.0.0.1:${process.env.CHECK_META}/asked`)).json()) as any[]
const find = async (who: any, name: string) => (await who(`/api/leads?q=${encodeURIComponent(name)}`)).body.rows[0]?.id as number
const sql = (q: string) => execFileSync('docker', ['exec', `${process.env.CHECK_NAME}-db-1`, 'psql', '-U', 'educrm_owner', '-d', 'educrm', '-Atc', q]).toString().trim()
let priya: any, sameer: any, vikram: any, id = 0
before(async () => { [priya, sameer, vikram] = await Promise.all([login('priya', 'desk-4-pc'), login('sameer', 'desk-1-pc'), login('vikram', 'desk-3-pc')]); id = await find(priya, 'Ananya Kulkarni') })

test('a sample student works, without names or numbers', async () => {
  assert.equal((await priya(`/api/leads/${id}`)).body.aiOk, true)
  const r = await priya(`/api/leads/${id}/ai/brief`, {}); assert.equal(r.status, 200, JSON.stringify(r.body)); assert.match(r.body.summary, /^Ananya wants/); assert.equal(r.body.points.length, 1); assert.equal(r.body.dropped, 1)
  const q = (await asked()).at(-1); assert.equal(q.model, 'nvidia/nemotron-3.5-super-vl-120b-a12b'); assert.equal(q.chat_template_kwargs.enable_thinking, false); assert.equal(q.response_format.json_schema.strict, true); assert.doesNotMatch(JSON.stringify(q.messages), /Ananya|Kulkarni|Priya|Nair|[6-9]\d{9}/)
  const w = await priya(`/api/leads/${id}/ai/reply`, { language: 'Hinglish', channel: 'whatsapp' }); assert.equal(w.status, 200); assert.match(w.body.text, /Ananya/)
})
test('a real student never goes to the free service', async () => {
  const n = (await asked()).length; await pub('/p/inquiry', { name: 'Real Person', phone: '9000088811', course: 'MBA', languages: ['Marathi'], adult: true, agree: true }); const l = await find(sameer, 'Real Person'); assert.ok(l)
  assert.equal((await sameer(`/api/leads/${l}`)).body.aiOk, false)
  for (const p of ['brief', 'reply']) { const r = await sameer(`/api/leads/${l}/ai/${p}`, {}); assert.equal(r.status, 409); assert.match(r.body.error ?? r.body.message ?? JSON.stringify(r.body), /sample students/) }
  assert.equal((await asked()).length, n)
  sql(`update leads set merged_into=${id} where id=${l}`); assert.equal((await priya(`/api/leads/${id}/ai/brief`, {})).status, 409, 'a real record merged into a sample one'); assert.equal((await asked()).length, n); sql(`update leads set merged_into=null where id=${l}`)
})
test('web chat stays on the fee sheet, and the consent wording does not mention AI', async () => {
  const n = (await asked()).length, s = (await pub('/p/start')).body; assert.equal(s.ai, false); assert.doesNotMatch(JSON.stringify(s.wording), /AI service/)
  assert.equal((await vikram('/api/ai/feature', { key: 'chat', enabled: true })).status, 200); assert.equal((await pub('/p/start')).body.ai, false)
  const c = (await pub('/p/inquiry', { name: 'Chat Visitor', phone: '9000088812', course: 'BBA', adult: true, agree: true, channel: 'webchat' })).body; await pub('/p/chat', { chat: c.chat, text: 'fees kitni hai?' }); await new Promise(r => setTimeout(r, 2000))
  assert.ok((await pub('/p/chat/read', c)).body.some((m: any) => m.direction === 'out' && /₹/.test(m.body) && !m.ai)); assert.equal((await asked()).length, n)
})
test('the settings page says it is a free key, and the check works', async () => { assert.equal((await vikram('/api/ai/check', {})).body.health, 'Connected'); const a = (await vikram('/api/ai')).body; assert.equal(a.trial, true); assert.equal(a.cost, 0) })
test('the comparison runs on every model, also when one refuses the extra settings', () => {
  const out = execFileSync(process.execPath, ['test/compare-ai.ts'], { env: { ...process.env, NVIDIA_API_KEY: 'test-nv-key', NVIDIA_API: `http://127.0.0.1:${process.env.CHECK_META}/nv/v1`, COMPARE_OUT: 'test/shots/compare-test.md' } }).toString()
  assert.match(out, /super-vl-120b-a12b \| \d+ of 14/); assert.match(out, /inkling-2-small \| \d+ of 14/); assert.match(out, /glm-5\.3-flash \| \d+ of 14/); assert.doesNotMatch(out, /0\/1/)
})
