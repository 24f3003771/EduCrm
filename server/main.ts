import { appendFile, readFile, stat } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import Fastify, { type FastifyInstance } from 'fastify'
import cookie from '@fastify/cookie'
import files from '@fastify/static'
import { SMTPServer } from 'smtp-server'
import { DEVICES_FILE, env } from './config.ts'
import { audit, one, sys } from './db.ts'
import { changed } from './bus.ts'
import { Refused } from './gate.ts'
import { jobs } from './gateway.ts'
import { followCalls, followMissed } from './calls.ts'
import { followSms, remind } from './documents.ts'
import { readMail, watchMailbox } from './mail.ts'
import { checkProviders } from './providers.ts'
import { check as checkAi } from './ai.ts'
import * as ads from './ads.ts'
import { runAuto } from './auto.ts'
import * as pay from './pay.ts'
import { remindVisits } from './visits.ts'
import { settings } from './settings.ts'
import { staffRoutes } from './staff.ts'
import { publicRoutes } from './public.ts'

const dist = fileURLToPath(new URL('../web/dist', import.meta.url))
async function site(page: string, routes: (a: FastifyInstance) => Promise<void>) {
  const app = Fastify({ logger: false, bodyLimit: 128 * 1024, trustProxy: false })
  await app.register(cookie)
  app.addHook('onSend', async (r, reply) => { if (!r.url.startsWith('/assets/')) reply.header('cache-control', 'no-store') })
  app.setErrorHandler(async (e: any, r, reply) => {
    const code = e.statusCode ?? 500
    // Answering before a slightly too big upload has arrived makes the proxy report a broken server, so read and drop the rest first.
    if (code === 413 && Number(r.headers['content-length']) < 20e6 && !r.raw.readableEnded) await new Promise<void>(done => { const t = setTimeout(done, 10e3), end = () => { clearTimeout(t); done() }; r.raw.once('end', end).once('close', end).resume() })
    if (code >= 500 && !(e instanceof Refused) && !e.statusCode) console.error(e.message, e.stack?.split('\n')[1])
    return reply.code(code).send({ code: e instanceof Refused ? e.code : 'error', message: code >= 500 && !e.statusCode ? 'Something went wrong. Nothing was lost. Try again.' : e.message, ref: e.ref, at: new Date().toISOString() })
  })
  await app.register(files, { root: dist, wildcard: false, index: false })
  await app.register(routes)
  app.setNotFoundHandler((r, reply) => (r.method === 'GET' && !/^\/(api|p|hooks|assets)\//.test(r.url) ? reply.sendFile(page) : reply.code(404).send({ code: 'missing', message: 'Not found.' })))
  return app
}

await settings()
const host = env.LISTEN ?? '0.0.0.0'
await (await site('index.html', staffRoutes)).listen({ host, port: Number(env.STAFF_PORT ?? 3000) })
await (await site('public.html', publicRoutes)).listen({ host, port: Number(env.PUBLIC_PORT ?? 3001) })

// Direct inbound email, for a server with its own mail domain. The demo phone uses it too.
new SMTPServer({
  authOptional: true, disabledCommands: ['AUTH', 'STARTTLS'], size: 2 * 1024 * 1024, banner: 'EduCRM',
  onData(stream, _s, done) {
    readMail(stream, `smtp-${Date.now()}-${Math.random()}`).then(() => done(), e => done(e))
  },
}).listen(2525, host)

// Devices come from the certificate folder. New ones wait for a manager.
let seen = 0
async function syncDevices() {
  const t = (await stat(DEVICES_FILE)).mtimeMs; if (t === seen && await one(sys, 'select 1 from devices limit 1')) return // also refills after a data reset
  for (const d of JSON.parse(await readFile(DEVICES_FILE, 'utf8')))
    await sys.query('insert into devices (name,fingerprint,status,expires_at) values ($1,$2,$3,$4) on conflict (fingerprint) do nothing', [d.name, d.fingerprint, d.approved ? 'active' : 'pending', d.expires])
  seen = t; changed('devices')
}
// The newest log hash is copied outside the database, so a rebuilt chain can be spotted.
let lastAnchor = 0
async function anchor() {
  const h = await one(sys, 'select id,hash from audit_log order by id desc limit 1')
  if (h && h.id !== lastAnchor) { await appendFile(`${env.ANCHOR_DIR ?? '/anchors'}/audit-heads.log`, `${new Date().toISOString()} ${h.id} ${h.hash}\n`); lastAnchor = h.id }
}
/** Skips a turn while the last one is still running. */
const once = (fn: () => Promise<void>) => { let busy = false; return async () => { if (busy) return; busy = true; try { await fn() } finally { busy = false } } }
const every = (ms: number, fn: () => Promise<void>) => { const run = () => fn().catch(e => console.error(fn.name, e.message)); void run(); setInterval(run, ms) }
void checkAi(); every(5e3, syncDevices); every(10e3, jobs); every(4e3, once(followCalls)); every(10e3, once(followSms)); every(20e3, once(followMissed)); every(3600e3, remind); every(5 * 60e3, once(remindVisits)); every(60e3, once(async () => { await runAuto() })); every(60e3, once(pay.followPayments)); every(60e3, ads.fetchAds); every(10 * 60e3, pay.check); every(10 * 60e3, ads.check); every(60e3, anchor); every(10 * 60e3, checkProviders)
watchMailbox()
await audit({ name: 'System', device: 'Server' }, 'EduCRM started', 'Done')
console.log('EduCRM is ready.')
process.on('unhandledRejection', e => console.error('Unhandled:', (e as Error)?.message))
