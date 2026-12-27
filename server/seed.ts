// Invented sample data: 480 students, plus decoys. Every number, name and amount is made up.
import type { Client } from 'pg'
import { secret } from './config.ts'
import { hashPassword, keyedHash, normal, seal } from './vault.ts'
import { maskEmail, maskPhone, redact } from './redact.ts'
import { istAt, STAGES } from './rules.ts'

let s = 20261224
const rnd = () => { s = (s * 1664525 + 1013904223) % 4294967296; return s / 4294967296 }
const pick = <T>(a: T[]) => a[Math.floor(rnd() * a.length)]!
const shuffle = <T>(a: T[]) => { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [a[i], a[j]] = [a[j]!, a[i]!] } return a }
const FIRST = 'Aarav,Aditi,Akash,Amit,Anjali,Arnav,Ayesha,Bhavna,Chirag,Deepa,Dev,Divya,Esha,Gaurav,Harini,Harsh,Ila,Isha,Jatin,Kabir,Kiran,Lakshmi,Madhav,Manish,Megha,Mohit,Naina,Neeraj,Nisha,Omkar,Pallavi,Pooja,Rahul,Riya,Rohan,Sahil,Sana,Shreya,Simran,Sonal,Tanvi,Tushar,Uma,Varun,Vidya,Yash,Zara'.split(',')
const LAST = 'Agarwal,Bhat,Chauhan,Das,Deshmukh,Dutta,Gupta,Iyer,Jain,Kapoor,Khan,Kulkarni,Kumar,Mehta,Mishra,Mukherjee,Naik,Nair,Pawar,Pillai,Rao,Reddy,Saxena,Shah,Sharma,Shinde,Singh,Thomas,Verma,Yadav'.split(',')
const CITY = ['Pune', 'Mumbai', 'Nashik', 'Nagpur', 'Indore', 'Hyderabad', 'Bengaluru', 'Jaipur']
const COURSES = ['MBA', 'BBA', 'BCA', 'BA Economics']

/** For real use: no students and no courses, only one manager and one office admin, who must choose a password. */
export async function start(db: Client) {
  const pass = hashPassword(secret('demo_password'))
  await db.query(`insert into teams values (1,'Admissions')`)
  for (const [name, email, role] of [['Manager', 'manager@educrm.test', 'manager'], ['Office admin', 'admin@educrm.test', 'admin']]) await db.query('insert into users (name,email,pass_hash,role,team_id) values ($1,$2,$3,$4,1)', [name, email, pass, role])
}
export async function seed(db: Client) {
  const q = (t: string, a?: any[]) => db.query(t, a), pass = hashPassword(secret('demo_password'))
  await q(`insert into teams values (1,'North'),(2,'South'),(3,'Admissions')`)
  await q(`insert into courses values ('MBA','2 years',640000,160000,'Any degree, 50% marks','2026-12-18'),('BBA','3 years',390000,65000,'Class 12, any stream','2026-12-18'),('BCA','3 years',360000,60000,'Class 12 with maths','2026-12-18'),('BA Economics','3 years',270000,45000,'Class 12, any stream','2026-12-02')`)
  await q(`insert into spend values ('Website',66000),('School seminars',38500),('Education fairs',30000),('Google ads',81000)`)
  const U: Record<string, number> = {}
  const user = async (name: string, role: string, team: number, desk: string | null, langs: string[], courses: string[], absent = false) => {
    U[name.split(' ')[0]!] = (await q('insert into users (name,email,pass_hash,role,team_id,desk,languages,courses,absent) values ($1,$2,$3,$4,$5,$6,$7,$8,$9) returning id', [name, `${name.split(' ')[0]!.toLowerCase()}@educrm.test`, pass, role, team, desk, langs, courses, absent])).rows[0].id }
  await user('Neha Bansal', 'manager', 3, 'Desk 2', ['English', 'Hindi'], [])
  await user('Vikram Shetty', 'admin', 3, 'Desk 3', ['English', 'Hindi'], [])
  await user('Sameer Khan', 'teamlead', 1, 'Desk 1', ['English', 'Hindi', 'Urdu'], COURSES)
  await user('Priya Nair', 'counsellor', 1, 'Desk 4', ['Marathi', 'Hindi', 'English', 'Malayalam'], ['MBA', 'BBA'])
  await user('Farhan Qureshi', 'counsellor', 1, 'Desk 6', ['Urdu', 'Hindi', 'English'], ['BCA', 'BBA'])
  await user('Kavya Menon', 'counsellor', 1, 'Desk 7', ['Malayalam', 'English', 'Hindi'], ['BCA', 'MBA', 'BA Economics'])
  await user('Arjun Rao', 'counsellor', 1, 'Desk 5', ['Telugu', 'Hindi', 'English'], ['MBA', 'BBA', 'BCA'], true)
  for (const n of ['Lata Iyer', 'Nitin Joshi', 'Sara Thomas', 'Vivek Patil']) await user(n, 'counsellor', 2, null, ['English', 'Tamil'], ['BA Economics', 'BCA'])

  const now = Date.now(), H = 3600e3, D = 24 * H
  const ago = (ms: number) => new Date(now - ms), day = (d: number, h: number, m = 0) => { const t = istAt(d, h, m); return +t > now ? ago(D * -Math.min(d, 0) + 20 * 60e3) : t }
  type L = { name: string; course: string; stage: string; furthest?: number; owner: number; team: number; source: string; phone?: string; email?: string; city?: string; langs?: string[]; inquiry: Date; created?: Date; consent?: boolean; under18?: boolean; parent?: boolean
    unanswered?: [Date, string]; last?: [string, Date]; first?: Date | null; why?: string; lost?: string; decoy?: boolean; ref?: string; events: [string, 'in' | 'out' | 'none', string, string, Date][]; follow?: [Date, string][] }
  let serial = 0
  const add = async (l: L) => {
    const n = ++serial, phone = l.phone ?? `${pick(['70', '78', '83', '88', '91', '95', '96', '99'])}000${String(10000 + n * 7).slice(-5)}`
    const first = l.name.split(' ')[0]!.toLowerCase(), email = l.email ?? `${first}.${l.name.split(' ')[1]!.toLowerCase()}${n}@example.com`
    const created = l.created ?? l.inquiry, f = l.furthest ?? Math.max(0, STAGES.indexOf(l.stage as any))
    const id = (await q(`insert into leads (ref,name,course,city,languages,source,phone_mask,email_mask,stage,furthest,lost_reason,owner_id,team_id,allocation_reason,created_at,inquiry_at,ongoing_consent_at,under18,parent_consent_at,first_reply_at,unanswered_since,unanswered_topic,last_contact,last_contact_at,is_sample,is_decoy)
      values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,true,$25) returning id`,
      [l.ref ?? `S-${1000 + n}`, l.name, l.course, l.city ?? pick(CITY), l.langs ?? ['Hindi', 'English'], l.source, maskPhone(phone), maskEmail(email), l.stage, f, l.lost ?? null, l.owner, l.team, l.why ?? `${l.course} match`, created, l.inquiry, l.consent ? created : null, !!l.under18, l.parent ? created : null,
        l.first ?? null, l.unanswered?.[0] ?? null, l.unanswered?.[1] ?? null, l.last?.[0] ?? 'Website', l.last?.[1] ?? l.inquiry, !!l.decoy])).rows[0].id
    for (const [k, v] of [['phone', phone], ['email', email]] as const) await q('insert into contact_vault (lead_id,kind,cipher,keyed_hash) values ($1,$2,$3,$4)', [id, k, seal(normal(k, v)), keyedHash(k, v)])
    for (const e of l.events) await q('insert into events (lead_id,channel,direction,title,body,at,simulated) values ($1,$2,$3,$4,$5,$6,true)', [id, e[0], e[1], e[2], redact(e[3]).text, e[4]])
    await q(`insert into consents (lead_id,kind,granted,version,wording,proof,at) select $1,k,true,'2026-12',w,'Sample form',$2 from (values ('data','EduCRM uses my details only for this admission inquiry.'),('telecom','I agree to calls and WhatsApp about admission.')) v(k,w)`, [id, created])
    for (const [due, what] of l.follow ?? []) await q('insert into followups (lead_id,due_at,what) values ($1,$2,$3)', [id, due, what])
    return id as number
  }
  const form = (c: string, at: Date): L['events'][number] => ['website', 'in', 'Inquiry from website', `Asked about ${c} eligibility. Agreed to calls and WhatsApp.`, at]

  // The students drawn in the interface design
  const P = { owner: U.Priya!, team: 1 }
  await add({ ...P, name: 'Rohit Verma', course: 'BBA', stage: 'New', source: 'Website', phone: '7000012346', inquiry: ago(3 * 60e3), why: 'BBA and Hindi match', events: [form('BBA', ago(3 * 60e3))] })
  const ananya = await add({ ...P, ref: 'S-2041', name: 'Ananya Kulkarni', course: 'MBA', stage: 'Contacted', source: 'Website', phone: '9876543210', email: 'ananya.kulkarni@example.com', city: 'Pune', langs: ['Marathi', 'Hindi', 'English'], why: 'MBA and Marathi match',
    inquiry: day(-2, 18, 12), created: day(-2, 10, 48), first: day(-2, 11, 5), unanswered: [ago(2 * D + 10 * 60e3), 'Fee question'], last: ['WhatsApp', day(-2, 18, 12)],
    events: [form('MBA', day(-2, 10, 48)), ['call', 'out', 'Call, 4 min 20 sec', 'Interested in finance. Comparing two colleges. Wants the fee structure in writing.', day(-2, 11, 5)],
      ['whatsapp', 'in', 'WhatsApp from Ananya', 'Is the full fee due at admission, or can we pay in parts? You can also call my father on 98220 00147.', day(-2, 18, 12)]] })
  await add({ ...P, name: 'Fatima Sheikh', course: 'BCA', stage: 'Counselled', source: 'School seminars', phone: '9100012383', inquiry: day(-6, 12), first: day(-6, 13), last: ['Email', day(-1, 16)], events: [form('BCA', day(-6, 12)), ['email', 'out', 'Email to Fatima', 'Sent the document checklist.', day(-1, 16)]], follow: [[istAt(0, 23, 0), 'Marksheet']] })
  await add({ ...P, name: 'Meera Pillai', course: 'BA Economics', stage: 'New', source: 'School seminars', phone: '8800012307', under18: true, inquiry: day(-1, 15), events: [['website', 'in', 'School seminar form', 'Asked about BA Economics.', day(-1, 15)]] })
  await add({ ...P, name: 'Nikhil Reddy', course: 'BBA', stage: 'Contacted', source: 'Website', phone: '9500012331', consent: true, inquiry: day(-9, 11), first: day(-9, 11, 4), last: ['Call', day(-1, 12)], events: [form('BBA', day(-9, 11)), ['call', 'out', 'Call, 2 min 10 sec', 'Wants hostel details.', day(-1, 12)]], follow: [[istAt(1, 12, 30), 'Hostel visit']] })
  await add({ ...P, name: 'Joel Fernandes', course: 'MBA', stage: 'Applied', source: 'Google ads', phone: '9900012352', consent: true, inquiry: day(-12, 10), first: day(-12, 10, 3), last: ['Web chat', day(-3, 14)], events: [form('MBA', day(-12, 10)), ['webchat', 'in', 'Web chat from Joel', 'I have applied. What happens next?', day(-3, 14)]], follow: [[istAt(1, 16), 'Check documents']] })
  const ishita = await add({ ...P, name: 'Ishita Bose', course: 'BCA', stage: 'Offer', source: 'Website', phone: '8300012319', consent: true, inquiry: day(-20, 10), first: day(-20, 10, 5), last: ['Call', day(-1, 17)], events: [form('BCA', day(-20, 10)), ['call', 'out', 'Call, 3 min 05 sec', 'Offer sent. Will choose a hostel this week.', day(-1, 17)]], follow: [[istAt(2, 10, 30), 'Hostel choice']] })
  await add({ ...P, name: 'Karan Gill', course: 'BBA', stage: 'Enrolled', source: 'Website', phone: '7800012364', consent: true, inquiry: day(-40, 10), first: day(-40, 10, 5), last: ['Walk-in', day(-5, 12)], events: [form('BBA', day(-40, 10)), ['walkin', 'in', 'Walk-in at reception', 'Paid the first instalment.', day(-5, 12)]] })
  await add({ ...P, name: 'Tara Menon', course: 'MBA', stage: 'Lost', furthest: 2, source: 'Google ads', phone: '9600012328', inquiry: day(-25, 10), first: day(-25, 10, 5), last: ['Call', day(-6, 12)], lost: 'Chose another college', events: [form('MBA', day(-25, 10))] })
  await add({ name: 'Devika Joshi', course: 'MBA', stage: 'New', owner: U.Arjun!, team: 1, source: 'Website', langs: ['Marathi', 'Hindi'], inquiry: ago(25 * 60e3), events: [form('MBA', ago(25 * 60e3))] })
  await add({ name: 'Imran Ali', course: 'BBA', stage: 'Contacted', owner: U.Arjun!, team: 1, source: 'Education fairs', langs: ['Urdu', 'Hindi'], inquiry: day(-3, 11), first: day(-3, 12), events: [form('BBA', day(-3, 11))], follow: [[ago(2 * H), 'Send scholarship list']] })
  await add({ name: 'Sneha Patil', course: 'BCA', stage: 'Contacted', owner: U.Kavya!, team: 1, source: 'Website', langs: ['Marathi', 'Hindi'], inquiry: day(-1, 10), first: day(-1, 11), unanswered: [ago(26 * H), 'Hostel question'], events: [form('BCA', day(-1, 10))] })

  const twin = await add({ name: 'Ananya K', course: 'MBA', stage: 'New', owner: U.Farhan!, team: 1, source: 'Website', phone: '9876543210', city: 'Pune', inquiry: ago(5 * H), first: ago(5 * H - 4 * 60e3), events: [['whatsapp', 'in', 'WhatsApp from Ananya', 'Hello, asking about MBA Finance.', ago(5 * H)]] })
  await q('insert into duplicates (a,b) values ($1,$2)', [ananya, twin])

  // The rest, so the totals come out as: reached New 480, Contacted 412, Counselled 236, Applied 121, Offer 78, Enrolled 46
  const made = (await q('select furthest,source,stage,owner_id from leads')).rows
  const reach: number[] = []; [68, 176, 115, 43, 32, 46].forEach((n, i) => { for (let k = made.filter(m => m.furthest === i).length; k < n; k++) reach.push(i) })
  const sourcesFor = (enrolled: boolean) => { const want: Record<string, number> = enrolled ? { Website: 22, 'School seminars': 11, 'Education fairs': 4, 'Google ads': 9 } : { Website: 168, 'School seminars': 79, 'Education fairs': 56, 'Google ads': 131 }
    return shuffle(Object.entries(want).flatMap(([k, n]) => Array(n - made.filter(m => m.source === k && (m.furthest === 5) === enrolled).length).fill(k) as string[])) }
  const won = sourcesFor(true), rest = sourcesFor(false)
  const openBy = (id: number) => made.filter(m => m.owner_id === id && !['Lost', 'Enrolled'].includes(m.stage)).length
  const slots = shuffle([...([['Priya', 28], ['Farhan', 22], ['Kavya', 43], ['Arjun', 31]] as const).flatMap(([n, k]) => Array(k - openBy(U[n]!)).fill([U[n], 1]) as [number, number][]),
    ...['Lata', 'Nitin', 'Sara', 'Vivek'].flatMap(n => Array(25).fill([U[n], 2]) as [number, number][])])
  const everyone: [number, number][] = [[U.Priya!, 1], [U.Farhan!, 1], [U.Kavya!, 1], [U.Arjun!, 1], [U.Lata!, 2], [U.Nitin!, 2], [U.Sara!, 2], [U.Vivek!, 2]]
  shuffle(reach)
  // Later stages take the open places first, so an unfinished application is not marked as lost.
  for (const f of [...reach].sort((a, b) => (b % 5) - (a % 5))) {
    const slot = f < 5 && (rnd() < 0.55 || slots.length > 0 && f >= 3) ? slots.pop() : undefined, open = !!slot, [owner, team] = slot ?? pick(everyone)
    const name = `${pick(FIRST)} ${pick(LAST)}`, course = pick(COURSES), created = ago((open ? 1 + rnd() * 30 : 20 + rnd() * 90) * D), consent = open ? rnd() < 0.72 : rnd() < 0.4
    const inquiry = open && !consent ? day(-Math.floor(rnd() * 7), 11) : created, last = open ? ago(rnd() < 0.8 ? (0.3 + rnd() * 8) * D : (15 + rnd() * 12) * D) : ago((3 + rnd() * 15) * D)
    const start = inquiry < created ? inquiry : created, seenAt = new Date(Math.max(+start + 5 * 60e3, +last)), wait = owner === U.Kavya ? 19 : owner === U.Farhan ? 4 : owner === U.Arjun ? 9 : 3
    const contacted = f > 0 || !open || rnd() < 0.6
    await add({ name, course, stage: f === 5 ? 'Enrolled' : open ? STAGES[f]! : 'Lost', furthest: f, owner, team, source: f === 5 ? won.pop()! : rest.pop()!, inquiry, created: start, consent, first: contacted ? new Date(+start + wait * 60e3) : null, last: contacted ? ['Call', seenAt] : ['Website', inquiry],
      lost: open || f === 5 ? undefined : f === 0 ? 'No answer after three tries' : pick(['Chose another college', 'Fees too high', 'Not eligible this year', 'Postponed to next year']),
      events: [form(course, start), ...(f > 0 ? [['call', 'out', 'Call, 3 min 12 sec', pick(['Asked about fees and hostel.', 'Wants to compare two colleges.', 'Will speak to parents first.']), seenAt] as L['events'][number]] : [])],
      follow: open && rnd() < 0.18 ? [[istAt(1 + Math.floor(rnd() * 5), 10 + Math.floor(rnd() * 7)), pick(['Call back', 'Send fee sheet', 'Check documents'])]] : open && rnd() < (owner === U.Arjun ? 0.25 : owner === U.Kavya ? 0.12 : 0.03) ? [[ago((1 + rnd() * 2) * D), 'Call back']] : undefined })
  }
  // Decoys: nobody has a reason to open these
  for (const [n, o] of [['Zoya Contractor', U.Priya], ['Aryan Lobo', U.Farhan], ['Zoya Contractor', U.Kavya], ['Aryan Lobo', U.Arjun]] as const)
    await add({ name: n, course: 'MBA', stage: 'Lost', furthest: 0, owner: o!, team: 1, source: 'Website', inquiry: ago(200 * D), last: ['Website', ago(200 * D)], lost: 'Closed last year', decoy: true, events: [form('MBA', ago(200 * D))] })

  // Inbox, a duplicate, and one number request
  const box = (ch: string, title: string, phone: string | null, body: string, at: Date) => q('insert into inbox (channel,title,sender_mask,sender_kind,sender_cipher,body,at) values ($1,$2,$3,$4,$5,$6,$7)', [ch, title, phone ? maskPhone(phone) : 'Number not given', 'phone', phone ? seal(phone) : null, body, at])
  await box('whatsapp', 'Unknown sender', '8700012395', 'Hi, my brother Nikhil spoke to you about BBA. I also want to join. Is there a sibling discount?', ago(12 * 60e3))
  await box('call', 'Missed call', '8300012377', '', ago(25 * 60e3))
  await box('webchat', 'After hours', null, 'Is the BCA evening batch open?', day(-1, 22, 48))
  await q('insert into reveals (lead_id,asked_by,reason) values ($1,$2,$3)', [ishita, U.Priya, 'The embassy form needs it'])
}

/** Counselling calls a student can book in the coming week. Runs after the slots table exists. */
export async function seedTimes(db: { query: (sql: string, v?: unknown[]) => Promise<unknown> }) {
  for (let d = 0; d < 8; d++) for (const h of [10, 11, 12, 15, 16, 17]) if (+istAt(d, h) > Date.now())
    await db.query(`insert into slots (team_id,kind,starts_at,minutes,places,place,created_by) select team_id,'Counselling call',$1,30,3,'',id from users where role='teamlead' and team_id is not null`, [istAt(d, h)])
}
