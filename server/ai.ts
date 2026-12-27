// The one door to the AI service. It decides what may be asked, hides who it is about, counts the cost and checks the answer.
// Nothing here sends a message or changes a student. A person always does that.
import Anthropic from '@anthropic-ai/sdk'
import { betaZodOutputFormat } from '@anthropic-ai/sdk/helpers/beta/zod'
import { z } from 'zod'
import { all, one, sys } from './db.ts'
import { env } from './config.ts'
import { mode } from './settings.ts'
import { base } from './aijobs.ts'
import { complete, MODELS, NvidiaError, type Part } from './nvidia.ts'
export * from './aitext.ts'

/** A free NVIDIA trial key is used only when there is no Claude key. Its terms forbid personal data, so only sample students go to it. */
export const trial = !env.AI_API_KEY && !!env.NVIDIA_API_KEY, on = !!env.AI_API_KEY || trial
export const MODEL = trial ? env.NVIDIA_MODEL || MODELS.nemotron : env.AI_MODEL || 'claude-opus-5-6', DAILY = Math.max(1, Number(env.AI_DAILY_LIMIT) || 300), HOURLY = 60
const client = env.AI_API_KEY ? new Anthropic({ apiKey: env.AI_API_KEY, baseURL: env.AI_API || undefined, timeout: 60e3, maxRetries: 1 }) : null
/** Dollars per million tokens, in and out. Checked 27 December 2026. */
const PRICE: Record<string, [number, number]> = { 'claude-opus-5-6': [4, 20], 'claude-opus-5-5': [4, 20], 'claude-opus-4-8': [5, 25], 'claude-sonnet-5-6': [2, 10], 'claude-sonnet-5': [2, 10], 'claude-haiku-5-5': [0.1, 0.5] }

export const FEATURES = {
  chat: ['Chat assistant', 'Answers students from the course sheet and hands everything else to a person', true],
  brief: ['Student brief', 'Sums up the conversation, with a quote for every point', true],
  reply: ['Write a reply', 'Drafts a message for the counsellor to check and send', true],
  translate: ['Translate', 'Shows a message in another language', true],
  documents: ['Check a document photo', 'Checks that the photo is clear and the right document. Sends the photo itself to the AI service', false],
} as const
export type Feature = keyof typeof FEATURES
const fail = (m: string, statusCode: number) => Object.assign(new Error(m), { statusCode })
export async function features(): Promise<Record<Feature, boolean>> {
  const saved = new Map((await all(sys, 'select feature, enabled from ai_settings')).map(x => [x.feature, x.enabled]))
  return Object.fromEntries(Object.entries(FEATURES).map(([k, v]) => [k, on && !(trial && k === 'chat') && (saved.get(k) ?? v[2])])) as Record<Feature, boolean>
}
/** With a trial key: only an invented student, with no real record merged into it. */
export const allowed = async (lead: { id?: number; ref?: string }): Promise<boolean> => !trial || !!(await one(sys, 'select l.is_sample and not exists (select 1 from leads m where m.merged_into=l.id and not m.is_sample) as ok from leads l where l.id=$1 or l.ref=$2', [lead.id ?? null, lead.ref ?? null]))?.ok
export const usage = () => all(sys, `select feature, count(*) filter (where at > now()-interval '1 day')::int as day, count(*)::int as month, count(*) filter (where not ok)::int as failed, coalesce(sum(cost),0)::float as cost, coalesce(round(avg(ms) filter (where ok)),0)::int as ms from ai_use where at > now()-interval '30 days' group by feature`)

export let health = on ? 'Not checked yet' : 'No key is set'
export async function check() {
  if (trial) { try { await complete({ key: env.NVIDIA_API_KEY!, api: env.NVIDIA_API, model: MODEL, system: 'This is a connection test.', content: 'Set ok to true.', shape: z.object({ ok: z.boolean() }), max: 2000 }); health = 'Connected' } catch (e) { health = why(e) } return health }
  if (!client) return health
  try { await client.models.retrieve(MODEL); health = 'Connected' } catch (e) { health = why(e) }
  return health
}
function why(e: unknown) {
  if (e instanceof NvidiaError) return e.message
  if (e instanceof Anthropic.AuthenticationError) return 'The AI key was not accepted. Ask the office admin to check it.'
  if (e instanceof Anthropic.PermissionDeniedError || e instanceof Anthropic.NotFoundError) return 'This AI account cannot use the chosen model.'
  if (e instanceof Anthropic.RateLimitError) return 'The AI service is busy. Try again in a minute.'
  if (e instanceof Anthropic.BadRequestError) return /credit/i.test(e.message) ? 'The AI account has no credit left.' : 'The AI service did not accept this request.'
  if (e instanceof Anthropic.APIConnectionError) return 'The AI service could not be reached. Try again.'
  if (e instanceof Anthropic.APIError) return 'The AI service has a problem. Try again in a minute.'
  return 'The AI answer was not usable. Try again.'
}

export const data = (o: unknown) => `<data>\n${(typeof o === 'string' ? o : JSON.stringify(o, null, 1)).replaceAll('</data>', '')}\n</data>`

/** One at a time, so requests sent together cannot slip past the limit. */
let line: Promise<unknown> = Promise.resolve()
const inTurn = <T>(f: () => Promise<T>): Promise<T> => { const mine = line.then(f); line = mine.catch(() => {}); return mine }

type Ask<T extends z.ZodType> = { feature: Feature; user?: number; ref?: string; job: string; content: string | Anthropic.Beta.BetaContentBlockParam[]; shape: T; effort?: 'low' | 'medium' }
export async function ask<T extends z.ZodType>({ feature, user, ref, job, content, shape, effort = 'low' }: Ask<T>): Promise<z.infer<T>> {
  if (!on) throw fail('AI is not switched on yet. The office admin can add a key.', 503)
  if (!(await features())[feature]) throw fail('This AI tool is switched off in Office settings.', 409)
  if (!await allowed({ ref })) throw fail('The free AI key works only with sample students. Real student details are never sent to it.', 409)
  const id = await inTurn(async () => {
  const n = await one(sys, `select count(*)::int as all, count(*) filter (where feature='chat')::int as chat, count(*) filter (where user_id=$1 and at > now()-interval '1 hour')::int as mine from ai_use where at > now()-interval '1 day'`, [user ?? null])
  // Visitors can use at most half, so they can never use up the office's share.
  if (n.all >= DAILY || (feature === 'chat' && n.chat >= DAILY / 2)) throw fail('Today’s AI limit is reached. It opens again within a day.', 429)
  if (user && n.mine >= HOURLY) throw fail('You have used AI many times this hour. Try again later.', 429)
  return (await one(sys, 'insert into ai_use (feature,user_id,lead_ref,model) values ($1,$2,$3,$4) returning id', [feature, user ?? null, ref ?? null, MODEL])).id as number
  }), start = Date.now()
  let use: Anthropic.Beta.BetaUsage | undefined, model = MODEL, ok = false, free: { in: number; out: number } | undefined
  try {
    if (trial) {
      const parts = typeof content === 'string' ? content : content.map((c): Part => c.type === 'image' && c.source.type === 'base64' ? { type: 'image', mime: c.source.media_type, data: c.source.data } : { type: 'text', text: c.type === 'text' ? c.text : '' })
      const r = await complete({ key: env.NVIDIA_API_KEY!, api: env.NVIDIA_API, model: MODEL, system: `${base(mode.uni)}\n\n${job}`, content: parts, shape })
      free = r; if (!r.value) throw fail('The AI answer was not usable. Try again.', 502)
      ok = true; health = 'Connected'; return r.value
    }
    const r = await client!.beta.messages.parse({
      model: MODEL, max_tokens: 8000, system: `${base(mode.uni)}\n\n${job}`, messages: [{ role: 'user', content }],
      output_config: { effort, format: betaZodOutputFormat(shape) }, betas: ['server-side-fallback-2026-07-01'], ...(/haiku/.test(MODEL) ? {} : { fallbacks: 'default' as const }),
    })
    use = r.usage; model = r.model
    if (r.stop_reason !== 'end_turn' || !r.parsed_output) throw fail(r.stop_reason === 'refusal' ? 'The AI service declined to answer this.' : 'The AI answer was not usable. Try again.', 502)
    ok = true; health = 'Connected'
    return r.parsed_output as z.infer<T>
  } catch (e) {
    if ((e as any).statusCode) throw e
    console.error('AI:', e instanceof Anthropic.APIError || e instanceof NvidiaError ? `${e.status || 'no connection'} ${e.name}` : (e as Error).name) // never the words themselves
    const w = why(e); if (e instanceof Anthropic.APIError || e instanceof NvidiaError) health = w
    throw fail(w, 502)
  } finally {
    const p = PRICE[model] ?? PRICE[MODEL], read = use?.cache_read_input_tokens ?? 0, wrote = use?.cache_creation_input_tokens ?? 0
    await sys.query('update ai_use set ok=$2, ms=$3, model=$4, tokens_in=$5, tokens_out=$6, cost=$7 where id=$1', [id, ok, Date.now() - start, model, (use?.input_tokens ?? free?.in ?? 0) + read + wrote, use?.output_tokens ?? free?.out ?? 0,
      p && use ? ((use.input_tokens + read * 0.1 + wrote * 1.25) * p[0] + use.output_tokens * p[1]) / 1e6 : null]).catch(() => {})
  }
}
