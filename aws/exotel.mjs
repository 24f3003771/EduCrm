// Asks Exotel which office number the account has. "educrm exotel" runs it inside the app. It prints no key and calls nobody.
const { EXOTEL_SID: sid = '', EXOTEL_KEY: key = '', EXOTEL_TOKEN: token = '', EXOTEL_NUMBER: number = '', EXOTEL_REGION: region = '', EXOTEL_API: api } = process.env
const say = (ok, text) => console.log(`${ok ? 'OK     ' : 'FIX    '}${text}`), last = s => String(s).replace(/\D/g, '').slice(-10), hide = s => String(s ?? '').replace(/[\w-]*\d{4,}[\w-]*/g, '…').slice(0, 200)
const HOSTS = { singapore: 'https://api.exotel.com', mumbai: 'https://api.in.exotel.com' }, now = /^sing/i.test(region) ? 'singapore' : 'mumbai'
const ask = async (host, path) => {
  const r = await fetch(host + path, { headers: { authorization: 'Basic ' + Buffer.from(`${key}:${token}`).toString('base64'), accept: 'application/json' }, signal: AbortSignal.timeout(15e3) }).catch(() => null)
  const b = await r?.json().catch(() => null); return { status: r?.status ?? 0, b, why: hide(b?.RestException?.Message ?? b?.message ?? b?.response?.message) }
}
const missing = Object.entries({ EXOTEL_SID: sid, EXOTEL_KEY: key, EXOTEL_TOKEN: token, EXOTEL_NUMBER: number }).filter(x => !x[1]).map(x => x[0])
if (missing.length) say(false, `Not filled in: ${missing.join(', ')}`)
const path = `/v2_beta/Accounts/${encodeURIComponent(sid)}/IncomingPhoneNumbers`, a = await ask(api || HOSTS[now], path)
if (a.status !== 200) {
  const other = now === 'mumbai' ? 'singapore' : 'mumbai'
  if (!api && (await ask(HOSTS[other], path)).status === 200) say(false, `The account is in ${other}. Run: sudo educrm set EXOTEL_REGION  and type ${other}`)
  else say(false, `Exotel answered ${a.status}${a.why ? `: ${a.why}` : ''}. Check EXOTEL_SID, EXOTEL_KEY and EXOTEL_TOKEN`)
} else {
  say(true, `Signed in to Exotel (${now})`)
  const list = (a.b?.incoming_phone_numbers ?? []).map(x => x.incoming_phone_number ?? x)
  if (!list.length) say(false, 'This account has no ExoPhone yet. Get one in Exotel under ExoPhones. Calls need it')
  for (const n of list) console.log(`       ExoPhone ${n.phone_number}${n.friendly_name ? ` (${n.friendly_name})` : ''}`)
  if (list.length) {
    const ok = list.some(n => last(n.phone_number) === last(number)), want = `0${last(list[0].phone_number)}`
    say(ok, ok ? 'EXOTEL_NUMBER is one of them' : `EXOTEL_NUMBER is not one of them. Run: sudo educrm set EXOTEL_NUMBER  and type ${want}`)
  }
}
