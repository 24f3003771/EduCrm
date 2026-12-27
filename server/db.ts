import pg from 'pg'
import { secret, env } from './config.ts'
pg.types.setTypeParser(20, Number)
const base = { host: env.DB_HOST ?? 'db', port: Number(env.DB_PORT ?? 5432), database: 'educrm' }
// `sys` runs the gateway, sign-in and jobs. `staff` runs staff screens, under row rules.
export const sys = new pg.Pool({ ...base, user: 'educrm_sys', password: secret('db_sys'), max: 8 })
const staff = new pg.Pool({ ...base, user: 'educrm_staff', password: secret('db_staff'), max: 8 })

for (const p of [sys, staff]) p.on('error', e => console.error('Database connection lost:', e.message)) // the pool reconnects by itself

export type Q = { query: (sql: string, args?: any[]) => Promise<pg.QueryResult<any>> }
export type Role = 'counsellor' | 'teamlead' | 'manager' | 'admin'
export type User = { id: number; name: string; email: string; role: Role; team_id: number | null; desk: string; device_id: number; device: string; ip: string }

async function tx<T>(pool: pg.Pool, fn: (q: Q) => Promise<T>): Promise<T> {
  const c = await pool.connect()
  try {
    await c.query('begin')
    const r = await fn(c)
    await c.query('commit')
    return r
  } catch (e) { await c.query('rollback').catch(() => {}); throw e } finally { c.release() }
}
export const asSystem = <T>(fn: (q: Q) => Promise<T>) => tx(sys, fn)
/** Everything a staff member reads or changes about students goes through here. */
export const asUser = <T>(u: User, fn: (q: Q) => Promise<T>) => tx(staff, async q => {
  await q.query(`select set_config('app.uid',$1,true), set_config('app.role',$2,true), set_config('app.team',$3,true)`,
    [String(u.id), u.role, String(u.team_id ?? '')])
  return fn(q)
})
export const one = async (q: Q, sql: string, args?: any[]) => (await q.query(sql, args)).rows[0]
export const all = async (q: Q, sql: string, args?: any[]) => (await q.query(sql, args)).rows

/** Written on its own connection, so a refused or failed request is still recorded. */
export async function audit(who: { name?: string; device?: string; ip?: string }, action: string, result: string, ref?: string | null) {
  const r = await one(sys, 'select audit($1,$2,$3,$4,$5,$6) id', [who.name ?? 'Unknown', who.device ?? 'Unregistered device', who.ip ?? '-', action, ref ?? null, result])
  return `R-${r.id}`
}
