// Rules for applications, fees, visits, follow-ups and ad forms. No database here, so test/unit.test.ts can check them quickly.
import { normalEmail, normalPhone } from './redact.ts'
import { istAt } from './rules.ts'

export type Field = { key: string; section: string; label: string; type: 'text' | 'date' | 'percent' | 'pin' | 'choice' | 'long'; need?: boolean; choices?: string[] }
/** One list drives the form, the checks and the staff view. It does not ask for caste, religion or gender. */
export const fields = (degree: boolean): Field[] => [
  { key: 'dob', section: 'About you', label: 'Date of birth', type: 'date', need: true },
  { key: 'address', section: 'About you', label: 'Home address', type: 'long', need: true },
  { key: 'pin', section: 'About you', label: 'PIN code', type: 'pin', need: true },
  { key: 'parent', section: 'About you', label: 'Parent or guardian’s name', type: 'text', need: true },
  { key: 'school10', section: 'Your studies', label: 'Class 10 school', type: 'text', need: true },
  { key: 'marks10', section: 'Your studies', label: 'Class 10 marks, in percent', type: 'percent', need: true },
  { key: 'school12', section: 'Your studies', label: 'Class 12 school or college', type: 'text', need: true },
  { key: 'stream', section: 'Your studies', label: 'Class 12 stream', type: 'choice', choices: ['Science with maths', 'Science without maths', 'Commerce with maths', 'Commerce without maths', 'Arts', 'Vocational', 'Other'], need: true },
  { key: 'marks12', section: 'Your studies', label: 'Class 12 marks, in percent. If the result is not out, leave this empty', type: 'percent' },
  ...(degree ? [{ key: 'degree', section: 'Your studies', label: 'Degree and college', type: 'text', need: true }, { key: 'marksdegree', section: 'Your studies', label: 'Degree marks so far, in percent', type: 'percent', need: true }] as Field[] : []),
  { key: 'exam', section: 'Your studies', label: 'Entrance exam and score, if you took one', type: 'text' },
  { key: 'why', section: 'Your plans', label: 'Why this course? A few lines are enough', type: 'long' },
]
export type Answers = Record<string, string>
export function checkAnswers(list: Field[], given: unknown, final: boolean, now = new Date()): { values: Answers; problems: { key: string; why: string }[] } {
  const values: Answers = {}, problems: { key: string; why: string }[] = [], g = (given && typeof given === 'object' ? given : {}) as Record<string, unknown>
  for (const f of list) {
    const v = typeof g[f.key] === 'string' ? (g[f.key] as string).trim() : ''
    const no = (why: string) => { problems.push({ key: f.key, why }) }
    if (!v) { if (final && f.need) no(`${f.label.split(',')[0]} is needed.`); continue }
    if (v.length > (f.type === 'long' ? 600 : 120)) { no(`${f.label.split(',')[0]} is too long.`); continue }
    if (f.type === 'percent' && !(/^\d{1,3}(\.\d{1,2})?$/.test(v) && Number(v) <= 100)) { no(`${f.label.split(',')[0]} must be from 0 to 100.`); continue }
    if (f.type === 'pin' && !/^[1-9]\d{5}$/.test(v)) { no('PIN code must have 6 digits.'); continue }
    if (f.type === 'choice' && !f.choices!.includes(v)) { no('Choose one of the options.'); continue }
    if (f.type === 'date' && !(/^\d{4}-\d\d-\d\d$/.test(v) && !Number.isNaN(+new Date(v)) && new Date(v).toISOString().startsWith(v) && age(v, now) >= 12 && age(v, now) <= 80)) { no('Check the date of birth.'); continue }
    values[f.key] = v
  }
  return { values, problems }
}
export function age(dob: string, now = new Date()) {
  const n = new Date(+now + 5.5 * 3600e3), [y, m, d] = dob.split('-').map(Number) as [number, number, number]
  return n.getUTCFullYear() - y - (n.getUTCMonth() + 1 < m || (n.getUTCMonth() + 1 === m && n.getUTCDate() < d) ? 1 : 0)
}

/** Splits what is left into equal monthly parts. The last part takes the odd rupees, so the sum is always exact. */
export function plan(balance: number, parts: number, first: string) {
  const each = Math.floor(balance / parts), [y, m, d] = first.split('-').map(Number) as [number, number, number]
  return Array.from({ length: parts }, (_, i) => { const last = new Date(Date.UTC(y, m + i, 0)).getUTCDate(); return { amount: i === parts - 1 ? balance - each * (parts - 1) : each, due: new Date(Date.UTC(y, m - 1 + i, Math.min(d, last))).toISOString().slice(0, 10) } })
}

/** Start times from one clock time to another, in India. */
export function times(day: string, from: string, to: string, every: number) {
  const at = (t: string) => +new Date(`${day}T${t}:00+05:30`), out: Date[] = []; if (![day, from, to].every(Boolean) || Number.isNaN(at(from)) || Number.isNaN(at(to)) || !(every >= 10)) return out
  for (let t = at(from); t + every * 60e3 <= at(to) && out.length < 60; t += every * 60e3) out.push(new Date(t)); return out
}

export type Step = { days: number; text: string }
/** The next step still worth sending. A step more than two days late is skipped, not sent as a burst. */
export function nextAt(steps: Step[], from: number, began: Date, now = new Date()): { step: number; at: Date } | null {
  for (let i = from; i < steps.length; i++) { const at = new Date(+began + steps[i]!.days * 86400e3); if (+at > +now - 2 * 86400e3) return { step: i, at } }
  return null
}
export const daytime = (now = new Date()) => +now >= +istAt(0, 10, 0, now) && +now < +istAt(0, 19, 0, now)

export const fill = (t: string, name: string, course: string, link: string) => t.replace(/\{(name|course|link)\}/g, (_, k) => ({ name, course, link })[k as 'name'])

export type AdLead = { name: string; phone: string; email: string; city: string; course: string | null; adult: boolean; agreed: boolean; answers: string }
/** Reads the form's answers. Anything unclear is treated the careful way: under 18, or not agreed. */
export function readAd(x: any, courses: string[]): AdLead {
  const f = ((x?.field_data ?? []) as any[]).map(a => ({ k: String(a?.name ?? '').toLowerCase(), v: String(a?.values?.[0] ?? '').trim().slice(0, 200) })), get = (...ks: string[]) => f.find(a => ks.includes(a.k))?.v ?? '', yes = (v?: string) => /^(yes|y|haan|हाँ|हां|true|1|i agree)\b|^(हाँ|हां)/i.test((v ?? '').replace(/_/g, ' '))
  const flat = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, ''), boxes = (x?.custom_disclaimer_responses ?? []) as any[]
  return { name: get('full_name', 'name') || [get('first_name'), get('last_name')].filter(Boolean).join(' '), phone: normalPhone(get('phone_number', 'phone', 'whatsapp_number')) || '', email: normalEmail(get('email')) || '', city: get('city'),
    course: courses.find(c => f.some(a => /course|programme|program|study/.test(a.k) && flat(a.v) === flat(c))) ?? null, adult: yes(f.find(a => /18/.test(a.k))?.v),
    agreed: boxes.length ? boxes.every(b => b?.is_checked === true || String(b?.is_checked) === '1' || b?.is_checked === 'true') : yes(f.find(a => /agree|consent|contact_me|call_me/.test(a.k))?.v),
    answers: f.filter(a => !['full_name', 'name', 'first_name', 'last_name', 'phone_number', 'phone', 'whatsapp_number', 'email'].includes(a.k)).map(a => `${a.k.replace(/_/g, ' ')}: ${a.v.replace(/_/g, ' ')}`).join('. ') }
}
