// Counselling for many universities: fees, the student's own permission, portal steps, and no money taken. Run: npm run test:university
import { before, test } from 'node:test'
import assert from 'node:assert/strict'
import https from 'node:https'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
const [STAFF, PUBLIC] = (process.env.PORTS ?? '28493,28494').split(',').map(Number) as [number, number]
const pass = readFileSync('secrets/app/demo_password', 'utf8').trim(), wait = (ms: number) => new Promise(r => setTimeout(r, ms))
type Res = { status: number; body: any; raw: string; cookie?: string }
function call(port: number, path: string, body?: any, device?: string, cookie?: string): Promise<Res> {
  return new Promise((ok, no) => { const data = body === undefined ? undefined : JSON.stringify(body), d = `secrets/devices/${device}`
    const r = https.request({ host: 'localhost', port, path, method: data ? 'POST' : 'GET', rejectUnauthorized: false, ...(device ? { cert: readFileSync(`${d}.crt`), key: readFileSync(`${d}.key`) } : {}), headers: { 'x-educrm': '1', ...(cookie ? { cookie } : {}), ...(data ? { 'content-type': 'application/json', 'content-length': Buffer.byteLength(data) } : {}) } }, s => { let raw = ''; s.on('data', x => (raw += x)); s.on('end', () => { let b = null; try { b = JSON.parse(raw) } catch {} ; ok({ status: s.statusCode!, body: b, raw, cookie: s.headers['set-cookie']?.[0]?.split(';')[0] }) }) })
    r.on('error', no); r.end(data) })
}
const login = async (who: string, device: string) => { const r = await call(STAFF, '/api/login', { email: `${who}@educrm.test`, password: pass }, device); assert.equal(r.status, 200, r.raw); return (p: string, b?: any) => call(STAFF, p, b, device, r.cookie) }
const pub = (p: string, b?: any) => call(PUBLIC, p, b), good = (r: Res) => { assert.equal(r.status, 200, r.raw); return r.body }
const sql = (q: string) => execFileSync('docker', ['compose', '-p', process.env.CHECK_NAME!, '--project-directory', '.', '-f', 'docker-compose.yml', '-f', 'test/clean.compose.yml', 'exec', '-T', 'db', 'psql', '-U', 'educrm_owner', 'educrm', '-Atc', q], { stdio: ['ignore', 'pipe', 'pipe'] }).toString().trim()
let priya: any, kavya: any, sameer: any, neha: any, vikram: any, phone = 9000033000
before(async () => { [priya, kavya, sameer, neha, vikram] = await Promise.all([login('priya', 'desk-4-pc'), login('kavya', 'desk-7-pc'), login('sameer', 'desk-1-pc'), login('neha', 'desk-2-pc'), login('vikram', 'desk-3-pc')]) })
const sheet = async (course = 'MBA') => (good(await pub('/p/universities')).list as any[]).filter(p => p.course === course)
async function person(name: string, more: any = {}) {
  const no = String(phone++); good(await pub('/p/inquiry', { name, phone: no, course: 'MBA', languages: ['Marathi'], adult: true, agree: true, ...more })); await wait(200)
  sql(`update leads set team_id=(select team_id from users where email='sameer@educrm.test'), owner_id=(select id from users where email='priya@educrm.test') where name='${name}'`)
  const texts = () => pub('/p/demo/received', { phone: no }).then(r => JSON.stringify(r.body)), key = (await texts()).match(/\/my#([\w-]+)/)![1]!
  return { id: Number(sql(`select id from leads where name='${name}'`)), key, texts, page: async () => good(await pub('/p/my', { key })), portal: (b: any) => priya(`/api/leads/${sql(`select id from leads where name='${name}'`)}/portal`, b) }
}

test('the fee sheet is public, sorted, dated and has a source', async () => {
  const s = good(await pub('/p/start')); assert.equal(s.uni, true); assert.deepEqual(s.courses, ['MBA', 'MCA', 'M.Com', 'MA', 'BBA', 'BCA', 'B.Com', 'BA'])
  const all = good(await pub('/p/universities')).list; assert.equal(all.length, 126); assert.equal(new Set(all.map((p: any) => p.name)).size, 25)
  const totals = (await sheet()).map(p => p.total).filter(Boolean); assert.deepEqual(totals, [...totals].sort((a, b) => a - b)); assert.ok(all.filter((p: any) => p.total).every((p: any) => p.source && p.checked_on && p.fee)); assert.equal(all.find((p: any) => /CHRIST/.test(p.name) && p.course === 'MA').total, null, 'a first-year fee is not shown as a total')
})
test('only the manager changes a fee, with an official link', async () => {
  const b = { name: 'Andhra University', city: 'Visakhapatnam', course: 'MBA', length: '2 years', total: 63000, source: 'https://example.test/fee', open: true }
  for (const w of [priya, sameer, vikram]) assert.equal((await w('/api/universities', b)).status, 403); assert.equal((await vikram('/api/universities')).status, 403); assert.equal((await call(STAFF, '/api/universities')).status, 403)
  for (const x of [{ source: 'javascript:alert(1)' }, { source: 'http://example.test' }, { total: -1 }, { total: 'x' }, { course: 'Magic' }]) assert.equal((await neha('/api/universities', { ...b, ...x })).status, 400, JSON.stringify(x))
  good(await neha('/api/universities', b)); assert.equal((await sheet()).find(p => p.name === b.name).total, 63000); good(await neha('/api/universities', { ...b, name: 'New Test University', open: false })); assert.ok(!(await sheet()).some(p => p.name === 'New Test University'))
})
test('nobody can mark a student as applied before the student agrees to share', async () => {
  const p = await person('Share Test'), uni = (await sheet()).find(x => /Andhra/.test(x.name)).uni
  assert.equal((await priya(`/api/leads/${p.id}/stage`, { stage: 'Applied' })).status, 409); assert.equal((await priya(`/api/leads/${p.id}/stage`, { stage: 'Enrolled' })).status, 409); assert.equal((await p.portal({ action: 'ask' })).status, 409, 'no university yet')
  const bca = (await sheet('BCA')).find(x => !/Andhra/.test(x.name) && !(['MBA'].includes(x.course))).uni; good(await p.portal({ action: 'choose', university: uni })); assert.equal((await p.portal({ action: 'choose', university: 99999 })).status, 400); void bca
  for (const action of ['deb', 'applied', 'accepted', 'paid']) assert.equal((await p.portal({ action })).status, 409, action)
  assert.equal((await p.page()).share, null); assert.equal((await pub('/p/my/share', { key: p.key, agree: true, university: 'Andhra University' })).status, 409, 'nobody asked')
  good(await p.portal({ action: 'ask' })); assert.match(await p.texts(), /permission to share your details/); const page = await p.page(); assert.equal(page.share.university, 'Andhra University'); assert.match(page.share.words, /name, phone, email and course with Andhra University/)
  good(await pub('/p/my/share', { key: p.key, agree: false, university: 'Andhra University' })); assert.equal((await p.portal({ action: 'deb' })).status, 409, 'the student said no')
  good(await p.portal({ action: 'ask' })); assert.equal((await pub('/p/my/share', { key: p.key, agree: true, university: 'Other University' })).status, 409, 'the page was old'); assert.equal((await pub('/p/my/share', { key: p.key, agree: 'yes', university: 'Andhra University' })).status, 400); good(await pub('/p/my/share', { key: p.key, agree: true, university: 'Andhra University' }))
  const l = good(await priya(`/api/leads/${p.id}`)), c = l.consents.filter((x: any) => x.kind === 'share'); assert.deepEqual(c.map((x: any) => x.granted), [true, false]); assert.match(c[0].wording, /withdraw at any time/); assert.match(l.todo.step, /answer about sharing/)
  assert.equal((await p.portal({ action: 'applied' })).status, 409, 'DEB ID first'); good(await p.portal({ action: 'deb' })); assert.equal((await p.portal({ action: 'applied', reference: '<b>x</b>' })).status, 400); good(await p.portal({ action: 'applied', reference: 'AU/2027-118' })); assert.equal((await p.portal({ action: 'applied' })).status, 409)
  assert.equal(good(await priya(`/api/leads/${p.id}`)).stage, 'Applied'); assert.equal((await p.portal({ action: 'paid' })).status, 409); good(await p.portal({ action: 'accepted' })); good(await p.portal({ action: 'paid' })); assert.equal(good(await priya(`/api/leads/${p.id}`)).stage, 'Enrolled')
  const done = await p.page(); assert.ok(done.steps.every((x: any) => x.state === 'done')); assert.match(JSON.stringify(done), /AU\/2027-118/); assert.equal((await p.portal({ action: 'choose', university: (await sheet())[0].uni })).status, 409); assert.equal((await priya(`/api/leads/${p.id}/details`, { name: 'Share Test', course: 'BCA', intake: 'July 2027', city: '', languages: ['Marathi'] })).status, 409)
})
test('permission is for one university, and the student can take it back', async () => {
  const p = await person('Change Mind'), [a, b] = (await sheet()).slice(0, 2); good(await p.portal({ action: 'choose', university: a.uni })); good(await p.portal({ action: 'ask' })); good(await pub('/p/my/share', { key: p.key, agree: true, university: a.name }))
  assert.equal(good(await pub('/p/my-data', { key: p.key })).shared, a.name); good(await p.portal({ action: 'choose', university: b.uni })); assert.equal((await p.portal({ action: 'deb' })).status, 409); assert.equal(good(await pub('/p/my-data', { key: p.key })).shared, null)
  good(await p.portal({ action: 'ask' })); good(await pub('/p/my/share', { key: p.key, agree: true, university: b.name })); good(await p.portal({ action: 'deb' })); good(await p.portal({ action: 'applied' })); good(await pub('/p/my-data/act', { key: p.key, action: 'unshare' }))
  assert.equal((await p.portal({ action: 'accepted' })).status, 200, 'the university may still answer'); assert.equal(sql(`select count(*) from followups where lead_id=${p.id} and what like 'Ask % to stop using their details'`), '1'); assert.equal((await pub('/p/my-data/act', { key: p.key, action: 'unshare' })).status, 409)
  good(await priya(`/api/leads/${p.id}/details`, { name: 'Change Mind', course: 'BCA', intake: 'July 2027', city: '', languages: ['Marathi'] })); assert.equal(good(await priya(`/api/leads/${p.id}`)).university, null, 'a new course clears the university'); assert.equal(good(await priya(`/api/leads/${p.id}`)).stage, 'Counselled')
})
test('only the right people see or change the portal steps', async () => {
  const p = await person('Private Portal'); assert.equal((await kavya(`/api/leads/${p.id}/portal`)).status, 404); assert.equal((await kavya(`/api/leads/${p.id}/portal`, { action: 'choose', university: 1 })).status, 404); assert.equal((await neha(`/api/leads/${p.id}/portal`, { action: 'deb' })).status, 403); assert.equal((await vikram(`/api/leads/${p.id}/portal`)).status, 403); assert.equal((await pub(`/api/leads/${p.id}/portal`)).status, 404); assert.equal((await pub('/p/my/share', { key: 'wrong', agree: true })).status, 404)
  const y = await person('Young Portal', { adult: false }).catch(() => null); void y; const id = Number(sql(`select id from leads where name='Young Portal'`)); good(await priya(`/api/leads/${id}/portal`, { action: 'choose', university: (await sheet())[0].uni })); assert.equal((await priya(`/api/leads/${id}/portal`, { action: 'ask' })).status, 409, 'a parent first')
})
test('no fee or application is taken here', async () => {
  const p = await person('No Money'); for (const [path, b] of [['payments', { purpose: 'First payment', amount: 1000, parts: 1, due: '2027-02-01' }], ['application', {}]] as const) { const r = await sameer(`/api/leads/${p.id}/${path}`, b); assert.equal(r.status, 409, path); assert.match(r.body.message, /own portal/) }
  assert.equal((await pub('/p/apply', { key: p.key })).status, 409); assert.equal(good(await neha('/api/me')).uni, true); assert.equal(good(await neha('/api/auto')).length, 1); assert.ok(good(await neha('/api/reports')).groups.University.length > 5)
})
test('the form works in Hindi, with a university, or before a course is chosen', async () => {
  const u = (await sheet())[2], p = await person('Hindi Form', { lang: 'hi', university: u.uni }), l = good(await priya(`/api/leads/${p.id}`)); assert.equal(l.university, u.name); assert.match(l.consents.find((c: any) => c.kind === 'telecom').wording, /सहमत/); assert.match(l.events[0].body + JSON.stringify(l.events), /Interested in MBA at/)
  const only = (await sheet('BCA')).find(x => !['MBA'].includes(x.course)), mba = new Set((await sheet()).map(x => x.uni)), none = (await sheet('MA')).find(x => !mba.has(x.uni)); void only; if (none) assert.equal((await pub('/p/inquiry', { name: 'X Y', phone: '9000033990', course: 'MBA', university: none.uni, adult: true, agree: true })).status, 400)
  const s = await person('Unsure Person', { course: 'Not sure yet' }), t = good(await priya(`/api/leads/${s.id}`)); assert.match(t.todo.step, /choose a course/); assert.match(JSON.stringify(t.events), /Has not chosen a course yet/); assert.match(await s.texts(), /We have your inquiry/); assert.equal((await pub('/p/inquiry', { name: 'X Y', phone: '9000033991', course: 'Magic', adult: true, agree: true })).status, 400)
})
test('each university shows its grade, rank, exams and who can apply, with sources', async () => {
  const all = good(await pub('/p/universities')).list as any[], a = all.find(p => p.slug === 'andhra-university' && p.course === 'MBA'), v = all.find(p => p.slug === 'vit')
  assert.equal(a.facts.naac.grade, 'A++'); assert.equal(a.facts.nirf.rank, '23'); assert.match(a.more.who, /50% marks/); assert.equal(v.facts.exams.how, 'centre'); assert.ok(all.every(p => p.facts && typeof p.logo === 'boolean')); assert.ok(all.every(p => [p.facts.naac?.source, p.facts.nirf?.source].filter(Boolean).every((s: string) => s.startsWith('https://'))))
  assert.ok(all.filter(p => !p.facts.naac).every(p => /Amity University, Uttar|Chandigarh|UPES/.test(p.name)), 'a missing grade stays missing')
})
test('interest from the compare page reaches the counsellor with what else was compared', async () => {
  const [a, b, c, d] = await sheet(), p = await person('Compare Fan', { university: a.uni, compared: [b.uni, c.uni, d.uni, a.uni, 'x'] }), l = good(await priya(`/api/leads/${p.id}`)), body = l.events.map((e: any) => e.body).join('\n')
  assert.equal(l.university, a.name); assert.ok(body.includes(`Also compared ${b.name} and ${c.name}.`), body); assert.ok(!body.includes(d.name)); assert.ok((await p.texts()).includes(`MBA inquiry for ${a.name}`))
})
test('a known student shows interest in one tap, without undoing an agreed choice', async () => {
  const p = await person('One Tap'), [a, b] = await sheet(), like = (u: any, more: any = {}) => pub('/p/my/interest', { key: p.key, university: u.uni, course: 'MBA', ...more })
  assert.equal(good(await like(a)).chosen, true); assert.equal((await p.page()).university, a.name); assert.equal(good(await like(a)).chosen, true); assert.equal(sql(`select count(*) from events where lead_id=${p.id} and title like '%is interested in%'`), '1', 'a second tap adds nothing')
  assert.equal(good(await like(b)).chosen, false); assert.equal((await p.page()).university, a.name, 'the first choice stays'); assert.match(good(await priya(`/api/leads/${p.id}`)).events.map((e: any) => e.title).join(), new RegExp('One is interested in'))
  assert.doesNotMatch(sql(`select string_agg(body,' ') from events where lead_id=${p.id}`), /Talk it over with them/, 'the student reads this text too')
  assert.equal((await like({ uni: 99999 })).status, 400); assert.equal((await like(a, { course: 'Magic' })).status, 400); assert.equal((await like(a, { key: 'x'.repeat(30) })).status, 404); good(await pub('/p/my-data/act', { key: p.key, action: 'stop' })); assert.equal((await like(b)).status, 409, 'after stop')
})
test('chat answers come from the sheet', async () => {
  const c = good(await pub('/p/inquiry', { name: 'Chat Uni', phone: '9000033995', course: 'MCA', adult: true, agree: true, channel: 'webchat' })), read = async () => good(await pub('/p/chat/read', c)).filter((m: any) => m.direction === 'out').map((m: any) => m.body) as string[], say = async (text: string) => { const n = (await read()).length; good(await pub('/p/chat', { chat: c.chat, text })); await wait(300); const r = await read(); return r.length > n ? r.at(-1)! : null }
  assert.match((await say('fees kitni hai?'))!, /online MCA costs from ₹54,500 .*Agra.* to ₹2,30,000 .*CHRIST[\s\S]*never us/); assert.match((await say('LPU mein BBA ki fees?'))!, /Lovely Professional University, online BBA: ₹25,000 a semester/); assert.match((await say('is it UGC approved?'))!, /deb\.ugc\.ac\.in/); assert.equal(await say('any discount?'), null); assert.equal(await say('ok ma, thanks'), null)
})
test('erasing a student removes the portal record, and the counts still add up', async () => {
  const p = await person('Erase Portal'); good(await p.portal({ action: 'choose', university: (await sheet())[0].uni })); good(await p.portal({ action: 'ask' })); good(await pub('/p/my-data/act', { key: p.key, action: 'delete' })); assert.equal(sql(`select count(*) from portal where lead_id=${p.id}`), '0')
  assert.equal(sql(`select count(*) from leads where course='BA Economics'`), '0'); assert.equal(sql(`select count(*) from leads l where is_sample and not is_decoy and furthest>=3 and not exists (select 1 from portal p where p.lead_id=l.id)`), '0'); assert.equal(sql(`select count(*) from leads where is_decoy and course<>'MBA'`), '0')
})
