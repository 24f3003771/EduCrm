// Asks Meta why WhatsApp messages do not arrive. "educrm whatsapp" runs it inside the app, so no key leaves it. It prints no key.
const { WHATSAPP_TOKEN: token = '', WHATSAPP_APP_SECRET: secret = '', WHATSAPP_API: api, PUBLIC_URL: site = '' } = process.env
const API = api || 'https://graph.facebook.com/v25.0', say = (ok, text) => console.log(`${ok ? 'OK     ' : 'FIX    '}${text}`)
const ask = async (path, key, method = 'GET') => {
  const r = await fetch(API + path, { method, headers: { authorization: `Bearer ${key}` }, signal: AbortSignal.timeout(15e3) }).catch(() => null)
  return r ? { ok: r.ok, ...((await r.json().catch(() => null)) ?? {}) } : { ok: false, error: { code: 'no answer from Meta' } }
}
const app = await ask('/app?fields=id,name', token)
if (!app.ok) say(false, `Meta refused the access token (code ${app.error?.code}). Make a new one, then: sudo educrm set WHATSAPP_TOKEN`)
else {
  const own = `${app.id}|${secret}`, subs = await ask(`/${app.id}/subscriptions`, own)
  if (!subs.ok) say(false, `The App secret does not belong to the app "${app.name}" (code ${subs.error?.code}). Copy it again, then: sudo educrm set WHATSAPP_APP_SECRET`)
  else {
    say(true, `The token and App secret belong to the app "${app.name}"`)
    const s = subs.data?.find(x => x.object === 'whatsapp_business_account'), want = `${site}/hooks/whatsapp`
    if (!s) say(false, 'This app has no WhatsApp webhook. Fill in Configure Webhooks in Meta')
    else {
      say(s.callback_url === want, s.callback_url === want ? 'The webhook address is right' : `The webhook address in Meta must be ${want}`)
      const on = s.active !== false && (s.fields ?? []).some(f => (f.name ?? f) === 'messages')
      say(on, on ? '"messages" is subscribed' : 'In Meta, open the webhook fields and switch on Subscribe for "messages"')
    }
    const t = await ask(`/debug_token?input_token=${encodeURIComponent(token)}`, own)
    const given = (process.env.ACCOUNT ?? '').replace(/\D/g, ''), found = [...new Set((t.data?.granular_scopes ?? []).filter(x => /^whatsapp/.test(x.scope)).flatMap(x => x.target_ids ?? []))]
    if (t.data?.expires_at) console.log(`       The token ends on ${new Date(t.data.expires_at * 1000).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })}`)
    // A token that opens every account does not list them, so look through the businesses too.
    if (!given && !found.length) for (const b of (await ask('/me/businesses?fields=owned_whatsapp_business_accounts{id}', token)).data ?? []) found.push(...(b.owned_whatsapp_business_accounts?.data ?? []).map(x => x.id))
    const ids = given ? [given] : found
    if (!ids.length) say(false, 'The token does not show its WhatsApp account. Copy the "WhatsApp Business Account ID" from API Setup and run: sudo bash ~/EduCrm/aws/server.sh whatsapp THAT-ID')
    for (const id of ids) {
      const end = `account ending ${String(id).slice(-4)}`, numbers = await ask(`/${id}/phone_numbers?fields=id,display_phone_number`, token), list = await ask(`/${id}/subscribed_apps`, token)
      if (!numbers.ok) { say(false, `The token cannot open the ${end} (code ${numbers.error?.code}). Is this the WhatsApp Business Account ID, and does the token allow it?`); continue }
      for (const n of numbers.data ?? []) console.log(`       Number ${n.display_phone_number} (${end})${String(n.id) === process.env.WHATSAPP_PHONE_ID ? ', used by the CRM' : ''}`)
      if (list.data?.some(x => String(x.whatsapp_business_api_data?.id ?? x.id) === String(app.id))) say(true, `The ${end} sends its messages to this app`)
      else { const r = await ask(`/${id}/subscribed_apps`, token, 'POST'); say(r.success, r.success ? `The ${end} was not connected to this app. It is now` : `The ${end} is not connected to this app, and Meta refused to connect it (code ${r.error?.code})`) }
    }
  }
}
console.log('       Meta cannot be asked if the app is published. Look for "Unpublished" in the left menu there.')
