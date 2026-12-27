// Asks Meta to approve the message that lets the office write first on WhatsApp. "educrm template" runs it inside the app. It prints no key and messages nobody.
const { WHATSAPP_TOKEN: token = '', WHATSAPP_APP_SECRET: secret = '', WHATSAPP_API: api, ACCOUNT = '', WAIT = '180' } = process.env
const API = api || 'https://graph.facebook.com/v25.0', NAME = 'admission_update', LANG = 'en', say = (ok, text) => console.log(`${ok ? 'OK     ' : 'FIX    '}${text}`)
const BODY = 'Hello {{1}}, this is the admissions office about the inquiry you sent us. {{2}} You can reply to this message and a counsellor will answer you here. Reply STOP to stop messages.'
const ask = async (path, body, key = token) => {
  const r = await fetch(API + path, { method: body ? 'POST' : 'GET', headers: { authorization: `Bearer ${key}`, ...(body ? { 'content-type': 'application/json' } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}), signal: AbortSignal.timeout(20e3) }).catch(() => null)
  return r ? { ok: r.ok, ...((await r.json().catch(() => null)) ?? {}) } : { ok: false, error: { code: 'no answer from Meta' } }
}
const why = x => `code ${x.error?.code}${x.error?.error_user_msg || x.error?.message ? `: ${String(x.error.error_user_msg || x.error.message).replace(/[\w-]*\d{5,}[\w-]*/g, '…').slice(0, 200)}` : ''}`
let id = ACCOUNT.replace(/\D/g, '')
if (!id) {
  const app = await ask('/app?fields=id'), t = app.ok ? await ask(`/debug_token?input_token=${encodeURIComponent(token)}`, null, `${app.id}|${secret}`) : {}
  id = (t.data?.granular_scopes ?? []).filter(x => /^whatsapp/.test(x.scope)).flatMap(x => x.target_ids ?? [])[0] ?? ''
}
const find = async () => { const r = await ask(`/${id}/message_templates?fields=name,language,status,category,rejected_reason&limit=200`); return { r, t: r.data?.find(x => x.name === NAME && x.language === LANG) } }
if (!id) say(false, 'The account ID is needed. Copy "WhatsApp Business Account ID" from API Setup in Meta and run this again')
else {
  let { r, t } = await find()
  if (!r.ok) say(false, `Meta did not open the account (${why(r)}). Check the ID, and that the token has whatsapp_business_management`)
  else {
    if (!t) {
      const made = await ask(`/${id}/message_templates`, { name: NAME, language: LANG, category: 'UTILITY', parameter_format: 'POSITIONAL', components: [{ type: 'BODY', text: BODY, example: { body_text: [['Asha', 'We have your BBA inquiry and a counsellor will call you today.']] } }] })
      if (made.ok) { say(true, 'The message was sent to Meta for approval'); t = made } else say(false, `Meta did not take the message (${why(made)})`)
    }
    for (const end = Date.now() + Number(WAIT) * 1000; t && /^(PENDING|IN_REVIEW)$/i.test(t.status) && Date.now() < end;) { await new Promise(done => setTimeout(done, Math.min(8000, Number(WAIT) * 200))); t = (await find()).t ?? t }
    if (t?.status === 'APPROVED') { say(true, `Meta approved it${t.category ? ` as ${t.category.toLowerCase()}` : ''}`); console.log(`APPROVED ${NAME} ${LANG}`) }
    else if (/^(PENDING|IN_REVIEW)$/i.test(t?.status)) console.log('       Meta is still checking it. This can take up to 24 hours. Run the same command again later')
    else if (t) say(false, `Meta says ${t.status}${t.rejected_reason && t.rejected_reason !== 'NONE' ? ` (${t.rejected_reason})` : ''}. Open Message templates in WhatsApp Manager to see why`)
  }
}
