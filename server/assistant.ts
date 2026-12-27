// Answers simple questions in web chat, only from the approved course sheet. Anything else goes to a person.
export type Course = { name: string; length: string; total_fee: number; first_payment: number; eligibility: string; checked_on: Date }
const PERSON = /discount|refund|guarant|scholar|placement|loan|waive|negotia|hostel|human|counsell?or|person|talk|speak|call me|complain|छात्रवृत्ति|हॉस्टल|बात कर/i
const rs = (n: number) => '₹' + n.toLocaleString('en-IN')
export function answer(text: string, courses: Course[], mine: string): string | null {
  if (PERSON.test(text)) return null
  const named = courses.filter(c => new RegExp(`(?<![a-z])${c.name.replace(/^BA /, '(?:BA )?')}(?![a-z])`, 'i').test(text)), list = named.length ? named : courses.filter(c => c.name === mine)
  if (!list.length || list.length > 2) return null
  const first = /first (payment|instal)|instal|\bemi\b|kist|किस्त/i.test(text), fee = /\bfees?\b|cost|price|how much|kitna|kitni|फीस|फ़ीस|कितनी/i.test(text), long = /how long|duration|how many years|kitne saal|कितने साल|अवधि/i.test(text), who = /eligib|who can|qualif|percent|marks|cut ?off|योग्यता|admission ke liye/i.test(text)
  if (!first && !fee && !long && !who) return null
  const lines = list.map(c => [fee || first ? `The total fee for ${c.name} is ${rs(c.total_fee)}. The first payment is ${rs(c.first_payment)}.` : '', long ? `${c.name} takes ${c.length}.` : '', who ? `Who can apply for ${c.name}: ${c.eligibility}. A counsellor will confirm yours.` : ''].filter(Boolean).join(' '))
  const checked = list.reduce((a, c) => (c.checked_on < a ? c.checked_on : a), list[0]!.checked_on).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })
  return `${lines.join('\n')}\n\nAutomatic reply from our course sheet, checked on ${checked}. Ask for a counsellor at any time.`
}

/** For counselling across many universities: fees come from the university sheet, with the date they were checked. */
export type Offer = { name: string; course: string; fee: string | null; total: number | null; length: string; checked_on: Date | null }
const KNOWN: [RegExp, RegExp][] = [[/^Lovely/, /lovely|\blpu\b/i], [/^Aligarh/, /aligarh|\bamu\b/i], [/^Dr\. Bhimrao/, /ambedkar|\bdbrau\b/i], [/Narsee Monjee/, /nmims|narsee/i], [/^University of Petroleum/, /\bupes\b|petroleum/i], [/^Vellore/, /vellore|\bvit\b/i], [/^G\.L\.A/, /\bgla\b|g\.l\.a/i], [/^Choudhary Charan/, /charan singh|\bccsu?\b/i], [/^Jaypee/, /jaypee|\bjiit\b/i]]
const says = (text: string, uni: string) => (KNOWN.find(k => k[0].test(uni))?.[1] ?? new RegExp(`(?<![a-z])${uni.split(/\s+/)[0]!.replace(/[^\p{L}\p{N}]/gu, '')}(?![a-z])`, 'iu')).test(text)
// "MA" and "BA" are read only in capitals, because "ma" and "ba" are also everyday words.
const names = (text: string, c: string) => (c.length === 2 ? new RegExp(`(?<![A-Za-z.])${c}(?![A-Za-z.])`) : new RegExp(`(?<![a-z])${c.replace('.', '\\.?\\s?')}(?![a-z])`, 'i')).test(text)
export function answerUni(text: string, sheet: Offer[], courses: { name: string; length: string; eligibility: string }[], mine: string): string | null {
  if (PERSON.test(text)) return null
  const named = courses.filter(c => names(text, c.name)), list = named.length ? named : courses.filter(c => c.name === mine); if (!list.length || list.length > 2) return null
  const unis = [...new Set(sheet.map(o => o.name))].filter(n => says(text, n)), pay = /\bfees?\b|cost|price|how much|kitna|kitni|first pay|instal|\bemi\b|kist|किस्त|फीस|फ़ीस|कितनी/i.test(text), long = /how long|duration|how many years|kitne saal|कितने साल|अवधि/i.test(text), who = /eligib|who can|qualif|percent|marks|cut ?off|योग्यता/i.test(text), real = /\bugc|\bdeb\b|valid|recogni|approved|मान्य/i.test(text)
  if (!pay && !long && !who && !real) return null
  const used: Offer[] = [], lines = list.map(c => {
    const all = sheet.filter(o => o.course === c.name), some = all.filter(o => unis.includes(o.name)).slice(0, 4), priced = all.filter(o => o.total != null), out: string[] = []
    if (pay && unis.length) { for (const o of some) { used.push(o); out.push(`${o.name}, online ${c.name}: ${o.fee ?? 'ask a counsellor for the fee'}.`) } if (!some.length) out.push(`We do not have an online ${c.name} from that university on our sheet.`) }
    else if (pay && priced.length) { const a = priced.reduce((x, y) => (y.total! < x.total! ? y : x)), b = priced.reduce((x, y) => (y.total! > x.total! ? y : x)); used.push(...priced); out.push(`An online ${c.name} costs from ${rs(a.total!)} (${a.name}) to ${rs(b.total!)} (${b.name}) in total. Some universities add exam or registration fees. We have ${all.length} on our sheet.`) }
    if (long) out.push(`Online ${c.name}: ${c.length.toLowerCase()}.`)
    if (who) out.push(`Who can apply for an online ${c.name}: ${c.eligibility}. A counsellor will check yours.`)
    return out.join(' ')
  }).filter(Boolean)
  if (pay) lines.push('You pay the university on its own portal, never us. Our help is free.')
  if (real) lines.push('Before you pay, look up the university and the course for your session on the UGC-DEB website, deb.ugc.ac.in. A counsellor can do it with you.')
  const dates = used.map(o => o.checked_on).filter((d): d is Date => !!d), old = dates.length ? dates.reduce((a, b) => (b < a ? b : a)).toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', year: 'numeric' }) : ''
  return `${lines.join('\n')}\n\nAutomatic reply${old ? ` from our fee sheet, checked on ${old}` : ''}. Ask for a counsellor at any time.`
}
