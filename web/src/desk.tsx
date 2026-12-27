// Team lead tools and the password form.
import { useState } from 'react'
import { api, Ask, useApi, useDo, Wait } from './ui.tsx'
const label = (d: string) => new Date(d + 'T06:30:00Z').toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata', weekday: 'short', day: 'numeric', month: 'short' })

export function Shifts() {
  const s = useApi('/api/leave'), d = useDo(), days: string[] = s.data?.days ?? [], staff: any[] = s.data?.staff ?? [], thin = days.find(x => new Date(x).getUTCDay() !== 0 && staff.filter(u => !u.off.includes(x)).length < Math.min(2, staff.length))
  return <div className="wrap stack lg"><div><h1>Days off</h1><p className="quiet">People on leave get no new leads that day. Press a day to change it.</p></div><Wait of={s}><div className="panel scroll"><table><thead><tr><th>Counsellor</th>{days.map(x => <th key={x}>{label(x)}</th>)}</tr></thead><tbody>{staff.map(u => <tr key={u.id}><td><b>{u.name}</b></td>{days.map(x => { const off = u.off.includes(x); return <td key={x}><button className="link" aria-pressed={off} aria-label={`${u.name}, ${label(x)}, ${off ? 'on leave' : 'in'}`} disabled={d.busy} onClick={() => d.run(() => api('/api/leave', { user: u.id, day: x, off: !off }))}>{off ? <b className="warn">Leave</b> : 'In'}</button></td> })}</tr>)}</tbody></table></div>{thin && <p className="note time">Fewer than two people are in on {label(thin)}.</p>}</Wait></div>
}

const COLUMNS = 'name,phone,email,course,city,source,inquiry_date,consent_proof,under_18'
export function Upload() {
  const [text, setText] = useState(''), [name, setName] = useState(''), [r, set] = useState<any>(null), [added, setAdded] = useState(0), d = useDo()
  const pick = (f?: File) => f && d.run(async () => { setAdded(0); set(null); if (/\.xlsx?$/i.test(f.name)) throw new Error('In Excel, choose Save As, then CSV, and upload that file.'); if (f.size > 1.4e6) throw new Error('This file is too large. Upload up to 1,000 rows at a time.'); const t = await f.text(); set(await api('/api/leads/upload', { text: t })); setText(t); setName(f.name) })
  return <div className="wrap stack lg" style={{ maxWidth: 760 }}><div><h1>Upload leads</h1><p className="quiet">Each row is checked before anything is added. Nobody is messaged automatically.</p></div>
    <section className="panel"><div className="pad stack"><label className="f">CSV file, up to 1,000 rows<input type="file" accept=".csv,text/csv" disabled={d.busy} onChange={e => { void pick(e.target.files?.[0]); e.target.value = '' }} /></label><p>First row: <span className="mono" style={{ overflowWrap: 'anywhere' }}>{COLUMNS}</span></p><p className="quiet">Dates as 2026-12-24 or 24/12/2026. The seven-day contact window starts on the inquiry date. Under 18 is yes or no.</p></div></section>
    {added > 0 && <p className="note ok"><b>{added} {added === 1 ? 'lead' : 'leads'} added</b> and shared across the team.</p>}
    {r && <section className="stack"><h3>{name}: {r.ready} ready, {r.problems.length + r.more} with a problem</h3>{!!r.problems.length && <div className="panel scroll"><table><thead><tr><th>Row</th><th>Problem</th></tr></thead><tbody>{r.problems.map((p: any) => <tr key={p.line}><td>{p.line}</td><td>{p.why}</td></tr>)}</tbody></table></div>}{r.more > 0 && <p className="quiet">And {r.more} more.</p>}
      <div><button className="btn main" disabled={!r.ready || d.busy} onClick={() => d.run(async () => { setAdded((await api('/api/leads/upload', { text, save: true })).added); set(null); setText('') })}>Add {r.ready} {r.ready === 1 ? 'lead' : 'leads'}</button></div></section>}</div>
}

export function Password({ open, must, onDone }: { open: boolean; must?: boolean; onDone: () => void }) {
  const [now, setNow] = useState(''), [next, setNext] = useState(''), d = useDo()
  const form = <form className="stack lg" onSubmit={e => { e.preventDefault(); void d.run(() => api('/api/password', { now, next }), 'Your password is changed.').then(ok => { if (ok) { setNow(''); setNext(''); onDone() } }) }}><label className="f">{must ? 'Temporary password' : 'Current password'}<input type="password" required autoComplete="current-password" value={now} onChange={e => setNow(e.target.value)} /></label><label className="f">New password<input type="password" required minLength={12} autoComplete="new-password" value={next} onChange={e => setNext(e.target.value)} /></label><p className="quiet">At least 12 characters. Four random words work well.</p><button className="btn main" disabled={d.busy}>Save new password</button></form>
  return must ? <main className="wrap stack lg" style={{ maxWidth: 420, margin: '48px auto' }}><div><h1>Choose your own password</h1><p className="quiet">The one you were given only gets you this far.</p></div>{form}</main> : <Ask open={open} title="Change password" onClose={onDone}>{form}</Ask>
}
