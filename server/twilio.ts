// Real calls and SMS through Twilio. Progress is asked for, so calling and sending work without a public address.
// Only messages and calls coming IN need one.
import { createHmac } from 'node:crypto'
import { PUBLIC_URL, env } from './config.ts'
import { safeEqual } from './vault.ts'

export const on = !!(env.TWILIO_SID && env.TWILIO_TOKEN && env.TWILIO_NUMBER)
const base = `${env.TWILIO_API || 'https://api.twilio.com'}/2010-04-01/Accounts/${env.TWILIO_SID}`
const ERRORS: Record<number, string> = {
  20003: 'The phone service sign-in failed. Ask the office admin to check it.', 21608: 'This number is not verified. A Twilio trial account can only reach numbers you have verified.', 21219: 'This number is not verified. A Twilio trial account can only reach numbers you have verified.',
  21211: 'The phone service says this number is not valid.', 21215: 'Calls to India are switched off in the Twilio account.', 21408: 'SMS to India is switched off in the Twilio account.', 21610: 'This student has replied STOP to SMS.',
}
export const reason = (code: unknown) => ERRORS[Number(code)] ?? `The phone service did not accept this${code ? ` (code ${Number(code)})` : ''}.`
async function ask(path: string, form?: Record<string, string>): Promise<any> {
  const r = await fetch(base + path, { method: form ? 'POST' : 'GET', signal: AbortSignal.timeout(10e3), headers: { authorization: 'Basic ' + Buffer.from(`${env.TWILIO_SID}:${env.TWILIO_TOKEN}`).toString('base64') }, ...(form ? { body: new URLSearchParams(form) } : {}) })
    .catch(() => { throw Object.assign(new Error('The phone service could not be reached. Try again.'), { statusCode: 502 }) })
  const b: any = await r.json().catch(() => null)
  if (!r.ok) throw Object.assign(new Error(reason(b?.code)), { statusCode: 502 })
  return b
}
export const check = () => ask('.json')
export const sms = async (to: string, text: string) => String((await ask('/Messages.json', { To: `+91${to}`, From: env.TWILIO_NUMBER!, Body: text })).sid)
export async function smsState(sid: string): Promise<{ status?: 'sent' | 'delivered' | 'read' | 'failed'; why: string }> {
  const m = await ask(`/Messages/${sid}.json`)
  return { status: ({ sent: 'sent', delivered: 'delivered', read: 'read', undelivered: 'failed', failed: 'failed' } as Record<string, 'sent' | 'delivered' | 'read' | 'failed'>)[m.status], why: m.error_code ? reason(m.error_code) : 'The phone network did not deliver it.' }
}
/** Rings the counsellor's own phone first, then joins the student. The student sees the office number. */
export const call = async (desk: string, student: string) => String((await ask('/Calls.json', { To: `+91${desk}`, From: env.TWILIO_NUMBER!, Timeout: '25',
  Twiml: `<Response><Say>Connecting your student.</Say><Dial callerId="${env.TWILIO_NUMBER!.replace(/[^+\d]/g, '')}" timeout="30"><Number>+91${student}</Number></Dial></Response>` })).sid)
const OVER = ['completed', 'busy', 'no-answer', 'failed', 'canceled']
export async function callState(sid: string): Promise<{ state: 'desk' | 'ringing' | 'connected' | 'ended'; seconds: number }> {
  const [desk, legs] = await Promise.all([ask(`/Calls/${sid}.json`), ask(`/Calls.json?ParentCallSid=${sid}`)]), leg = legs.calls?.[0]
  if (OVER.includes(desk.status)) return { state: 'ended', seconds: leg?.status === 'completed' ? Number(leg.duration) || 0 : 0 }
  return { state: leg?.status === 'in-progress' ? 'connected' : leg ? 'ringing' : 'desk', seconds: 0 }
}
/** Twilio signs the full address plus every field, in order. */
export function signed(path: string, form: URLSearchParams, given: unknown) {
  const text = PUBLIC_URL + path + [...form.keys()].sort().map(k => k + form.get(k)).join('')
  return on && typeof given === 'string' && safeEqual(given, createHmac('sha1', env.TWILIO_TOKEN!).update(text).digest('base64'))
}
