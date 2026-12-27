// One small adapter per channel. Each turns provider data into the same event, and sends replies.
// An adapter without credentials runs as a simulator and says so on every event it makes.
import { createHmac, randomUUID } from 'node:crypto'
import nodemailer from 'nodemailer'
import { DEMO, PUBLIC_URL, env, secret } from './config.ts'
import { letter } from './letter.ts'
import { settings } from './settings.ts'
import * as phone from './phone.ts'
import { keyedHash, safeEqual, type Kind } from './vault.ts'

export type Channel = 'call' | 'whatsapp' | 'sms' | 'email' | 'webchat' | 'video' | 'walkin' | 'website'
export type Incoming = { channel: Channel; from: { kind: Kind; value: string }; text: string; providerId: string; type?: 'message' | 'missed' | 'voicemail'; simulated: boolean }
export type Sent = { providerId: string; simulated: boolean }

export const live = {
  whatsapp: !!(env.WHATSAPP_TOKEN && env.WHATSAPP_PHONE_ID && env.WHATSAPP_APP_SECRET),
  email: !!(env.MAIL_USER && env.MAIL_PASSWORD), call: phone.callOn, sms: phone.smsOn,
}
/** What can be sent now. Outside demo mode nothing is ever pretended to be sent. */
export const canSend = { whatsapp: DEMO || live.whatsapp, sms: DEMO || live.sms, email: DEMO || live.email, webchat: true }
/** Shown to the office admin, so a wrong password or an expired token is easy to spot. */
export const health = { emailIn: live.email ? 'Connecting' : '', emailOut: live.email ? 'Connecting' : '', whatsapp: live.whatsapp ? 'Connecting' : '', phone: live.call ? 'Connecting' : '' }
/** The number students can write to, as Meta gives it. Empty until Meta has answered. */
export const whatsapp = { number: '' }
const OTHER = 'Messages arrive for another number. Check the Phone number ID'
const smtpPort = Number(env.MAIL_SMTP_PORT || 465)
const mailer = live.email ? nodemailer.createTransport({ host: env.MAIL_SMTP_HOST || 'smtp.gmail.com', port: smtpPort, secure: smtpPort === 465, requireTLS: true,
  auth: { user: env.MAIL_USER!, pass: env.MAIL_PASSWORD! }, connectionTimeout: 10e3, greetingTimeout: 10e3, socketTimeout: 20e3 }) : null
const META = `${env.WHATSAPP_API || 'https://graph.facebook.com/v25.0'}/${env.WHATSAPP_PHONE_ID}`

const fail = (message: string, code = 502) => Object.assign(new Error(message), { statusCode: code })
// Meta's own error text can contain the number, so only its code is used.
const META_ERRORS: Record<number, string> = {
  190: 'WhatsApp access has expired. Ask the office admin to renew the token.', 131030: 'This number is not on the WhatsApp test list. Add it in Meta first.',
  131047: 'More than 24 hours have passed since the student last wrote on WhatsApp.', 131026: 'This number cannot receive the WhatsApp message.',
  132001: 'The approved WhatsApp template was not found. Check its name and language.', 131049: 'Meta held this message back to limit how many the student gets.', 130429: 'Too many WhatsApp messages at once. Try again shortly.',
}
const metaError = (code: unknown) => META_ERRORS[Number(code)] ?? `WhatsApp did not accept the message${code ? ` (code ${Number(code)})` : ''}.`

export async function checkProviders() {
  if (phone.callOn || phone.smsOn) await phone.check().then(() => { health.phone = 'Connected' }, e => { health.phone = e.message })
  if (mailer) await mailer.verify().then(() => { health.emailOut = 'Connected' }, (e: any) => { health.emailOut = e.code === 'EAUTH' ? 'Sign-in failed. Check the address and app password' : 'Cannot reach the mail server' })
  if (live.whatsapp) await fetch(`${META}?fields=id,display_phone_number`, { headers: { authorization: `Bearer ${env.WHATSAPP_TOKEN}` }, signal: AbortSignal.timeout(10e3) })
    .then(async r => { const b = await r.json().catch(() => null) as any; if (r.ok) whatsapp.number = String(b?.display_phone_number ?? '').replace(/\D/g, ''); health.whatsapp = r.ok ? otherNumber ? OTHER : 'Connected' : metaError(b?.error?.code) }, () => { health.whatsapp = 'Cannot reach Meta' })
}

// The demo phone. It keeps messages in memory only, found by the full number they were sent to.
const outbox = new Map<string, { channel: string; text: string; at: string }[]>()
export const demoOutbox = (kind: Kind, value: string) => outbox.get(keyedHash(kind, value)) ?? []
function simulate(kind: Kind, to: string, channel: string, text: string): Sent {
  if (DEMO) { const k = keyedHash(kind, to), l = outbox.get(k) ?? []; l.push({ channel, text, at: new Date().toISOString() }); outbox.set(k, l.slice(-30)) }
  return { providerId: `sim-${randomUUID()}`, simulated: true }
}

export type Context = { sample: boolean; first: string; canChat?: boolean; replyTo?: string }
/** Sample students always use the simulator, so invented numbers can never reach a real person. */
export async function deliver(channel: 'whatsapp' | 'sms' | 'email', to: string, text: string, { sample, first, canChat, replyTo }: Context): Promise<Sent> {
  if (!sample && !canSend[channel]) throw Object.assign(fail(`${{ whatsapp: 'WhatsApp', sms: 'SMS', email: 'Email' }[channel]} is not connected. Send it to the student’s page.`, 409), { off: true })
  if (channel === 'whatsapp') {
    if (sample || !live.whatsapp) return simulate('phone', to, channel, text)
    // Meta allows free text only within 24 hours of the student's last message. After that it must be an approved template.
    if (!canChat && !env.WHATSAPP_TEMPLATE) throw fail(`${first} has not written on WhatsApp in the last 24 hours, so Meta does not allow this message. Send an email, or ask them to write first.`, 409)
    const content = canChat ? { type: 'text', text: { body: text } } : { type: 'template', template: { name: env.WHATSAPP_TEMPLATE, language: { code: env.WHATSAPP_TEMPLATE_LANG || 'en' },
      components: [{ type: 'body', parameters: [first, text.replace(/\s+/g, ' ').slice(0, 900)].map(t => ({ type: 'text', text: t })) }] } }
    const r = await fetch(`${META}/messages`, {
      method: 'POST', signal: AbortSignal.timeout(10e3), headers: { authorization: `Bearer ${env.WHATSAPP_TOKEN}`, 'content-type': 'application/json' },
      body: JSON.stringify({ messaging_product: 'whatsapp', recipient_type: 'individual', to: `91${to}`, ...content }) }).catch(() => { throw fail('WhatsApp could not be reached. The message was not confirmed as sent.') })
    const x: any = await r.json().catch(() => null)
    if (!r.ok || !x?.messages?.[0]?.id) throw fail(metaError(x?.error?.code))
    return { providerId: String(x.messages[0].id), simulated: false }
  }
  if (channel === 'email') {
    if (sample || !mailer) return simulate('email', to, channel, text)
    const { college } = await settings(), { subject, html } = letter(text, college, PUBLIC_URL)
    const r = await mailer.sendMail({ from: env.MAIL_FROM || { name: `${college} admissions`, address: env.MAIL_USER! }, to, subject: `${replyTo && subject === 'Your admission inquiry' ? 'Re: ' : ''}${subject}`, text, html, ...(replyTo ? { inReplyTo: replyTo, references: replyTo } : {}) })
      .catch((e: any) => { throw fail(e.code === 'EAUTH' ? 'The office mailbox sign-in failed. Ask the office admin to check it.' : e.responseCode >= 500 ? 'The mail server refused this address.' : 'The mail server could not be reached. Try again.') })
    return { providerId: r.messageId, simulated: false }
  }
  if (sample || !live.sms) return simulate('phone', to, channel, text)
  return { providerId: await phone.sms(to, text), simulated: false }
}

const hmac = (key: string, body: string) => 'sha256=' + createHmac('sha256', key).update(body).digest('hex')
const waKey = () => env.WHATSAPP_APP_SECRET || secret('webhook_key')
export const signature = {
  whatsapp: (body: string) => hmac(waKey(), body),
  other: (body: string) => hmac(secret('webhook_key'), body),
}
export const signed = (channel: string, body: string, given: unknown) =>
  typeof given === 'string' && safeEqual(given, channel === 'whatsapp' ? signature.whatsapp(body) : signature.other(body))

/** Meta's webhook shape. The simulator sends the same shape through the same route. Another number on the same Meta app is ignored. */
const raw = (p: any): any[] => (p?.entry ?? []).flatMap((e: any) => e.changes ?? []).map((c: any) => c.value ?? {})
const ours = (v: any) => !v.metadata?.phone_number_id || !live.whatsapp || String(v.metadata.phone_number_id) === env.WHATSAPP_PHONE_ID
const values = (p: any) => raw(p).filter(ours)
/** Says what arrived, without names, numbers or words. A message for another number is easy to miss, so the office admin sees it too. */
let otherNumber = false
export function noteWhatsApp(p: any) {
  const all = raw(p), n = (l: any[], k: string) => l.reduce((s, v) => s + (v[k]?.length ?? 0), 0), lost = n(all.filter(v => !ours(v)), 'messages')
  if (lost) { otherNumber = true; health.whatsapp = OTHER } else if (n(all.filter(ours), 'messages') && otherNumber) { otherNumber = false; health.whatsapp = 'Connected' }
  console.log(`WhatsApp from Meta: ${n(all.filter(ours), 'messages')} messages, ${n(all.filter(ours), 'statuses')} receipts, ${lost} messages for another number`)
}
export function parseWhatsApp(p: any): Incoming[] {
  return values(p).flatMap(v => v.messages ?? []).filter((m: any) => m.type !== 'reaction').map((m: any) => ({
    channel: 'whatsapp', from: { kind: 'phone', value: String(m.from) },
    text: m.text?.body ?? m.button?.text ?? m.interactive?.button_reply?.title ?? `[${m.type ?? 'file'} received on WhatsApp]${m[m.type]?.caption ? ` ${m[m.type].caption}` : ''}`,
    providerId: String(m.id), simulated: String(m.id).startsWith('sim-') }))
}
export type Receipt = { providerId: string; status: 'sent' | 'delivered' | 'read' | 'failed'; why?: string }
export const parseReceipts = (p: any): Receipt[] => values(p).flatMap(v => v.statuses ?? []).filter((s: any) => ['sent', 'delivered', 'read', 'failed'].includes(s.status))
  .map((s: any) => ({ providerId: String(s.id), status: s.status, why: s.status === 'failed' ? metaError(s.errors?.[0]?.code) : undefined }))
/** Other SMS and call providers, and the demo phone. */
export function parseTelecom(channel: 'sms' | 'call', p: any): Incoming[] {
  return [{ channel, from: { kind: 'phone', value: String(p.from) }, text: String(p.text ?? ''), providerId: String(p.id),
    type: channel === 'call' ? (p.event === 'voicemail' ? 'voicemail' : 'missed') : 'message', simulated: String(p.id).startsWith('sim-') }]
}
/** Builds what a provider would post, for the demo phone. */
export function fakePayload(channel: string, from: string, text: string) {
  const id = `sim-${randomUUID()}`
  return channel === 'whatsapp'
    ? { entry: [{ changes: [{ value: { messages: [{ id, from, type: 'text', text: { body: text } }] } }] }] }
    : { id, from, text, event: 'missed' }
}
