// Encrypted daily backups, each one proved by restoring it into a scratch database.
// node server/backup.ts                    keeps running
// node server/backup.ts now                makes one now
// node server/backup.ts restore <file>     replaces the live database with that copy
import { spawn } from 'node:child_process'
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'
import { createReadStream, createWriteStream } from 'node:fs'
import { open, readdir, readFile, rename, rm, stat } from 'node:fs/promises'
import { Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import pg from 'pg'
const owner = process.env.OWNER_DIR ?? '/run/owner', dir = process.env.BACKUP_DIR ?? '/backups', host = process.env.DB_HOST ?? 'db', KEEP = 14, DAY = 24 * 3600e3
const password = (await readFile(`${owner}/db_owner`, 'utf8')).trim(), key = Buffer.from((await readFile(`${owner}/backup_key`, 'utf8')).trim(), 'hex')
const env = { ...process.env, PGPASSWORD: password, PGHOST: host, PGUSER: 'educrm_owner' }
const HEAD = Buffer.from('EDUCRMB1')
const db = (database = 'educrm') => new pg.Client({ host, database, user: 'educrm_owner', password })
async function use<T>(name: string, f: (c: pg.Client) => Promise<T>) { const c = db(name); await c.connect(); try { return await f(c) } finally { await c.end() } }
const done = (p: ReturnType<typeof spawn>, what: string) => { let err = ''; p.stderr?.on('data', d => (err += d)); return new Promise<void>((ok, no) => { p.on('error', no); p.on('close', c => (c ? no(new Error(`${what} failed: ${err.slice(0, 300)}`)) : ok())) }) }

async function save(file: string) {
  const iv = randomBytes(12), c = createCipheriv('aes-256-gcm', key, iv), p = spawn('pg_dump', ['-Fc', 'educrm'], { env }), end = done(p, 'Backup')
  let first = true
  const wrap = new Transform({ transform(b, _e, cb) { if (first) { first = false; this.push(Buffer.concat([HEAD, iv])) } cb(null, b) }, flush(cb) { this.push(c.getAuthTag()); cb() } })
  await Promise.all([pipeline(p.stdout!, c, wrap, createWriteStream(file, { mode: 0o600 })), end])
}
/** Checks the whole file is genuine before a single byte is used. */
async function unlock(file: string, to: string) {
  const size = (await stat(file)).size, f = await open(file), head = Buffer.alloc(20), tag = Buffer.alloc(16)
  try { await f.read(head, 0, 20, 0); await f.read(tag, 0, 16, size - 16) } finally { await f.close() }
  if (size < 60 || !head.subarray(0, 8).equals(HEAD)) throw new Error('This is not an EduCRM backup.')
  const d = createDecipheriv('aes-256-gcm', key, head.subarray(8)); d.setAuthTag(tag)
  await pipeline(createReadStream(file, { start: 20, end: size - 17 }), d, createWriteStream(to, { mode: 0o600 })).catch(async () => { await rm(to, { force: true }); throw new Error('The backup is damaged, or was made with another key.') })
}
async function into(name: string, file: string) {
  const plain = `/tmp/${randomBytes(6).toString('hex')}`
  try { await unlock(file, plain); await done(spawn('pg_restore', ['--exit-on-error', '--single-transaction', '-d', name, plain], { env, stdio: ['ignore', 'ignore', 'pipe'] }), 'Restore') } finally { await rm(plain, { force: true }) }
}
const fresh = (name: string) => use('postgres', async c => { await c.query(`drop database if exists ${name} with (force)`); await c.query(`create database ${name}`) })
const look = (c: pg.Client) => c.query(`select (select count(*)::int from leads) leads, (select count(*)::int from events) events, (select count(*)::int from contact_vault) contacts, audit_check() broken`).then(r => r.rows[0])
/** Restores into a scratch database, counts what is there and checks the audit chain. */
async function prove(file: string) {
  await fresh('educrm_drill')
  try { await into('educrm_drill', file); const x = await use('educrm_drill', look); if (x.broken) throw new Error('The audit log in the backup does not add up.'); return x } finally { await use('postgres', c => c.query('drop database if exists educrm_drill with (force)')) }
}
const list = async () => (await readdir(dir)).filter(f => /^educrm-[\d-]+\.backup$/.test(f)).sort()
async function backup() {
  const name = `educrm-${new Date().toISOString().slice(0, 19).replace(/[T:]/g, '-')}.backup`
  try {
    await save(`${dir}/.part`); await rename(`${dir}/.part`, `${dir}/${name}`)
    const x = await prove(`${dir}/${name}`)
    await use('educrm', c => c.query('insert into backups (file,ok,detail) values ($1,true,$2)', [name, `Restored and checked: ${x.leads} students, ${x.events} events.`]))
    for (const old of (await list()).slice(0, -KEEP)) await rm(`${dir}/${old}`)
    console.log(`${name}: restored and checked, ${x.leads} students.`)
  } catch (e: any) {
    console.error('Backup failed:', e.message)
    await use('educrm', c => c.query('insert into backups (file,ok,detail) values ($1,false,$2)', [name, String(e.message).slice(0, 200)])).catch(() => {})
    throw e
  }
}
const [, , what, file] = process.argv
if (what === 'now') await backup()
else if (what === 'restore') {
  if (!file || !/^educrm-[\d-]+\.backup$/.test(file)) throw new Error(`Name one of: ${(await list()).join(', ')}`)
  const x = await prove(`${dir}/${file}`) // the live database is touched only after the copy is proved
  await fresh('educrm_next'); await into('educrm_next', `${dir}/${file}`)
  const old = `educrm_before_${Date.now()}`
  await use('postgres', async c => { await c.query('alter database educrm allow_connections false'); await c.query(`select pg_terminate_backend(pid) from pg_stat_activity where datname='educrm'`); await c.query(`alter database educrm rename to ${old}`); await c.query('alter database educrm_next rename to educrm') })
  console.log(`Restored ${x.leads} students. The replaced data is kept as ${old}.`)
} else {
  // Checks the clock every ten minutes, so a PC that slept catches up soon after it wakes.
  let busy = false
  const due = async () => { if (busy) return; busy = true; try { const last = (await list()).at(-1); if (!last || Date.now() - (await stat(`${dir}/${last}`)).mtimeMs > DAY) await backup() } catch {} finally { busy = false } }
  await due(); setInterval(due, 10 * 60e3)
}
