// Pure checks around the AI: hiding names, proving quotes, and catching amounts and promises.
import { redact } from './redact.ts'

/** Takes names out before anything leaves, and puts them back in the answer. Numbers and emails are hidden for good. */
export function veil(who: { student?: string; counsellor?: string }) {
  const marks = ([['[Student]', who.student], ['[Counsellor]', who.counsellor]] as const).filter(x => x[1]) as [string, string][]
  const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  return {
    hide: (t: string) => marks.reduce((s, [mark, name]) => [name, ...name.split(/\s+/).filter(p => p.length > 2)].reduce((x, p) => x.replace(new RegExp(`(?<![\\p{L}\\p{M}])${esc(p)}(?![\\p{L}\\p{M}])`, 'giu'), mark), s), redact(t).text).replace(/(\[(?:Student|Counsellor)\])(?:\s+\1)+/g, '$1'),
    show: (t: string) => redact(marks.reduce((s, [mark, name]) => s.replaceAll(mark, name.split(' ')[0]!), t)).text,
  }
}
const flat = (s: string) => s.toLowerCase().replace(/[“”"‘’'…]/g, '').replace(/\s+/g, ' ').trim()
/** A quote counts only if those words are really in the source. */
export const really = (quote: string, sources: string[]) => flat(quote).length > 3 && sources.some(s => flat(s).includes(flat(quote)))
/** Amounts in the text that are not in the allowed source, written as 640000, 6,40,000 or 6.4 lakh. */
export function strange(text: string, source: string) {
  const read = (s: string) => [...s.replace(/[०-९]/g, d => String(d.charCodeAt(0) - 0x966)).matchAll(/(₹|rs\.?|inr|रु\.?|रुपये)?\s*(\d[\d,]*(?:\.\d+)?)\s*(lakhs?|lacs?|लाख|crores?|करोड़|thousand|हज़ार|हजार|k\b|%|percent|प्रतिशत)?/giu)]
    .map(m => ({ said: m[0].trim(), money: !!m[1] || !!m[3], value: Math.round(Number(m[2]!.replace(/,/g, '')) * (/lakh|lac|लाख/i.test(m[3] ?? '') ? 1e5 : /crore|करोड़/i.test(m[3] ?? '') ? 1e7 : /thousand|हज़ार|हजार|^k$/i.test(m[3] ?? '') ? 1e3 : 1)) }))
  const known = new Set(read(source).map(x => x.value))
  return [...new Set(read(text).filter(x => (x.money || x.value >= 1000) && !(x.value >= 2024 && x.value <= 2035 && !x.money) && !known.has(x.value)).map(x => x.said))]
}
export const PROMISE = /guarant|100\s?% placement|pakka admission|assured (admission|placement|job)|गारंटी/i
