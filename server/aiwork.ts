// What the AI is used for. Every route checks access first, sends as little as it can, and returns a draft for a person to check.
import type { FastifyInstance, FastifyRequest } from 'fastify'
import { z } from 'zod'
import * as ai from './ai.ts'
import { all, asSystem, asUser, audit, one, sys } from './db.ts'
import { changed } from './bus.ts'
import { addEvent } from './gateway.ts'
import { redact } from './redact.ts'
import { bad, countView, mine, num, on, str, WORK } from './staff.ts'
import { unsealBytes } from './vault.ts'
import { KINDS } from './documents.ts'
import type { Course } from './assistant.ts'
import { settings } from './settings.ts'
import { programmes } from './universities.ts'
import { JOBS, SHAPES } from './aijobs.ts'

const LANGUAGES = ['English', 'Hindi', 'Hinglish', 'Marathi', 'Tamil', 'Bengali', 'Urdu', 'Malayalam'] as const
/** What the AI may state. For universities: the range of every course, and each university only for the student's own course, to keep it short. */
async function sheet(mine: string): Promise<unknown> {
  if ((await settings()).fees === 'own') return (await all(sys, 'select name,length,total_fee,first_payment,eligibility from courses where open order by name')) as Omit<Course, 'checked_on'>[]
  const list = await programmes(), priced = (c: string) => list.filter(p => p.course === c && p.total != null)
  return { who_takes_the_fee: 'the university, on its own portal. Our help is free.', courses: (await all(sys, 'select name,length,eligibility from courses where open')).map(c => ({ ...c, universities: list.filter(p => p.course === c.name).length, lowest_total_fee: priced(c.name)[0]?.total, highest_total_fee: priced(c.name).at(-1)?.total })), universities_for_their_course: list.filter(p => p.course === mine).map(p => ({ name: p.name, city: p.city, fee: p.fee ?? 'ask the counsellor', naac: p.facts?.naac?.grade, exams: p.facts?.exams?.how === 'online' ? 'online' : p.facts?.exams?.how === 'centre' ? 'at an exam centre' : undefined })) }
}
const india = (d: Date) => d.toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })

/** The student, only if this person may see them. It counts as opening the record, so AI is no way around the viewing limits. */
async function student(r: FastifyRequest, id?: number) {
  const l = await mine(r, id); await countView(r, l)
  if (l.opted_out_at) bad('This student said stop, so AI is not used on their record.', 409)
  if (l.under18 && !l.parent_consent_at) bad('A parent must agree before AI is used for a student under 18.', 409)
  const owner = l.owner_id && await one(sys, 'select name from users where id=$1', [l.owner_id])
  const v = ai.veil({ student: l.name, counsellor: owner?.name ?? r.user.name })
  const events = (await asUser(r.user, q => all(q, 'select id,channel,direction,at,title,body from events where lead_id=$1 order by at desc, id desc limit 40', [l.id]))).reverse()
  const talk = events.map(e => ({ when: india(e.at), from: e.direction === 'in' ? 'student' : e.direction === 'out' ? 'office' : 'system', channel: e.channel, what: v.hide(e.title), text: v.hide(e.body ?? '') }))
  return { l, v, talk, facts: { course: l.course, intake: l.intake, city: l.city, languages: l.languages, stage: l.stage, waiting_for_answer_about: l.unanswered_topic } }
}

export async function aiRoutes(app: FastifyInstance) {
  const seen = (r: FastifyRequest, f: ai.Feature, ref?: string) => audit(r.user, `Used AI: ${ai.FEATURES[f][0].toLowerCase()}`, 'Done', ref)

  app.post('/api/leads/:id/ai/brief', on(WORK), async r => {
    const { l, v, talk, facts } = await student(r)
    const x = await ai.ask({ feature: 'brief', user: r.user.id, ref: l.ref, effort: 'medium',
      job: JOBS.brief,
      content: ai.data({ now: india(new Date()), student: facts, conversation: talk }),
      shape: SHAPES.brief })
    const texts = talk.map(t => t.text), points = x.points.filter(p => ai.really(p.quote, texts))
    await seen(r, 'brief', l.ref)
    return { summary: v.show(x.summary), next: v.show(x.next_step), say: v.show(x.say_first), points: points.slice(0, 6).map(p => ({ kind: p.kind, text: v.show(p.text), quote: v.show(p.quote) })), dropped: x.points.length - points.length }
  })

  app.post('/api/leads/:id/ai/reply', on(WORK), async r => {
    const b = r.body as any, { l, v, talk, facts } = await student(r), wish = typeof b?.wish === 'string' ? b.wish.trim().slice(0, 300) : '', language = LANGUAGES.includes(b?.language) ? b.language : 'English', channel = ['whatsapp', 'sms', 'email', 'webchat'].includes(b?.channel) ? b.channel : 'whatsapp', courses = await sheet(l.course)
    const x = await ai.ask({ feature: 'reply', user: r.user.id, ref: l.ref, effort: 'medium',
      job: JOBS.reply(language, channel),
      content: ai.data({ now: india(new Date()), student: facts, course_sheet: courses, conversation: talk, counsellor_wish: v.hide(wish) }), shape: SHAPES.reply })
    const text = v.show(x.message).slice(0, 1500), odd = ai.strange(text, `${JSON.stringify(courses)} ${wish}`)
    await seen(r, 'reply', l.ref)
    return { text, warnings: [...odd.map(o => `${o} is not on the course sheet.`), ...(ai.PROMISE.test(text) ? ['It may sound like a guarantee.'] : [])] }
  })

  app.post('/api/leads/:id/ai/translate', on(WORK), async r => {
    const b = r.body as any, { l, v } = await student(r), to = LANGUAGES.includes(b?.to) ? b.to : 'English'
    const e = await asUser(r.user, q => one(q, 'select title,body from events where id=$1 and lead_id=$2', [num(b?.event), l.id])) ?? bad('That message was not found.', 404)
    if (!e.body?.trim()) bad('There is nothing to translate.')
    const x = await ai.ask({ feature: 'translate', user: r.user.id, ref: l.ref, job: JOBS.translate(to), content: ai.data(v.hide(e.body)), shape: SHAPES.translate })
    await seen(r, 'translate', l.ref); return { text: v.show(x.text) }
  })

  app.post('/api/documents/:id/ai', on(WORK), async r => {
    const d = await asUser(r.user, q => one(q, 'select id,lead_id,kind,mime from documents where id=$1', [num((r.params as any).id)])) ?? bad('That document was not found.', 404), { l } = await student(r, d.lead_id)
    const f = await one(sys, 'select file, ai_told from documents where id=$1', [d.id]), file = f.file ?? bad('Nothing has been sent yet.', 404)
    // Older photos were sent when the page said only the admissions team would see them.
    if (!f.ai_told) bad('This student was not told that AI may check the photo. Check it yourself, or ask for it again.', 409)
    const x = await ai.ask({ feature: 'documents', user: r.user.id, ref: l.ref, job: `A student was asked for: ${d.kind}. Look at the photo. Say what it looks like, whether every part is readable, what is wrong in one short sentence (empty if nothing), and whether a full Aadhaar, phone or address is visible. Do not copy any personal details. You cannot tell if a document is genuine, so do not say so.`,
      content: [{ type: 'image', source: { type: 'base64', media_type: d.mime, data: unsealBytes(file).toString('base64') } }, { type: 'text', text: 'Check this photo.' }], shape: z.object({ looks_like: z.enum([...KINDS, 'Something else']), readable: z.boolean(), problem: z.string(), private_details_visible: z.boolean() }) })
    await seen(r, 'documents', l.ref)
    return { right: x.looks_like === d.kind, looksLike: x.looks_like, readable: x.readable, problem: redact(x.problem).text.slice(0, 200), uncovered: x.private_details_visible }
  })

  app.get('/api/ai', on(['admin', 'manager']), async () => { const f = await ai.features(), u = await ai.usage()
    return { on: ai.on, trial: ai.trial, model: ai.MODEL, health: ai.health, limit: ai.DAILY, today: u.reduce((n, x) => n + x.day, 0), cost: u.reduce((n, x) => n + x.cost, 0), list: Object.entries(ai.FEATURES).map(([k, v]) => ({ key: k, name: v[0], what: v[1], enabled: f[k as ai.Feature], ...(({ month, failed, cost, ms }) => ({ month, failed, cost, ms }))(u.find(x => x.feature === k) ?? { month: 0, failed: 0, cost: 0, ms: 0 } as any) })) } })
  app.post('/api/ai/check', on(['admin']), async r => { const h = await ai.check(); await audit(r.user, 'Checked the AI connection', h === 'Connected' ? 'Done' : 'Failed'); return { health: h } })
  app.post('/api/ai/feature', on(['admin']), async r => { const b = r.body as any; if (!Object.hasOwn(ai.FEATURES, String(b?.key)) || typeof b.enabled !== 'boolean') bad('Choose an AI tool.')
    await sys.query('insert into ai_settings (feature,enabled) values ($1,$2) on conflict (feature) do update set enabled=$2', [b.key, b.enabled])
    await audit(r.user, `Switched ${b.enabled ? 'on' : 'off'} AI: ${ai.FEATURES[b.key as ai.Feature][0].toLowerCase()}`, 'Saved'); changed(); return { ok: true } })
}

/** Answers a web visitor. It is given only this chat, never the record, because anyone can type someone else's number. */
export async function chatAnswer(lead: number, course: string, since: Date): Promise<{ text: string; handed: boolean } | null> {
  if (!(await ai.features()).chat) return null
  const l = await one(sys, 'select name,ref,under18,parent_consent_at,opted_out_at from leads where id=$1', [lead])
  if (!l || !await ai.allowed({ ref: l.ref }) || l.opted_out_at || (l.under18 && !l.parent_consent_at)) return null
  const v = ai.veil({ student: l.name }), said = await all(sys, `select direction,body,title from events where lead_id=$1 and channel='webchat' and at >= $2 and title<>'Web chat started' order by id desc limit 16`, [lead, since]), courses = await sheet(course)
  const x = await ai.ask({ feature: 'chat', ref: l.ref, job: `You are the chat assistant on the website. Reply to the visitor's last message in their own language and script, in at most 60 words. You may state only what the course sheet says about fees, length and who can apply. You may also help them compare courses on the sheet, or suggest which to look at from their interests.
Set hand_over to true for anything else: discounts, scholarships, placements, hostel, refunds, complaints, their own eligibility or application, or a wish to talk to a person. Then say kindly that a counsellor will answer here, and guess nothing.`,
    content: ai.data({ interested_in: course, course_sheet: courses, chat: said.reverse().map(m => ({ from: m.direction === 'in' ? 'visitor' : 'us', text: v.hide(m.body) })) }), shape: z.object({ reply: z.string(), hand_over: z.boolean() }) })
  const text = v.show(x.reply).slice(0, 900)
  // An amount that is not on the sheet, a link or a promise never reaches a student.
  if (!text.trim() || ai.strange(text, JSON.stringify(courses)).length || ai.PROMISE.test(text) || /https?:|www\.|[a-z0-9]\.(com|in|org)\b/i.test(text)) { await audit({ name: 'System', device: 'AI' }, 'Stopped an AI chat reply that did not match the course sheet', 'Blocked', l.ref); return null }
  return { text, handed: x.hand_over }
}
export const saveAnswer = (lead: number, title: string, body: string) => asSystem(q => addEvent(q, { lead, channel: 'webchat', direction: 'out', title, body }))
