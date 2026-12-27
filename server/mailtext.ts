// Pure functions: what an email says, without quoted history or markup.
const plain = (html?: string | false) => (html || '').slice(0, 20e3).replace(/<(style|script)[^<>]{0,500}>[^<]*/gi, ' ').replace(/<br[^<>]{0,100}>|<\/(p|div)>/gi, '\n')
  .replace(/<[^<>]{0,2000}>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&').replace(/[ \t\r]+/g, ' ')

/** Drops the older messages mail apps copy under a reply. */
function newest(text: string) {
  const lines = text.slice(0, 20e3).split(/\r?\n/), keep: string[] = []
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i]!.trim(), two = `${l} ${lines[i + 1]?.trim() ?? ''}`
    if (/^-{2,} ?(original|forwarded) message/i.test(l) || (/^on\b/i.test(l) && l.length < 300 && /\bwrote:\s*$/i.test(l.endsWith('wrote:') ? l : two.slice(0, 600)))) break
    if (!l.startsWith('>')) keep.push(l)
  }
  return keep.join('\n').replace(/\n{3,}/g, '\n\n').trim()
}
export function mailText(subject?: string, text?: string, html?: string | false, files = 0) {
  const all = text || plain(html), body = newest(all) || all.trim()
  // A reply's subject is ours, so only a new email's subject is kept. This also lets a reply of "stop" work.
  const head = subject && !/^\s*(re|fwd?|aw|sv)\s*:/i.test(subject) ? `${subject.trim()}. ` : ''
  return `${head}${body}${files ? `\n[${files === 1 ? '1 attachment is' : `${files} attachments are`} in the mailbox]` : ''}`.trim()
}
/** False for newsletters, bounces and automatic replies, so they never fill the inbox or cause a mail loop. */
export function personal(from: string, headers: Map<string, unknown>) {
  if (/^(no-?reply|do-?not-?reply|mailer-daemon|postmaster|bounces?|notifications?)([+@._-]|$)/i.test(from)) return false
  const auto = headers.get('auto-submitted')
  if (auto && String(auto).toLowerCase() !== 'no') return false
  return !headers.has('list') && !headers.has('list-id') && !headers.has('list-unsubscribe') && !/bulk|junk|list/i.test(String(headers.get('precedence') ?? ''))
}
