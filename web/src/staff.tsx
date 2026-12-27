import { useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { Bell, CalendarCheck, Inbox as InboxIcon, LayoutList, IndianRupee, Settings, Sun, Users, Copy, ChartNoAxesColumn, LogOut, QrCode, ListChecks, CalendarOff, FileUp, KeyRound, FileChartColumn, CalendarClock, Handshake, MessageSquareReply, Wallet, GraduationCap, ReceiptIndianRupee } from 'lucide-react'
import './theme.css'
import { Brand, api, ApiError, events, Toast, useDo, when } from './ui.tsx'
import { Followups, Inbox, Leads, MyDay, Fees, WalkIn } from './counsellor.tsx'
import { College, Reports } from './college.tsx'
import { Costs } from './costs.tsx'
import { Agents, Auto, PaymentList, Visits } from './admission.tsx'
import { Universities } from './universities.tsx'
import { Password, Shifts, Upload } from './desk.tsx'
import { Admissions, Alerts, Duplicates, Office, Team, AuditTable } from './office.tsx'

const MENU: Record<string, [string, any, any][]> = {
  counsellor: [['My day', Sun, MyDay], ['Inbox', InboxIcon, Inbox], ['My leads', LayoutList, Leads], ['Follow-ups', CalendarCheck, Followups], ['Visits', CalendarClock, Visits], ['Payments', Wallet, PaymentList], ['Walk-in form', QrCode, WalkIn], ['Fees', IndianRupee, Fees]],
  teamlead: [['Team today', Users, Team], ['Reports', FileChartColumn, Reports], ['Team students', LayoutList, Leads], ['Inbox', InboxIcon, Inbox], ['Visits', CalendarClock, Visits], ['Payments', Wallet, PaymentList], ['Duplicates', Copy, Duplicates], ['Days off', CalendarOff, Shifts], ['Upload leads', FileUp, Upload], ['Fees', IndianRupee, Fees], ['Team log', ListChecks, () => <div className="wrap stack lg"><h1>What the team did</h1><AuditTable /></div>]],
  manager: [['Admissions', ChartNoAxesColumn, Admissions], ['Reports', FileChartColumn, Reports], ['Alerts and incidents', Bell, Alerts], ['All students', LayoutList, Leads], ['Payments', Wallet, PaymentList], ['Costs', ReceiptIndianRupee, Costs], ['Agents', Handshake, Agents], ['Automatic follow-up', MessageSquareReply, Auto], ['Fees', IndianRupee, Fees], ['Settings', Settings, College]],
  admin: [['Office settings', Settings, Office]],
}
const ROLE: Record<string, string> = { counsellor: 'Counsellor', teamlead: 'Team lead', manager: 'Manager', admin: 'Office admin' }

function SignIn({ why, onIn, onRefused }: { why: string; onIn: () => void; onRefused: (e: ApiError) => void }) {
  const [hello, setHello] = useState<any>(), [email, setEmail] = useState(sessionStorage.getItem('email') ?? ''), [password, setPassword] = useState(''), [err, setErr] = useState(''), [busy, setBusy] = useState(false)
  useEffect(() => { api('/api/hello').then(setHello, e => setErr(e.message)) }, [])
  const go = async (e: any) => { e.preventDefault(); setBusy(true); setErr(''); try { await api('/api/login', { email, password }); sessionStorage.setItem('email', email); onIn() } catch (x) { const a = x as ApiError; if (a.code === 'device' || a.code === 'network') onRefused(a); else setErr(a.message) } finally { setBusy(false) } }
  return <div className="split"><div className="band"><Brand /><h1>Every student conversation, in one place, inside the office.</h1><p>Need help? Ask the office admin.</p></div>
    <div className="form"><form className="stack lg" onSubmit={go}><h1>{why ? 'This desk is locked' : 'Sign in'}</h1>
      {why && <p className="note">{why}</p>}
      {hello && (hello.device && hello.office ? <p className="note ok"><b>{hello.device}</b> is registered and on the office network.</p> : <p className="note time">{hello.device ? 'This device is not on the office network.' : 'This device is not registered.'}</p>)}
      <label className="f">Work email<input type="email" required autoComplete="username" value={email} onChange={e => setEmail(e.target.value)} /></label>
      <label className="f">Password<input type="password" required autoComplete="current-password" value={password} onChange={e => setPassword(e.target.value)} /></label>
      {err && <p className="note bad" role="alert">{err}</p>}<button className="btn main" disabled={busy}>Continue</button><p className="quiet">Forgot your password? The office admin can reset it at your desk.</p></form></div></div>
}
function RefusedPage({ e, back }: { e: ApiError; back: () => void }) {
  const paused = e.code === 'paused'
  return <div className="band refused"><Brand /><div className="mid"><div className="stack"><h1>{paused ? 'Your account is paused' : 'This device can’t open student data'}</h1><p style={{ fontSize: 16, lineHeight: '24px' }}>{e.message} No student data was loaded.</p></div>
    <div className="do stack"><b>What you can do</b><p>{paused ? 'Speak to your manager. They can see what happened and can restore your access.' : 'Sign in from your desk at the office. If this is a new office device, ask your manager to register it.'}</p>
      <dl className="kv"><dt style={{ color: 'inherit' }}>Time</dt><dd>{when(e.at ?? new Date())}</dd>{e.ref && <><dt style={{ color: 'inherit' }}>Reference</dt><dd className="mono"><b>{e.ref}</b></dd></>}</dl><div><button className="btn" style={{ color: 'var(--ink)' }} onClick={back}>Back to sign in</button></div></div></div>
    <p className="small">This attempt was logged and your manager can see it.</p></div>
}
function Watermark({ me }: { me: any }) {
  const [now, set] = useState(new Date()); useEffect(() => { const t = setInterval(() => set(new Date()), 60e3); return () => clearInterval(t) }, [])
  const text = `${me.name}, ${me.device}, ${when(now)}`.replace('Today', now.toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short' }))
  return <svg className="mark" width="100%" height="100%" aria-hidden><defs><pattern id="wm" width="360" height="170" patternUnits="userSpaceOnUse" patternTransform="rotate(-20)"><text x="0" y="60" fontSize="15">{text}</text></pattern></defs><rect width="100%" height="100%" fill="url(#wm)" /></svg>
}
function App() {
  const [me, setMe] = useState<any>(null), [state, setState] = useState<'load' | 'signin' | 'in' | 'refused'>('load'), [err, setErr] = useState<ApiError>(), [why, setWhy] = useState(''), [page, setPage] = useState(0), [lead, setLead] = useState<number | null>(null), [pass, setPass] = useState(false), d = useDo()
  const enter = () => api('/api/me').then(m => { setMe(m); setPage(0); setLead(null); setState('in') }, () => setState(s => (s === 'load' ? 'signin' : s)))
  useEffect(() => { void enter() }, [])
  useEffect(() => { const f = (e: any) => { const x = e.detail as ApiError; setMe((m: any) => { if (m) { if (x.code === 'signin') { setWhy('You were away or signed in elsewhere. Enter your password to carry on.'); setState('signin') } else { setErr(x); setState('refused') } } return null }) }; events.addEventListener('gate', f); return () => events.removeEventListener('gate', f) }, [])
  useEffect(() => { if (!me) return
    const s = new EventSource('/api/stream'); s.onmessage = e => { const m = JSON.parse(e.data); if (m.type === 'changed') return void events.dispatchEvent(new Event('changed')); s.close()
      if (m.why === 'signout') { setWhy('Your access has ended. Speak to the office admin.'); setState('signin') } else { setErr(new ApiError(403, m.why === 'paused' ? { code: 'paused', message: 'Your account is paused. Please speak to your manager.' } : { code: 'device', message: 'Access for this device was removed.' })); setState('refused') } setMe(null) }
    let last = Date.now(); const move = () => { last = Date.now() }, lock = setInterval(() => { if (Date.now() - last > me.idleMinutes * 60e3) void doLock('Locked after ten quiet minutes.') }, 5000)
    for (const t of ['pointerdown', 'keydown']) window.addEventListener(t, move)
    return () => { s.close(); clearInterval(lock); for (const t of ['pointerdown', 'keydown']) window.removeEventListener(t, move) } }, [me])
  const doLock = async (reason: string) => { await api('/api/logout', {}).catch(() => {}); setMe(null); setWhy(reason); setState('signin') }
  if (state === 'load') return <main className="wrap" />
  if (state === 'refused') return <RefusedPage e={err!} back={() => { setWhy(''); setState('signin') }} />
  if (state === 'signin' || !me) return <SignIn why={why} onIn={() => { setWhy(''); void enter() }} onRefused={e => { setErr(e); setState('refused') }} />
  if (me.mustChange) return <><Password open must onDone={() => void enter()} /><Toast /></>
  const menu = MENU[me.role]!.filter(([n]) => !me.uni || n !== 'Payments').map(x => (me.uni && x[0] === 'Fees' ? ['Universities', GraduationCap, Universities] as [string, any, any] : x)), Page = menu[page]![2], open = (id: number) => { setLead(id); if (me.role === 'counsellor') setPage(0) }
  return <div className="app"><nav className="menu" aria-label="Main"><Brand />{menu.map(([n, I], i) => <button key={n} aria-current={i === page && !(lead && me.role !== 'counsellor') ? 'page' : undefined} onClick={() => { setPage(i); setLead(null) }}><I size={18} aria-hidden />{n}</button>)}
    <div className="who"><b>{me.name}</b><div className="small">{ROLE[me.role]}, {me.device}</div><button style={{ marginTop: 8, padding: '8px 0' }} onClick={() => setPass(true)}><KeyRound size={18} aria-hidden />Change password</button><button style={{ padding: '8px 0' }} disabled={d.busy} onClick={() => doLock('You locked this desk.')}><LogOut size={18} aria-hidden />Lock</button></div></nav>
    <main className="main">{lead && me.role !== 'counsellor' ? <MyDay lead={lead} open={setLead} me={me} single back={() => setLead(null)} /> : <Page lead={lead} open={open} me={me} />}</main><Password open={pass} onDone={() => setPass(false)} /><Watermark me={me} /><Toast /></div>
}
createRoot(document.getElementById('root')!).render(<App />)
