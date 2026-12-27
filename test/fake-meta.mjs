// Stands in for Meta, Twilio, Exotel and the AI service during tests: records what EduCRM would send. GET /sent, /phone and /asked list it.
import { createServer } from 'node:http'
const sent = [], phone = [], asked = [], links = [], inbound = [{ Sid: 'old1', DateCreated: '2026-12-20 10:00:00', Status: 'no-answer', Direction: 'inbound', From: '09000055512' }]
let slow = 0, busy = 0
/** Made-up answers. Some are wrong on purpose. */
function lie(p, text) {
  const last = (text.match(/"text": "((?:[^"\\]|\\.)*)"/g) ?? []).at(-1)?.slice(9, -1) ?? ''
  const quote = JSON.parse('"' + ((text.match(/"from": "student",[^}]*?"text": "((?:[^"\\]|\\.)*)"/g) ?? []).at(-1)?.match(/"text": "((?:[^"\\]|\\.)*)"/)?.[1] ?? '') + '"').slice(0, 40)
  return p.points ? { summary: '[Student] wants the MBA and is worried about fees.', points: [{ kind: 'Wants', text: 'Interested in the course', quote }, { kind: 'Worry', text: 'Invented by the test', quote: 'words nobody ever said' }], next_step: 'Call [Student] today.', say_first: 'Hello [Student], this is [Counsellor].' }
    : p.message ? { message: /TRAP/.test(text) ? 'Hello [Student], the fee is only ₹1,000 and a job is guaranteed.' : 'Hello [Student], the total fee is ₹2,33,500. Shall we talk tomorrow? [Counsellor]' }
    : p.hand_over ? (/discount/.test(last) ? { reply: 'A counsellor will answer this here soon.', hand_over: true } : /TRAP/.test(last) ? { reply: 'It costs only ₹1,000.', hand_over: false } : { reply: 'BBA ki total fee ₹3,00,000 hai.', hand_over: false })
    : p.looks_like ? { looks_like: 'Marksheet', readable: true, problem: '', private_details_visible: true }
    : { text: 'Can you send the fee details?' }
}
createServer((q, s) => {
  let d = ''; q.on('data', x => (d += x)); q.on('end', () => {
    const out = (code, b) => { s.writeHead(code, { 'content-type': 'application/json' }); s.end(JSON.stringify(b)) }
    if (q.url === '/sent') return out(200, sent)
    if (q.url === '/asked') return out(200, asked)
    if (q.url === '/nv/v1/chat/completions') {
      if (q.headers.authorization !== 'Bearer test-nv-key') return out(403, { detail: 'Forbidden' })
      if (!busy++) return out(503, { detail: 'busy' }) // the first request ever, to check the second try
      const b = JSON.parse(d); if (/glm/.test(b.model) && b.response_format) return out(422, { detail: 'extra fields' }) // as its published format says
      const props = JSON.parse(b.messages[0].content.split('JSON schema:\n').pop()).properties; if (!props.ok) asked.push(b)
      const text = JSON.stringify(props.ok ? { ok: true } : lie(props, String(b.messages[1].content)))
      return out(200, { choices: [{ finish_reason: 'stop', message: { role: 'assistant', content: /glm/.test(b.model) ? `<think>{hm}</think>\n\`\`\`json\n${text}\n\`\`\`` : text } }], usage: { prompt_tokens: 900, completion_tokens: 90 } })
    }
    if (q.url.startsWith('/ai/v1/')) {
      const err = (c, type) => out(c, { type: 'error', error: { type, message: type } })
      if (q.headers.authorization !== 'Bearer test-ai-key') return err(401, 'authentication_error')
      if (q.method === 'GET') return out(200, { type: 'model', id: q.url.split('/').pop().split('?')[0], display_name: 'Test', created_at: '2026-12-01T00:00:00Z' })
      const b = JSON.parse(d), c = b.messages[0].content, text = typeof c === 'string' ? c : JSON.stringify(c.map(x => x.type)); asked.push({ ...b, text })
      if (text.includes('BREAK-AI')) return err(500, 'api_error')
      const say = lie(b.output_config.format.schema.properties, text)
      return setTimeout(() => out(200, { id: 'msg_1', type: 'message', role: 'assistant', model: b.model, content: [{ type: 'text', text: JSON.stringify(say) }], stop_reason: 'end_turn', stop_sequence: null, usage: { input_tokens: 1000, output_tokens: 200 } }), 300)
    }
    if (q.url === '/phone') return out(200, phone)
    if (q.url.startsWith('/tw/2010-04-01/Accounts/AC1')) {
      if (q.headers.authorization !== 'Basic ' + Buffer.from('AC1:tw-token').toString('base64')) return out(401, { code: 20003 })
      const path = q.url.slice(27), f = Object.fromEntries(new URLSearchParams(d))
      if (q.method === 'POST') { if (/55509/.test(d)) return out(400, { code: 21608, message: `${f.To} unverified` }); const x = { sid: (path.startsWith('/Calls') ? 'CA' : 'SM') + phone.length, at: Date.now(), ...f }; phone.push(x); return out(201, x) }
      if (path.startsWith('/Messages/')) return out(200, { status: 'delivered' })
      const id = path.match(/(CA\d+)/)?.[1], c = phone.find(x => x.sid === id), age = c ? Date.now() - c.at : 0, miss = c && /55508/.test(c.Twiml), over = age > 9000
      if (path.startsWith('/Calls/')) return out(200, { status: over ? 'completed' : 'in-progress' })
      if (path.startsWith('/Calls.json')) return out(200, { calls: over ? [{ status: miss ? 'no-answer' : 'completed', duration: miss ? '0' : '75' }] : age > 2500 ? [{ status: miss ? 'ringing' : 'in-progress' }] : [] })
      return out(200, { status: 'active' })
    }
    // Exotel, after the examples in its documentation. /exotel-in adds a call that somebody made to the office number.
    if (q.url === '/exotel-in') { inbound.unshift(JSON.parse(d)); return out(200, {}) }
    if (q.url.startsWith('/ex/v1/Accounts/')) {
      const no = (c, m) => out(c, { RestException: { Status: c, Message: m } }), path = q.url.slice(19)
      if (q.headers.authorization !== 'Basic ' + Buffer.from('ex-key:ex-token').toString('base64') || !q.url.startsWith('/ex/v1/Accounts/ex1/')) return no(401, 'Authentication failed.')
      const f = Object.fromEntries(new URLSearchParams(d)); if (/55509/.test(d)) return no(403, `${f.To} is not whitelisted`)
      if (path.startsWith('/Sms/send') && q.method === 'POST') { const x = { Sid: 'exsms' + phone.length, ...f }; phone.push(x); s.writeHead(200, { 'content-type': 'application/xml' }); return s.end(`<?xml version="1.0"?><TwilioResponse><SMSMessage><Sid>${x.Sid}</Sid><Status>queued</Status></SMSMessage></TwilioResponse>`) }
      if (path.startsWith('/SMS/Messages/')) return out(200, { SMSMessage: { Status: 'sent', DetailedStatusCode: 20005 } })
      if (path.startsWith('/Calls/connect') && q.method === 'POST') { const x = { Sid: 'excall' + phone.length, at: Date.now(), ...f }; phone.push(x); return out(200, { Call: { Sid: x.Sid, Status: 'in-progress' } }) }
      if (path.startsWith('/Calls.json')) return /DateCreated=gte%3A.+%3Blte%3A/.test(path) ? out(200, { Metadata: {}, Calls: /Direction=inbound/.test(path) ? inbound.map(({ Details, ...x }) => x) : [] }) : no(400, 'DateCreated')
      const id = path.match(/^\/Calls\/([\w-]+)\.json\?details=true$/)?.[1], i = inbound.find(x => x.Sid === id), c = phone.find(x => x.Sid === id), age = c ? Date.now() - c.at : 0
      if (i) return out(200, { Call: i }); if (!c) return no(404, 'Not found')
      if (/55508/.test(c.To)) return out(200, { Call: age > 4000 ? { Status: 'no-answer', Details: { ConversationDuration: 0, Leg1Status: 'completed', Leg2Status: 'no-answer' } } : { Status: 'in-progress' } })
      return out(200, { Call: age < 4000 ? { Status: 'in-progress', Details: null } : age < 14000 && !/55507/.test(c.To) || age < 60000 && /55507/.test(c.To) ? { Status: 'completed', Duration: null, Details: null } : { Status: 'completed', Duration: '90', Details: { ConversationDuration: 75, Leg1Status: 'completed', Leg2Status: 'completed' } } })
    }
    if (q.url.startsWith('/rzp/payment_links')) {
      // /pay-now is the test pressing Pay on Razorpay's page. The rest follows Razorpay's payment link API.
      if (q.url.startsWith('/rzp/payment_links/pay-now/')) { const x = links.find(l => l.id === q.url.split('/').pop()); Object.assign(x, { status: 'paid', amount_paid: x.amount }); return out(200, x) }
      if (q.headers.authorization !== 'Basic ' + Buffer.from('rzp_test_1:rzp-secret').toString('base64')) return out(401, { error: { code: 'BAD_REQUEST_ERROR' } })
      const id = q.url.split('/')[3], x = links.find(l => l.id === id)
      if (q.method === 'GET') return id ? out(x ? 200 : 400, x ?? {}) : out(200, { payment_links: links })
      if (id) { x.status = 'cancelled'; return out(200, x) }
      const b = JSON.parse(d); if (links.some(l => l.reference_id === b.reference_id)) return out(400, { error: { code: 'BAD_REQUEST_ERROR' } })
      const made = { id: `plink_${links.length + 1}`, status: 'created', amount_paid: 0, short_url: `https://rzp.io/i/${links.length + 1}`, ...b }; links.push(made); return out(200, made)
    }
    if (q.url === '/links') return out(200, links)
    if (q.url.startsWith('/leads/')) {
      if (q.headers.authorization !== 'Bearer page-token') return out(401, { error: { code: 190 } })
      const id = q.url.slice(7).split('?')[0], f = (name, v) => ({ name, values: [v] }); if (id === 'me') return out(200, { id: '777' })
      if (id === 'slow1' && !slow++) return out(500, { error: { code: 2 } })
      const good = id !== 'unclear1'
      return out(200, { id, form_id: '42', platform: 'ig', field_data: [f('full_name', good ? `Ad ${id}` : 'Unclear Ad'), f('phone_number', { ad001: '+919000055571', slow1: '+919000055572', unclear1: '+919000055573' }[id]), f('which_course', 'bba'), ...(good ? [f('are_you_18_or_older?', 'yes')] : [])], ...(good ? { custom_disclaimer_responses: [{ checkbox_key: 'contact', is_checked: '1' }] } : {}) })
    }
    if (q.headers.authorization !== 'Bearer test-token') return out(401, { error: { code: 190 } })
    if (q.method === 'GET') return out(200, { id: '555', display_phone_number: '+1 555-010-0555' })
    const b = JSON.parse(d); if (b.to === '919000055509') return out(400, { error: { code: 131030, message: `${b.to} not allowed` } })
    sent.push({ url: q.url, ...b }); out(200, { messages: [{ id: `wamid.${sent.length}` }] })
  })
}).listen(9090)
