// Student documents: asked for by staff, sent as photos from a private link, kept encrypted.
import * as ai from './ai.ts'
import type { FastifyInstance } from 'fastify'
import { all, asSystem, asUser, audit, one, sys } from './db.ts'
import { PUBLIC_URL } from './config.ts'
import { changed } from './bus.ts'
import { addEvent, newLink, receipt, sendLink } from './gateway.ts'
import { contact } from './rules.ts'
import { redact } from './redact.ts'
import { bad, mayContact, mine, num, on, WORK } from './staff.ts'
import { byKey, limit } from './public.ts'
import { sealBytes, unsealBytes } from './vault.ts'
import * as twilio from './twilio.ts'

export const KINDS = ['Marksheet', 'Photo ID', 'Entrance score card', 'Passport photo', 'Transfer certificate']
const MAX = 6 * 1024 * 1024
const ask = (key: string) => `Please send your documents from this private link: ${PUBLIC_URL}/documents#${key}`

export async function staffDocuments(app: FastifyInstance) {
  app.get('/api/leads/:id/documents', on(WORK), async r => { const l = await mine(r)
    return { kinds: KINDS, list: await asUser(r.user, q => all(q, 'select id,kind,status,uploaded_at,note from documents where lead_id=$1 order by id', [l.id])) } })
  app.post('/api/leads/:id/documents', on(WORK), async r => {
    const l = await mine(r), want = ((r.body as any)?.kinds ?? []) as string[]
    if (!Array.isArray(want) || !want.length || want.some(k => !KINDS.includes(k))) bad('Choose at least one document.')
    await mayContact(r, l, 'ask for documents')
    const key = await newLink(sys, l.id)
    const s = await sendLink(l.id, ask(key))
    await asSystem(async q => {
      for (const k of new Set(want)) await q.query(`insert into documents (lead_id,kind) values ($1,$2) on conflict (lead_id,kind) do update set status='asked', note=null, asked_at=now(), reminded_at=null, file=null where documents.status in ('asked','again')`, [l.id, k])
      await addEvent(q, { lead: l.id, channel: s.channel, direction: 'out', title: 'Asked for documents', body: [...new Set(want)].join(', '), providerId: s.providerId, simulated: s.simulated, actor: r.user.id })
    })
    await audit(r.user, 'Asked for documents', 'Sent', l.ref); changed(); return { ok: true }
  })
  const doc = async (r: any) => { const d = await asUser(r.user, q => one(q, 'select id,lead_id,kind,status,mime from documents where id=$1', [num(r.params.id)])) ?? bad('That document was not found.', 404); return { d, l: await mine(r, d.lead_id) } }
  app.get('/api/documents/:id/image', on(WORK), async (r, reply) => {
    const { d, l } = await doc(r), f = (await one(sys, 'select file from documents where id=$1', [d.id])).file ?? bad('Nothing has been sent yet.', 404)
    await audit(r.user, `Viewed a document: ${d.kind}`, 'Allowed', l.ref)
    return reply.type(d.mime).header('content-disposition', 'inline').header('content-security-policy', "default-src 'none'; sandbox").send(unsealBytes(f))
  })
  app.post('/api/documents/:id', on(WORK), async r => {
    const { d, l } = await doc(r), b = r.body as any
    if (d.status !== 'received') bad('There is nothing to check yet.', 409)
    if (b.action === 'check') await sys.query(`update documents set status='checked', checked_by=$2, note=null where id=$1`, [d.id, r.user.id])
    else if (b.action === 'again') {
      const note = redact(String(b.note ?? '').trim().slice(0, 200)).text || 'Please send a clearer photo.'
      await mayContact(r, l, 'ask for documents')
      const s = await sendLink(l.id, `Your ${d.kind.toLowerCase()} needs another photo. ${note} ${ask(await newLink(sys, l.id))}`)
      await asSystem(async q => { await q.query(`update documents set status='again', note=$2, file=null, asked_at=now(), reminded_at=null where id=$1`, [d.id, note]); await addEvent(q, { lead: l.id, channel: s.channel, direction: 'out', title: `Asked for a clearer ${d.kind.toLowerCase()}`, body: note, providerId: s.providerId, simulated: s.simulated, actor: r.user.id }) })
    } else bad('Choose what to do.')
    await audit(r.user, `${b.action === 'check' ? 'Checked' : 'Asked again for'} a document: ${d.kind}`, 'Saved', l.ref); changed(); return { ok: true }
  })
}

/** Only real photo files are accepted, judged by their first bytes and not their name. */
export function photoType(b: Buffer) {
  if (b.length > 200 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg'
  if (b.length > 60 && b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png'
  return null
}
export async function publicDocuments(app: FastifyInstance) {
  app.post('/p/documents', async r => { limit(r, 'mine', 60); const l = await byKey((r.body as any)?.key)
    return { first: l.name.split(' ')[0], ai: (await ai.features()).documents && await ai.allowed({ id: l.id }), list: await all(sys, 'select id,kind,status,note from documents where lead_id=$1 order by id', [l.id]) } })
  app.register(async u => {
    u.removeAllContentTypeParsers(); u.addContentTypeParser(['image/jpeg', 'image/png'], { parseAs: 'buffer', bodyLimit: MAX }, (_r, b, done) => done(null, b))
    u.post('/p/documents/:id', { bodyLimit: MAX, onRequest: async r => { limit(r, 'upload', 20); await byKey(r.headers['x-link-key']) } }, async r => {
      const l = await byKey(r.headers['x-link-key']), b = r.body as Buffer, mime = Buffer.isBuffer(b) ? photoType(b) : null
      if (!mime) bad('Please send a photo, as JPG or PNG.')
      const d = await one(sys, `update documents set status='received', file=$3, mime=$4, note=null, uploaded_at=now(), ai_told=$5 where id=$1 and lead_id=$2 and status in ('asked','again','received') returning kind`, [num((r.params as any).id), l.id, sealBytes(b), mime, r.headers['x-ai-told'] === '1']) ?? bad('That document is not needed any more.', 409)
      await asSystem(q => addEvent(q, { lead: l.id, channel: 'website', direction: 'in', title: `Sent a document: ${d.kind}`, body: 'Waiting to be checked.' }))
      await audit({ name: 'Student', device: 'Private link' }, `Sent a document: ${d.kind}`, 'Saved', l.ref); changed(); return { ok: true }
    })
  })
}

/** One reminder after three days, only where contact is still allowed. */
export async function remind() {
  const late = await all(sys, `update documents set reminded_at=now() where status in ('asked','again') and reminded_at is null and asked_at < now()-interval '3 days' returning lead_id, kind`)
  for (const id of new Set(late.map(x => x.lead_id))) {
    const l = await one(sys, 'select * from leads where id=$1 and erased_at is null and merged_into is null', [id])
    if (!l || !contact(l).allowed) continue
    const s = await sendLink(id, `A reminder: we still need your ${late.filter(x => x.lead_id === id).map(x => x.kind.toLowerCase()).join(', ')}. ${ask(await newLink(sys, id))}`).catch(() => null)
    if (s) await asSystem(q => addEvent(q, { lead: id, channel: s.channel, direction: 'out', title: 'Reminder about documents', providerId: s.providerId, simulated: s.simulated }))
  }
  if (late.length) changed()
}
/** Asks the phone service what happened to recent SMS. */
export async function followSms() {
  if (!twilio.on) return
  for (const e of await all(sys, `select provider_id from events where channel='sms' and direction='out' and not simulated and provider_id is not null and coalesce(delivery,'sent')='sent' and at > now()-interval '30 minutes' order by id desc limit 30`)) {
    const s = await twilio.smsState(e.provider_id).catch(() => null)
    if (s?.status) await receipt({ providerId: e.provider_id, status: s.status, why: s.status === 'failed' ? s.why : undefined }, 'sms')
  }
}
