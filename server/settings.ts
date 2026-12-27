// What the manager can change about the college. Every value has a safe start, so nothing must be filled in first.
import { all, sys, type Q } from './db.ts'
export const START = { college: 'TAWG Edu', intake: 'July 2027', upi: '', payee: '', handcall: 'off', fees: 'university' }
/** A visitor may ask for help before choosing a course. */
export const UNSURE = 'Not sure yet'
/** True while students apply to and pay a university themselves, as with TAWG Edu. False for one college that takes its own fees. */
export const mode = { uni: true }
export type Settings = typeof START
export async function settings(q: Q = sys): Promise<Settings> {
  const s = { ...START, ...Object.fromEntries((await all(q, 'select key,value from settings')).filter(x => x.key in START).map(x => [x.key, x.value])) }
  mode.uni = s.fees !== 'own'; return s
}
