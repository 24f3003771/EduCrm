// Facebook and Instagram lead forms. Meta sends only an ID, so the answers are fetched with our own token.
import { createHmac, randomUUID } from 'node:crypto'
import type { FastifyInstance } from 'fastify'
import { all, asSystem, audit, one, sys } from './db.ts'
import { DEMO, env, secret } from './config.ts'
import { changed } from './bus.ts'
import { inquiry } from './gateway.ts'
import { readAd } from './admitrules.ts'
import { maskPhone, redact } from './redact.ts'
import { limit } from './public.ts'
import { bad } from './staff.ts'
import { safeEqual, seal } from './vault.ts'

export const live = !!(env.META_PAGE_TOKEN && (env.META_APP_SECRET || env.WHATSAPP_APP_SECRET))
export let health = live ? 'Connecting' : ''
const GRAPH = env.META_API || 'https://graph.facebook.com/v25.0', key = () => (live ? env.META_APP_SECRET || env.WHATSAPP_APP_SECRET! : secret('webhook_key'))
const sign = (raw: string) => 'sha256=' + createHmac('sha256', key()).update(raw).digest('hex')
export const signed = (raw: string, given: unknown) => typeof given === 'string' && safeEqual(given, sign(raw))
const demoForms = new Map<string, any>()
async function graph(path: string) {
  const r = await fetch(`${GRAPH}/${path}`, { headers: { authorization: `Bearer ${env.META_PAGE_TOKEN}` }, signal: AbortSignal.timeout(10e3) }), x: any = await r.json().catch(() => null)
  if (!r.ok) throw new Error(x?.error?.code === 190 ? 'Access has expired. Renew the page token' : `Meta did not accept this (code ${Number(x?.error?.code) || r.status})`)
  return x
}
export async function check() { if (live) await graph('me?fields=id').then(() => { health = 'Connected' }, e => { health = e.message }) }

/** Saves the IDs first, so a lead is never lost while Meta is slow. */
export async function news(raw: string) {
  const list = ((JSON.parse(raw)?.entry ?? []) as any[]).flatMap(e => e?.changes ?? []).filter((c: any) => c?.field === 'leadgen' && /^[\w-]{5,60}$/.test(String(c.value?.leadgen_id)) && (!env.META_PAGE_ID || String(c.value.page_id) === env.META_PAGE_ID))
  for (const c of list) await sys.query('insert into ad_leads (id) values ($1) on conflict do nothing', [String(c.value.leadgen_id)])
  if (list.length) await fetchAds()
}
let running: Promise<void> | null = null
export const fetchAds = () => (running ??= work().finally(() => { running = null }))
async function work() {
  const courses = (await all(sys, 'select name from courses where open')).map(c => c.name)
  for (const a of await all(sys, `select id,tries from ad_leads where done_at is null and tries < 12 and (next_at is null or next_at < now()) order by at limit 25`)) {
    try {
      const demo = demoForms.get(a.id), x = demo ?? (live ? await graph(`${a.id}?fields=created_time,form_id,platform,field_data,custom_disclaimer_responses`) : null); if (!x) throw new Error('Not connected')
      const l = readAd(x, courses), where = x.platform === 'ig' ? 'Instagram ads' : 'Facebook ads', form = String(x.form_id ?? 'unknown').replace(/\D/g, '').slice(0, 30)
      // Claimed before saving, so a repeated notice can never add the same person twice.
      if (!await one(sys, 'update ad_leads set done_at=now() where id=$1 and done_at is null returning id', [a.id])) continue
      try {
        if (l.phone && l.name && l.course && l.agreed) await inquiry({ name: l.name, phone: l.phone, email: l.email || undefined, course: l.course, city: l.city || undefined, languages: [], under18: !l.adult, ongoing: false, channel: 'website', source: where, text: redact(l.answers).text, proof: `${where}, form ${form}, lead ${a.id}` })
        else await asSystem(async q => { await q.query(`insert into inbox (channel,title,sender_mask,sender_kind,sender_cipher,body,provider_id) values ('website',$1,$2,'phone',$3,$4,$5) on conflict do nothing`, [`${where}: needs a person`, l.phone ? maskPhone(l.phone) : 'No valid number', l.phone ? seal(l.phone) : null, redact(`${l.name || 'No name'}. ${!l.agreed ? 'Did not clearly agree to calls. ' : ''}${!l.course ? 'No course chosen. ' : ''}${!l.adult ? 'Age 18 or older is not confirmed. ' : ''}${l.answers}`).text, `${demo ? 'sim-' : ''}${a.id}`]) })
      } catch (e) { await sys.query('update ad_leads set done_at=null where id=$1', [a.id]); throw e }
      demoForms.delete(a.id); if (live) health = 'Connected'; await audit({ name: 'System', device: 'Gateway' }, `Received a lead from ${where}`, 'Saved'); changed()
    } catch (e) { if (live) health = (e as Error).message; console.error('Ad leads:', (e as Error).message); await sys.query(`update ad_leads set tries=tries+1, next_at=now()+make_interval(mins=>power(2,least(tries,8))::int) where id=$1`, [a.id]) }
  }
}
export async function publicAds(app: FastifyInstance) {
  if (DEMO) app.post('/p/demo/ad', async r => { limit(r, 'demo', 60); const b = r.body as any, id = `sim${randomUUID()}`, f = (name: string, v: unknown) => ({ name, values: [String(v ?? '').slice(0, 100)] })
    demoForms.set(id, { platform: b?.where === 'ig' ? 'ig' : 'fb', form_id: '1', field_data: [f('full_name', b?.name), f('phone_number', b?.phone), f('city', b?.city), f('which_course', b?.course), f('are_you_18_or_older', b?.adult === true ? 'Yes' : 'No')], custom_disclaimer_responses: [{ checkbox_key: 'contact', is_checked: b?.agree === true ? '1' : '' }] }); if (demoForms.size > 200) demoForms.delete(demoForms.keys().next().value!)
    const raw = JSON.stringify({ object: 'page', entry: [{ changes: [{ field: 'leadgen', value: { leadgen_id: id, page_id: env.META_PAGE_ID ?? '1' } }] }] }), x = await app.inject({ method: 'POST', url: '/hooks/leads', headers: { 'content-type': 'application/json', 'x-hub-signature-256': sign(raw) }, payload: raw })
    return x.statusCode === 200 ? { ok: true } : bad('The form was not accepted.', 502) })
}
