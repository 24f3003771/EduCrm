// Pure functions: masking contacts and hiding them inside message text.
const DEVANAGARI = /[०-९]/g
const latin = (s: string) => s.replace(DEVANAGARI, d => String(d.charCodeAt(0) - 0x966))

export function normalPhone(v: string) {
  const d = latin(v).replace(/\D/g, '')
  const local = d.length === 12 && d.startsWith('91') ? d.slice(2) : d.length === 11 && d.startsWith('0') ? d.slice(1) : d
  return /^[6-9]\d{9}$/.test(local) ? local : ''
}
export function normalEmail(v: string) {
  const e = v.trim().toLowerCase()
  return /^[^\s@<>"]+@[^\s@<>"]+\.[a-z]{2,}$/.test(e) ? e : ''
}
export const maskPhone = (v: string) => { const p = normalPhone(v); return p ? `${p.slice(0, 2)}••••••${p.slice(-2)}` : null }
export const maskEmail = (v: string) => { const e = normalEmail(v); return e ? `${e[0]}•••••@${e.split('@')[1]}` : null }

const SEP = '[\\s.\\-()_*\\u200b-\\u200d\\u2060]*'
const PHONE = new RegExp(`(?<!\\d)(?:\\+?${SEP}9${SEP}1${SEP}|0${SEP})?[6-9](?:${SEP}\\d){9}(?!\\d)`, 'g')
const FOREIGN = /\+\d(?:[\s\-()]*\d){7,14}(?!\d)/g
const WORD = '(?:(?:double|triple)\\s+)?(?:zero|oh|one|two|three|four|five|six|seven|eight|nine|shunya|ek|do|teen|chaar|char|paanch|panch|chhe|che|saat|aath|nau|शून्य|एक|दो|तीन|चार|पांच|पाँच|छह|छः|सात|आठ|नौ|\\d)'
const SPOKEN = new RegExp(`(?<![\\p{L}\\d])${WORD}(?:[\\s,.\\-]+${WORD}){7,}(?![\\p{L}\\d])`, 'giu')
const EMAIL = /[\p{L}\d._%+\-]+\s?@\s?[\p{L}\d\-]+(?:\s?\.\s?[\p{L}]{2,})+/giu
const EMAIL_WORDS = /[\w.+\-]+\s*(?:\(at\)|\[at\]|\sat\s)\s*[\w\-]+\s*(?:\(dot\)|\[dot\]|\sdot\s|\.)\s*(?:com|in|org|net|co|edu)\b/gi

export function redact(input: string): { text: string; hidden: number } {
  let hidden = 0
  // Devanagari digits map one to one, so positions stay the same.
  let text = latin(input)
  const cut = (re: RegExp, label: string) => { text = text.replace(re, () => { hidden++; return label }) }
  cut(EMAIL, '[email hidden]'); cut(EMAIL_WORDS, '[email hidden]')
  cut(PHONE, '[number hidden]'); cut(FOREIGN, '[number hidden]'); cut(SPOKEN, '[number hidden]')
  return { text: hidden ? text : input, hidden }
}
