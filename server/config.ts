import { readFileSync } from 'node:fs'
const read = (p: string) => readFileSync(p, 'utf8').trim()
const dir = process.env.SECRETS_DIR ?? '/run/app'
export const secret = (name: string) => read(`${dir}/${name}`)
export const env = process.env
export const DEMO = env.DEMO_MODE === 'true'
export const PUBLIC_URL = env.PUBLIC_URL ?? 'https://localhost:8444'
export const OFFICE_NETWORKS = (env.OFFICE_NETWORKS ?? '127.0.0.1/32').split(',').map(s => s.trim()).filter(Boolean)
export const DEVICES_FILE = `${dir}/devices.json`

export const RULES = {
  viewsPerHour: 60,        // student pages opened by one person
  burstViews: 15,          // or this many in one minute
  idleMinutes: 10,
  shiftHours: 10,
  replyMinutes: 5,         // then an untouched lead passes to someone else
  contactDays: 7,
  revealMinutes: 15,
  pageSize: 25,
  eraseAfterDays: 365,
}
