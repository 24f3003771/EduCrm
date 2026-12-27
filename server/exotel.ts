// Real calls and SMS from an Indian number through Exotel. Everything is asked for, so no public address is needed, not even for missed calls.
// Written from Exotel's documentation at developer.exotel.com, read on 27 December 2026.
import { env } from './config.ts'
import { redact } from './redact.ts'

export const on = !!(env.EXOTEL_SID && env.EXOTEL_KEY && env.EXOTEL_TOKEN && env.EXOTEL_NUMBER)
/** India needs a registered sender name and entity for every SMS. */
export const smsOn = on && !!(env.EXOTEL_SMS_SENDER && env.EXOTEL_DLT_ENTITY)
const HOST = env.EXOTEL_API || (/^sing/i.test(env.EXOTEL_REGION ?? '') ? 'https://api.exotel.com' : 'https://api.in.exotel.com')
const base = `${HOST}/v1/Accounts/${encodeURIComponent(env.EXOTEL_SID ?? '')}`, digits = (env.EXOTEL_NUMBER ?? '').replace(/\D/g, '')
/** As Exotel's own examples write it: 0 and ten digits, however it was typed in. */
const NUMBER = digits.length === 10 || (digits.length === 12 && digits.startsWith('91')) ? `0${digits.slice(-10)}` : digits
// Exotel's own error text helps, but it can contain a phone number or an ID, so every longer number is taken out.
export const reason = (text: string) => { const m = (text.match(/"Message"\s*:\s*"((?:[^"\\]|\\.)*)"/) ?? text.match(/<Message>([^<]*)</))?.[1]; return m ? ` Exotel says: ${redact(m).text.replace(/[\w+-]*\d{4,}[\w-]*/g, '…').slice(0, 160)}` : '' }
const WHY: Record<number, string> = {
  400: 'The phone service did not accept this number or a setting. Ask the office admin to check them.', 401: 'The phone service sign-in failed. Ask the office admin to check it.',
  403: 'The Exotel account may not do this yet. Its KYC may be pending, or it is a trial that reaches only approved numbers.', 404: 'The phone service did not find the account. Check the account SID and region.', 429: 'Too many requests to the phone service. Try again in a minute.',
}
const fail = (m: string) => Object.assign(new Error(m), { statusCode: 502 })
async function ask(path: string, form?: Record<string, string>): Promise<any> {
  const r = await fetch(base + path, { method: form ? 'POST' : 'GET', signal: AbortSignal.timeout(10e3), headers: { accept: 'application/json', authorization: 'Basic ' + Buffer.from(`${env.EXOTEL_KEY}:${env.EXOTEL_TOKEN}`).toString('base64') }, ...(form ? { body: new URLSearchParams(form) } : {}) })
    .catch(() => { throw fail('The phone service could not be reached. Try again.') })
  const text = await r.text(); let b: any = null; try { b = JSON.parse(text) } catch {}
  if (!r.ok || b?.RestException) { const s = r.ok ? Number(b.RestException.Status) : r.status, said = reason(text); console.error(`Exotel ${s}:${said || ' no reason given'}`); throw fail((WHY[s] ?? 'The phone service did not accept this.') + said) }
  return b ?? { sid: text.match(/<Sid>([\w-]+)<\/Sid>/)?.[1] } // some accounts answer a new call or SMS in XML
}
const sid = (x: any, kind: string) => String(x[kind]?.Sid ?? x.sid ?? '') || (() => { throw fail('The phone service gave no answer we can read. Check the Exotel dashboard before you try again.') })()
const day = (ms: number) => new Date(ms).toISOString().slice(0, 19).replace('T', ' ')
const list = async (size: number, more = {}) => ((await ask(`/Calls.json?${new URLSearchParams({ DateCreated: `gte:${day(Date.now() - 7 * 864e5)};lte:${day(Date.now() + 864e5)}`, PageSize: String(size), ...more })}`)).Calls ?? []) as any[]
export const check = () => list(1)

/** Rings the counsellor's own phone first, then the student. The student sees the office number. Nothing is recorded. */
export const call = async (desk: string, student: string) => sid(await ask('/Calls/connect', { From: `+91${desk}`, To: `+91${student}`, CallerId: NUMBER, CallType: 'trans', TimeOut: '30', Record: 'false' }), 'Call')
const OVER = ['completed', 'busy', 'no-answer', 'failed', 'canceled']
const talked = (d: any): number | null => { const legs = (d?.Legs ?? []).map((x: any) => x.Leg ?? x), s = d?.ConversationDuration ?? legs[1]?.OnCallDuration; return s == null || s === '' ? null : Number(s) || 0 }
/** Seconds are null until Exotel has worked them out, which can take two minutes after a call. */
export async function callState(id: string): Promise<{ state: 'going' | 'ended'; seconds: number | null }> {
  const c = (await ask(`/Calls/${encodeURIComponent(id)}.json?details=true`)).Call
  if (!OVER.includes(c?.Status)) return { state: 'going', seconds: 0 }
  return { state: 'ended', seconds: talked(c.Details) ?? (c.Status === 'completed' ? null : 0) }
}
export type Inbound = { id: string; at: string; from: string; over: boolean }
/** Calls people made to the office number in the last week, oldest first. */
export const inbound = async (): Promise<Inbound[]> => (await list(100, { Direction: 'inbound' })).map(c => ({ id: String(c.Sid), at: String(c.DateCreated), from: String(c.From ?? ''), over: OVER.includes(c.Status) })).sort((a, b) => a.at.localeCompare(b.at))
/** True when a person at the office picked up. A greeting alone does not count. Null when Exotel has not said yet. */
export async function answered(id: string): Promise<boolean | null> {
  const c = (await ask(`/Calls/${encodeURIComponent(id)}.json?details=true`)).Call, d = c?.Details, status = d?.Leg2Status, second = (d?.Legs ?? []).map((x: any) => x.Leg ?? x)[1]
  if (status === 'completed' || Number(second?.OnCallDuration) > 0) return true
  return status || (c?.Status && c.Status !== 'completed') ? false : null
}

export const sms = async (to: string, text: string) => sid(await ask('/Sms/send', { From: env.EXOTEL_SMS_SENDER!, To: `+91${to}`, Body: text, DltEntityId: env.EXOTEL_DLT_ENTITY!, ...(env.EXOTEL_DLT_TEMPLATE ? { DltTemplateId: env.EXOTEL_DLT_TEMPLATE } : {}) }), 'SMSMessage')
export async function smsState(id: string): Promise<{ status?: 'sent' | 'delivered' | 'read' | 'failed'; why: string }> {
  const m = (await ask(`/SMS/Messages/${encodeURIComponent(id)}.json`)).SMSMessage, s = m?.Status
  return { status: s === 'sent' ? (Number(m.DetailedStatusCode) === 20005 ? 'delivered' : 'sent') : /^failed/.test(s ?? '') ? 'failed' : undefined,
    why: s === 'failed-dnd' ? 'This number is on the do-not-disturb list.' : 'The phone network did not deliver it. In India the text must match a template approved on DLT.' }
}
