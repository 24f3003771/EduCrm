// The student's private pages: where they stand, application, payments, bookings. And the agent's own page.
import { useEffect, useState } from 'react'
import { api, key, rupees, say, Shell, useDo, when } from './ui.tsx'

function usePage(path: string) {
  const [data, set] = useState<any>(), [error, setErr] = useState(''), load = () => api(path, { key }).then(x => { set(x); setErr('') }, e => setErr(e.message))
  useEffect(() => { void load(); const back = () => { if (document.visibilityState === 'visible') void load() }; document.addEventListener('visibilitychange', back); window.addEventListener('pageshow', back); return () => { document.removeEventListener('visibilitychange', back); window.removeEventListener('pageshow', back) } }, [])
  return { data, load, stop: error && !data ? <Shell title="We cannot open this page"><p>{error}</p></Shell> : !data ? <Shell title="One moment"><p className="quiet">Loading…</p></Shell> : null }
}
const Home = () => <p><a href={`/my#${key}`}>Back to my admission</a></p>
const date = (d: string) => new Date(d).toLocaleDateString('en-IN', { timeZone: 'UTC', day: 'numeric', month: 'long', year: 'numeric' })

export function My() {
  const { data: s, stop, load } = usePage('/p/my'); if (stop) return stop
  return <Shell title={`Hello ${s.first}`} sub={s.uni ? s.course === 'Not sure yet' ? 'Your online degree' : `Your online ${s.course}` : `Your ${s.course} admission`} side={s.uni ? ['Our help is free.', 'We share your details only after you agree.', 'You pay the university on its own portal, never us.'] : undefined}>{s.share && <Share s={s.share} done={load} />}{s.closed && <p className="note">Your inquiry is closed. Contact us to open it again.</p>}{s.parent && <p className="note time">You are under 18, so a parent must agree before you apply. <a href={`/parent#${key}`}>Ask them to open this page</a>, or visit our reception together.</p>}
    <ol className="steps">{s.steps.map((x: any) => <li key={x.name} className={x.state}><div><b>{x.name}</b><p className={x.state === 'again' ? 'bad' : 'quiet'}>{x.words}</p></div>{x.link && x.state !== 'later' && !(s.parent && x.link === 'apply') && <a href={`/${x.link}#${key}`} aria-label={`Open ${x.name.toLowerCase()}`}>{x.state === 'done' ? 'See' : 'Open'}</a>}</li>)}</ol>
    {s.site && <p><a href={s.site} target="_blank" rel="noreferrer">Open {s.university}’s own website</a></p>}
    {s.visit && <p className="note ok"><b>{s.visit.kind}</b><br />{when(s.visit.starts_at)}</p>}<a className="btn" href={`/book#${key}`} style={{ textAlign: 'center' }}>{s.visit ? 'See or change my booking' : s.uni ? 'Book a counselling call' : 'Book a visit or a call'}</a><Messages /><p className="small"><a href={`/my-data#${key}`}>See, correct or delete my data</a></p></Shell>
}

/** The student decides whether their details go to a university. Nobody at the desk can answer for them. */
function Share({ s, done }: { s: any; done: () => Promise<void> }) {
  const d = useDo(), go = (agree: boolean) => d.run(async () => { await api('/p/my/share', { key, agree, university: s.university }); await done() }, agree ? 'Thank you. Your counsellor will help you apply.' : 'We will not share your details.')
  return <section className="note stack" aria-label="Permission to share"><h2>May we share your details with {s.university}?</h2><p>{s.words}</p><div className="row"><button className="btn main" disabled={d.busy} onClick={() => go(true)}>I agree</button><button className="btn" disabled={d.busy} onClick={() => go(false)}>No, do not share</button></div></section>
}

/** Messages between the student and the college. They need no app and no account. */
function Messages() {
  const [s, set] = useState<any>(null), [text, setText] = useState(''), d = useDo(), load = () => api('/p/my/messages', { key }).then(set, () => {})
  useEffect(() => { void load(); const t = setInterval(() => { if (document.visibilityState === 'visible') void load() }, 5000); return () => clearInterval(t) }, [])
  return <section className="stack"><h2>Messages</h2>{s?.video && <a className="btn main" href={`/video#${s.video}`}>Join the video session</a>}{!s?.list.length ? <p className="quiet">Write to us here. A counsellor answers on this page.</p> : <div className="bubbles" aria-live="polite">{s.list.slice(-20).map((m: any) => <p key={m.id} className={m.direction === 'in' ? 'me' : ''} style={{ whiteSpace: 'pre-wrap' }}><span className="small quiet">{m.ai ? 'AI assistant, ' : ''}{when(m.at)}</span><br />{m.body}</p>)}</div>}
    {s?.stopped ? <p className="note">You asked us to stop contact. You can allow it again under your data, below.</p> : <form className="stack" onSubmit={e => { e.preventDefault(); void d.run(async () => { await api('/p/my/send', { key, text }); setText(''); await load() }) }}><label className="f">Your message<textarea required rows={2} maxLength={1000} value={text} onChange={e => setText(e.target.value)} /></label><button className="btn" disabled={d.busy}>Send message</button></form>}</section>
}

export function Apply() {
  const { data: s, stop, load } = usePage('/p/apply'), [f, set] = useState<any>(null), [saved, setSaved] = useState(''), [sure, setSure] = useState(false), d = useDo(), v = f ?? s?.values ?? {}
  const save = async (values: any) => { try { const r = await api('/p/apply/save', { key, values }); setSaved(r.problems.length ? `Saved, except: ${r.problems[0].why}` : 'All changes saved') } catch (e) { setSaved((e as Error).message) } }
  useEffect(() => { if (!f) return; setSaved('Saving…'); const t = setTimeout(() => void save(f), 900); return () => clearTimeout(t) }, [f])
  if (stop) return stop
  if (s.status === 'sent') return <Shell title="Your application is with us" sub={s.course}><p className="note ok">We are reading it. A counsellor will contact you.</p><p>Send your documents next, if you have not already.</p><a className="btn main" style={{ textAlign: 'center' }} href={`/documents#${key}`}>Send my documents</a><Home /></Shell>
  const on = (k: string) => (e: any) => { setSaved('Saving…'); set({ ...v, [k]: e.target.value }) }, sections = [...new Set(s.fields.map((x: any) => x.section))] as string[]
  const input = (x: any) => { const p = { value: v[x.key] ?? '', onChange: on(x.key), required: !!x.need }; return x.type === 'long' ? <textarea rows={3} maxLength={600} {...p} /> : x.type === 'choice' ? <select {...p}><option value="">Choose</option>{x.choices.map((c: string) => <option key={c}>{c}</option>)}</select> : <input {...p} maxLength={120} type={x.type === 'date' ? 'date' : 'text'} inputMode={x.type === 'percent' ? 'decimal' : x.type === 'pin' ? 'numeric' : undefined} /> }
  return <Shell title={`Apply for ${s.course}`} sub="Your answers save as you type. You can close this page and come back from the same link.">
    {s.note && <p className="note time"><b>Please change this:</b> {s.note}</p>}{s.full && <p className="note time">All seats are taken right now. You can still apply, and we will tell you if a seat opens.</p>}
    <form className="stack xl" onSubmit={e => { e.preventDefault(); void d.run(async () => { await api('/p/apply/save', { key, values: v, final: true, sure }); set(null); await load() }, 'Your application was sent.') }}>
      {sections.map(x => <section key={x} className="stack lg fields"><h2>{x}</h2>{s.fields.filter((y: any) => y.section === x).map((y: any) => <label className="f" key={y.key}>{y.label}{!y.need && !/leave this empty|if you/i.test(y.label) && ' (optional)'}{input(y)}</label>)}</section>)}
      <label className="check"><input type="checkbox" required checked={sure} onChange={e => setSure(e.target.checked)} /><span>My answers are true, and you may use them to decide my admission.</span></label>
      <div className="stack"><p role="status" className="quiet">{saved}</p><button className="btn main" disabled={d.busy}>Send my application</button></div></form><p className="small quiet">Your answers are encrypted. Only your admissions team can read them.</p><Home /></Shell>
}

export function Pay() {
  const { data: s, stop, load } = usePage('/p/pay'), [demo, setDemo] = useState<any>(null), [upi, setUpi] = useState<any>(null), [ref, setRef] = useState(''), d = useDo(); if (stop) return stop
  const open = (p: any) => d.run(async () => { const r = await api('/p/pay/open', { key, id: p.id }); if (r.demo) setDemo(p); else if (r.upi) setUpi({ ...r.upi, p }); else location.assign(r.url) })
  if (upi) return <Shell title={`Pay ${rupees(upi.p.amount)}`} sub={`To ${upi.name}`}><section className="stack"><h3>1. Pay with any UPI app</h3><img src={upi.qr} width={240} height={240} alt="UPI payment code" /><p>UPI ID <b className="mono">{upi.id}</b></p><a className="btn main" href={upi.link}>Open my UPI app</a></section>
    <form className="stack" onSubmit={e => { e.preventDefault(); void d.run(async () => { await api('/p/pay/claim', { key, id: upi.p.id, ref }); setUpi(null); setRef(''); await load() }, 'Sent. We will check it.') }}><h3>2. Tell us the reference number</h3><label className="f">12-digit UPI reference number<input required inputMode="numeric" maxLength={20} value={ref} onChange={e => setRef(e.target.value)} /></label><p className="quiet">Your UPI app shows it after you pay. We check our bank account, then your receipt appears here.</p><button className="btn main" disabled={d.busy}>I have paid</button></form><button className="btn" onClick={() => setUpi(null)}>Go back</button></Shell>
  if (demo) return <Shell title={`Pay ${rupees(demo.amount)}`} sub="This is a practice payment page. No money moves."><p className="note time"><b>Simulated.</b> This page exists only in demo mode.</p><button className="btn main" disabled={d.busy} onClick={() => d.run(async () => { await api('/p/demo/pay', { key, id: demo.id }); setDemo(null); await load() }, 'Payment received (simulated).')}>Pay {rupees(demo.amount)} (simulated)</button><button className="btn" onClick={() => setDemo(null)}>Go back</button></Shell>
  const due = s.list.filter((p: any) => p.status === 'due'), paid = s.list.filter((p: any) => p.status === 'paid')
  return <Shell title="Your payments" sub={s.course}>{!s.list.length && <p>There is nothing to pay right now.</p>}
    {!!due.length && <section className="stack"><h3>To pay</h3>{due.map((p: any) => <div key={p.id} className="panel pad stack" style={{ padding: 16 }}><div className="row between"><b>{p.purpose}</b><b>{rupees(p.amount)}</b></div><p className="quiet">Due {date(p.due)}</p>{p.claim ? <p className="note time">We are checking your UPI payment. Your receipt appears here after that.</p> : !s.online && !p.simulated ? <p className="note">Please pay this at our office. Your receipt appears here.</p> : <button className="btn main" disabled={d.busy} aria-label={`Pay ${rupees(p.amount)}, due ${date(p.due)}`} onClick={() => open(p)}>Pay {rupees(p.amount)}</button>}</div>)}</section>}
    {!!paid.length && <section className="stack"><h3>Receipts</h3>{paid.map((p: any) => <div key={p.id} className="panel pad" style={{ padding: 16 }}><div className="row between"><b>{p.purpose}</b><b>{rupees(p.amount)}</b></div><p className="quiet">Paid {when(p.paid_at)}. {p.method}.</p><p>Receipt <span className="mono">{p.receipt}</span></p></div>)}<button className="btn" onClick={() => print()}>Print or save as PDF</button></section>}
    <p className="small quiet">Never send fees to a personal number or UPI ID. We take fees only here or at our office.</p><Home /></Shell>
}

export function Book() {
  const { data: s, stop, load } = usePage('/p/book'), [kind, setKind] = useState(''), [asked, setAsked] = useState(''), d = useDo(); if (stop) return stop
  const kinds = [...new Set(s.slots.map((x: any) => x.kind))] as string[], k = kinds.includes(kind) ? kind : kinds[0], days = new Map<string, any[]>(); for (const x of s.slots.filter((y: any) => y.kind === k)) { const n = when(x.starts_at).split(',').slice(0, -1).join(','); days.set(n, [...(days.get(n) ?? []), x]) }
  const act = (b: any, done: string) => d.run(async () => { try { await api('/p/book/act', { key, ...b }) } finally { await load() } }, done)
  return <Shell title="Visit us or talk to us" sub="Choose a time that suits you.">
    {s.mine.map((b: any) => <section key={b.id} className="note ok stack"><div><b>{b.kind}</b><br />{when(b.starts_at)}, {b.minutes} minutes{b.place && <><br />{b.place}</>}</div>{b.qr && <><img src={b.qr} width={160} height={160} alt="Entry code" /><p>Show this at reception, or say the code <b className="mono">{b.code}</b></p></>}<div><button className="btn" disabled={d.busy} onClick={() => act({ action: 'cancel', id: b.id }, 'Your booking is cancelled.')}>Cancel this booking</button></div></section>)}
    {!kinds.length ? asked ? <p className="note ok"><b>Your counsellor will call you.</b><br />{when(asked)}</p> : <section className="stack"><h3>When should we call you?</h3><div className="row">{[['morning', 'Morning, 11 am'], ['afternoon', 'Afternoon, 3 pm'], ['evening', 'Evening, 6 pm']].map(([slot, label]) => <button key={slot} className="btn" disabled={d.busy} onClick={() => d.run(async () => setAsked((await api('/p/book/act', { key, action: 'ask', slot })).at), 'Saved.')}>{label}</button>)}</div><p className="small quiet">If that time has passed today, we call tomorrow.</p></section> : <><div className="tabs" role="tablist">{kinds.map(x => <button key={x} role="tab" aria-selected={x === k} onClick={() => setKind(x)}>{x}</button>)}</div>
      {[...days].map(([n, list]) => <section key={n} className="stack"><h3>{n}</h3><div className="row">{list.map(x => <button key={x.id} className="btn" disabled={d.busy} aria-label={`Book ${x.kind}, ${when(x.starts_at)}`} onClick={() => act({ id: x.id }, 'Booked. The details are above.')}>{when(x.starts_at).split(',').at(-1)}{x.left < 4 && <span className="small quiet"> {x.left} left</span>}</button>)}</div></section>)}</>}<Home /></Shell>
}

export function Agent() {
  const { data: a, stop } = usePage('/p/agent'); if (stop) return stop
  return <Shell title={a.name} sub="Your referrals"><section className="stack"><h3>Your link</h3>{a.active ? <><p className="mono" style={{ overflowWrap: 'anywhere' }}>{a.link}</p><button className="btn main" onClick={() => navigator.clipboard.writeText(a.link).then(() => say('Link copied.'), () => say('Copy the link by hand.', 'bad'))}>Copy my link</button></> : <p className="note time">Your link is closed. Contact the college.</p>}</section>
    <dl className="kv wide">{[['Students sent', a.leads], ['Applied', a.applied], ['Enrolled', a.enrolled], ['Earned', rupees(a.earned)], ['Paid to you', rupees(a.paid)], ['Still to be paid', rupees(a.earned - a.paid)]].map(([k, v]) => <div key={k} style={{ display: 'contents' }}><dt>{k}</dt><dd><b>{v}</b></dd></div>)}</dl><p className="small quiet">You get {rupees(a.rate)} for each new student who enrols. We never share student names here, to protect them.</p></Shell>
}
