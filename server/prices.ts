/** Rupees before GST. They start from docs/COST.md, and the manager sets them to match the real bills. */
export const PRICES = {
  first: { name: 'WhatsApp, office writes first', unit: 'message', start: 0.115 }, reply: { name: 'WhatsApp, reply within 24 hours', unit: 'message', start: 0.115 },
  call: { name: 'Calls through Exotel', unit: 'minute', start: 0.63 }, sms: { name: 'SMS', unit: 'message', start: 0.18 }, email: { name: 'Email', unit: 'message', start: 0.01 },
  number: { name: 'Office phone number', unit: 'month', start: 200 }, server: { name: 'Server and storage', unit: 'month', start: 2755 }, dollar: { name: 'One US dollar, for AI', unit: 'dollar', start: 95 },
} as const
export type Key = keyof typeof PRICES
export const KEYS = Object.keys(PRICES) as Key[]
/** Adds up the bill. A price of 0.115 for 1,000 messages is 115 rupees, rounded only at the end. */
export function bill(used: Partial<Record<Key, number>>, price: Record<Key, number>, dollars: number) {
  const list = KEYS.filter(k => k !== 'dollar').map(k => { const n = PRICES[k].unit === 'month' ? 1 : used[k] ?? 0; return { key: k as string, name: PRICES[k].name as string, unit: PRICES[k].unit as string, price: price[k], used: n, cost: Math.round(n * price[k] * 100) / 100 } })
  list.push({ key: 'ai', name: 'AI tools', unit: 'US dollars', price: price.dollar, used: Math.round(dollars * 100) / 100, cost: Math.round(dollars * price.dollar * 100) / 100 })
  return { list, total: Math.round(list.reduce((n, x) => n + x.cost, 0) * 100) / 100 }
}
