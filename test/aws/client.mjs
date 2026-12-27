// Visits the AWS setup from another machine on the network. node client.mjs HOST SECRETS allowed|outside
import https from 'node:https'; import http from 'node:http'; import { readFileSync } from 'node:fs'
const [, , host, root, where] = process.argv, STAFF = 'staff.educrm.localhost', STUDENT = 'apply.educrm.localhost'
const pass = readFileSync(`${root}/app/demo_password`, 'utf8').trim(), pc = n => ({ cert: readFileSync(`${root}/devices/${n}.crt`), key: readFileSync(`${root}/devices/${n}.key`) })
const call = (name, path, o = {}) => new Promise((ok, no) => { const data = o.body && JSON.stringify(o.body)
  const r = https.request({ host, port: 443, servername: o.sni ?? name, path, method: data ? 'POST' : 'GET', rejectUnauthorized: false, agent: false, ...(o.pc ? pc(o.pc) : {}), headers: { host: name, 'x-educrm': '1', ...(data ? { 'content-type': 'application/json' } : {}), ...(o.cookie ? { cookie: o.cookie } : {}), ...o.headers } }, res => { let raw = ''; res.on('data', d => (raw += d)); res.on('end', () => { let body; try { body = JSON.parse(raw) } catch {} ; ok({ status: res.statusCode, raw, body, headers: res.headers, issuer: res.socket.getPeerCertificate?.()?.issuer?.CN }) }) }); r.on('error', no); r.end(data) })
let bad = 0; const is = (what, got, want) => { const ok = want instanceof RegExp ? want.test(String(got)) : got === want; if (!ok) bad++; console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}${ok ? '' : `: got ${got}, wanted ${want}`}`) }
const login = o => call(STAFF, '/api/login', { body: { email: 'priya@educrm.test', password: pass }, ...o })
if (where === 'outside') { const r = await login({ pc: 'desk-4-pc' }); is('registered PC outside the office is refused', `${r.status} ${r.body?.code}`, '403 network'); process.exit(bad) }
const start = await call(STUDENT, '/p/start'); is('student site answers', start.status, 200); is('the web server made its own certificate', start.issuer, /Caddy/); is('HSTS is on', start.headers['strict-transport-security'], /max-age/)
is('http moves to https', await new Promise(ok => http.get({ host, port: 80, path: '/', headers: { host: STUDENT } }, r => ok(`${r.statusCode} ${r.headers.location}`))), `308 https://${STUDENT}/`)
is('student pages open', (await call(STUDENT, '/universities')).status, 200)
for (const p of ['/demo-phone', '/p/demo/inbox']) is(`${p} is not on the internet`, (await call(STUDENT, p)).status, 404)
is('no staff data on the student site', (await call(STUDENT, '/api/leads')).status, 404)
is('right password without a device is refused', await login().then(r => `${r.status} ${r.body?.code}`), '403 device')
const fp = JSON.parse(readFileSync(`${root}/app/devices.json`))[0].fingerprint
is('a forged device header is ignored', (await call(STAFF, '/api/hello', { headers: { 'x-device-fingerprint': fp, 'x-client-ip': '10.0.0.1' } })).body.device, null)
is('the student name cannot be used to slip past the device check', (await call(STAFF, '/api/hello', { sni: STUDENT, headers: { 'x-device-fingerprint': fp } })).status, 421)
const hello = (await call(STAFF, '/api/hello', { pc: 'desk-4-pc' })).body; is('registered PC in the office is known', `${hello.device} ${hello.office}`, 'Desk 4 PC true')
const r = await login({ pc: 'desk-4-pc' }); is('Priya signs in', r.status, 200)
const cookie = r.headers['set-cookie']?.[0].split(';')[0], leads = await call(STAFF, '/api/leads', { pc: 'desk-4-pc', cookie }); is('Priya sees students', leads.body?.rows?.length > 0, true)
if (process.argv[5]) is('the form takes a new student', (await call(STUDENT, '/p/start')).status, 200)
process.exit(bad)
