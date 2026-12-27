import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto'
import { secret } from './config.ts'
import { normalEmail, normalPhone } from './redact.ts'
import type { Q } from './db.ts'

const vaultKey = Buffer.from(secret('vault_key'), 'hex')
const hashKey = Buffer.from(secret('hash_key'), 'hex')
export type Kind = 'phone' | 'email'

export const seal = (text: string) => sealBytes(Buffer.from(text, 'utf8'))
export const unseal = (b: Buffer) => unsealBytes(b).toString('utf8')
export function sealBytes(data: Buffer) {
  const iv = randomBytes(12), c = createCipheriv('aes-256-gcm', vaultKey, iv)
  const body = Buffer.concat([c.update(data), c.final()])
  return Buffer.concat([iv, c.getAuthTag(), body])
}
export function unsealBytes(b: Buffer) {
  const d = createDecipheriv('aes-256-gcm', vaultKey, b.subarray(0, 12))
  d.setAuthTag(b.subarray(12, 28))
  return Buffer.concat([d.update(b.subarray(28)), d.final()])
}
export const normal = (kind: Kind, v: string) => (kind === 'phone' ? normalPhone(v) : normalEmail(v))
/** Finds duplicates and inbound senders without decrypting anything. */
export const keyedHash = (kind: Kind, v: string) => createHmac('sha256', hashKey).update(`${kind}:${normal(kind, v)}`).digest('hex')

export async function putContact(q: Q, leadId: number, kind: Kind, value: string) {
  const v = normal(kind, value)
  if (!v) return
  await q.query(`insert into contact_vault (lead_id,kind,cipher,keyed_hash) values ($1,$2,$3,$4)
    on conflict (lead_id,kind) do update set cipher=excluded.cipher, keyed_hash=excluded.keyed_hash`, [leadId, kind, seal(v), keyedHash(kind, v)])
}
/** Needs the system connection: the staff database user has no access to this table. */
export async function getContact(q: Q, leadId: number, kind: Kind) {
  const r = (await q.query('select cipher from contact_vault where lead_id=$1 and kind=$2', [leadId, kind])).rows[0]
  return r ? unseal(r.cipher) : null
}

export const token = () => randomBytes(32).toString('base64url')
export const sha = (s: string) => createHash('sha256').update(s).digest('hex')
export const safeEqual = (a: string, b: string) => { const x = Buffer.from(sha(a)), y = Buffer.from(sha(b)); return timingSafeEqual(x, y) }
export function hashPassword(p: string) { const s = randomBytes(16); return `${s.toString('hex')}:${scryptSync(p, s, 32).toString('hex')}` }
export function checkPassword(p: string, stored: string) {
  const [s, h] = stored.split(':')
  return timingSafeEqual(scryptSync(p, Buffer.from(s!, 'hex'), 32), Buffer.from(h!, 'hex'))
}
