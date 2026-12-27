// The first choke point: everything students send arrives here, in one shape.
import * as ai from './ai.ts'
import { all, asSystem, audit, one, sys, type Q } from './db.ts'
import { PUBLIC_URL, RULES } from './config.ts'
import { changed } from './bus.ts'
import { mode, settings, UNSURE } from './settings.ts'
import { canSend, deliver, live, type Incoming, type Receipt } from './providers.ts'
import { maskEmail, maskPhone, redact } from './redact.ts'
import { allocate, contact, istAt, topicOf, type Person } from './rules.ts'
import { getContact, keyedHash, normal, putContact, seal, sha, token } from './vault.ts'

export const NOTICE_VERSION = ai.on && !ai.trial ? '2026-12b-ai' : '2026-12b'
export const WORDING = {
  data: 'EduCRM uses my details only for this admission inquiry, and I can withdraw at any time.' + (ai.on && !ai.trial ? ' An AI service helps the team. It does not get my phone number or email.' : ''),
  telecom: 'I agree to calls, WhatsApp, SMS and email about admission.',
  ongoing: 'You may keep contacting me about admission after seven days.',
}
/** The student agrees with the college, so its own name is in the words they see and in the record. */
const HINDI: typeof WORDING = {
  data: 'EduCRM मेरी जानकारी सिर्फ़ इस दाख़िले की पूछताछ के लिए इस्तेमाल करेगा, और मैं कभी भी मना कर सकता/सकती हूँ।' + (ai.on && !ai.trial ? ' एक AI सेवा टीम की मदद करती है। उसे मेरा फ़ोन नंबर या ईमेल नहीं मिलता।' : ''),
  telecom: 'मैं दाख़िले के बारे में कॉल, WhatsApp, SMS और ईमेल के लिए सहमत हूँ।',
  ongoing: 'सात दिन के बाद भी आप दाख़िले के बारे में मुझसे संपर्क कर सकते हैं।',
}
export const wordsFor = (college: string, lang: 'en' | 'hi' = 'en'): typeof WORDING => { const w = lang === 'hi' ? HINDI : WORDING; return { ...w, data: w.data.replace('EduCRM', college) } }
const CHANNEL_NAME: Record<string, string> = { whatsapp: 'WhatsApp', sms: 'SMS', email: 'Email', webchat: 'Web chat', call: 'Call', website: 'website', walkin: 'reception', video: 'Video' }
export const channelName = (c: string) => CHANNEL_NAME[c] ?? c

export async function addEvent(q: Q, e: { lead: number; channel: string; direction: 'in' | 'out' | 'none'; title: string; body?: string; providerId?: string; simulated?: boolean; actor?: number; at?: Date }) {
  const r = redact(e.body ?? '')
  await q.query(`insert into events (lead_id,channel,direction,title,body,provider_id,simulated,actor,at) values ($1,$2,$3,$4,$5,$6,$7,$8,coalesce($9,now()))`,
    [e.lead, e.channel, e.direction, e.title, r.text, e.providerId ?? null, e.simulated ?? false, e.actor ?? null, e.at ?? null])
  return r.hidden
}
export const people = (q: Q, team?: number | null): Promise<Person[]> => all(q, `
  select u.id, u.name, u.languages, u.courses, (u.absent or exists (select 1 from leave v where v.user_id=u.id and v.day=(now() at time zone 'Asia/Kolkata')::date)) as absent, u.status, u.lead_limit, u.team_id,
    (select count(*)::int from leads l where l.owner_id=u.id and l.stage not in ('Enrolled','Lost') and l.merged_into is null and l.erased_at is null) as open
  from users u where u.role='counsellor' and ($1::int is null or u.team_id=$1)`, [team ?? null])

const findLead = (q: Q, hash: string) => one(q, `
  select l.* from contact_vault v join leads l on l.id=v.lead_id
  where v.keyed_hash=$1 and l.merged_into is null and l.erased_at is null
  order by (l.stage in ('Lost','Enrolled')), l.created_at limit 1`, [hash])

/** A written message restarts the contact clock, because it is a fresh inquiry. */
export async function receive(m: Incoming) {
  const hash = normal(m.from.kind, m.from.value) ? keyedHash(m.from.kind, m.from.value) : null
  const { text, hidden } = redact(m.text.slice(0, 4000))
  const name = channelName(m.channel)
  const out = await asSystem(async q => {
    const seen = await one(q, 'select 1 from events where channel=$1 and provider_id=$2', [m.channel, m.providerId])
    if (seen) return null
    const lead = hash ? await findLead(q, hash) : null
    const mask = (m.from.kind === 'phone' ? maskPhone(m.from.value) : maskEmail(m.from.value)) ?? 'Number withheld'
    if (!lead) {
      await q.query(`insert into inbox (channel,title,sender_mask,sender_kind,sender_cipher,body,provider_id) values ($1,$2,$3,$4,$5,$6,$7) on conflict do nothing`,
        [m.channel, m.type === 'missed' ? 'Missed call' : m.type === 'voicemail' ? 'Voicemail' : 'Unknown sender', mask, m.from.kind, hash ? seal(normal(m.from.kind, m.from.value)) : null, text, m.providerId])
      return { ref: null }
    }
    const first = lead.name.split(' ')[0]
    const title = m.type === 'missed' ? `Missed call from ${first}` : m.type === 'voicemail' ? `Voicemail from ${first}` : `${name} from ${first}`
    await addEvent(q, { lead: lead.id, channel: m.channel, direction: 'in', title, body: text, providerId: m.providerId, simulated: m.simulated })
    if (/^\s*(stop|unsubscribe|band karo|बंद करो)[\s.!]*$/i.test(m.text)) await optOut(q, lead.id, `${name} message saying stop`)
    else await q.query(`update leads set inquiry_at=case when $2 then now() else inquiry_at end, unanswered_since=coalesce(unanswered_since, now()),
      unanswered_topic=$3, last_contact=$4, last_contact_at=now() where id=$1`, [lead.id, m.type !== 'missed', m.type === 'missed' ? 'Missed call' : topicOf(m.text), name])
    return { ref: lead.ref as string }
  })
  if (!out) return
  if (hidden) await audit({ name: 'System', device: 'Gateway' }, `Hid ${hidden === 1 ? 'a contact detail' : `${hidden} contact details`} in a ${name} message`, 'Hidden', out.ref)
  changed()
}

export async function optOut(q: Q, lead: number, proof: string) {
  await q.query(`update leads set opted_out_at=coalesce(opted_out_at,now()), ongoing_consent_at=null, unanswered_since=null, unanswered_topic=null, reply_due_at=null where id=$1`, [lead])
  await q.query(`insert into consents (lead_id,kind,granted,version,wording,proof) values ($1,'telecom',false,$2,'Stop all contact',$3)`, [lead, NOTICE_VERSION, proof])
  await addEvent(q, { lead, channel: 'system', direction: 'none', title: 'Student said stop', body: 'Calls and messages are now blocked.' })
}

/** Something the student wrote on their own page or in web chat. It waits in the counsellor's queue. */
export async function wrote(q: Q, lead: number, title: string, text: string, topic = 'Message') {
  await addEvent(q, { lead, channel: 'webchat', direction: 'in', title, body: text })
  await q.query(`update leads set inquiry_at=now(), unanswered_since=coalesce(unanswered_since,now()), unanswered_topic=coalesce(unanswered_topic,$2), last_contact='Student page', last_contact_at=now() where id=$1`, [lead, topic])
}

export const SLOTS = { morning: 11, afternoon: 15, evening: 18 }
export type Slot = keyof typeof SLOTS
/** The next time that slot comes round, at least 20 minutes away. */
export const slotTime = (s: Slot, now = new Date()) => { const t = istAt(0, SLOTS[s], 0, now); return +t - +now > 20 * 60e3 ? t : istAt(1, SLOTS[s], 0, now) }
/** Each link works on its own for 90 days, so sending a new one never breaks an older one. */
export async function newLink(q: Q, lead: number, by?: number) { const key = token(); await q.query('insert into links (hash,lead_id,given_by) values ($1,$2,$3)', [sha(key), lead, by ?? null]); return key }
export type Inquiry = { name: string; phone?: string; email?: string; course: string; city?: string; languages?: string[]; under18: boolean; ongoing: boolean; channel: 'website' | 'webchat' | 'walkin'; text?: string; proof: string; slot?: Slot; source?: string; agent?: { id: number; name: string; rate: number } | null; university?: { id: number; name: string }; compared?: string[]; lang?: 'en' | 'hi' }
export async function inquiry(i: Inquiry) {
  let key = ''
  const r = await asSystem(async q => {
    const name = redact(i.name).text.slice(0, 80)
    const hash = i.phone && normal('phone', i.phone) ? keyedHash('phone', i.phone) : i.email && normal('email', i.email) ? keyedHash('email', i.email) : null
    // The same person pressing Send twice, or using two tabs, waits here and lands on one record.
    if (hash) await q.query('select pg_advisory_xact_lock(hashtext($1))', [hash])
    const match = hash ? await findLead(q, hash) : null
    const same = match && match.name.split(' ')[0].toLowerCase() === name.split(' ')[0]!.toLowerCase() && !match.is_decoy
    let id: number, ref: string, reason = ''
    if (same) {
      id = match.id; ref = match.ref
      await q.query(`update leads set inquiry_at=now(), last_contact=$2, last_contact_at=now(), under18=under18 or $3,
        stage=case when stage='Lost' then 'New' else stage end, unanswered_since=coalesce(unanswered_since,now()), unanswered_topic=$4 where id=$1`,
        [id, channelName(i.channel), i.under18, i.channel === 'walkin' ? 'Reception visit' : 'New inquiry'])
    } else {
      const pick = allocate(await people(q), i.course, i.languages?.length ? i.languages : ['Hindi', 'English'])
      const team = pick ? (await one(q, 'select team_id from users where id=$1', [pick.id])).team_id : 1
      reason = pick?.reason ?? 'Everyone is full or away. Waiting for the team lead.'
      const l = await one(q, `insert into leads (name,course,city,languages,source,phone_mask,email_mask,owner_id,team_id,allocation_reason,under18,reply_due_at,last_contact,last_contact_at,agent_id,agent_rate,intake)
        values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,now()+make_interval(mins=>$12),$13,now(),$14,$15,$16) returning id,ref`,
        [name, i.course, i.city ? redact(i.city).text.slice(0, 60) : null, i.languages ?? [], i.agent ? 'Agent' : i.source ?? (i.channel === 'walkin' ? 'Walk-in' : 'Website'), i.phone ? maskPhone(i.phone) : null, i.email ? maskEmail(i.email) : null,
          pick?.id ?? null, team, reason, i.under18, RULES.replyMinutes, channelName(i.channel), i.agent?.id ?? null, i.agent?.rate ?? null, (await settings(q)).intake])
      id = l.id; ref = l.ref
      if (i.phone) await putContact(q, id, 'phone', i.phone)
      if (i.email) await putContact(q, id, 'email', i.email)
      if (match) await q.query('insert into duplicates (a,b) values ($1,$2)', [match.id, id])
    }
    key = await newLink(q, id)
    const at = i.slot && slotTime(i.slot)
    if (at) await q.query('insert into followups (lead_id,due_at,what) values ($1,$2,$3)', [id, at, 'Call at the time they chose'])
    if (i.university) await q.query('update leads set university_id=$2 where id=$1 and not exists (select 1 from portal where lead_id=$1)', [id, i.university.id])
    const words = wordsFor((await settings(q)).college, i.lang)
    for (const kind of ['data', 'telecom', ...(i.ongoing ? ['ongoing'] : [])] as const)
      await q.query(`insert into consents (lead_id,kind,granted,version,wording,proof) values ($1,$2,true,$3,$4,$5)`, [id, kind, NOTICE_VERSION, words[kind as keyof typeof WORDING], i.proof])
    if (i.ongoing) await q.query('update leads set ongoing_consent_at=now() where id=$1 and opted_out_at is null', [id])
    await addEvent(q, { lead: id, channel: i.channel, direction: 'in', title: i.channel === 'walkin' ? 'Walk-in at reception' : i.channel === 'webchat' ? 'Web chat started' : i.source ? `Inquiry from ${i.source}` : 'Inquiry from website',
      body: `${i.text ? i.text + ' ' : ''}${i.course === UNSURE ? 'Has not chosen a course yet' : `Interested in ${i.course}`}${i.university ? ` at ${i.university.name}` : ''}.${i.compared?.length ? ` Also compared ${i.compared.join(' and ')}.` : ''} Agreed to calls and messages.${at ? ` Asked for a call on ${at.toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', weekday: 'long', hour: 'numeric', minute: '2-digit' })}.` : ''}` })
    const lead = await one(q, 'select * from leads where id=$1', [id])
    // The private link goes only to addresses already saved on this record, never to a new one typed with someone else's number.
    const mailOk = !!i.email && !!await one(q, `select 1 from contact_vault where lead_id=$1 and kind='email' and keyed_hash=$2`, [id, keyedHash('email', i.email)])
    return { id, ref, reason, existing: !!same, first: name.split(' ')[0]!, allowed: contact(lead).allowed, mailOk }
  })
  // Instant acknowledgement, day or night, only where contact is allowed. A slow provider never holds up the student's form.
  const thanks = async () => {
    const msg = `Thank you, ${r.first}. We have your ${i.course === UNSURE ? '' : `${i.course} `}inquiry${i.university ? ` for ${i.university.name}` : ''} and a counsellor will call you soon.${mode.uni ? ' Our help is free.\n\nCompare universities, book a call or write to us' : '\n\nApply, book a visit or see where you stand'}: ${PUBLIC_URL}/my#${key}\n\nSee, correct or delete your data: ${PUBLIC_URL}/my-data#${key}`
    for (const channel of ['whatsapp', 'email'] as const) {
      if (!canSend[channel] || (channel === 'whatsapp' ? !i.phone : !r.mailOk)) continue
      const s = await sendTo(r.id, channel, msg).catch(e => { console.error('Instant reply:', e.message); return null })
      if (s) await asSystem(q => addEvent(q, { lead: r.id, channel, direction: 'out', title: 'Instant reply sent', body: 'Confirmed the inquiry and sent the student’s private data link.', providerId: s.providerId, simulated: s.simulated }))
    }
    changed()
  }
  if (r.allowed) { const t = thanks().catch(e => console.error('Instant reply:', e.message)); if (!live.whatsapp && !live.email) await t }
  await audit({ name: 'System', device: 'Gateway' }, r.existing ? `Added a ${channelName(i.channel)} inquiry to an existing record` : `Received a ${channelName(i.channel)} inquiry`, 'Saved', r.ref)
  changed()
  return { ...r, key }
}

/** Sends to a student after checking the contact rules. The number never leaves this file. */
export async function sendTo(leadId: number, channel: 'whatsapp' | 'sms' | 'email', text: string) {
  // The database connection is released before the provider is called.
  const { to, ...about } = await asSystem(async q => {
    const to = await getContact(q, leadId, channel === 'email' ? 'email' : 'phone')
    if (!to) throw Object.assign(new Error(channel === 'email' ? 'No email address is saved for this student.' : 'No phone number is saved for this student.'), { statusCode: 409 })
    const l = await one(q, 'select name, is_sample from leads where id=$1', [leadId])
    const last = await one(q, `select provider_id, at > now() - interval '23 hours 55 minutes' as recent from events where lead_id=$1 and channel=$2 and direction='in' and not simulated and provider_id is not null order by at desc limit 1`, [leadId, channel])
    return { to, sample: l.is_sample as boolean, first: l.name.split(' ')[0] as string, canChat: !!last?.recent, replyTo: channel === 'email' && /^<[^<>\s]+>$/.test(last?.provider_id ?? '') ? last.provider_id as string : undefined }
  })
  return deliver(channel, to, text, about)
}
/** Sends a private link on WhatsApp, or by email. With neither connected, the caller's entry shows on the student's page. */
export async function sendLink(leadId: number, text: string): Promise<{ channel: 'whatsapp' | 'email' | 'webchat'; providerId?: string; simulated: boolean }> {
  const has = async (kind: string) => !!await one(sys, 'select 1 from contact_vault where lead_id=$1 and kind=$2', [leadId, kind]), page = { channel: 'webchat' as const, simulated: false }
  if (!canSend.whatsapp && !(canSend.email && await has('email'))) return page
  try { return { ...await sendTo(leadId, 'whatsapp', text), channel: 'whatsapp' } } catch (e) {
    if (!await has('email') || !canSend.email) throw e
    return { ...await sendTo(leadId, 'email', text), channel: 'email' }
  }
}

/** Records what the provider says happened to a message. Late or repeated news never moves it backwards. */
export async function receipt(r: Receipt, channel: 'whatsapp' | 'sms' = 'whatsapp') {
  const save = () => asSystem(async q => {
    const e = await one(q, `select e.id, e.lead_id, e.delivery, l.ref from events e join leads l on l.id=e.lead_id where e.channel=$2 and e.direction='out' and e.provider_id=$1 for update of e`, [r.providerId, channel])
    if (!e) return null
    const rank = ['sent', 'delivered', 'read', 'failed'], was = rank.indexOf(e.delivery)
    if (rank.indexOf(r.status) <= was || (r.status === 'failed' && was > 0)) return { ref: e.ref, failed: false }
    await q.query('update events set delivery=$2, delivery_note=$3 where id=$1', [e.id, r.status, r.why ?? null])
    if (r.status === 'failed') await q.query(`update leads set unanswered_since=coalesce(unanswered_since,now()), unanswered_topic='Undelivered message' where id=$1 and opted_out_at is null`, [e.lead_id])
    return { ref: e.ref, failed: r.status === 'failed' }
  })
  // News can arrive a moment before our own record of the message is saved.
  let x = await save()
  if (!x) { await new Promise(done => setTimeout(done, 1500)); x = await save() }
  if (!x) return
  if (x.failed) await audit({ name: 'System', device: 'Gateway' }, `A ${channelName(channel)} message was not delivered`, 'Failed', x.ref)
  changed()
}

/** Passes on new leads nobody has answered, then clears out erased records whose legal period has ended. */
export async function jobs() {
  const passed = await asSystem(async q => {
    const late = await all(q, `select id,ref,course,languages,owner_id,team_id,passes from leads
      where reply_due_at < now() and first_reply_at is null and opted_out_at is null and erased_at is null and merged_into is null for update skip locked limit 20`)
    for (const l of late) {
      const next = l.passes < 2 ? allocate(await people(q, l.team_id), l.course, l.languages, [l.owner_id]) : null
      if (next) {
        await q.query(`update leads set owner_id=$2, passes=passes+1, allocation_reason=$3, reply_due_at=now()+make_interval(mins=>$4) where id=$1`,
          [l.id, next.id, `No reply in ${RULES.replyMinutes} minutes, so passed on. ${next.reason}`, RULES.replyMinutes])
        await addEvent(q, { lead: l.id, channel: 'system', direction: 'none', title: `Passed to ${next.name}`, body: `Nobody replied within ${RULES.replyMinutes} minutes.` })
      } else await q.query('update leads set reply_due_at=null where id=$1', [l.id])
    }
    const gone = await all(q, 'delete from leads where delete_after < now() returning ref')
    await q.query(`delete from sessions where last_seen < now() - interval '1 day'`)
    return { late, gone }
  })
  for (const l of passed.gone) await audit({ name: 'System', device: 'Jobs' }, 'Deleted an erased record after its retention period', 'Done', l.ref)
  if (passed.late.length) changed()
}
