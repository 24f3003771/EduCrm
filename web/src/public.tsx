import { useEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import './theme.css'
import { Agent, Apply, Book, My, Pay } from './apply.tsx'
import { Universities } from './compare.tsx'
import { InquiryForm, useLang, type Start } from './inquiry.tsx'
import { api, brand, key, say, Shell, time, useApi, useDo } from './ui.tsx'
import { connect } from './rtc.ts'

const path = location.pathname
/** Opens WhatsApp with the first message ready. The student sends it, so Meta lets a counsellor answer. */
const wa = (s: Start, text: string) => `https://wa.me/${s.whatsapp}?text=${encodeURIComponent(text)}`
function Inquiry({ start, walkin }: { start: Start; walkin: boolean }) {
  const [done, set] = useState(''), { lang, t, tools } = useLang()
  if (done) return <Shell title={`${t.thanks}, ${done.split(' ')[0]}`} sub={walkin ? t.seat : t.soon} tools={tools}><p className="note ok">{t.saved} {start.sends ? t.link : t.nolink}</p>{start.whatsapp && !walkin && <section className="stack"><a className="btn main" style={{ textAlign: 'center' }} href={wa(start, `Hi, this is ${done.split(' ')[0]}. I just filled in the admission form.`)} target="_blank" rel="noreferrer">{t.waNext}</a><p className="small quiet">{t.waWhy}</p></section>}{start.uni && !walkin && <a href="/universities">{t.compare}</a>}{walkin && <button className="btn" onClick={() => set('')}>{t.next}</button>}</Shell>
  return <Shell title={start.uni ? t.title : t.ownTitle} sub={start.uni ? t.sub : t.ownSub} side={start.uni ? t.side : undefined} tools={tools}><InquiryForm start={start} lang={lang} channel={walkin ? 'walkin' : 'website'} onDone={(_, n) => set(n)} />{!walkin && <p className="row" style={{ gap: 24 }}>{start.uni && <a href="/universities">{t.compare}</a>}<a href="/chat">{t.chatLink}</a>{start.whatsapp && <a href={wa(start, 'Hi, I have a question about admission.')} target="_blank" rel="noreferrer">{t.waLink}</a>}</p>}</Shell>
}
function Chat({ start }: { start: Start }) {
  const [s, set] = useState<{ chat: string; since: string } | null>(null), [list, setList] = useState<any[]>([]), [text, setText] = useState(''), d = useDo()
  useEffect(() => { if (!s) return; const f = () => api('/p/chat/read', s).then(setList, () => {}); void f(); const t = setInterval(f, 1500); return () => clearInterval(t) }, [s])
  if (!s) return <Shell title={start.uni ? 'Chat with a counsellor' : 'Chat with admissions'} sub="First, tell us who you are."><InquiryForm start={start} lang="en" channel="webchat" onDone={set} /></Shell>
  return <Shell title={start.uni ? 'Chat with a counsellor' : 'Chat with admissions'} sub={start.ai ? 'An AI assistant answers first, in your language. A counsellor reads every message.' : 'Ask about fees, length or who can apply for an instant answer. A counsellor reads every message.'} side={start.uni ? ['Try: What is the fee of an online MBA?', 'Try: Is this degree valid?'] : undefined}><div className="bubbles" aria-live="polite">{list.map(m => <p key={m.id} className={m.direction === 'in' ? 'me' : ''} style={{ whiteSpace: 'pre-wrap' }}>{m.ai && <span className="small quiet" style={{ display: 'block' }}>AI assistant</span>}{m.body}</p>)}{start.ai && list.at(-1)?.direction === 'in' && Date.now() - +new Date(list.at(-1).at) < 20e3 && <p className="quiet">Writing…</p>}</div>
    <form className="stack" onSubmit={e => { e.preventDefault(); void d.run(async () => { await api('/p/chat', { chat: s.chat, text }); setText('') }) }}><label className="f">Your message<input required maxLength={1000} value={text} onChange={e => setText(e.target.value)} /></label><button className="btn main" disabled={d.busy}>Send</button></form></Shell>
}
function MyData() {
  const [me, set] = useState<any>(), [err, setErr] = useState(''), [field, setField] = useState('name'), [value, setValue] = useState(''), [gone, setGone] = useState(false), [sure, setSure] = useState(false), d = useDo()
  const load = () => api('/p/my-data', { key }).then(set, e => setErr(e.message)); useEffect(() => { void load() }, [])
  if (gone) return <Shell title="Your data is hidden now"><p>Our staff can no longer see it. The law asks us to keep some records for one year. After that we delete it.</p></Shell>
  if (err) return <Shell title="This link has ended"><p>{err}</p></Shell>
  if (!me) return <Shell title="Your data, your choice"><p className="quiet">Loading…</p></Shell>
  const act = (b: any, done: string) => d.run(async () => { await api('/p/my-data/act', { key, ...b }); await load() }, done)
  return <Shell title="Your data, your choice" sub="Opened from your private link">
    <section className="stack"><h3>What we hold</h3><dl className="kv">{[['Name', me.name], ['Phone', me.phone], ['Email', me.email], ['Course', me.course], ['City', me.city]].filter(x => x[1]).map(([k, v]) => <div key={k} style={{ display: 'contents' }}><dt>{k}</dt><dd>{v}</dd></div>)}</dl></section>
    <form className="stack" onSubmit={e => { e.preventDefault(); void act({ action: 'correct', field, value }, 'Your correction is saved.').then(ok => ok && setValue('')) }}><h3>Correct something</h3><label className="f">What is wrong?<select value={field} onChange={e => setField(e.target.value)}><option value="name">Name</option><option value="phone">Phone</option><option value="city">City</option></select></label><label className="f">What it should say<input required maxLength={80} value={value} onChange={e => setValue(e.target.value)} /></label><button className="btn">Save correction</button></form>
    <section className="stack"><h3>Contact</h3>{me.stopped && <p className="note">We have stopped all calls and messages.</p>}<label className="check"><input type="checkbox" checked={me.ongoing} disabled={d.busy} onChange={e => act({ action: 'ongoing', on: e.target.checked }, 'Your choice is saved.')} />You may keep contacting me about admission</label>
      {!me.stopped && <button className="btn" onClick={() => act({ action: 'stop' }, 'We will not contact you again.')}>Stop all contact</button>}</section>
    {me.shared && <section className="stack"><h3>Shared with a university</h3><p>You let us share your name, phone, email and course with {me.shared}.</p><button className="btn" disabled={d.busy} onClick={() => act({ action: 'unshare' }, 'We have stopped sharing.')}>Stop sharing</button></section>}
    {sure ? <div className="note bad stack"><b>Delete your data?</b><span>Your inquiry will close. This cannot be undone.</span><button className="btn danger" onClick={() => d.run(async () => { await api('/p/my-data/act', { key, action: 'delete' }); setGone(true) })}>Yes, delete my data</button><button className="btn" onClick={() => setSure(false)}>Keep it</button></div> : <button className="btn danger" onClick={() => setSure(true)}>Delete my data</button>}
    <p className="small quiet">We answer every request within 90 days. Not happy? Contact our privacy officer, then the Data Protection Board.</p></Shell>
}
function Parent() {
  const [s, set] = useState<any>(), [err, setErr] = useState(''), [f, setF] = useState({ name: '', as: '', sure: false }), d = useDo()
  useEffect(() => { api('/p/parent', { key }).then(set, e => setErr(e.message)) }, [])
  if (err) return <Shell title="This link has ended"><p>{err}</p></Shell>
  if (!s) return <Shell title="Parent consent"><p className="quiet">Loading…</p></Shell>
  if (s.done) return <Shell title="Thank you"><p className="note ok">Your consent is saved. We kept only the fact that a person checked your ID, not a copy of it.</p></Shell>
  if (s.asked) return <Shell title="One step is left" sub="We have your answer."><p className="note time">Show your ID to our staff, at reception or on a video call. We contact {s.first} only after that.</p><p className="small quiet">We do not keep a copy of your ID.</p></Shell>
  return <Shell title={`May we counsel ${s.first}?`} sub="They are under 18, so we need a parent’s consent."><form className="stack lg fields" onSubmit={e => { e.preventDefault(); void d.run(async () => set(await api('/p/parent', { key, action: 'agree', ...f }))) }}><label className="f">Your name<input required maxLength={80} autoComplete="name" value={f.name} onChange={e => setF({ ...f, name: e.target.value })} /></label><label className="f">You are the student’s<select required value={f.as} onChange={e => setF({ ...f, as: e.target.value })}><option value="">Choose</option><option value="mother">Mother</option><option value="father">Father</option><option value="guardian">Guardian</option></select></label><label className="check"><input type="checkbox" required checked={f.sure} onChange={e => setF({ ...f, sure: e.target.checked })} /><span>I agree that you may counsel {s.first} about admission.</span></label><button className="btn main" disabled={d.busy}>I agree</button></form><p className="small quiet">After this, our staff must see your ID, at reception or on a video call. We do not keep a copy.</p></Shell>
}
/** Shrinks the photo and drops hidden details such as where it was taken. */
async function photo(f: File): Promise<Blob> {
  const b = await createImageBitmap(f).catch(() => { throw new Error('This file is not a photo. Take a picture of the document, or use JPG or PNG.') })
  const k = Math.min(1, 2200 / Math.max(b.width, b.height)), c = document.createElement('canvas'); c.width = Math.round(b.width * k); c.height = Math.round(b.height * k)
  const x = c.getContext('2d')!; x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height); x.drawImage(b, 0, 0, c.width, c.height)
  return new Promise((ok, no) => c.toBlob(o => (o ? ok(o) : no(new Error('This photo could not be read.'))), 'image/jpeg', 0.85))
}
function Documents() {
  const [s, set] = useState<any>(), [err, setErr] = useState(''), d = useDo(), load = () => api('/p/documents', { key }).then(set, e => setErr(e.message)); useEffect(() => { void load() }, [])
  if (err) return <Shell title="This link has ended"><p>{err}</p></Shell>
  if (!s) return <Shell title="Your documents"><p className="quiet">Loading…</p></Shell>
  const send = (id: number, f?: File) => f && d.run(async () => { const r = await fetch(`/p/documents/${id}`, { method: 'POST', headers: { 'content-type': 'image/jpeg', 'x-link-key': key, ...(s.ai ? { 'x-ai-told': '1' } : {}) }, body: await photo(f) }); if (!r.ok) throw new Error((await r.json().catch(() => null))?.message ?? 'The photo was not sent. Try again.'); await load() }, 'Your photo was sent.')
  return <Shell title={`${s.first}, send your documents`} sub="Take a clear photo of each one."><p className="note">Before you take the photo, cover your phone number, address and Aadhaar number with paper.</p>
    {!s.list.length && <p>We do not need any documents right now.</p>}{s.list.map((x: any) => <section key={x.id} className="stack"><div className="row between"><h3>{x.kind}</h3><span className={x.status === 'checked' ? 'good' : x.status === 'again' ? 'bad' : 'quiet'}>{{ asked: 'Not sent yet', again: 'Send again', received: 'Sent', checked: 'Checked' }[x.status as string]}</span></div>{x.note && <p>{x.note}</p>}
      {x.status !== 'checked' && <label className="f">{x.status === 'received' ? `Replace the photo of your ${x.kind.toLowerCase()}` : `Photo of your ${x.kind.toLowerCase()}`}<input type="file" accept="image/*" disabled={d.busy} onChange={e => { void send(x.id, e.target.files?.[0]); e.target.value = '' }} /></label>}</section>)}
    <p className="small quiet">Photos are encrypted. {s.ai ? 'Only your admissions team can view them. An AI service may check that a photo is clear.' : 'Only your admissions team can view them.'}</p></Shell>
}
function Video() {
  const [state, set] = useState('ready'), me = useRef<HTMLVideoElement>(null), them = useRef<HTMLVideoElement>(null)
  const join = async () => { set('joining'); try { const c = await connect(false, await api('/p/video/ice', { key }), m => api('/p/video', { key, message: m }), s => { them.current!.srcObject = s }, s => set(s)); me.current!.srcObject = c.media } catch (e) { set('ready'); say((e as Error).name === 'NotAllowedError' ? 'Allow the camera and microphone, then try again.' : (e as Error).message, 'bad') } }
  return <Shell title="Your counselling session" sub={{ ready: 'Nothing to install.', connected: 'Connected', ended: 'The session has ended. Thank you.', failed: 'The connection failed. Reload to try again.' }[state] ?? 'Connecting…'}>
    <video ref={them} autoPlay playsInline aria-label="Counsellor" /><video ref={me} autoPlay playsInline muted aria-label="You" style={{ width: 140 }} />{state === 'ready' && <button className="btn main" onClick={join}>Join with camera</button>}</Shell>
}
function DemoAd({ courses }: { courses: string[] }) {
  const [f, set] = useState<any>({ where: 'fb', name: '', phone: '', city: 'Pune', course: courses[0], adult: true, agree: true }), d = useDo(), on = (k: string) => (e: any) => set({ ...f, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value })
  return <form className="stack" onSubmit={e => { e.preventDefault(); void d.run(async () => { await api('/p/demo/ad', f); set({ ...f, name: '', phone: '' }) }, 'The ad form was sent.') }}><h3>Fill in an ad form (simulated)</h3><label className="f">Where the ad is<select value={f.where} onChange={on('where')}><option value="fb">Facebook</option><option value="ig">Instagram</option></select></label><label className="f">Name in the ad form<input required value={f.name} onChange={on('name')} /></label><label className="f">Phone in the ad form<input required inputMode="tel" value={f.phone} onChange={on('phone')} /></label><label className="f">Course in the ad form<select value={f.course} onChange={on('course')}>{courses.map(c => <option key={c}>{c}</option>)}</select></label>
    <label className="check"><input type="checkbox" checked={f.adult} onChange={on('adult')} />18 or older</label><label className="check"><input type="checkbox" checked={f.agree} onChange={on('agree')} />Agrees to calls and messages</label><button className="btn main" disabled={d.busy}>Send the ad form</button></form>
}
function DemoPhone({ courses }: { courses: string[] }) {
  const [f, set] = useState({ phone: '9876543210', email: 'ananya.kulkarni@example.com', channel: 'whatsapp', text: '' }), [got, setGot] = useState<any[]>([]), d = useDo()
  useEffect(() => { const g = () => api('/p/demo/received', { phone: f.phone, email: f.email }).then(setGot, () => {}); void g(); const t = setInterval(g, 1500); return () => clearInterval(t) }, [f.phone, f.email])
  const on = (k: string) => (e: any) => set({ ...f, [k]: e.target.value })
  return <Shell title="Demo phone" sub="Plays the student’s handset. WhatsApp, SMS and calls are simulated. Email goes through a real local mail server.">
    <label className="f">Student’s number<input value={f.phone} onChange={on('phone')} inputMode="tel" /></label><label className="f">Student’s email<input value={f.email} onChange={on('email')} /></label>
    <section className="stack"><h3>Received on this phone</h3>{!got.length && <p className="quiet">Nothing yet.</p>}<div className="bubbles">{got.slice(-8).map((m, i) => <p key={i}><span className="small quiet">{m.channel === 'whatsapp' ? 'WhatsApp' : m.channel}, {time(m.at)}</span><br />{m.text.split(/(https:\S+)/).map((x: string, j: number) => x.startsWith(location.origin) ? <a key={j} href={x} target="_blank" rel="noreferrer">{x.includes('/my-data#') ? 'Open my data' : 'Open private link'}</a> : x)}</p>)}</div></section>
    <form className="stack" onSubmit={e => { e.preventDefault(); void d.run(async () => { await api('/p/demo/send', f); set({ ...f, text: '' }) }, 'Sent from the demo phone.') }}><label className="f">Send by<select value={f.channel} onChange={on('channel')}><option value="whatsapp">WhatsApp</option><option value="sms">SMS</option><option value="email">Email</option><option value="call">Missed call</option></select></label>
      {f.channel !== 'call' && <label className="f">Message<textarea required rows={3} value={f.text} onChange={on('text')} /></label>}<button className="btn main" disabled={d.busy}>{f.channel === 'call' ? 'Ring once and hang up' : 'Send'}</button></form><DemoAd courses={courses} /></Shell>
}
function App() {
  const s = useApi<Start>('/p/start', false)
  if (!s.data) return <Shell title={s.error ? 'We cannot load this page' : 'One moment'}>{s.error && <p>{s.error.message}</p>}</Shell>
  brand.name = s.data.uni ? '' : s.data.college; if (path === '/my-data') return <MyData />; if (path === '/parent') return <Parent />; if (path === '/video') return <Video />; if (path === '/documents') return <Documents />
  const Page = { '/my': My, '/apply': Apply, '/pay': Pay, '/book': Book, '/agent': Agent }[path]; if (Page) return <Page />
  const agent = new URLSearchParams(location.search).has('ref') // an agent's link opens the form
  if (path === '/universities' || path === '/compare' || (path === '/' && s.data.uni && !agent)) return <Universities start={s.data} />
  if (path === '/chat') return <Chat start={s.data} />; if (path === '/demo-phone' && s.data.demo) return <DemoPhone courses={s.data.courses} />
  return <Inquiry start={s.data} walkin={path === '/walk-in'} />
}
createRoot(document.getElementById('root')!).render(<App />)
