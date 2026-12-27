// Staff routes. Student rows are read through asUser(), so the database applies the row rules too.
import type { FastifyInstance, FastifyRequest } from 'fastify'
import QRCode from 'qrcode'
import { all, asSystem, asUser, audit, one, sys, type Q, type Role, type User } from './db.ts'
import { DEMO, PUBLIC_URL, RULES, env } from './config.ts'
import { bus, changed, endSessions } from './bus.ts'
import { COOKIE, Refused, gate, identify, inOffice, placeCheck, refuse } from './gate.ts'
import { addEvent, channelName, optOut, people, newLink, sendLink, sendTo } from './gateway.ts'
import { callState, startCall } from './calls.ts'
import { allocate, contact, nextStep, queueReason, STAGES } from './rules.ts'
import { checkPassword, getContact, putContact, sha, token, unseal } from './vault.ts'
import { deskRoutes } from './desk.ts'
import { moveStage, staffAdmission } from './admission.ts'
import * as ads from './ads.ts'
import { agentRoutes } from './agents.ts'
import { autoRoutes } from './auto.ts'
import { costRoutes } from './costs.ts'
import * as pay from './pay.ts'
import { staffPayments } from './pay.ts'
import { staffVisits } from './visits.ts'
import { aiRoutes } from './aiwork.ts'
import * as ai from './ai.ts'
import { staffDocuments } from './documents.ts'
import { closeRoom, drain, iceServers, openRoom, push, roomById } from './video.ts'
import { canSend, health, live } from './providers.ts'
import { collegeRoutes, LANGUAGES } from './college.ts'
import { staffUniversities } from './universities.ts'
import { mode, settings } from './settings.ts'
import { redact } from './redact.ts'

export const WORK: Role[] = ['counsellor', 'teamlead'], SEE: Role[] = ['counsellor', 'teamlead', 'manager']
const LEAD = `l.id,l.ref,l.name,l.course,l.university_id,(select name from universities where id=l.university_id) as university,l.intake,l.city,l.languages,l.source,l.phone_mask,l.email_mask,l.stage,l.furthest,l.lost_reason,l.owner_id,l.team_id,l.agent_id,l.allocation_reason,l.created_at,
  l.inquiry_at,l.ongoing_consent_at,l.under18,l.parent_consent_at,l.parent_note,l.opted_out_at,l.first_reply_at,l.unanswered_since,l.unanswered_topic,l.last_contact_at,l.last_contact,
  f.due_at as followup_due, f.what as followup_what`
const FOLLOW = `left join lateral (select due_at, what from followups f where f.lead_id=l.id and done_at is null order by due_at limit 1) f on true`
export const bad = (m: string, code = 400): never => { throw new Refused(code, 'input', m) }
export const num = (v: unknown) => { const n = Number(v); return Number.isInteger(n) && n > 0 && n < 2 ** 31 ? n : bad('That link is not valid.') }
export const str = (v: unknown, max: number, what: string) => (typeof v === 'string' && v.trim() && v.length <= max ? v.trim() : bad(`${what} is missing or too long.`)) as string
const uuid = (v: unknown) => (/^[0-9a-f-]{36}$/.test(String(v)) ? String(v) : bad('That link is not valid.')) as string
const card = (l: any) => { const c = contact(l), q = queueReason(l); return { id: l.id, ref: l.ref, name: l.name, course: l.course, university: l.university ?? null, stage: l.stage, phone: l.phone_mask, clock: c, reason: q?.reason ?? null, score: q?.score ?? 0,
  lastContact: l.last_contact, lastContactAt: l.last_contact_at, next: nextStep(l, mode.uni).step, lostReason: l.lost_reason } }

/** The student, if this person may see them. Someone else's student looks the same as one that does not exist. */
export async function mine(r: FastifyRequest, id = num((r.params as any).id)) {
  const l = await asUser(r.user, q => one(q, `select ${LEAD} from leads l ${FOLLOW} where l.id=$1`, [id]))
  if (!l) await refuse(r, r.user.name, 404, 'notyours', 'Tried to open a student who is not theirs', 'You can only open your own students. Your team lead can move this student to you.')
  return l
}
export async function mayContact(r: FastifyRequest, l: any, how: string) {
  const c = contact(l)
  if (!c.allowed) { await audit(r.user, `Tried to ${how}. Blocked: ${c.words.toLowerCase()}`, 'Refused', l.ref); throw new Refused(409, 'contact', c.why!) }
}
async function alertManager(u: User, kind: string, title: string, detail: string) {
  await sys.query('insert into alerts (kind,title,detail,user_id,device_name) values ($1,$2,$3,$4,$5)', [kind, title, detail, u.id, u.device]); changed('alerts')
}
/** Counts student pages, stops fast browsing, and springs the decoy trap. Runs before any data is returned. */
const lines = new Map<number, Promise<void>>()
/** One at a time per person, so parallel requests cannot slip past the limit. */
export function countView(r: FastifyRequest, l: any) {
  const mineNow = (lines.get(r.user.id) ?? Promise.resolve()).catch(() => {}).then(() => countOne(r, l))
  lines.set(r.user.id, mineNow)
  return mineNow
}
async function countOne(r: FastifyRequest, l: any) {
  const u = r.user
  const v = await one(sys, `select count(*)::int as hour, count(*) filter (where at > now()-interval '1 minute')::int as minute,
    (select lead_id from views where user_id=$1 order by at desc limit 1) as last, (select max(at) from views where user_id=$1) as last_at from views where user_id=$1 and at > now()-interval '1 hour'`, [u.id])
  const again = v.last === l.id && Date.now() - new Date(v.last_at).getTime() < 15 * 60e3
  const decoy = (await one(sys, 'select is_decoy from leads where id=$1', [l.id])).is_decoy
  if (decoy) {
    await sys.query('insert into views (user_id,device_id,lead_id) values ($1,$2,$3)', [u.id, u.device_id, l.id])
    await sys.query(`update users set status='paused' where id=$1`, [u.id])
    await sys.query('delete from sessions where user_id=$1', [u.id])
    await audit(u, 'Opened a decoy student. Account paused', 'Alert raised', l.ref)
    await alertManager(u, 'decoy', `Decoy student opened at ${u.device.replace(' PC', '')}`, `${u.name} opened a student nobody has a reason to open.`)
    endSessions({ user: u.id }, 'paused')
    throw new Refused(403, 'paused', 'Your account is paused. Please speak to your manager.')
  }
  if (again) return
  const burst = v.minute >= RULES.burstViews
  if (burst || v.hour >= RULES.viewsPerHour) {
    const what = burst ? `${v.minute} student pages in one minute` : `${v.hour} student pages in an hour`
    const open = await one(sys, `select 1 from alerts where user_id=$1 and kind='speed' and status='open' and at > now()-interval '10 minutes'`, [u.id])
    if (!open) { await audit(u, `Viewing paused after ${what}`, 'Alert raised', l.ref); await alertManager(u, 'speed', `Fast browsing at ${u.device.replace(' PC', '')}`, `${u.name} opened ${what}. Viewing is paused.`) }
    throw new Refused(429, 'speed', burst ? 'You opened many students very quickly, so viewing is paused for a minute. Your manager has been told.' : 'You have reached the limit of 60 student pages in an hour. Your manager has been told.')
  }
  await sys.query('insert into views (user_id,device_id,lead_id) values ($1,$2,$3)', [u.id, u.device_id, l.id])
  await audit(u, 'Viewed a student', 'Allowed', l.ref)
}

export const on = (roles: Role[]) => ({ config: { roles } })
export async function staffRoutes(app: FastifyInstance) {
  app.addHook('preHandler', gate)
  await deskRoutes(app); await staffDocuments(app); await aiRoutes(app); await staffAdmission(app); await staffPayments(app); await staffVisits(app); await autoRoutes(app); await costRoutes(app); await agentRoutes(app); await collegeRoutes(app); await staffUniversities(app)
  const ANY: Role[] = ['counsellor', 'teamlead', 'manager', 'admin']

  // Sign in
  app.get('/api/hello', { config: { open: true } }, async r => ({ demo: DEMO, device: r.device?.name ?? null, office: inOffice(r.ipAddr) }))
  const tries = new Map<string, { n: number; at: number }>()
  app.post('/api/login', { config: { open: true } }, async (r, reply) => {
    const b = r.body as any, email = str(b?.email, 120, 'Work email').toLowerCase(), pass = str(b?.password, 200, 'Password')
    if (r.headers['x-educrm'] !== '1') bad('This request did not come from EduCRM.', 403)
    await identify(r)
    const t = tries.get(email)
    if (t && t.n >= 5 && Date.now() - t.at < 10 * 60e3) await refuse(r, 'Unknown', 429, 'tries', 'Too many sign-in attempts', 'Too many attempts. Wait ten minutes, or ask the office admin.')
    const u = await one(sys, 'select * from users where email=$1', [email])
    const ok = checkPassword(pass, u?.pass_hash ?? '00:' + '00'.repeat(32)) && !!u
    if (!ok) { if (tries.size > 5000) tries.clear(); tries.set(email, { n: (t && Date.now() - t.at < 10 * 60e3 ? t.n : 0) + 1, at: Date.now() }) }
    // The log records whether the password was right. The person at the unregistered device is not told.
    await placeCheck(r, u?.name ?? 'Unknown', ok ? 'Sign-in with a correct password' : 'Sign-in')
    if (!ok) await refuse(r, u?.name ?? 'Unknown', 401, 'password', 'Sign-in with a wrong email or password', 'That email and password do not match.')
    if (u.status !== 'active') await refuse(r, u.name, 403, 'paused', `Sign-in to a ${u.status} account`, 'Your account is paused. Please speak to your manager.')
    tries.delete(email)
    const key = token()
    await sys.query('insert into sessions (token_hash,user_id,device_id) values ($1,$2,$3)', [sha(key), u.id, r.device!.id])
    await sys.query('update users set last_login=now() where id=$1', [u.id])
    await sys.query('update devices set last_user=$1,last_seen=now() where id=$2', [u.id, r.device!.id])
    await audit({ name: u.name, device: r.device!.name, ip: r.ipAddr }, 'Signed in', 'Allowed')
    reply.setCookie(COOKIE, key, { path: '/', httpOnly: true, secure: true, sameSite: 'strict' })
    return { ok: true }
  })
  app.post('/api/logout', on(ANY), async (r, reply) => {
    await sys.query('delete from sessions where token_hash=$1', [sha(r.cookies[COOKIE]!)]); await audit(r.user, 'Locked the desk', 'Done')
    reply.clearCookie(COOKIE, { path: '/', secure: true }); return { ok: true }
  })
  app.get('/api/me', on(ANY), async r => ({ id: r.user.id, name: r.user.name, role: r.user.role, device: r.user.device, demo: DEMO, idleMinutes: RULES.idleMinutes, live, canSend, ...(({ college, intake, fees }) => ({ college, intake, uni: fees !== 'own' }))(await settings()), sample: !!await one(sys, 'select 1 from leads where is_sample limit 1'), team: (await one(sys, 'select name from teams where id=$1', [r.user.team_id]))?.name ?? null, ai: await ai.features(), mustChange: (await one(sys, 'select temp_pass from users where id=$1', [r.user.id])).temp_pass }))
  app.get('/api/stream', on(ANY), (r, reply) => {
    reply.hijack()
    const w = reply.raw; w.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store' }); w.write('retry: 2000\n\n')
    const send = (m: any) => {
      if (m.type === 'ended') { if (m.user !== r.user.id && m.device !== r.user.device_id) return; w.write(`data: ${JSON.stringify({ type: 'ended', why: m.why })}\n\n`); return void w.end() }
      w.write(`data: ${JSON.stringify(m)}\n\n`)
    }
    const beat = setInterval(() => w.write(':\n\n'), 25e3)
    bus.on('msg', send); w.on('close', () => { clearInterval(beat); bus.off('msg', send) })
  })

  // Counsellor
  app.get('/api/queue', on(WORK), r => asUser(r.user, async q => {
    const rows = await all(q, `select ${LEAD} from leads l ${FOLLOW} where l.stage not in ('Lost','Enrolled') and l.opted_out_at is null ${r.user.role === 'teamlead' ? 'and l.owner_id is not null' : ''}`)
    const next = rows.map(card).filter(c => c.reason).sort((a, b) => b.score - a.score || a.id - b.id).slice(0, 12)
    const quiet = rows.filter(l => l.ongoing_consent_at && contact(l).allowed && l.last_contact_at && Date.now() - l.last_contact_at > 14 * 86400e3 && !queueReason(l))
      .sort((a, b) => b.last_contact_at - a.last_contact_at).slice(0, 5).map(card)
    return { next, quiet }
  }))
  app.get('/api/leads', on(SEE), r => asUser(r.user, async q => {
    const { q: find = '', stage = '', page = '1' } = r.query as any, p = Math.min(num(page), 200)
    const args = [`%${String(find).slice(0, 60).replace(/[\\%_]/g, '\\$&')}%`, STAGES.includes(stage) || stage === 'Lost' ? stage : null]
    const where = `(l.name ilike $1 or l.course ilike $1) and ($2::text is null or l.stage=$2)`
    const total = (await one(q, `select count(*)::int n from leads l where ${where}`, args)).n
    const rows = await all(q, `select ${LEAD} from leads l ${FOLLOW} where ${where} order by (l.stage in ('Lost','Enrolled')), l.last_contact_at desc nulls last, l.id limit ${RULES.pageSize} offset ${(p - 1) * RULES.pageSize}`, args)
    return { total, page: p, pages: Math.max(1, Math.ceil(total / RULES.pageSize)), rows: rows.map(card) }
  }))
  app.get('/api/leads/:id', on(SEE), async r => {
    const l = await mine(r)
    await countView(r, l)
    return asUser(r.user, async q => {
      const events = await all(q, 'select id,channel,direction,at,title,body,simulated,delivery,delivery_note from events where lead_id=$1 order by at desc, id desc limit 100', [l.id])
      const consents = await all(q, 'select kind,granted,wording,proof,at from consents where lead_id=$1 order by at desc limit 10', [l.id])
      const call = await one(q, 'select id,started_at,ended_at from calls where lead_id=$1 and user_id=$2 and confirmed_at is null order by started_at desc limit 1', [l.id, r.user.id])
      const wrote = live.whatsapp && !l.is_sample && !env.WHATSAPP_TEMPLATE ? await one(q, `select at + interval '23 hours 55 minutes' as until from events where lead_id=$1 and channel='whatsapp' and direction='in' and not simulated order by at desc limit 1`, [l.id]) ?? null : undefined
      const reveal = await one(q, `select id, (first_by is not null) as first, (declined_by is not null) as declined, coalesce(usable_until > now(), false) as usable, opened_at is not null as opened from reveals where lead_id=$1 and asked_by=$2 and asked_at > now()-interval '1 day' order by id desc limit 1`, [l.id, r.user.id])
      const agent = l.agent_id && (await one(sys, 'select name from agents where id=$1', [l.agent_id]))?.name
      const owner = l.owner_id && await one(q, 'select name from users where id=$1', [l.owner_id])
      return { ...card(l), intake: l.intake, city: l.city, languages: l.languages, source: l.source, agent: agent || null, email: l.email_mask, under18: l.under18, parentConsent: !!l.parent_consent_at, parentNote: l.parent_consent_at ? null : l.parent_note, ongoing: !!l.ongoing_consent_at, aiOk: await ai.allowed({ id: l.id }),
        owner: owner?.name ?? null, allocation: l.allocation_reason, todo: nextStep(l, mode.uni), events, consents, openCall: call?.id ?? null, whatsappUntil: wrote === undefined ? undefined : wrote?.until ?? null, reveal: reveal ?? null, canContact: r.user.role !== 'manager' }
    })
  })
  app.post('/api/leads/:id/call', on(WORK), async r => {
    const l = await mine(r); await mayContact(r, l, 'call')
    const show = (await settings()).handcall === 'on'; if (show) await countView(r, l) // so it is no way around the viewing limits
    const c = await startCall(l.id, r.user.id); if (!c.hand) { await audit(r.user, 'Called a student', 'Allowed', l.ref); return c }
    await audit(r.user, show ? 'Saw a full number to call by hand' : 'Started a call by hand', 'Allowed', l.ref); return show ? { ...c, phone: await getContact(sys, l.id, 'phone') } : c
  })
  const myCall = (r: FastifyRequest) => asUser(r.user, q => one(q, 'select * from calls where id=$1 and user_id=$2', [uuid((r.params as any).id), r.user.id])).then(c => c ?? bad('That call was not found.', 404))
  app.get('/api/calls/:id', on(WORK), async r => {
    const c = await myCall(r)
    return { state: callState(c), real: !!c.provider_id, ask: c.seconds === null, seconds: c.seconds, leadId: c.lead_id, confirmed: !!c.confirmed_at }
  })
  app.post('/api/calls/:id/cancel', on(WORK), async r => {
    const c = await myCall(r); if (!await one(sys, 'delete from calls where id=$1 and provider_id is null and confirmed_at is null returning id', [c.id])) bad('This call is already saved.', 409)
    const l = await mine(r, c.lead_id); await audit(r.user, 'Did not make a call by hand', 'Done', l.ref); changed(); return { ok: true }
  })
  app.post('/api/calls/:id/confirm', on(WORK), async r => {
    const c = await myCall(r), b = r.body as any, l = await mine(r, c.lead_id)
    if (!c.ended_at) bad('The call is still going.', 409)
    const note = typeof b.note === 'string' ? b.note.slice(0, 2000) : '', due = b.followup ? new Date(b.followup) : null
    if (due && (Number.isNaN(+due) || +due < Date.now() - 60e3)) bad('Choose a follow-up time in the future.')
    const stage = STAGES.indexOf(b.stage), hand = c.seconds === null, minutes = Number(b.minutes ?? 0)
    if (hand && (typeof b.talked !== 'boolean' || !Number.isInteger(minutes) || minutes < 0 || minutes > 300)) bad('Choose what happened on the call.')
    const seconds = hand ? (b.talked ? Math.max(1, minutes) * 60 : 0) : c.seconds
    await asSystem(async q => {
      const done = await one(q, 'update calls set confirmed_at=now() where id=$1 and confirmed_at is null and (seconds is null)=$2 returning id', [c.id, hand]); if (!done) bad('This call has just changed. Look at it and save again.', 409)
      await addEvent(q, { lead: l.id, channel: 'call', direction: 'out', title: seconds ? `Call, ${Math.floor(seconds / 60)} min${hand ? '' : ` ${seconds % 60} sec`}` : 'Called, no answer', body: note, actor: r.user.id })
      if (hand) { await q.query('update calls set seconds=$2 where id=$1', [c.id, seconds]); await q.query(seconds ? `update leads set first_reply_at=coalesce(first_reply_at,now()), reply_due_at=null, last_contact='Call', last_contact_at=now(), unanswered_since=null, unanswered_topic=null where id=$1` : `update leads set last_contact='Call, no answer', last_contact_at=now(), reply_due_at=null where id=$1`, [l.id]) }
      if (stage > STAGES.indexOf(l.stage)) await moveStage(q, l.id, b.stage)
      await q.query('update followups set done_at=now() where lead_id=$1 and done_at is null and due_at < now() + interval \'12 hours\'', [l.id])
      if (due) await q.query('insert into followups (lead_id,due_at,what) values ($1,$2,$3)', [l.id, due, redact(String(b.what || 'Call back').slice(0, 80)).text])
    })
    await audit(r.user, 'Saved a call note', 'Saved', l.ref); changed(); return { ok: true }
  })
  app.post('/api/leads/:id/message', on(WORK), async r => {
    const l = await mine(r), b = r.body as any, text = str(b?.text, 1500, 'Message')
    if (!['whatsapp', 'sms', 'email', 'webchat'].includes(b.channel)) bad('Choose a channel.')
    await mayContact(r, l, 'message')
    const s = b.channel === 'webchat' ? { providerId: undefined, simulated: false } : await sendTo(l.id, b.channel, text)
    await asSystem(async q => {
      await addEvent(q, { lead: l.id, channel: b.channel, direction: 'out', title: b.channel === 'webchat' ? `Message to ${l.name.split(' ')[0]}’s page` : `${channelName(b.channel)} to ${l.name.split(' ')[0]}`, body: text, providerId: s.providerId, simulated: s.simulated, actor: r.user.id })
      await q.query(`update leads set unanswered_since=null, unanswered_topic=null, reply_due_at=null, first_reply_at=coalesce(first_reply_at,now()), last_contact=$2, last_contact_at=now(),
        stage=case when stage='New' then 'Contacted' else stage end, furthest=greatest(furthest,1) where id=$1`, [l.id, channelName(b.channel)])
    })
    await audit(r.user, `Sent a ${channelName(b.channel)} message`, 'Sent', l.ref); changed(); return { ok: true, simulated: s.simulated }
  })
  app.post('/api/leads/:id/stage', on(WORK), async r => {
    const l = await mine(r), b = r.body as any, i = STAGES.indexOf(b?.stage)
    if (i < 0 && b?.stage !== 'Lost') bad('Choose a stage.')
    const reason = b.stage === 'Lost' ? redact(str(b.reason, 120, 'Reason')).text : null
    await asSystem(async q => { await moveStage(q, l.id, b.stage, reason); await addEvent(q, { lead: l.id, channel: 'system', direction: 'none', title: `Moved to ${b.stage}`, body: reason ?? '', actor: r.user.id }) })
    await audit(r.user, `Moved a student to ${b.stage}`, 'Saved', l.ref); changed(); return { ok: true }
  })
  app.post('/api/leads/:id/stop', on(WORK), async r => { const l = await mine(r); await asSystem(q => optOut(q, l.id, `Told ${r.user.name}`)); await audit(r.user, 'Recorded that a student said stop', 'Saved', l.ref); changed(); return { ok: true } })
  app.post('/api/leads/:id/parent', on(WORK), async r => {
    const l = await mine(r)
    if (!l.under18) bad('This student is 18 or older.')
    const how = (r.body as any)?.how; if (how === 'video' && !l.parent_note) bad('The parent must first agree on the student’s page.', 409)
    if (how === 'reception' || how === 'video') {
      await asSystem(async q => {
        await q.query('update leads set parent_consent_at=now() where id=$1', [l.id])
        await q.query(`insert into consents (lead_id,kind,granted,version,wording,proof) values ($1,'parent',true,'2026-12','Parent agreed to admission counselling',$2)`, [l.id, `${l.parent_note ? `${l.parent_note} ` : ''}ID seen ${how === 'video' ? 'on a video call' : 'at reception'} by ${r.user.name}`])
        await addEvent(q, { lead: l.id, channel: 'walkin', direction: 'none', title: how === 'video' ? 'Parent agreed, ID seen on video' : 'Parent agreed at reception', body: 'ID was checked by a person. No copy was kept.', actor: r.user.id })
      })
      await audit(r.user, `Recorded parent consent, ID seen ${how === 'video' ? 'on video' : 'at reception'}`, 'Saved', l.ref); changed(); return { ok: true }
    }
    // A consent request is a service message, so it is the one thing allowed before consent.
    const key = await newLink(sys, l.id)
    const s = await sendLink(l.id, `Please ask your parent to open this link, so we may counsel you: ${PUBLIC_URL}/parent#${key}`)
    await asSystem(q => addEvent(q, { lead: l.id, channel: s.channel, direction: 'out', title: 'Parent consent requested', body: 'A private link was sent for a parent to confirm.', providerId: s.providerId, simulated: s.simulated, actor: r.user.id }))
    await audit(r.user, 'Requested parent consent', 'Sent', l.ref); changed(); return { ok: true }
  })
  app.post('/api/leads/:id/ask-consent', on(WORK), async r => {
    const l = await mine(r); await mayContact(r, l, 'message')
    const key = await newLink(sys, l.id)
    const s = await sendLink(l.id, `May we stay in touch about your admission? You choose here, and can change it any time: ${PUBLIC_URL}/my-data#${key}`)
    await asSystem(q => addEvent(q, { lead: l.id, channel: s.channel, direction: 'out', title: 'Asked to stay in touch', body: 'Sent a private link to record ongoing consent.', providerId: s.providerId, simulated: s.simulated, actor: r.user.id }))
    await audit(r.user, 'Asked for ongoing consent', 'Sent', l.ref); changed(); return { ok: true }
  })

  // Seeing a full number: a reason, then two different approvers, then one short look.
  app.post('/api/leads/:id/reveal', on(['counsellor']), async r => {
    const l = await mine(r), reason = redact(str((r.body as any)?.reason, 200, 'Reason')).text
    await asUser(r.user, q => q.query('insert into reveals (lead_id,asked_by,reason) values ($1,$2,$3)', [l.id, r.user.id, reason]))
    await audit(r.user, `Asked to see a full number: ${reason}`, 'Waiting', l.ref); changed(); return { ok: true }
  })
  app.post('/api/reveals/:id/decide', on(['teamlead', 'manager']), async r => {
    const id = num((r.params as any).id), yes = (r.body as any)?.approve === true, lead = r.user.role === 'teamlead'
    const x = await asUser(r.user, q => one(q, 'select r.id,l.ref from reveals r join leads l on l.id=r.lead_id where r.id=$1 and declined_by is null and usable_until is null', [id])) ?? bad('That request is already decided.', 404)
    const done = await one(sys, !yes ? 'update reveals set declined_by=$2 where id=$1 and usable_until is null returning id'
      : lead ? 'update reveals set first_by=$2 where id=$1 and first_by is null returning id'
        : `update reveals set second_by=$2, usable_until=now()+interval '${RULES.revealMinutes} minutes' where id=$1 and first_by is not null and second_by is null returning id`, [id, r.user.id])
    if (!done) bad('The team lead must approve first.', 409)
    await audit(r.user, yes ? (lead ? 'Approved a number request, step 1 of 2' : 'Approved a number request, step 2 of 2') : 'Declined a number request', yes ? 'Allowed' : 'Declined', x.ref); changed(); return { ok: true }
  })
  app.post('/api/reveals/:id/open', on(['counsellor']), async r => {
    const id = num((r.params as any).id)
    const x = await one(sys, 'update reveals set opened_at=now() where id=$1 and asked_by=$2 and usable_until > now() and opened_at is null returning lead_id', [id, r.user.id]) ?? bad('This approval has been used or has ended.', 409)
    const l = await mine(r, x.lead_id); await audit(r.user, 'Saw a full number after two approvals', 'Allowed', l.ref)
    return { phone: await getContact(sys, l.id, 'phone'), seconds: 30 }
  })

  app.get('/api/inbox', on(WORK), async () => all(sys, 'select id,channel,title,sender_mask,body,at from inbox where done_at is null order by at desc limit 50'))
  app.post('/api/inbox/:id', on(WORK), async r => {
    const id = num((r.params as any).id), b = r.body as any
    if (b.action === 'new') {
      const name = redact(str(b.name, 80, 'Name')).text, course = str(b.course, 60, 'Course')
      const ref = await asSystem(async q => {
        const i = await one(q, 'update inbox set done_at=now() where id=$1 and done_at is null returning *', [id]) ?? bad('Someone else has handled this.', 409)
        if (!await one(q, 'select 1 from courses where name=$1', [course])) bad('Choose a course.')
        // Seeded and demo-phone senders are invented, so replies to them must stay simulated.
        const invented = !i.provider_id || /^<?sim-/.test(i.provider_id)
        const l = await one(q, `insert into leads (name,course,source,phone_mask,email_mask,owner_id,team_id,allocation_reason,last_contact,last_contact_at,inquiry_at,unanswered_since,unanswered_topic,is_sample,intake)
          values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$10,$10,'Message',$11,$12) returning id,ref`, [name, course, channelName(i.channel), i.sender_kind === 'phone' ? i.sender_mask : null, i.sender_kind === 'email' ? i.sender_mask : null, r.user.role === 'counsellor' ? r.user.id : null, r.user.team_id, `Added from the inbox by ${r.user.name}`, channelName(i.channel), i.at, invented, (await settings(q)).intake])
        if (i.sender_cipher) await putContact(q, l.id, i.sender_kind, unseal(i.sender_cipher))
        await addEvent(q, { lead: l.id, channel: i.channel, direction: 'in', title: `${i.title}, ${channelName(i.channel)}`, body: i.body, providerId: i.provider_id ?? undefined, simulated: invented, at: i.at })
        return l.ref
      })
      await audit(r.user, 'Added a student from the inbox', 'Saved', ref)
    } else { await sys.query('update inbox set done_at=now() where id=$1', [id]); await audit(r.user, 'Cleared an inbox item', 'Done') }
    changed(); return { ok: true }
  })
  app.get('/api/followups', on(WORK), r => asUser(r.user, q => all(q, `select f.id,f.lead_id,f.due_at,f.what,l.name from followups f join leads l on l.id=f.lead_id where f.done_at is null and f.due_at < now()+interval '7 days' order by f.due_at limit 60`)))
  app.post('/api/followups/:id/done', on(WORK), async r => { const x = await asUser(r.user, q => one(q, 'update followups set done_at=now() where id=$1 and done_at is null returning id', [num((r.params as any).id)])); if (!x) bad('That follow-up is already done.', 409); changed(); return { ok: true } })
  app.get('/api/courses', on(SEE), r => asUser(r.user, q => all(q, 'select * from courses order by open desc, total_fee desc')))

  // Video and walk-in
  app.post('/api/leads/:id/video', on(WORK), async r => {
    const l = await mine(r); if (!(l.parent_note && contact(l).unlock === 'parent')) await mayContact(r, l, 'start a video session with') // a parent who agreed may show their ID on video
    const room = openRoom(l.id, r.user.id), link = `${PUBLIC_URL}/video#${room.key}`
    const s = await sendLink(l.id, `${r.user.name} is ready for your video session: ${link}`).catch(() => ({ channel: 'webchat' as const, simulated: false })) // the Join button on their page still works
    await asSystem(async q => { await addEvent(q, { lead: l.id, channel: 'video', direction: 'out', title: 'Video session opened', body: s.channel === 'webchat' ? 'The student can join from their page.' : 'A private link was sent to the student.', actor: r.user.id })
      await q.query('update leads set first_reply_at=coalesce(first_reply_at,now()), reply_due_at=null where id=$1', [l.id]) })
    await audit(r.user, 'Opened a video session', 'Allowed', l.ref); changed()
    return { room: room.id, name: l.name, ice: iceServers(), demoLink: DEMO && s.simulated ? link : null, page: s.channel === 'webchat' }
  })
  const room = (r: FastifyRequest) => { const x = roomById(String((r.params as any).room)); return (x && x.user === r.user.id ? x : bad('This session has ended.', 404)) as NonNullable<typeof x> }
  app.get('/api/video/:room', on(WORK), async r => drain(room(r).staff))
  app.post('/api/video/:room', on(WORK), async r => { push(room(r).student, r.body); return { ok: true } })
  app.post('/api/video/:room/end', on(WORK), async r => {
    const x = room(r), note = String((r.body as any)?.note ?? '').slice(0, 2000)
    push(x.student, { type: 'bye' }); setTimeout(() => closeRoom((r.params as any).room), 5000)
    const l = await mine(r, x.lead)
    await asSystem(async q => { await addEvent(q, { lead: x.lead, channel: 'video', direction: 'none', title: 'Video session ended', body: note, actor: r.user.id })
      if (x.joined) await q.query(`update leads set last_contact='Video', last_contact_at=now(), stage=case when stage in ('New','Contacted') then 'Counselled' else stage end, furthest=greatest(furthest,2) where id=$1`, [x.lead]) })
    await audit(r.user, 'Ended a video session', 'Saved', l.ref); changed(); return { ok: true }
  })
  app.get('/api/walkin', on(WORK), async () => ({ url: `${PUBLIC_URL}/walk-in`, qr: await QRCode.toDataURL(`${PUBLIC_URL}/walk-in`, { margin: 1, width: 240 }) }))

  // Team lead
  app.get('/api/team', on(['teamlead']), async r => {
    const team = r.user.team_id
    const staff = await all(sys, `select u.id,u.name,u.absent as marked,(u.absent or exists (select 1 from leave v where v.user_id=u.id and v.day=(now() at time zone 'Asia/Kolkata')::date)) as absent,u.status,u.lead_limit,
      (select count(*)::int from leads l where l.owner_id=u.id and l.stage not in ('Enrolled','Lost') and l.merged_into is null and l.erased_at is null) open,
      (select count(*)::int from followups f join leads l on l.id=f.lead_id where l.owner_id=u.id and f.done_at is null and f.due_at<now()) overdue,
      (select round(extract(epoch from percentile_cont(0.5) within group (order by first_reply_at-created_at))/60)::int from leads l where l.owner_id=u.id and first_reply_at is not null and created_at > now()-interval '30 days') reply
      from users u where role='counsellor' and team_id=$1 order by u.id`, [team])
    const ppl = await people(sys, team)
    const waiting = (await asUser(r.user, q => all(q, `select ${LEAD} from leads l ${FOLLOW} where l.stage not in ('Enrolled','Lost') and l.opted_out_at is null`)))
      .map(l => { const o = staff.find(s => s.id === l.owner_id), over = o && o.open > o.lead_limit; return { l, o, over, c: card(l) } })
      .filter(x => !x.o || x.o.absent || x.o.status !== 'active' || x.over).filter(x => !x.o || x.c.score >= 60)
      .sort((a, b) => b.c.score - a.c.score).slice(0, 8)
      .map(({ l, o, c }) => { const to = allocate(ppl, l.course, l.languages, o ? [o.id] : []); const f = o?.name.split(' ')[0]
        return { id: l.id, name: l.name, course: l.course, why: `${!o ? 'No counsellor yet' : o.absent ? `${f} is absent` : o.status !== 'active' ? `${f}’s account is ${o.status}` : `${f} is over the limit`}.${c.reason ? ` ${c.reason}.` : ''}`, to: to && { id: to.id, name: to.name } } })
    const reveals = await asUser(r.user, q => all(q, 'select r.id,r.reason,l.ref,u.name from reveals r join leads l on l.id=r.lead_id join users u on u.id=r.asked_by where r.first_by is null and r.declined_by is null order by r.id'))
    const dups = (await all(sys, `select 1 from duplicates d join leads a on a.id=d.a join leads b on b.id=d.b where d.status='open' and a.team_id=$1 and b.team_id=$1`, [team])).length
    return { staff, waiting, reveals, dups }
  })
  app.post('/api/people/:id/absent', on(['teamlead']), async r => {
    const u = await one(sys, `update users set absent=$3 where id=$1 and team_id=$2 and role='counsellor' returning name`, [num((r.params as any).id), r.user.team_id, (r.body as any)?.absent === true]) ?? bad('That person is not in your team.', 404)
    await audit(r.user, `Marked ${u.name} as ${(r.body as any)?.absent === true ? 'absent' : 'present'}`, 'Saved'); changed(); return { ok: true }
  })
  app.post('/api/leads/:id/assign', on(['teamlead', 'manager']), async r => {
    const l = await mine(r), b = r.body as any, note = b.note ? redact(String(b.note).slice(0, 300)).text : ''
    const to = await one(sys, `select id,name from users where id=$1 and role='counsellor' and status='active' and team_id=$2`, [num(b.to), l.team_id]) ?? bad('Choose someone in this student’s team.')
    await asUser(r.user, q => q.query('update leads set owner_id=$2, allocation_reason=$3 where id=$1', [l.id, to.id, `Given by ${r.user.name}`]))
    await asSystem(q => addEvent(q, { lead: l.id, channel: 'system', direction: 'none', title: `Given to ${to.name}`, body: note, actor: r.user.id }))
    await audit(r.user, `Gave a student to ${to.name}`, 'Saved', l.ref); changed(); return { ok: true }
  })
  const pair = (q: Q, r: FastifyRequest, id: number) => one(q, `select d.* from duplicates d join leads a on a.id=d.a join leads b on b.id=d.b where d.id=$1 and a.team_id=$2 and b.team_id=$2`, [id, r.user.team_id])
  app.get('/api/duplicates', on(['teamlead']), async r => {
    const side = (x: string) => `json_build_object('ref',${x}.ref,'name',${x}.name,'phone',${x}.phone_mask,'course',${x}.course,'city',${x}.city,'source',${x}.source,'owner',(select name from users where id=${x}.owner_id)) ${x}`
    return all(sys, `select d.id,d.status,d.decided_at,${side('a')},${side('b')} from duplicates d join leads a on a.id=d.a join leads b on b.id=d.b
      where a.team_id=$1 and b.team_id=$1 and a.erased_at is null and b.erased_at is null and (d.status='open' or (d.status='merged' and d.decided_at > now()-interval '30 days')) order by d.status desc, d.id`, [r.user.team_id])
  })
  app.post('/api/duplicates/:id', on(['teamlead']), async r => {
    const id = num((r.params as any).id), action = (r.body as any)?.action
    const ref = await asSystem(async q => {
      const d = await pair(q, r, id) ?? bad('That pair was not found.', 404)
      const a = await one(q, 'select * from leads where id=$1 for update', [d.a]), b = await one(q, 'select * from leads where id=$1 for update', [d.b])
      if (action === 'merge' && d.status === 'open') {
        const move = async (t: string, only = '') => (await all(q, `update ${t} set lead_id=$1 where lead_id=$2 ${only} returning id`, [a.id, b.id])).map(e => e.id)
        const moved = await move('events'), docs = await move('documents', 'and kind not in (select kind from documents where lead_id=$1)'), follow = await move('followups'), more = { applications: await move('applications', 'and not exists (select 1 from applications where lead_id=$1)'), payments: await move('payments'), bookings: await move('bookings', 'and slot_id not in (select slot_id from bookings where lead_id=$1)'), portal: await move('portal', 'and not exists (select 1 from portal where lead_id=$1)') }
        if (more.portal.length) await q.query('update leads set university_id=$2 where id=$1', [a.id, b.university_id])
        // The strictest consent choice wins.
        await q.query(`update leads set opted_out_at=coalesce(opted_out_at,$2), ongoing_consent_at=case when $3::timestamptz is null then null else ongoing_consent_at end, under18=under18 or $4,
          parent_consent_at=case when $4 and $5::timestamptz is null then null else parent_consent_at end where id=$1`, [a.id, b.opted_out_at, b.ongoing_consent_at, b.under18, b.parent_consent_at])
        await q.query('update leads set merged_into=$2 where id=$1', [b.id, a.id])
        await q.query(`update duplicates set status='merged', decided_at=now(), undo=$2 where id=$1`, [id, JSON.stringify({ moved, docs, follow, more, a: { university_id: a.university_id, opted_out_at: a.opted_out_at, ongoing_consent_at: a.ongoing_consent_at, under18: a.under18, parent_consent_at: a.parent_consent_at } })])
        await addEvent(q, { lead: a.id, channel: 'system', direction: 'none', title: `Merged with ${b.ref}`, actor: r.user.id })
      } else if (action === 'undo' && d.status === 'merged' && Date.now() - d.decided_at < 30 * 86400e3) {
        await q.query('update events set lead_id=$1 where id = any($2::bigint[])', [b.id, d.undo.moved]); for (const [t, ids] of [['documents', d.undo.docs], ['followups', d.undo.follow], ...Object.entries(d.undo.more ?? {}).filter(([t]) => ['applications', 'payments', 'bookings', 'portal'].includes(t))]) await q.query(`update ${t} set lead_id=$1 where id = any($2::int[])`, [b.id, ids ?? []])
        await q.query('update leads set merged_into=null where id=$1', [b.id])
        const o = d.undo.a; if ('university_id' in o) await q.query('update leads set university_id=$2 where id=$1', [a.id, o.university_id]); await q.query('update leads set opted_out_at=coalesce(opted_out_at,$2), ongoing_consent_at=$3, under18=$4, parent_consent_at=$5 where id=$1', [a.id, o.opted_out_at, o.ongoing_consent_at, o.under18, o.parent_consent_at])
        await q.query(`update duplicates set status='open', decided_at=null, undo=null where id=$1`, [id])
      } else if (action === 'separate' && d.status === 'open') await q.query(`update duplicates set status='separate', decided_at=now() where id=$1`, [id])
      else bad('That choice is no longer available.', 409)
      return a.ref
    })
    await audit(r.user, { merge: 'Merged two records', undo: 'Undid a merge', separate: 'Kept two records apart' }[action as string]!, 'Saved', ref); changed(); return { ok: true }
  })

  // Manager
  app.get('/api/admissions', on(['manager']), async r => {
    const real = `is_decoy=false and merged_into is null and erased_at is null`
    const funnel = await all(sys, `select s.i, (select count(*)::int from leads where furthest>=s.i and ${real}) n from generate_series(0,5) s(i) order by 1`)
    const sources = await all(sys, `select source, count(*)::int leads, count(*) filter (where furthest=5)::int enrolled, coalesce((select amount from spend where spend.source=l.source),0) spend from leads l where ${real} group by source order by leads desc`)
    const open = await asUser(r.user, q => all(q, `select ${LEAD}, u.absent from leads l ${FOLLOW} left join users u on u.id=l.owner_id where l.stage not in ('Enrolled','Lost') and l.opted_out_at is null and l.ongoing_consent_at is null`))
    const last = open.filter(l => { const c = contact(l); return c.days === 1 })
    const reveals = await asUser(r.user, q => all(q, 'select r.id,r.reason,l.ref,u.name,a.name as first from reveals r join leads l on l.id=r.lead_id join users u on u.id=r.asked_by join users a on a.id=r.first_by where r.second_by is null and r.declined_by is null order by r.id'))
    const alerts = await all(sys, `select id,title,detail from alerts where status='open' order by at desc limit 5`)
    return { funnel: funnel.map((f, i) => ({ stage: STAGES[i], n: f.n })), sources, lastDay: { all: last.length, away: last.filter(l => l.absent).length }, reveals, alerts }
  })
  app.get('/api/audit', on(['teamlead', 'manager', 'admin']), async r => {
    const before = Number((r.query as any).before) || 2 ** 52
    const rows = await all(sys, `select id,at,actor,device,ip,action,lead_ref,result from audit_log where id<$1 and ($2::int is null or actor in (select name from users where team_id=$2)) order by id desc limit 30`, [before, r.user.role === 'teamlead' ? r.user.team_id : null])
    if (r.user.role === 'admin') return rows // references only, never names
    const names = await asUser(r.user, q => all(q, 'select ref,name from leads where ref = any($1)', [rows.map(x => x.lead_ref).filter(Boolean)]))
    return rows.map(x => ({ ...x, student: names.find(n => n.ref === x.lead_ref)?.name ?? null }))
  })
  app.get('/api/audit/check', on(['manager', 'admin']), async () => { const broken = (await one(sys, 'select audit_check() id')).id; return { broken, count: (await one(sys, 'select count(*)::int n from audit_log')).n } })
  app.get('/api/devices', on(['manager', 'admin']), async () => all(sys, `select d.id,d.name,d.status,d.expires_at,d.last_seen,u.name as person, exists(select 1 from sessions s where s.device_id=d.id and s.last_seen>now()-interval '10 minutes') active from devices d left join users u on u.id=d.last_user order by (d.status='removed'), d.name`))
  app.post('/api/devices/:id', on(['manager', 'admin']), async r => {
    const id = num((r.params as any).id), allow = (r.body as any)?.allow === true
    if (id === r.user.device_id && !allow) bad('You are using this device now. Remove it from another desk.', 409)
    const d = await one(sys, 'update devices set status=$2 where id=$1 returning name', [id, allow ? 'active' : 'removed']) ?? bad('That device was not found.', 404)
    if (!allow) { await sys.query('delete from sessions where device_id=$1', [id]); endSessions({ device: id }, 'device') }
    await audit(r.user, `${allow ? 'Allowed' : 'Removed access for'} ${d.name}`, 'Done'); changed('devices'); return { ok: true }
  })
  app.get('/api/alerts', on(['manager']), async () => ({
    alerts: await all(sys, `select a.id,a.kind,a.title,a.detail,a.device_name,a.at,a.status,a.finding,a.decided_at,u.name person,u.status account from alerts a left join users u on u.id=a.user_id order by (a.status='open') desc, a.at desc limit 30`),
    rights: await all(sys, `select r.id,r.kind,r.detail,r.at,r.due_at,l.ref from rights_requests r join leads l on l.id=r.lead_id where r.done_at is null order by r.due_at limit 30`),
  }))
  app.get('/api/alerts/:id', on(['manager']), async r => {
    const a = await one(sys, 'select * from alerts where id=$1', [num((r.params as any).id)]) ?? bad('That alert was not found.', 404)
    const trail = await all(sys, `select id,at,action,result,lead_ref from audit_log where actor=(select name from users where id=$1) and at between $2::timestamptz-interval '3 hours' and $2::timestamptz+interval '1 minute' order by id desc limit 40`, [a.user_id, a.at])
    const affected = await all(sys, `select l.ref,l.name,min(v.at) first_seen,count(*)::int times from views v join leads l on l.id=v.lead_id where v.user_id=$1 and v.at between $2::timestamptz-interval '24 hours' and $2::timestamptz+interval '1 minute' and l.is_decoy=false group by 1,2 order by 3`, [a.user_id, a.at])
    const revealed = await one(sys, `select count(*)::int n from reveals where asked_by=$1 and opened_at between $2::timestamptz-interval '24 hours' and $2::timestamptz+interval '1 minute'`, [a.user_id, a.at])
    return { trail, affected, revealed: revealed.n, boardDue: new Date(+a.at + 72 * 3600e3) }
  })
  app.post('/api/alerts/:id', on(['manager']), async r => {
    const b = r.body as any, finding = redact(str(b?.finding, 500, 'What you found')).text, status = b.action === 'clear' ? 'cleared' : b.action === 'incident' ? 'incident' : bad('Choose what to do.')
    const a = await one(sys, `update alerts set status=$2, finding=$3, decided_by=$4, decided_at=now() where id=$1 and status='open' returning *`, [num((r.params as any).id), status, finding, r.user.id]) ?? bad('That alert is already decided.', 409)
    if (status === 'cleared' && !await one(sys, `select 1 from alerts where user_id=$1 and status='open' and kind='decoy'`, [a.user_id])) await sys.query(`update users set status='active' where id=$1 and status='paused'`, [a.user_id])
    await audit(r.user, status === 'cleared' ? 'Cleared an alert and restored access' : 'Started an incident report', 'Saved'); changed('alerts'); return { ok: true }
  })
  app.post('/api/rights/:id/done', on(['manager']), async r => { await sys.query('update rights_requests set done_at=now() where id=$1', [num((r.params as any).id)]); await audit(r.user, 'Completed a student data request', 'Done'); return { ok: true } })

  // Office admin: runs the system, never sees a student
  app.get('/api/people', on(['admin']), async () => ({ people: await all(sys, 'select u.id,u.name,u.email,u.role,u.status,u.absent,u.desk,u.last_login,u.phone_mask,u.team_id,u.courses,u.languages,u.lead_limit,t.name team from users u left join teams t on t.id=u.team_id order by u.id'), teams: await all(sys, 'select id,name from teams order by id'), courses: (await all(sys, 'select name from courses order by name')).map(c => c.name), languages: LANGUAGES,
    rules: { ...RULES, live: { ...live, pay: pay.live, ads: ads.live }, health: { ...health, pay: pay.health, ads: ads.health } }, backups: await all(sys, 'select at,ok,detail from backups order by id desc limit 5'), backupNote: 'Every 24 hours, encrypted. Each copy is restored and checked. The last 14 are kept.' }))
  app.post('/api/people/:id', on(['admin']), async r => {
    const id = num((r.params as any).id), a = (r.body as any)?.action
    if (id === r.user.id) bad('You cannot change your own access.', 409)
    const u = await one(sys, 'select * from users where id=$1', [id]) ?? bad('That person was not found.', 404)
    if (a === 'restore') {
      if (u.status === 'paused') bad('Only the manager can restore an account paused by an alert.', 409)
      await sys.query(`update users set status='active' where id=$1`, [id])
    } else if (a === 'suspend' || a === 'exit') {
      await sys.query(`update users set status='suspended' where id=$1`, [id]); await sys.query('delete from sessions where user_id=$1', [id]); endSessions({ user: id }, 'signout')
      if (a === 'exit') {
        await asSystem(async q => {
          for (const l of await all(q, `select id,course,languages from leads where owner_id=$1 and stage not in ('Enrolled','Lost')`, [id])) {
            const to = allocate(await people(q, u.team_id), l.course, l.languages, [id])
            await q.query('update leads set owner_id=$2, allocation_reason=$3 where id=$1', [l.id, to?.id ?? null, to ? `${u.name} left. ${to.reason}` : `${u.name} left. Waiting for the team lead.`])
          }
        })
        if (u.desk) { const d = await one(sys, `update devices set status='removed' where name=$1 and id<>$2 returning id`, [`${u.desk} PC`, r.user.device_id]); if (d) { await sys.query('delete from sessions where device_id=$1', [d.id]); endSessions({ device: d.id }, 'device') } }
      }
    } else bad('Choose what to do.')
    await audit(r.user, { restore: `Restored ${u.name}`, suspend: `Suspended ${u.name}`, exit: `Completed exit for ${u.name}` }[a as string]!, 'Done'); changed(); return { ok: true }
  })
}
