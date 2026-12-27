import { test } from 'node:test'
import { letter } from '../server/letter.ts'
import assert from 'node:assert/strict'
import { maskEmail, maskPhone, normalPhone, redact } from '../server/redact.ts'
import { allocate, contact, istAt, queueReason, type LeadRow, type Person } from '../server/rules.ts'

test('masks contacts', () => {
  assert.equal(maskPhone('+91 98765-43210'), '98••••••10'); assert.equal(normalPhone('०९८७६५४३२१०'), '9876543210')
  assert.equal(maskPhone('12345'), null); assert.equal(maskEmail('Asha@Example.com'), 'a•••••@example.com')
})
for (const t of ['call 9876543210', 'call +91 98765 43210', '98765-43210', '(+91)9876543210', '9 8 7 6 5 4 3 2 1 0', '98.76.54.32.10', '९८७६५४३२१०', 'nine eight seven six five four three two one zero', 'nau aath saat chhe paanch chaar teen do ek shunya', 'नौ आठ सात छह पांच चार तीन दो एक शून्य',
  'a.b@example.com', 'a.b at gmail dot com', 'a.b @ gmail.com', '+44 20 7946 0958', 'my no.is9876543210ok', '98765\u200b43210'])
  test(`hides: ${t}`, () => { const r = redact(t); assert.ok(r.hidden > 0, r.text); assert.doesNotMatch(r.text, /\d{4}|example|gmail/) })
for (const t of ['The fee is ₹6,40,000 and first payment is ₹1,60,000', 'Total 640000, first 160000', 'Batch 2027-2028, roll 12345', 'Call me at 5 pm on 24 December 2026', 'I scored 92 91 88 and 79', 'one or two questions'])
  test(`keeps: ${t}`, () => assert.deepEqual(redact(t), { text: t, hidden: 0 }))

const now = new Date('2026-12-24T12:00:00Z')
const lead = (o: Partial<LeadRow> = {}): LeadRow => ({ stage: 'Contacted', under18: false, parent_consent_at: null, opted_out_at: null, ongoing_consent_at: null, inquiry_at: now, unanswered_since: null, unanswered_topic: null, first_reply_at: now, last_contact_at: now, ...o })
test('contact clock counts Indian calendar days', () => {
  const at = (d: number) => contact(lead({ inquiry_at: istAt(-d, 12, 0, now) }), now)
  assert.equal(at(0).days, 7); assert.equal(at(2).days, 5); assert.equal(at(6).words, 'Last day to contact'); assert.equal(at(6).allowed, true); assert.equal(at(7).allowed, false)
  assert.equal(contact(lead({ inquiry_at: istAt(-30, 12, 0, now), ongoing_consent_at: now }), now).allowed, true)
})
test('stop and under-18 beat every other consent', () => {
  assert.equal(contact(lead({ ongoing_consent_at: now, opted_out_at: now }), now).allowed, false)
  assert.equal(contact(lead({ ongoing_consent_at: now, under18: true }), now).unlock, 'parent')
  assert.equal(contact(lead({ under18: true, parent_consent_at: now }), now).allowed, true)
})
test('queue gives plain reasons', () => {
  assert.equal(queueReason(lead({ first_reply_at: null, inquiry_at: new Date(+now - 180e3) }), now)!.reason, 'New inquiry, 3 minutes ago')
  assert.equal(queueReason(lead({ unanswered_since: new Date(+now - 49 * 3600e3), unanswered_topic: 'Fee question' }), now)!.reason, 'Fee question unanswered for 2 days')
  assert.equal(queueReason(lead({ stage: 'Lost' }), now), null); assert.equal(queueReason(lead({ under18: true, parent_note: 'Asha, mother' }), now)!.reason, 'A parent agreed. Check their ID')
})
const p = (id: number, o: Partial<Person> = {}): Person => ({ id, name: `P${id}`, languages: ['Hindi'], courses: ['MBA'], absent: false, status: 'active', lead_limit: 40, open: 5, ...o })
test('allocation skips absent and full people, then picks the fewest open leads', () => {
  assert.equal(allocate([p(1, { absent: true, open: 0 }), p(2, { open: 40 }), p(3, { open: 9 }), p(4, { open: 7 })], 'MBA', ['Hindi'])!.id, 4)
  assert.equal(allocate([p(1, { open: 1 }), p(2, { languages: ['Marathi'], open: 20 })], 'MBA', ['Marathi', 'Hindi'])!.reason.startsWith('MBA and'), true)
  assert.equal(allocate([p(1, { status: 'paused' })], 'MBA', []), null)
})
test('email replies keep only the new words', async () => {
  const { mailText, personal } = await import('../server/mailtext.ts')
  assert.equal(mailText('Re: Your admission inquiry', 'STOP\r\n\r\nOn Thu, 24 Dec 2026 at 10:00, Admissions office <a@b.test>\r\nwrote:\r\n> Thank you'), 'STOP')
  assert.equal(mailText('Hostel fees', 'Is it included?', false, 2), 'Hostel fees. Is it included?\n[2 attachments are in the mailbox]')
  assert.equal(mailText('Re: x', undefined, '<style>p{}</style><p>Yes &amp; no</p><div>On Thu, A &lt;a@b.c&gt; wrote:</div><blockquote>old</blockquote>'), 'Yes & no')
  assert.equal(mailText('Hi', 'On Monday I wrote: my essay\nand more'), 'Hi. On Monday I wrote: my essay\nand more')
  const h = (o = {}) => new Map(Object.entries(o))
  assert.equal(personal('asha@gmail.com', h()), true); assert.equal(personal('norah@gmail.com', h()), true)
  assert.equal(personal('no-reply@shop.test', h()), false); assert.equal(personal('a@shop.test', h({ list: {} })), false); assert.equal(personal('a@b.test', h({ 'auto-submitted': 'auto-replied' })), false)
})
test('the assistant only answers from the sheet', async () => {
  const { answer } = await import('../server/assistant.ts'), c = [{ name: 'MBA', length: '2 years', total_fee: 640000, first_payment: 160000, eligibility: 'Any degree', checked_on: now }, { name: 'BA Economics', length: '3 years', total_fee: 270000, first_payment: 45000, eligibility: 'Class 12', checked_on: now }]
  assert.match(answer('fees?', c, 'MBA')!, /₹6,40,000/); assert.match(answer('how long is economics', c, 'MBA')!, /3 years/); assert.match(answer('MBA की फीस कितनी है', c, 'BCA')!, /₹1,60,000/)
  for (const t of ['any fee discount?', 'is placement guaranteed', 'hello', 'can I talk to a person about fees']) assert.equal(answer(t, c, 'MBA'), null, t); assert.equal(answer('fees?', c, 'Unknown'), null)
})
test('AI text checks: names, quotes and amounts', async () => {
  const { veil, really, strange } = await import('../server/aitext.ts'), v = veil({ student: 'Ananya Kulkarni', counsellor: 'Priya Nair' })
  assert.equal(v.hide('ANANYA kulkarni told Priya: call 98765 01234, a@b.com'), '[Student] told [Counsellor]: call [number hidden], [email hidden]'); assert.equal(v.hide('Ananyaa'), 'Ananyaa'); assert.equal(v.show('Hi [Student], [Counsellor] here'), 'Hi Ananya, Priya here'); assert.equal(veil({ student: 'आशा वर्मा' }).hide('मैं आशा हूँ'), 'मैं [Student] हूँ')
  assert.ok(really('“Fees  ka issue”', ['mujhe fees ka issue hai'])); assert.ok(!really('fees is fine', ['mujhe fees ka issue hai'])); assert.ok(!really('', ['x']))
  const sheet = '{"total_fee":640000,"first_payment":160000}'; for (const ok of ['₹6,40,000', '6.4 lakh', 'Rs 1.6 lakh now', 'July 2027', 'in 2 years', '६,४०,००० रुपये']) assert.deepEqual(strange(ok, sheet), [], ok); for (const no of ['₹1,000', '5 lakh', '20% off', '50000', '₹2027']) assert.equal(strange(no, sheet).length, 1, no)
})
test('application answers are checked, and a draft may be incomplete', async () => {
  const { age, checkAnswers, fields } = await import('../server/admitrules.ts'), f = fields(false), good = { dob: '2008-06-15', address: 'Pune', pin: '411001', parent: 'A', school10: 'A', marks10: '81.5', school12: 'B', stream: 'Arts' }
  assert.deepEqual(checkAnswers(f, good, true, now).problems, []); assert.equal(checkAnswers(f, {}, false, now).problems.length, 0); assert.equal(checkAnswers(f, {}, true, now).problems.length, 8)
  for (const [k, v] of [['marks10', '101'], ['marks10', 'A+'], ['pin', '011001'], ['stream', 'Magic'], ['dob', '2008-02-31'], ['dob', '2030-01-01'], ['address', 'x'.repeat(601)]] as const) { const r = checkAnswers(f, { ...good, [k]: v }, false, now); assert.equal(r.problems[0]?.key, k, v); assert.equal(r.values[k], undefined) }
  assert.equal((checkAnswers(f, { ...good, extra: 'x' }, false, now).values as any).extra, undefined); assert.ok(fields(true).some(x => x.key === 'degree'))
  assert.equal(age('2008-12-24', now), 18); assert.equal(age('2008-12-25', now), 17); assert.equal(age('2008-12-25', new Date('2026-12-24T19:00:00Z')), 18)
})
test('instalments always add up, and month ends are safe', async () => {
  const { plan } = await import('../server/admitrules.ts'), p = plan(100000, 3, '2027-01-31')
  assert.deepEqual(p, [{ amount: 33333, due: '2027-01-31' }, { amount: 33333, due: '2027-02-28' }, { amount: 33334, due: '2027-03-31' }]); assert.equal(plan(5, 1, '2027-12-01')[0]!.amount, 5); assert.equal(plan(10, 2, '2027-12-15')[1]!.due, '2028-01-15')
})
test('visit times are Indian clock times and never run past the end', async () => {
  const { times } = await import('../server/admitrules.ts'); assert.deepEqual(times('2027-01-05', '10:00', '11:30', 30).map(t => t.toISOString()), ['2027-01-05T04:30:00.000Z', '2027-01-05T05:00:00.000Z', '2027-01-05T05:30:00.000Z']); assert.equal(times('2027-01-05', '10:00', '10:20', 30).length, 0); assert.equal(times('x', 'y', 'z', 30).length, 0)
})
test('automatic follow-ups pick the next step, skip stale ones and keep to daytime', async () => {
  const { daytime, fill, nextAt } = await import('../server/admitrules.ts'), s = [{ days: 1, text: '' }, { days: 3, text: '' }], ago = (d: number) => new Date(+now - d * 86400e3)
  assert.equal(nextAt(s, 0, now, now)!.step, 0); assert.equal(nextAt(s, 0, ago(4), now)!.step, 1); assert.equal(nextAt(s, 0, ago(9), now), null); assert.equal(nextAt(s, 2, now, now), null)
  assert.equal(daytime(new Date('2026-12-24T04:29:00Z')), false); assert.equal(daytime(new Date('2026-12-24T04:30:00Z')), true); assert.equal(daytime(new Date('2026-12-24T13:30:00Z')), false)
  assert.equal(fill('Hi {name}, {course}: {link} {other}', '{link}', 'MBA', 'L'), 'Hi {link}, MBA: L {other}')
})
test('an ad form is read the careful way', async () => {
  const { readAd } = await import('../server/admitrules.ts'), f = (name: string, v: string) => ({ name, values: [v] }), base = [f('full_name', 'Asha'), f('phone_number', '+919876543210'), f('which_course', 'ba_economics')], C = ['BBA', 'BA Economics']
  const a = readAd({ field_data: [...base, f('are_you_18+', 'Yes')], custom_disclaimer_responses: [{ is_checked: '1' }] }, C); assert.equal(a.phone, '9876543210'); assert.equal(a.course, 'BA Economics'); assert.ok(a.adult && a.agreed)
  const b = readAd({ field_data: base }, C); assert.ok(!b.adult && !b.agreed); assert.equal(readAd({ field_data: base, custom_disclaimer_responses: [{ is_checked: '1' }, { is_checked: '' }] }, C).agreed, false); assert.equal(readAd({}, C).phone, '')
})
test('emails turn private links into buttons and never trust the words', () => {
  const S = 'https://crm.test:8444', k = 'a_b-9', a = letter(`Thank you, Asha. We have it.\n\nSee where you stand: ${S}/my#${k}\n\nSee your data: ${S}/my-data#${k}`, 'Rao & Co', S)
  assert.equal(a.subject, 'We have your admission inquiry'); assert.match(a.html, /<p[^>]*>See where you stand\.<\/p>/); assert.ok(a.html.includes(`href="${S}/my#${k}"`)); assert.ok(a.html.includes(`href="${S}/my-data#${k}"`)); assert.equal(a.html.split('Open my page').length, 2); assert.ok(!a.html.includes('Open my choices')); assert.match(a.html, /Rao &#38; Co/)
  assert.match(letter(`May we stay in touch? You choose here: ${S}/my-data#${k}`, 'X', S).html, /Open my choices/)
  const b = letter('<img src=x onerror=1> see https://evil.test/my#abc\nLine "two"', 'X', S); assert.equal(b.subject, 'Your admission inquiry'); assert.ok(!/<img|href=/.test(b.html)); assert.match(b.html, /&#60;img[\s\S]*Line &#34;two&#34;/); assert.ok(!b.html.includes('private to you'))
})
test('university answers name the sheet, and do not mistake everyday words for a degree', async () => {
  const { answerUni } = await import('../server/assistant.ts'), at = new Date('2026-12-15T00:00:00Z'), o = (name: string, course: string, total: number | null) => ({ name, course, total, fee: total ? `₹${total.toLocaleString('en-IN')} total` : null, length: '2 years', checked_on: at })
  const S = [o('Andhra University', 'MA', 57500), o('Amity University, Uttar Pradesh', 'MA', 150000), o('Andhra University', 'MBA', 62200), o('Mizoram University', 'MBA', null)], C = ['MA', 'MBA', 'M.Com'].map(name => ({ name, length: 'Usually 2 years', eligibility: 'A bachelor’s degree' }))
  assert.match(answerUni('MA fees?', S, C, 'MBA')!, /online MA costs from ₹57,500 \(Andhra University\) to ₹1,50,000/); assert.match(answerUni('ma, fees?', S, C, 'MBA')!, /online MBA/); assert.match(answerUni('Amity MA fee', S, C, 'MBA')!, /Amity University, Uttar Pradesh, online MA: ₹1,50,000/)
  assert.match(answerUni('Mizoram fees', S, C, 'MBA')!, /ask a counsellor for the fee/); assert.match(answerUni('mcom kitne saal', S, C, 'MBA')!, /M\.Com: usually 2 years/); assert.match(answerUni('fees', S, C, 'MA')!, /checked on 15 Dec 2026/)
  for (const t of ['hello', 'scholarship?', 'talk to a person about fees']) assert.equal(answerUni(t, S, C, 'MA'), null, t); assert.equal(answerUni('fees', S, C, 'Not sure yet'), null)
})

test('an AI answer is found inside thoughts and code fences, and junk is refused', async () => {
  const { readJson } = await import('../server/nvidia.ts')
  assert.deepEqual(readJson('<think>{maybe}</think>\n```json\n{"a":"x } y"}\n```'), { a: 'x } y' }); assert.equal(readJson('Sorry, no.'), undefined); assert.equal(readJson('{"a":'), undefined)
})
test('the first WhatsApp message is sent for approval once, and only an approved one is switched on', async () => {
  const { createServer } = await import('node:http'), { spawn } = await import('node:child_process')
  for (const [start, then, want, posts] of [[null, 'APPROVED', /APPROVED admission_update en/, 1], ['APPROVED', 'APPROVED', /APPROVED admission_update en/, 0], [null, 'REJECTED', /FIX .*REJECTED/, 1], [null, 'PENDING', /still checking/, 1]] as const) {
    let status: string | null = start, made = 0, body: any
    const s = createServer((q, r) => { let d = ''; q.on('data', x => (d += x)); q.on('end', () => { if (q.method === 'POST') { made++; body = JSON.parse(d); status = 'PENDING'; return r.end('{"id":"1","status":"PENDING"}') } r.end(JSON.stringify({ data: status ? [{ name: 'admission_update', language: 'en', status }] : [] })); if (status) status = then }) })
    await new Promise<void>(ok => s.listen(0, '127.0.0.1', ok))
    const out = await new Promise<string>(ok => { const c = spawn(process.execPath, ['aws/template.mjs'], { env: { ...process.env, WHATSAPP_TOKEN: 'SECRETWORD', ACCOUNT: '123', WAIT: '1', WHATSAPP_API: `http://127.0.0.1:${(s.address() as any).port}` } }); let o = ''; c.stdout.on('data', d => (o += d)); c.on('close', () => ok(o)) }); s.close(); s.closeAllConnections()
    assert.match(out, want); assert.equal(made, posts); assert.doesNotMatch(out, /SECRETWORD/); if (then !== 'APPROVED') assert.doesNotMatch(out, /^APPROVED/m)
    if (body) { const t = body.components[0].text; assert.doesNotMatch(t, /^\{\{|\}\}$/); assert.ok(t.length + 20 + 750 <= 1024); assert.equal(body.category, 'UTILITY') }
  }
})
test('the monthly bill adds every service once, and video passes run out', async () => {
  const { bill, PRICES } = await import('../server/prices.ts'), p = Object.fromEntries(Object.entries(PRICES).map(([k, x]) => [k, x.start])) as any, b = bill({ first: 1000, call: 10 }, p, 2), of = (k: string) => b.list.find(x => x.key === k)!.cost
  assert.equal(of('first'), 115); assert.equal(of('call'), 6.3); assert.equal(of('sms'), 0); assert.equal(of('server'), 2755); assert.equal(of('ai'), 190); assert.equal(b.total, 115 + 6.3 + 200 + 2755 + 190)
  const { iceServers } = await import('../server/ice.ts'), { env } = await import('../server/config.ts'); assert.equal(iceServers().length, 1)
  Object.assign(env, { TURN_URL: 'turn:a.test:3478', TURN_SECRET: 'k' }); const pass = iceServers(0)[1]!; assert.equal(pass.username, '10800:educrm'); assert.match(pass.credential!, /^[\w+/]{27}=$/); Object.assign(env, { TURN_URL: '', TURN_SECRET: '' })
})
