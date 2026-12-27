// Reads the office mailbox. It never marks, moves or deletes anything there.
import { ImapFlow } from 'imapflow'
import { simpleParser } from 'mailparser'
import { env } from './config.ts'
import { one, sys } from './db.ts'
import { receive } from './gateway.ts'
import { health, live } from './providers.ts'
import { mailText, personal } from './mailtext.ts'

const MAX = 2 * 1024 * 1024
/** Turns one raw email into a message on the timeline. Newsletters and automatic mail are skipped. */
export async function readMail(raw: Parameters<typeof simpleParser>[0], fallbackId: string) {
  // The library's own HTML conversion can be overloaded by a crafted email, so it is switched off.
  const m = await simpleParser(raw as any, { skipHtmlToText: true, skipTextToHtml: true, skipTextLinks: true, skipImageLinks: true })
  const from = m.from?.value[0]?.address?.toLowerCase()
  if (!from || from === env.MAIL_USER?.toLowerCase() || !personal(from, m.headers)) return false
  const id = m.messageId ?? fallbackId
  await receive({ channel: 'email', from: { kind: 'email', value: from }, text: mailText(m.subject, m.text, m.html, m.attachments.length), providerId: id, simulated: id.startsWith('<sim-') })
  return true
}

/** Stays connected and picks up new mail within seconds. Mail that was there before the first connection is left alone. */
export function watchMailbox() {
  if (!live.email) return
  const folder = env.MAIL_FOLDER || 'INBOX', key = `${env.MAIL_USER}/${folder}`
  const session = async () => {
    const c = new ImapFlow({ host: env.MAIL_IMAP_HOST || 'imap.gmail.com', port: Number(env.MAIL_IMAP_PORT || 993), secure: true, auth: { user: env.MAIL_USER!, pass: env.MAIL_PASSWORD! }, logger: false })
    const ended = new Promise<void>(done => c.on('close', () => done()))
    c.on('error', () => {})
    try {
      await c.connect()
      const box = await c.mailboxOpen(folder, { readOnly: true }), validity = String(box.uidValidity)
      const saved = await one(sys, 'select validity, uid from mail_cursor where mailbox=$1', [key])
      let last: number = saved?.validity === validity ? saved.uid : box.uidNext - 1
      const save = () => sys.query('insert into mail_cursor (mailbox,validity,uid) values ($1,$2,$3) on conflict (mailbox) do update set validity=excluded.validity, uid=excluded.uid', [key, validity, last])
      await save()
      health.emailIn = 'Connected'; console.log('Mailbox: connected.')
      let queue = Promise.resolve()
      const check = () => (queue = queue.then(async () => {
        const uids = ((await c.search({ uid: `${last + 1}:*` }, { uid: true })) || []).filter(u => u > last).sort((a, b) => a - b)
        for (const uid of uids) {
          const m = await c.fetchOne(String(uid), { source: { maxLength: MAX } }, { uid: true })
          if (m && m.source) await readMail(m.source, `${validity}-${uid}`)
          last = uid; await save()
        }
      }).catch(e => { console.error('Mailbox read:', e.code ?? e.message); c.close() }))
      c.on('exists', () => void check())
      const tick = setInterval(() => void check(), 60e3)
      await check(); await ended; clearInterval(tick)
      health.emailIn = 'Reconnecting'
    } catch (e: any) {
      health.emailIn = e.authenticationFailed ? 'Sign-in failed. Check the address and app password' : 'Cannot reach the mailbox'
      console.error('Mailbox:', health.emailIn); c.close()
    }
    setTimeout(() => void session(), health.emailIn.startsWith('Sign-in') ? 5 * 60e3 : 15e3)
  }
  void session()
}
