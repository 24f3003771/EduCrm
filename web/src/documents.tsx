import { useEffect, useRef, useState } from 'react'
import { PhotoCheck } from './ai.tsx'
import { api, Ask, useApi, useDo, when } from './ui.tsx'
const WORDS: Record<string, string> = { asked: 'Not received', again: 'Asked for a clearer copy', received: 'To check', checked: 'Checked' }

/** Draws the photo with the viewer's name across it. There is no download button, and a screen photo names its source. */
function View({ id, me }: { id: number; me: any }) {
  const c = useRef<HTMLCanvasElement>(null), [err, setErr] = useState('')
  useEffect(() => { const i = new Image(); i.onload = () => { const e = c.current; if (!e) return; e.width = i.naturalWidth; e.height = i.naturalHeight; const x = e.getContext('2d')!; x.drawImage(i, 0, 0)
    const size = Math.max(14, e.width / 32), t = `${me.name}, ${me.device}, ${when(new Date())}`; x.font = `600 ${size}px sans-serif`; x.fillStyle = 'rgb(179 38 30 / .3)'; x.rotate(-0.3); for (let y = 0; y < e.height * 1.5; y += size * 6) for (let z = -e.height; z < e.width; z += size * 26) x.fillText(t, z, y) }
    i.onerror = () => setErr('This photo could not be opened.'); i.src = `/api/documents/${id}/image` }, [id])
  return err ? <p className="note bad">{err}</p> : <canvas ref={c} role="img" aria-label="Document photo" onContextMenu={e => e.preventDefault()} style={{ width: '100%', maxHeight: '60vh', objectFit: 'contain', background: 'var(--page)' }} />
}
export function Documents({ lead, can, me }: { lead: number; can: boolean; me: any }) {
  const s = useApi(`/api/leads/${lead}/documents`), d = useDo(), [ask, setAsk] = useState(false), [want, setWant] = useState<string[]>([]), [at, setAt] = useState<any>(null), [note, setNote] = useState(''), list: any[] = s.data?.list ?? []
  const act = (b: any, done: string) => d.run(() => api(`/api/documents/${at.id}`, b), done).then(ok => { if (ok) { setAt(null); setNote('') } })
  return <section className="stack"><h3>Documents{list.length ? `, ${list.length}` : ''}</h3>{list.map(x => <div key={x.id} className="row between"><span><b>{x.kind}</b><br /><span className={x.status === 'received' ? 'warn' : 'quiet'}>{WORDS[x.status]}</span></span>{(x.status === 'received' || x.status === 'checked') && <button className="btn" aria-label={`View ${x.kind}`} onClick={() => setAt(x)}>View</button>}</div>)}
    {can && <button className="btn" onClick={() => { setWant([]); setAsk(true) }}>Ask for documents</button>}
    <Ask open={ask} title="Ask for documents" onClose={() => setAsk(false)}><p>The student gets a private link and sends a photo of each one.</p><div className="stack">{s.data?.kinds.filter((k: string) => !list.some(x => x.kind === k && ['received', 'checked'].includes(x.status))).map((k: string) => <label key={k} className="check"><input type="checkbox" checked={want.includes(k)} onChange={e => setWant(e.target.checked ? [...want, k] : want.filter(x => x !== k))} />{k}</label>)}</div><button className="btn main" disabled={!want.length || d.busy} onClick={() => d.run(() => api(`/api/leads/${lead}/documents`, { kinds: want }), 'Private link sent.').then(ok => ok && setAsk(false))}>Send the link</button></Ask>
    <Ask open={!!at} title={at?.kind ?? ''} onClose={() => setAt(null)}>{at && <><p className="quiet">Sent {when(at.uploaded_at)}. This view is logged.</p><View id={at.id} me={me} />{me.ai.documents && <PhotoCheck key={at.id} id={at.id} />}{at.status === 'received' && <><button className="btn main" disabled={d.busy} onClick={() => act({ action: 'check' }, 'Marked as checked.')}>Mark as checked</button><label className="f">What is wrong with it?<input maxLength={200} value={note} onChange={e => setNote(e.target.value)} /></label><button className="btn" disabled={d.busy || !note.trim()} onClick={() => act({ action: 'again', note }, 'Asked for a clearer copy.')}>Ask for a clearer copy</button></>}</>}</Ask></section>
}
