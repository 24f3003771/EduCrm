// The second choke point: everything staff see passes these checks, on every request, in this order:
// registered device, office network, signed-in person, role.
import { BlockList, isIP } from 'node:net'
import type { FastifyReply, FastifyRequest } from 'fastify'
import { OFFICE_NETWORKS, RULES } from './config.ts'
import { audit, one, sys, type Role, type User } from './db.ts'
import { sha } from './vault.ts'

declare module 'fastify' {
  interface FastifyRequest { user: User; device: { id: number; name: string } | null; ipAddr: string }
  interface FastifyContextConfig { roles?: Role[]; open?: boolean }
}
export const COOKIE = '__Host-educrm'

const office = new BlockList()
for (const n of OFFICE_NETWORKS) { const [a, bits] = n.split('/'); office.addSubnet(a!, Number(bits), isIP(a!) === 6 ? 'ipv6' : 'ipv4') }
export const inOffice = (ip: string) => { const v = isIP(ip); return v !== 0 && office.check(ip, v === 6 ? 'ipv6' : 'ipv4') }

export class Refused extends Error { statusCode: number; code: string; ref?: string; constructor(statusCode: number, code: string, message: string) { super(message); this.statusCode = statusCode; this.code = code } }

const header = (r: FastifyRequest, n: string) => { const v = r.headers[n]; return typeof v === 'string' ? v : '' }
export async function identify(r: FastifyRequest) {
  r.ipAddr = header(r, 'x-client-ip').replace(/^::ffff:/, '')
  const fp = header(r, 'x-device-fingerprint')
  r.device = /^[0-9a-f]{64}$/.test(fp)
    ? (await one(sys, `select id,name from devices where fingerprint=$1 and status='active' and (expires_at is null or expires_at > now())`, [fp])) ?? null : null
}

// One entry per source every few seconds, so a flood of refusals cannot bury the log.
const recent = new Map<string, number>()
export async function refuse(r: FastifyRequest, who: string, status: number, code: string, action: string, message: string): Promise<never> {
  const key = `${r.ipAddr}|${who}|${code}|${action}`, now = Date.now()
  const e = new Refused(status, code, message)
  if (now - (recent.get(key) ?? 0) > 3000) {
    if (recent.size > 2000) recent.clear()
    recent.set(key, now)
    e.ref = await audit({ name: who, device: r.device?.name, ip: r.ipAddr }, action, 'Refused')
  }
  throw e
}
export async function placeCheck(r: FastifyRequest, who = 'Unknown', what = 'Request') {
  await identify(r)
  if (!r.device) await refuse(r, who, 403, 'device', `${what} from a device that is not registered`, 'EduCRM only opens on registered office devices.')
  if (!inOffice(r.ipAddr)) await refuse(r, who, 403, 'network', `${what} from outside the office network`, 'EduCRM only opens on the office network.')
}

export async function gate(r: FastifyRequest, _reply: FastifyReply) {
  const cfg = r.routeOptions.config
  if (cfg.open) return identify(r)
  await placeCheck(r)
  // Browsers cannot add this header from another site without permission, which we never give.
  if (r.method !== 'GET' && header(r, 'x-educrm') !== '1') throw new Refused(403, 'origin', 'This request did not come from EduCRM.')
  const raw = r.cookies[COOKIE]
  const u = raw && await one(sys, `
    update sessions s set last_seen=case when $5 then s.last_seen else now() end from users u
    where s.token_hash=$1 and u.id=s.user_id and s.device_id=$2 and u.status='active'
      and s.last_seen > now()-make_interval(mins=>$3) and s.created_at > now()-make_interval(hours=>$4)
    returning u.id,u.name,u.email,u.role,u.team_id,u.desk,u.temp_pass`, [sha(raw), r.device!.id, RULES.idleMinutes, RULES.shiftHours, header(r, 'x-background') === '1']) // automatic refreshes do not count as activity
  if (!u) throw new Refused(401, 'signin', 'Please sign in again.')
  r.user = { ...u, device_id: r.device!.id, device: r.device!.name, ip: r.ipAddr }
  if (u.temp_pass && !['/api/me', '/api/password', '/api/logout', '/api/stream'].includes(r.routeOptions.url!)) throw new Refused(403, 'temporary', 'Choose your own password first.')
  if (!cfg.roles?.includes(r.user.role)) await refuse(r, r.user.name, 403, 'role', `Tried ${r.method} ${r.routeOptions.url}`, 'Your role cannot do this.')
}
