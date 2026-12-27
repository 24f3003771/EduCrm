import { createHmac } from 'node:crypto'
import { env } from './config.ts'

/** Helps two browsers on different networks find each other. A TURN server is needed behind strict firewalls. */
export function iceServers(now = Date.now()) {
  const list: { urls: string | string[]; username?: string; credential?: string }[] = [{ urls: env.STUN_URL || 'stun:stun.cloudflare.com:3478' }]
  if (!env.TURN_URL) return list
  // With a shared secret, each pass works for three hours only, so nobody can keep using the relay.
  const username = env.TURN_SECRET ? `${Math.floor(now / 1000) + 3 * 3600}:educrm` : env.TURN_USER ?? ''
  return [...list, { urls: env.TURN_URL.split(','), username, credential: env.TURN_SECRET ? createHmac('sha1', env.TURN_SECRET).update(username).digest('base64') : env.TURN_PASSWORD ?? '' }]
}
