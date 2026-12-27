// NVIDIA's free trial API. Its terms allow testing only and forbid personal data, so ai.ts lets only sample students through.
import { z } from 'zod'

export const MODELS = { nemotron: 'nvidia/nemotron-3.5-super-vl-120b-a12b', lightning: 'nvidia/nemotron-3.5-lightning-30b-a3b', inkling: 'thinkingmachines/inkling-2-small', glm: 'z-ai/glm-5.3-flash' } as const
export type Part = { type: 'text'; text: string } | { type: 'image'; mime: string; data: string }
export class NvidiaError extends Error { status: number; constructor(status: number, message: string) { super(message); this.status = status } }
const words = (s: number) => s === 401 || s === 403 ? 'The NVIDIA key was not accepted. Ask the office admin to check it.' : s === 402 ? 'The free NVIDIA credits are used up.' : s === 404 || s === 410 ? 'NVIDIA does not offer the chosen model any more.' : s === 429 ? 'The AI service is busy. Try again in a minute.' : s === 0 ? 'The AI service did not answer in time. Try again.' : s === 400 || s === 422 ? 'The AI service did not accept this request.' : 'The AI service has a problem. Try again in a minute.'

/** Finds the JSON in an answer, even when the model adds its thoughts or a code fence around it. */
export function readJson(t: string): unknown {
  const s = t.replace(/^[\s\S]*<\/think>/i, ''), a = s.indexOf('{'), b = s.lastIndexOf('}')
  if (a < 0 || b < a) return undefined
  try { return JSON.parse(s.slice(a, b + 1)) } catch { return undefined }
}
/** Thinking makes a short answer slow, and each maker has its own switch for it. */
const quick = (model: string) => model.startsWith('nvidia/') ? { chat_template_kwargs: { enable_thinking: false } } : { reasoning_effort: model === MODELS.inkling ? 'none' : 'low' }
/** Models that refused the extra settings. GLM's published format does not list them, although its page says they work. */
const plain = new Set<string>()

export async function complete<T extends z.ZodType>(o: { key: string; model: string; system: string; content: string | Part[]; shape: T; max?: number; api?: string; timeout?: number }): Promise<{ value: z.infer<T> | undefined; in: number; out: number }> {
  const { $schema: _, ...schema } = z.toJSONSchema(o.shape) as any, end = AbortSignal.timeout(o.timeout ?? 30e3)
  const content = typeof o.content === 'string' ? o.content : o.content.map(p => (p.type === 'text' ? p : { type: 'image_url', image_url: { url: `data:${p.mime};base64,${p.data}` } }))
  const send = async (extras: boolean) => {
    try {
      const r = await fetch(`${o.api || 'https://integrate.api.nvidia.com/v1'}/chat/completions`, { method: 'POST', redirect: 'error', signal: end, headers: { authorization: `Bearer ${o.key}`, 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify({ model: o.model, stream: false, temperature: 0.2, max_tokens: o.max ?? 8000, messages: [{ role: 'system', content: `${o.system}\n\nAnswer with one JSON object and nothing else. It must match this JSON schema:\n${JSON.stringify(schema)}` }, { role: 'user', content }],
          ...(extras ? { ...quick(o.model), response_format: { type: 'json_schema', json_schema: { name: 'answer', schema, strict: true } } } : {}) }) })
      return { status: r.status, body: r.ok ? await r.json() as any : void (await r.body?.cancel()) }
    } catch { throw new NvidiaError(0, words(0)) }
  }
  const extras = !plain.has(o.model); let r = await send(extras)
  if (extras && (r.status === 400 || r.status === 422)) { r = await send(false); if (r.status === 200) plain.add(o.model) }
  // The free service is sometimes busy for a moment, so try once more.
  if (r.status === 429 || r.status >= 500) { await new Promise(ok => setTimeout(ok, 1500)); r = await send(!plain.has(o.model)) }
  if (r.status !== 200) throw new NvidiaError(r.status, words(r.status))
  const c = r.body?.choices?.[0], made = c?.finish_reason === 'length' ? undefined : o.shape.safeParse(readJson(String(c?.message?.content ?? '')))
  return { value: made?.success ? made.data as z.infer<T> : undefined, in: Number(r.body?.usage?.prompt_tokens) || 0, out: Number(r.body?.usage?.completion_tokens) || 0 }
}
