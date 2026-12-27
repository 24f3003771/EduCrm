// Creates secrets once. Re-running is safe: existing files are kept.
// Add a device:  docker compose run --rm setup node setup/setup.mjs device "Judge pass" 4
import { execFileSync } from 'node:child_process'
import { randomBytes, randomInt, X509Certificate } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync, chmodSync, renameSync } from 'node:fs'

const root = process.env.SECRETS_ROOT || '/secrets'
for (const d of ['owner', 'app', 'tls', 'tls-ca', 'devices']) mkdirSync(`${root}/${d}`, { recursive: true })
const once = (path, make) => { if (!existsSync(`${root}/${path}`)) writeFileSync(`${root}/${path}`, make()) }
const ssl = (...a) => execFileSync('openssl', a, { stdio: ['ignore', 'pipe', 'pipe'] })
const hex = () => randomBytes(32).toString('hex')

once('owner/db_owner', hex)
once('owner/backup_key', hex)
for (const n of ['db_staff', 'db_sys', 'vault_key', 'hash_key', 'webhook_key']) once(`app/${n}`, hex)
once('app/demo_password', () => {
  const w = ['mango', 'river', 'lantern', 'copper', 'monsoon', 'cricket', 'saffron', 'harbour', 'pepper', 'violet', 'temple', 'walnut']
  return Array.from({ length: 4 }, () => w[randomInt(w.length)]).join('-')
})
once('devices/p12_password', () => randomBytes(6).toString('hex'))

const ca = `${root}/tls-ca`
if (!existsSync(`${ca}/ca.key`)) {
  ssl('req', '-x509', '-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:P-256', '-nodes', '-days', '825',
    '-subj', '/CN=EduCRM device authority', '-keyout', `${ca}/ca.key`, '-out', `${ca}/ca.crt`)
  chmodSync(`${ca}/ca.key`, 0o600)
}
once('tls/device-ca.crt', () => readFileSync(`${ca}/ca.crt`))
if (!existsSync(`${root}/tls/server.crt`)) {
  const names = (process.env.SERVER_NAMES || 'localhost').split(',').map(s => s.trim())
  const san = ['IP:127.0.0.1', ...names.map(n => (/^[\d.]+$/.test(n) ? `IP:${n}` : `DNS:${n}`))].join(',')
  ssl('req', '-x509', '-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:P-256', '-nodes', '-days', '397', '-subj', '/CN=EduCRM',
    '-addext', `subjectAltName=${san}`, '-addext', 'basicConstraints=critical,CA:FALSE', '-addext', 'extendedKeyUsage=serverAuth',
    '-keyout', `${root}/tls/server.key`, '-out', `${root}/tls/server.crt`)
}

const listFile = `${root}/app/devices.json`
const devices = existsSync(listFile) ? JSON.parse(readFileSync(listFile, 'utf8')) : []
function addDevice(name, hours, approved) {
  if (devices.some(d => d.name === name)) return console.log(`${name} already has a certificate`)
  const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, '-')
  const f = `${root}/devices/${slug}`
  ssl('req', '-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:P-256', '-nodes', '-subj', `/CN=${name.replace(/[/=+,]/g, ' ')}`, '-keyout', `${f}.key`, '-out', `${f}.csr`)
  writeFileSync(`${f}.ext`, 'basicConstraints=critical,CA:FALSE\nextendedKeyUsage=clientAuth\nkeyUsage=digitalSignature\n')
  ssl('x509', '-req', '-in', `${f}.csr`, '-CA', `${ca}/ca.crt`, '-CAkey', `${ca}/ca.key`, '-set_serial', '0x' + randomBytes(12).toString('hex').replace(/^./, '1'),
    '-days', hours ? String(Math.ceil(hours / 24)) : '365', '-extfile', `${f}.ext`, '-out', `${f}.crt`)
  ssl('pkcs12', '-export', '-inkey', `${f}.key`, '-in', `${f}.crt`, '-name', `EduCRM ${name}`, '-passout', `file:${root}/devices/p12_password`, '-out', `${f}.p12`)
  const fingerprint = new X509Certificate(readFileSync(`${f}.crt`)).fingerprint256.replaceAll(':', '').toLowerCase()
  devices.push({ name, fingerprint, approved, expires: hours ? new Date(Date.now() + hours * 3600e3).toISOString() : null })
  console.log(`Created ${name}: secrets/devices/${slug}.p12`)
}
if (process.argv[2] === 'device') {
  if (!process.argv[3]) throw new Error('Give the device a name')
  addDevice(process.argv[3], Number(process.argv[4]) || 0, false)
  console.log('A manager must approve it in EduCRM before it works.')
} else {
  for (const n of ['Desk 1 PC', 'Desk 2 PC', 'Desk 3 PC', 'Desk 4 PC', 'Desk 7 PC']) if (!devices.some(d => d.name === n)) addDevice(n, 0, true)
}
writeFileSync(listFile + '.tmp', JSON.stringify(devices, null, 1)); renameSync(listFile + '.tmp', listFile)

writeFileSync(`${root}/demo-logins.txt`, `Demo sign-ins. Sample data only.

Password for every account: ${readFileSync(`${root}/app/demo_password`, 'utf8')}
Password for the .p12 device files: ${readFileSync(`${root}/devices/p12_password`, 'utf8')}

priya@educrm.test    Counsellor    use the Desk 4 PC certificate
kavya@educrm.test    Counsellor    use the Desk 7 PC certificate
sameer@educrm.test   Team lead     use the Desk 1 PC certificate
neha@educrm.test     Manager       use the Desk 2 PC certificate
vikram@educrm.test   Office admin  use the Desk 3 PC certificate

Only if you started with SAMPLE_DATA=false (you choose a new password at the first sign-in):
manager@educrm.test  Manager       use the Desk 2 PC certificate
admin@educrm.test    Office admin  use the Desk 3 PC certificate
`)
console.log('Secrets are ready.')
