// Pure business rules, so each can be tested without a server.
import { RULES } from './config.ts'
export const STAGES = ['New', 'Contacted', 'Counselled', 'Applied', 'Offer', 'Enrolled'] as const
const DAY = 86400e3, IST = 5.5 * 3600e3
export const istDay = (d: Date) => Math.floor((d.getTime() + IST) / DAY)
/** A time on an Indian calendar day, `days` from today. */
export const istAt = (days: number, hour: number, minute = 0, now = new Date()) => new Date((istDay(now) + days) * DAY + (hour * 60 + minute) * 60e3 - IST)

export type LeadRow = {
  stage: string; under18: boolean; parent_consent_at: Date | null; opted_out_at: Date | null; ongoing_consent_at: Date | null
  inquiry_at: Date; unanswered_since: Date | null; unanswered_topic: string | null; first_reply_at: Date | null; last_contact_at: Date | null; followup_due?: Date | null; followup_what?: string | null; parent_note?: string | null
}
export type Contact = { allowed: boolean; days: number; words: string; why: string | null; unlock: 'parent' | null }
/** One answer to "may we contact this student?", used by the screens and enforced by the server. */
export function contact(l: LeadRow, now = new Date()): Contact {
  const days = Math.max(0, Math.min(RULES.contactDays, RULES.contactDays - (istDay(now) - istDay(l.inquiry_at))))
  if (l.opted_out_at) return { allowed: false, days: 0, words: 'Student said stop', why: 'This student asked us to stop. Do not contact them.', unlock: null }
  if (l.under18 && !l.parent_consent_at) return { allowed: false, days, words: dayWords(days), why: 'Under 18. A parent must agree before we call or write.', unlock: 'parent' }
  if (l.ongoing_consent_at) return { allowed: true, days: RULES.contactDays, words: 'Consent given', why: null, unlock: null }
  if (days === 0) return { allowed: false, days, words: 'Contact window closed', why: 'Seven days have passed since the last inquiry and no ongoing consent is recorded.', unlock: null }
  return { allowed: true, days, words: dayWords(days), why: null, unlock: null }
}
const dayWords = (d: number) => (d === 0 ? 'Contact window closed' : d === 1 ? 'Last day to contact' : `${d} days left to contact`)

const ago = (ms: number) => {
  const m = Math.max(0, Math.round(ms / 60e3))
  if (m < 1) return 'just now'
  if (m < 60) return `${m} minute${m === 1 ? '' : 's'} ago`
  const h = Math.round(m / 60); if (h < 24) return `${h} hour${h === 1 ? '' : 's'} ago`
  const d = Math.round(h / 24); return `${d} day${d === 1 ? '' : 's'} ago`
}
const clock = (d: Date) => d.toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata', hour: 'numeric', minute: '2-digit' })

/** Why this student is in the queue, in words. Null means nothing is due. */
export function queueReason(l: LeadRow, now = new Date()): { score: number; reason: string } | null {
  if (['Lost', 'Enrolled'].includes(l.stage) || l.opted_out_at) return null
  const c = contact(l, now), since = (d: Date) => now.getTime() - d.getTime()
  if (c.unlock === 'parent') return c.days ? l.parent_note ? { score: 72, reason: 'A parent agreed. Check their ID' } : { score: 60, reason: 'Under 18, parent consent needed' } : null
  if (!c.allowed) return null
  if (!l.first_reply_at && since(l.inquiry_at) < 3600e3) return { score: 100, reason: `New inquiry, ${ago(since(l.inquiry_at))}` }
  if (l.unanswered_since) {
    const h = since(l.unanswered_since) / 3600e3, d = Math.floor(h / 24)
    const wait = d >= 1 ? `${d} day${d === 1 ? '' : 's'}` : h >= 1 ? `${Math.floor(h)} hour${h < 2 ? '' : 's'}` : `${Math.max(1, Math.round(h * 60))} min`
    return { score: 80 + Math.min(d, 9), reason: `${l.unanswered_topic ?? 'Message'} unanswered for ${wait}` }
  }
  if (l.followup_due) {
    const diff = istDay(l.followup_due) - istDay(now)
    if (diff < 0) return { score: 74, reason: `Follow-up overdue: ${l.followup_what}` }
    if (diff === 0) return { score: 70, reason: `Follow-up due at ${clock(l.followup_due)}` }
  }
  if (!l.first_reply_at) return { score: 66, reason: `New inquiry, ${ago(since(l.inquiry_at))}` }
  if (!l.ongoing_consent_at && c.days === 1) return { score: 64, reason: 'Last day to contact' }
  return null
}

export function topicOf(text: string): string {
  if (/fee|fees|instal|emi|फीस|फ़ीस|paisa|kitna/i.test(text)) return 'Fee question'
  if (/scholar/i.test(text)) return 'Scholarship question'
  if (/hostel|room/i.test(text)) return 'Hostel question'
  if (/eligib|marks|cutoff|percent/i.test(text)) return 'Eligibility question'
  return 'Message'
}
/** For a counselling service: the university decides and takes the fee, so the words are different. */
const UNI: Record<string, { step: string; ask: string[] }> = {
  Contacted: { step: 'Agree on two or three universities to compare.', ask: ['Are they working now? How many hours can they study?', 'What can they spend in total?', 'Have they checked the UGC-DEB list?'] },
  Counselled: { step: 'Choose one university together and ask for permission to share.', ask: ['Do they meet its eligibility rules?', 'Do they have an ABC ID and a DEB ID?'] },
  Applied: { step: 'Ask what the university’s portal says now.', ask: ['Is any document missing on the portal?', 'Has the university answered?'] },
  Offer: { step: 'Remind them to pay only on the university’s portal.', ask: ['Last date to pay', 'Do they want to pay by semester?'] },
  Enrolled: { step: 'Help until classes begin.', ask: ['Did they get their login?', 'Do they know when classes start?'] },
}
export function nextStep(l: LeadRow & { name: string; course?: string }, uni = false): { step: string; ask: string[] } {
  const first = l.name.split(' ')[0]
  if (l.opted_out_at) return { step: 'Nothing to do. This student asked us to stop.', ask: [] }
  if (l.under18 && !l.parent_consent_at) return { step: l.parent_note ? 'A parent agreed on the page. Check their ID at reception or on a video call.' : 'Get a parent’s consent before you call or write.', ask: [] }
  if (uni && l.unanswered_topic === 'Answer about sharing') return { step: 'Read their answer about sharing, under University, and take the next step.', ask: ['Do they have an ABC ID and a DEB ID?'] }
  if (uni && l.unanswered_topic === 'Fee question') return { step: 'Send two or three universities with their fees, then offer a call.', ask: ['What can they spend in total?', 'Will they pay by semester or all at once?', 'Who else is part of the decision?'] }
  if (uni && l.course === 'Not sure yet' && ['New', 'Contacted'].includes(l.stage)) return { step: 'Help them choose a course, then save it under Edit details.', ask: ['What did they study last?', 'What work do they do, or want to do?', 'What can they spend in total?'] }
  if (uni && !l.unanswered_since && UNI[l.stage]) return UNI[l.stage]!
  if (l.unanswered_topic === 'Fee question') return { step: 'Answer the fee question first, then offer a counselling session.', ask: ['Total fee and instalment dates', 'Scholarship they may qualify for', 'Best time to speak with their parents'] }
  if (l.unanswered_since) return { step: `Answer ${first}’s last message first.`, ask: ['Did that answer the question?', 'What else would help them decide?'] }
  return ({
    New: { step: `Call ${first} and find out what they want to study.`, ask: ['Course and intake', 'Marks and entrance scores', 'Who else is part of the decision?'] },
    Contacted: { step: 'Offer a counselling session.', ask: ['Which colleges are they comparing?', 'What worries them most?'] },
    Counselled: { step: 'Help them start the application.', ask: ['Is the marksheet ready?', 'Which intake suits them?'] },
    Applied: { step: 'Check their documents and share the decision date.', ask: ['Is anything missing?', 'Do they need hostel details?'] },
    Offer: { step: 'Explain the offer and the first payment.', ask: ['Offer deadline', 'First fee instalment', 'Hostel choice'] },
    Enrolled: { step: 'Share the joining kit.', ask: ['Travel and arrival date'] },
    Lost: { step: 'Closed. No action needed.', ask: [] },
  } as Record<string, { step: string; ask: string[] }>)[l.stage]!
}

export type Person = { id: number; name: string; languages: string[]; courses: string[]; absent: boolean; status: string; lead_limit: number; open: number }
/** Course and language first, skip absent or full, then the fewest open leads. */
export function allocate(people: Person[], course: string, languages: string[], skip: number[] = []) {
  const free = people.filter(p => p.status === 'active' && !p.absent && p.open < p.lead_limit && !skip.includes(p.id))
  const lang = (p: Person) => languages.find(l => p.languages.includes(l) && l !== 'English') ?? languages.find(l => p.languages.includes(l))
  const tiers: [(p: Person) => boolean, (p: Person) => string][] = [
    [p => p.courses.includes(course) && !!lang(p), p => `${course} and ${lang(p)} match`],
    [p => p.courses.includes(course), () => `${course} match`],
    [p => !!lang(p), p => `${lang(p)} match`],
    [() => true, () => 'Has room'],
  ]
  for (const [ok, why] of tiers) {
    const best = free.filter(ok).sort((a, b) => a.open - b.open || a.id - b.id)[0]
    if (best) return { id: best.id, name: best.name, reason: `${why(best)}, fewest open leads (${best.open})` }
  }
  return null
}
