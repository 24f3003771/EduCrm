// One-to-one browser video. The server only passes set-up messages; pictures and sound go directly between the two sides.
import { sha, token } from './vault.ts'
export { iceServers } from './ice.ts'
type Room = { key: string; lead: number; user: number; until: number; staff: unknown[]; student: unknown[]; joined: boolean }
const rooms = new Map<string, Room>()
export function openRoom(lead: number, user: number) {
  for (const [k, r] of rooms) if (r.until < Date.now()) rooms.delete(k)
  const key = token()
  rooms.set(sha(key), { key, lead, user, until: Date.now() + 2 * 3600e3, staff: [], student: [], joined: false })
  return { id: sha(key), key }
}
export const roomById = (id: string) => { const r = rooms.get(id); return r && r.until > Date.now() ? r : null }
export const roomByKey = (key: string) => roomById(sha(key))
/** Lets the student join from their own page, so no message has to be sent. */
export const roomFor = (lead: number) => [...rooms.values()].reverse().find(r => r.lead === lead && r.until > Date.now())?.key ?? null
export const closeRoom = (id: string) => rooms.delete(id)
export const push = (box: unknown[], m: unknown) => { if (box.length < 200) box.push(m) }
export const drain = (box: unknown[]) => box.splice(0)
