// Agents and people who refer students. Each has a link. The first one to bring a student gets the credit.
import { randomInt } from 'node:crypto'
import type { FastifyInstance } from 'fastify'
import { all, audit, one, sys } from './db.ts'
import { PUBLIC_URL } from './config.ts'
import { changed } from './bus.ts'
import { redact } from './redact.ts'
import { bad, num, on, str } from './staff.ts'
import { limit } from './public.ts'
import { sha, token } from './vault.ts'

const LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
const COUNT = `(select count(*)::int from leads l where l.agent_id=a.id and l.merged_into is null) as leads, (select count(*)::int from leads l where l.agent_id=a.id and l.merged_into is null and l.furthest>=3) as applied,
  (select count(*)::int from leads l where l.agent_id=a.id and l.merged_into is null and l.stage='Enrolled') as enrolled, coalesce((select sum(l.agent_rate) from leads l where l.agent_id=a.id and l.merged_into is null and l.stage='Enrolled'),0)::float as earned, coalesce((select sum(amount) from agent_payouts p where p.agent_id=a.id),0)::float as paid`
const rupees = (v: unknown, w: string) => { const n = Number(v); return Number.isInteger(n) && n >= 0 && n < 1e7 ? n : bad(`${w} is not a valid amount.`) }
export const agentOf = async (code: unknown) => (typeof code === 'string' && /^[A-Z0-9]{6}$/i.test(code) && await one(sys, 'select id,name,rate from agents where code=$1 and active', [code.toUpperCase()])) || null

export async function agentRoutes(app: FastifyInstance) {
  app.get('/api/agents', on(['manager']), async () => ({ base: PUBLIC_URL, list: await all(sys, `select a.id,a.name,a.code,a.rate,a.active,${COUNT} from agents a order by a.active desc, a.id`) }))
  app.post('/api/agents', on(['manager']), async r => {
    const b = r.body as any, name = redact(str(b?.name, 80, 'Name')).text, rate = rupees(b?.rate, 'Commission'), key = token()
    const a = await one(sys, 'insert into agents (name,code,rate,key_hash) values ($1,$2,$3,$4) returning id,code', [name, Array.from({ length: 6 }, () => LETTERS[randomInt(LETTERS.length)]).join(''), rate, sha(key)])
    await audit(r.user, `Added agent ${name}`, 'Saved'); changed(); return { link: `${PUBLIC_URL}/?ref=${a.code}`, page: `${PUBLIC_URL}/agent#${key}` }
  })
  app.post('/api/agents/:id', on(['manager']), async r => {
    const b = r.body as any, id = num((r.params as any).id), a = await one(sys, `select a.*,${COUNT} from agents a where a.id=$1`, [id]) ?? bad('That agent was not found.', 404)
    if (b?.action === 'rate') { await sys.query('update agents set rate=$2 where id=$1', [id, rupees(b.rate, 'Commission')]); await audit(r.user, `Changed the commission for ${a.name}`, 'Saved') } // students already credited keep the old rate
    else if (b?.action === 'active') { await sys.query('update agents set active=$2 where id=$1', [id, b.on === true]); await audit(r.user, `${b.on === true ? 'Reopened' : 'Closed'} the link of ${a.name}`, 'Saved') }
    else if (b?.action === 'page') { const key = token(); await sys.query('update agents set key_hash=$2 where id=$1', [id, sha(key)]); await audit(r.user, `Made a new private page for ${a.name}`, 'Saved'); return { page: `${PUBLIC_URL}/agent#${key}` } }
    else if (b?.action === 'paid') {
      const n = rupees(b.amount, 'Amount'), note = redact(str(b.note, 80, 'Bank reference')).text
      const x = await one(sys, `insert into agent_payouts (agent_id,amount,note,by_user) select $1,$2,$3,$4 where $2 > 0 and $2 <= $5::numeric - coalesce((select sum(amount) from agent_payouts where agent_id=$1),0) returning id`, [id, n, note, r.user.id, a.earned]); if (!x) bad('That is more than the commission still owed.', 409)
      await audit(r.user, `Recorded a commission payment to ${a.name}`, 'Saved')
    } else bad('Choose what to do.')
    changed(); return { ok: true }
  })
}
export async function publicAgents(app: FastifyInstance) {
  // Totals only. An agent never sees a student's name, stage or contact.
  app.post('/p/agent', async r => { limit(r, 'mine', 60); const k = (r.body as any)?.key, a = (typeof k === 'string' && k.length > 20 && await one(sys, `select a.name,a.code,a.rate,a.active,${COUNT} from agents a where a.key_hash=$1`, [sha(k)])) || bad('This link has ended. Ask the college for a new one.', 404)
    return { ...a, code: undefined, link: `${PUBLIC_URL}/?ref=${a.code}` } })
}
