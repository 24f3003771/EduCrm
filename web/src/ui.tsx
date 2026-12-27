import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
export class ApiError extends Error { status: number; code: string; ref?: string; at?: string; constructor(s: number, b: any) { super(b?.message ?? 'No connection. Your words are still here. Try again.'); this.status = s; this.code = b?.code ?? 'offline'; this.ref = b?.ref; this.at = b?.at } }
export const events = new EventTarget()
export async function api<T = any>(path: string, body?: unknown, background = false): Promise<T> {
  let r: Response
  try { r = await fetch(path, { method: body === undefined ? 'GET' : 'POST', headers: { 'x-educrm': '1', ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...(background ? { 'x-background': '1' } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) }) } catch { throw new ApiError(0, null) }
  const b = await r.json().catch(() => null)
  if (r.ok) return b
  const e = new ApiError(r.status, b)
  if (e.code === 'signin' || e.code === 'device' || e.code === 'network' || (e.code === 'paused' && path !== '/api/login')) events.dispatchEvent(new CustomEvent('gate', { detail: e }))
  throw e
}
/** Loads data, reloads quietly when the server says something changed, and keeps the old data on screen meanwhile. */
export function useApi<T = any>(path: string | null, live = true) {
  const [s, set] = useState<{ data?: T; error?: ApiError; path?: string | null }>({}), cur = useRef(path); cur.current = path
  const load = useCallback((bg = false) => { if (!path) return Promise.resolve(); return api<T>(path, undefined, bg).then(data => { if (cur.current === path) set({ data, path }) }, error => { if (cur.current === path) set(o => ({ data: o.path === path && error.status !== 404 ? o.data : undefined, error, path })) }) }, [path])
  useEffect(() => { void load(); if (!live) return; let t: any; const f = () => { clearTimeout(t); t = setTimeout(() => load(true), 150) }; events.addEventListener('changed', f); return () => { clearTimeout(t); events.removeEventListener('changed', f) } }, [load, live])
  const fresh = s.path === path
  return { data: fresh ? s.data : undefined, error: fresh ? s.error : undefined, reload: () => load() }
}
/** The key from a private link, and the frame around every student page. */
export const key = location.hash.slice(1)
export const brand = { name: 'EduCRM' }
/** The TAWG logo beside the name of the system. */
export const Brand = () => <span className="brand"><img src="/tawg-logo.svg" alt="TAWG" width="90" height="30" />{brand.name && <span>{brand.name}</span>}</span>
/** A university’s logo, or its initials until the logo file is added. */
export const Logo = ({ p }: { p: { slug: string; name: string; logo: boolean } }) => <div className="logo">{p.logo ? <img src={`/uni/${p.slug}.png`} alt="" loading="lazy" /> : <span aria-hidden>{p.name.match(/\(([A-Z]{3,6})\)/)?.[1] ?? p.name.match(/^[A-Z]{4,}/)?.[0] ?? p.name.replace(/\(.*?\)|,.*/g, '').split(/[\s.]+/).filter(w => /^[A-Z]/.test(w)).map(w => w[0]).join('').slice(0, 4)}</span>}</div>
export const Shell = ({ title, sub, side, tools, children }: { title: string; sub?: string; side?: string[]; tools?: ReactNode; children: ReactNode }) => <main className="phone"><header className="band"><div className="row between nowrap"><Brand />{tools}</div><h1>{title}</h1>{sub && <p>{sub}</p>}{side && <ul className="points">{side.map(x => <li key={x}>{x}</li>)}</ul>}</header><div className="body stack lg">{children}</div><Toast /></main>
export const say = (text: string, kind: 'ok' | 'bad' = 'ok') => events.dispatchEvent(new CustomEvent('toast', { detail: { text, kind } }))
export function Toast() {
  const [t, set] = useState<{ text: string; kind: string } | null>(null)
  useEffect(() => { let x: any; const f = (e: any) => { set(e.detail); clearTimeout(x); x = setTimeout(() => set(null), 5000) }; events.addEventListener('toast', f); return () => events.removeEventListener('toast', f) }, [])
  return <div role="status">{t && <div className={`toast note ${t.kind}`}><b>{t.kind === 'ok' ? 'Done.' : 'Problem.'}</b> {t.text}</div>}</div>
}
/** Runs an action once at a time and says what happened. */
export function useDo() {
  const [busy, set] = useState(false)
  return { busy, run: async (fn: () => Promise<unknown>, done?: string) => { if (busy) return false; set(true); try { await fn(); if (done) say(done); events.dispatchEvent(new Event('changed')); return true } catch (e) { say((e as Error).message, 'bad'); return false } finally { set(false) } } }
}
export function Wait({ of, empty, children }: { of: { data?: any; error?: ApiError; reload: () => void }; empty?: ReactNode; children: ReactNode }) {
  if (of.error && !of.data) return <div className="note bad stack" role="alert"><span>{of.error.message}</span>{of.error.status !== 404 && <div><button className="btn" onClick={of.reload}>Try again</button></div>}</div>
  if (!of.data) return <p className="quiet" role="status">Loading…</p>
  if (empty && Array.isArray(of.data) && !of.data.length) return <div className="quiet">{empty}</div>
  return <>{children}</>
}
const IN = 'en-IN', TZ = { timeZone: 'Asia/Kolkata' } as const
export const time = (d: string | Date) => new Date(d).toLocaleTimeString(IN, { ...TZ, hour: 'numeric', minute: '2-digit' })
export const day = (d: string | Date) => new Date(d).toLocaleDateString(IN, { ...TZ, weekday: 'short', day: 'numeric', month: 'short' })
export const when = (d: string | Date) => `${day(d) === day(new Date()) ? 'Today' : day(d)}, ${time(d)}`
export const rupees = (n: number) => '₹' + Math.round(n).toLocaleString(IN)
export const localInput = (d: string) => new Date(+new Date(d) + 5.5 * 3600e3).toISOString().slice(0, 16)
export const fromLocal = (v: string) => (v ? new Date(v + ':00+05:30').toISOString() : null)
export function Clock({ c }: { c: { days: number; words: string } }) { return <div className="clock">{c.words !== 'Consent given' && <span aria-hidden>{Array.from({ length: 7 }, (_, i) => <i key={i} className={i < c.days ? 'on' : ''} />)}</span>}<span>{c.words}</span></div> }
export function Ask({ open, title, children, onClose, wide }: { wide?: boolean; open: boolean; title: string; children: ReactNode; onClose: () => void }) {
  const r = useRef<HTMLDialogElement>(null)
  useEffect(() => { const d = r.current!; if (open && !d.open) d.showModal(); if (!open && d.open) d.close() }, [open])
  return <dialog ref={r} className={wide ? 'wide' : undefined} onClose={onClose} aria-label={title}>{open && <div className="stack lg"><div className="row between nowrap" style={{ alignItems: 'start' }}><h2>{title}</h2><button type="button" className="link" onClick={() => r.current?.close()}>Close</button></div>{children}</div>}</dialog>
}
