// AI screens. Everything here is a draft for a person to check.
import { useState } from 'react'
import { api, useApi, useDo, Wait } from './ui.tsx'
export const LANGUAGES = ['English', 'Hindi', 'Hinglish', 'Marathi', 'Tamil', 'Bengali', 'Urdu', 'Malayalam']

export function Brief({ lead, use }: { lead: number; use: (text: string) => void }) {
  const [b, set] = useState<any>(null), d = useDo(), go = () => d.run(async () => set(await api(`/api/leads/${lead}/ai/brief`, {})))
  return <section className="stack"><h3>AI brief</h3>{!b ? <button className="btn" disabled={d.busy} onClick={go}>{d.busy ? 'Reading the conversation…' : 'Sum up this student'}</button> : <><p>{b.summary}</p>
    {b.points.map((p: any) => <div key={p.text}><b>{p.kind}:</b> {p.text}<br /><q className="small quiet">{p.quote}</q></div>)}
    <p><b>Next:</b> {b.next}</p>{b.say && <p><b>You could say:</b> {b.say} <button className="link" onClick={() => use(b.say)}>Use as reply</button></p>}
    <p className="small quiet">Written by AI, so check it.{b.dropped > 0 && ` ${b.dropped} ${b.dropped === 1 ? 'point was' : 'points were'} left out because no quote matched.`} <button className="link" disabled={d.busy} onClick={go}>Write again</button></p></>}</section>
}
export function Writer({ lead, channel, onText }: { lead: number; channel: string; onText: (t: string) => void }) {
  const [wish, setWish] = useState(''), [language, setLanguage] = useState('English'), [warn, setWarn] = useState<string[] | null>(null), d = useDo()
  return <div className="note stack"><div className="row" style={{ alignItems: 'end' }}><label className="f grow">What should it say? You can leave this empty<input maxLength={300} value={wish} onChange={e => setWish(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') e.preventDefault() }} /></label><label className="f">Reply language<select value={language} onChange={e => setLanguage(e.target.value)}>{LANGUAGES.map(l => <option key={l}>{l}</option>)}</select></label>
    <button type="button" className="btn" disabled={d.busy} onClick={() => d.run(async () => { setWarn(null); const r = await api(`/api/leads/${lead}/ai/reply`, { wish, language, channel }); onText(r.text); setWarn(r.warnings) })}>{d.busy ? 'Writing…' : 'Write with AI'}</button></div>
    {warn && (warn.length ? <p className="warn"><b>Check before you send.</b> {warn.join(' ')}</p> : <p className="small quiet">AI draft. Read it before you send it.</p>)}</div>
}
export function Translate({ lead, event }: { lead: number; event: number }) {
  const [t, set] = useState(''), [to, setTo] = useState('English'), d = useDo(), go = (l: string) => d.run(async () => { setTo(l); set((await api(`/api/leads/${lead}/ai/translate`, { event, to: l })).text) })
  return t ? <p className="quiet"><b>{to}, by AI:</b> {t}{to === 'English' && <> <button className="link" disabled={d.busy} onClick={() => go('Hindi')}>In Hindi</button></>}</p> : <button className="link small" disabled={d.busy} onClick={() => go('English')}>{d.busy ? 'Translating…' : 'Translate'}</button>
}
export function PhotoCheck({ id }: { id: number }) {
  const [r, set] = useState<any>(null), d = useDo()
  if (!r) return <button className="btn" disabled={d.busy} onClick={() => d.run(async () => set(await api(`/api/documents/${id}/ai`, {})))}>{d.busy ? 'Looking…' : 'Check with AI'}</button>
  return <div className={`note ${r.right && r.readable && !r.uncovered ? 'ok' : 'time'}`}><b>{r.right ? 'Looks like the right document' : `Looks like: ${r.looksLike.toLowerCase()}`}{r.readable ? ', and it is readable.' : ', but part of it is hard to read.'}</b> {r.problem} {r.uncovered && 'A private number or address is showing.'}<p className="small">AI cannot tell if a document is genuine. You decide.</p></div>
}
export function AiSettings() {
  const s = useApi('/api/ai'), d = useDo(), a = s.data
  return <Wait of={s}>{a && <section className="stack lg">{!a.on ? <p className="note time"><b>AI is off, and nothing depends on it.</b> To use it, add <span className="mono">AI_API_KEY</span> to the .env file. The steps are in docs/CONNECT.md. Without it, the chat assistant answers from the course sheet.</p> : <div className="row between"><p><b>{a.health}.</b> Model <span className="mono">{a.model}</span>. {a.today} of {a.limit} requests used in the last day. {a.trial ? 'No cost.' : `About ${a.cost.toFixed(2)} in 30 days.`}</p><button className="btn" disabled={d.busy} onClick={() => d.run(async () => { const r = await api('/api/ai/check', {}); if (r.health !== 'Connected') throw new Error(r.health) }, 'AI is connected.')}>Check the connection</button></div>}
    {a.trial && <p className="note time"><b>Free NVIDIA key, for testing only.</b> It works only with sample students. Real students never go to it, and the web chat keeps using the course sheet. Do not type real details into a sample student.</p>}
    <div className="panel scroll"><table><thead><tr><th>AI tool</th><th className="n">Used, 30 days</th><th className="n">Failed</th><th className="n">Usual time</th><th className="n">Cost</th><th>State</th></tr></thead><tbody>{a.list.map((x: any) => <tr key={x.key}><td><b>{x.name}</b><div className="small quiet">{x.what}</div></td><td className="n">{x.month}</td><td className="n">{x.failed}</td><td className="n">{x.ms ? `${(x.ms / 1000).toFixed(1)} s` : ''}</td><td className="n">{x.cost ? `$${x.cost.toFixed(3)}` : ''}</td><td>{a.trial && x.key === 'chat' ? 'Not with a free key' : a.on ? <button className="btn" aria-label={`${x.enabled ? 'Switch off' : 'Switch on'} ${x.name}`} disabled={d.busy} onClick={() => d.run(() => api('/api/ai/feature', { key: x.key, enabled: !x.enabled }), `${x.name} is ${x.enabled ? 'off' : 'on'}. People see this when they next sign in.`)}>{x.enabled ? 'Switch off' : 'Switch on'}</button> : 'Off'}</td></tr>)}</tbody></table></div>
    <p className="quiet">The student’s and counsellor’s names are replaced, and phone numbers and emails are removed, before text is sent. Document photos are sent as they are. AI never sends a message by itself, except in web chat. Costs are estimates.</p></section>}</Wait>
}
