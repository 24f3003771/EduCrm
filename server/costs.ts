// What the CRM costs in a month: every outside service, counted from what was really used, at prices the manager can change.
import type { FastifyInstance } from 'fastify'
import { all, audit, one, sys } from './db.ts'
import { changed } from './bus.ts'
import { bill, KEYS, PRICES, type Key } from './prices.ts'
import { bad, on } from './staff.ts'

const prices = async () => { let saved: any = {}; try { saved = JSON.parse((await one(sys, `select value from settings where key='prices'`))?.value ?? '{}') } catch {} return Object.fromEntries(KEYS.map(k => [k, typeof saved[k] === 'number' ? saved[k] : PRICES[k].start])) as Record<Key, number> }

export async function costRoutes(app: FastifyInstance) {
  app.get('/api/costs', on(['manager']), async r => {
    const now = new Date(Date.now() + 5.5 * 3600e3).toISOString().slice(0, 7), month = String((r.query as any).month || now); if (!/^20\d\d-(0[1-9]|1[0-2])$/.test(month)) bad('Choose a month.')
    const span = `>= ($1||'-01')::timestamp at time zone 'Asia/Kolkata'`, end = `< (($1||'-01')::timestamp + interval '1 month') at time zone 'Asia/Kolkata'`
    // Sample activity never cost anything, so it is counted apart. A message that failed is not billed.
    const sent = await all(sys, `select e.simulated, case when e.channel<>'whatsapp' then e.channel when exists (select 1 from events i where i.lead_id=e.lead_id and i.channel='whatsapp' and i.direction='in' and i.at<=e.at and i.at>e.at-interval '24 hours') then 'reply' else 'first' end as kind, count(*)::int n
      from events e where e.direction='out' and e.channel in ('whatsapp','sms','email') and e.delivery is distinct from 'failed' and e.at ${span} and e.at ${end} group by 1,2`, [month])
    const calls = await one(sys, `select coalesce(sum(ceil(seconds/60.0)),0)::int mins, count(*)::int n from calls where provider_id is not null and started_at ${span} and started_at ${end}`, [month])
    const ai = (await one(sys, `select coalesce(sum(cost),0)::float n from ai_use where at ${span} and at ${end}`, [month])).n as number
    const seats = (await one(sys, `select count(*)::int n from users where status='active' and role in ('counsellor','teamlead','manager')`)).n as number, leads = (await one(sys, `select count(*)::int n from leads where is_decoy=false and merged_into is null and created_at ${span} and created_at ${end}`, [month])).n as number
    const ads = Number((await one(sys, 'select coalesce(sum(amount),0) n from spend')).n), p = await prices(), count = (sim: boolean) => Object.fromEntries(sent.filter(x => x.simulated === sim).map(x => [x.kind, x.n])) as Partial<Record<Key, number>>
    const b = bill({ ...count(false), call: calls.mins }, p, ai), sample = count(true)
    return { month, now, ...b, list: b.list.map(x => ({ ...x, sample: (sample as any)[x.key] ?? 0 })), sampleCost: Math.round(Object.entries(sample).reduce((n, [k, v]) => n + v! * p[k as Key], 0) * 100) / 100, calls: calls.n, seats, leads, ads, prices: KEYS.map(k => ({ key: k, name: PRICES[k].name, unit: PRICES[k].unit, value: p[k] })) }
  })
  app.post('/api/costs', on(['manager']), async r => {
    const b = r.body as any, next: any = {}; for (const k of KEYS) { const n = Number(b?.[k]); if (b?.[k] === '' || !Number.isFinite(n) || n < 0 || n > 1e7) bad(`Check the price for ${PRICES[k].name}.`); next[k] = n }
    await sys.query(`insert into settings (key,value) values ('prices',$1) on conflict (key) do update set value=$1`, [JSON.stringify(next)]); await audit(r.user, 'Changed the service prices', 'Saved'); changed(); return { ok: true }
  })
}
