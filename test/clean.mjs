// Security tests, the browser demo and the AI tests on a separate copy, so your own data is not touched.
// node test/clean.mjs          both
// node test/clean.mjs demo     one of them: live, demo, ai, admission, alone, uni, nvidia or exotel. Different ones can run at the same time
import { execFileSync, spawnSync } from 'node:child_process'
const want = process.argv[2], slot = Math.max(0, ['live', 'demo', 'ai', 'admission', 'alone', 'uni', 'nvidia', 'show', 'exotel'].indexOf(want)) * 10, P = n => String(n + slot)
Object.assign(process.env, { CHECK_STAFF: P(28443), CHECK_PUBLIC: P(28444), CHECK_SMTP: P(22525), CHECK_META: P(29090), CHECK_NAME: `educrm-check${slot || ''}` })
const dc = (...a) => execFileSync('docker', ['compose', '-p', process.env.CHECK_NAME, '--project-directory', '.', '-f', 'docker-compose.yml', '-f', 'test/clean.compose.yml', ...a], { stdio: 'pipe' })
process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0'; process.removeAllListeners('warning')
async function ready() {
  for (let i = 0; i < 60; i++) { if (await fetch(`https://localhost:${P(28444)}/p/start`).then(r => r.ok, () => false)) return new Promise(r => setTimeout(r, 4000)); await new Promise(r => setTimeout(r, 1000)) }
  throw new Error('The test copy did not start')
}
if (dc('ps', '-q').toString().trim()) { console.log(`This is already running in another window. Close that one first. If it was stopped halfway, run: docker compose -p ${process.env.CHECK_NAME} down -v`); process.exit(1) }
const { NODE_TLS_REJECT_UNAUTHORIZED: _, ...env } = process.env
const run = (...a) => { if (spawnSync(process.execPath, a, { stdio: 'inherit', env: { ...env, PORTS: `${P(28443)},${P(28444)},${P(22525)}` } }).status) process.exitCode = 1 }
try {
  if (want === 'ai') process.env.CHECK_AI = 'test-ai-key'
  if (want === 'exotel') process.env.CHECK_EXOTEL = 'ex1'
  if (want === 'nvidia') process.env.CHECK_NVIDIA = 'test-nv-key'
  if (want === 'alone') Object.assign(process.env, { CHECK_DEMO: 'false', SAMPLE_DATA: 'false' }) // nothing connected, nothing simulated, no sample students
  // Copies started at the same moment can meet while they write the shared certificates, so try once more.
  try { dc('up', '-d') } catch { await new Promise(r => setTimeout(r, 4000)); dc('up', '-d') }
  await ready()
  // These suites check a college that takes its own applications and fees. The others run as a counselling service.
  if (want === 'admission') dc('exec', '-T', 'db', 'psql', '-U', 'educrm_owner', '-d', 'educrm', '-c', "insert into settings values ('fees','own') on conflict (key) do update set value='own'")
  if (want === 'ai') { run('test/ai-demo.ts'); run('--test', '--test-reporter=spec', 'test/ai.test.ts') }
  else if (want === 'admission') { run('test/admission-demo.ts'); run('--test', '--test-reporter=spec', 'test/admission.test.ts') }
  else if (want === 'alone') { run('--test', '--test-reporter=spec', 'test/alone.test.ts'); run('test/alone-demo.ts') }
  else if (want === 'uni') { run('--test', '--test-reporter=spec', 'test/university.test.ts'); run('test/university-demo.ts') }
  else if (want === 'exotel') run('--test', '--test-reporter=spec', 'test/exotel.test.ts')
  else if (want === 'nvidia') run('--test', '--test-reporter=spec', 'test/nvidia.test.ts')
  else if (want === 'show') run('test/show.ts')
  else if (want !== 'demo') run('--test', 'test/live.test.ts')
  if (!want) { dc('run', '--rm', 'migrate', 'node', 'server/migrate.ts', '--reset'); dc('restart', '-t', '1', 'app'); await ready() }
  if (!want || want === 'demo') run('test/demo.ts')
} finally { dc('down', '-v', '-t', '1') }
