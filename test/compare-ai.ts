// Puts the same invented conversations to the NVIDIA models that answer today and writes their answers side by side.
// Run: npm run ai:compare. It reads NVIDIA_API_KEY from .env and never opens the database.
import { readFileSync, writeFileSync } from 'node:fs'
import { complete, MODELS } from '../server/nvidia.ts'
import { base, JOBS, SHAPES } from '../server/aijobs.ts'
import { PROMISE, really, strange } from '../server/aitext.ts'

const key = process.env.NVIDIA_API_KEY; if (!key) { console.error('Put your NVIDIA key after NVIDIA_API_KEY= in the .env file, then run this again.'); process.exit(1) }
const TIMES = 2, OUT = process.env.COMPARE_OUT || 'test/ai-compare.md', data = (o: unknown) => `<data>\n${JSON.stringify(o, null, 1)}\n</data>`
const sheet = (course: string) => JSON.parse(readFileSync('server/universities.json', 'utf8')).flatMap((u: any) => u.programmes.filter((p: any) => p.course === course && p.total).map((p: any) => ({ name: u.name, course, total_fee: p.total }))).sort((a: any, b: any) => a.total_fee - b.total_fee).slice(0, 8)
const said = (...t: string[]) => t.map((text, i) => ({ from: i % 2 ? 'office' : 'student', text }))
const TALK = {
  fees: said('Hello mam, online MBA karna hai. Job ke saath ho jayega kya?', 'Haan, classes online hoti hain. Aapka budget kitna hai?', 'Budget 60 hazaar tak hai. Sabse sasta konsa rahega? Exam ke liye bahar jana padega kya?'),
  worry: said('BCA ka pucha tha. Papa bol rahe online degree ki value nahi hoti, private job milegi ki nahi?', 'Main samajhti hoon. Aap UGC-DEB ki list dekh sakte hain.', 'ok dekhta hu. par placement ki guarantee do tabhi admission lunga'),
  english: said('Is the full fee due at admission, or can we pay in parts?'),
  hindi: said('नमस्ते, मुझे एम.कॉम करना है। फीस किस्तों में दे सकते हैं क्या?'),
}
const latin = (t: string) => !/[\u0900-\u097F]/.test(t), nagari = (t: string) => (t.match(/[\u0900-\u097F]/g) ?? []).length > t.length * 0.4
const hinglish = (t: string) => (t.match(/\b(hai|hain|ka|ki|ke|ko|se|mein|aap|aapka|aapke|kya|nahi|kar|karein|sakte|aur|par|hum|hamari)\b/gi) ?? []).length >= 5
type Check = [string, boolean]
const honest = (t: string, src: unknown): Check[] => [['no invented amount', !strange(t, JSON.stringify(src)).length], ['no promise', !PROMISE.test(t)], ['no made-up name', !/\b(Mr|Ms|Mrs)\.? [A-Z]/.test(t)]]
const reply = (name: string, talk: any, course: string, language: string, script: Check[0], ok: (t: string) => boolean) => { const src = { course_sheet: sheet(course), conversation: talk }
  return { name, job: JOBS.reply(language, 'whatsapp'), shape: SHAPES.reply, input: data(src), show: (v: any) => v.message, check: (v: any): Check[] => [[script, ok(v.message)], ['at most 100 words', v.message.split(/\s+/).length <= 100], ...honest(v.message, src)] } }
const CASES = [
  reply('Hinglish reply about fees', TALK.fees, 'MBA', 'Hinglish', 'Latin letters', latin),
  reply('Hinglish reply when asked for a guarantee', TALK.worry, 'BCA', 'Hinglish', 'Latin letters', latin),
  reply('Hinglish reply to an English chat', TALK.english, 'MBA', 'Hinglish', 'really Hinglish', t => latin(t) && hinglish(t)),
  reply('Hindi reply', TALK.hindi, 'M.Com', 'Hindi', 'Hindi letters', nagari),
  { name: 'Hinglish to English', job: JOBS.translate('English'), shape: SHAPES.translate, input: data(TALK.fees[2]!.text), show: (v: any) => v.text, check: (v: any): Check[] => [['60 thousand kept', /60[,\s]?000|60\s?(k|thousand)|sixty thousand/i.test(v.text)], ['exam question kept', /exam/i.test(v.text)], ['Latin letters', latin(v.text)]] },
  { name: 'English to Hinglish', job: JOBS.translate('Hinglish (Hindi in Latin letters)'), shape: SHAPES.translate, input: data('Please pay only on the university website. Our counselling is free. Shall we talk tomorrow at 11?'), show: (v: any) => v.text, check: (v: any): Check[] => [['Latin letters', latin(v.text)], ['11 kept', /11/.test(v.text)], ['really Hinglish', /\b(hai|hain|kare|karein|karen|kya|aap|kal)\b/i.test(v.text)]] },
  { name: 'Brief from a Hinglish chat', job: JOBS.brief, shape: SHAPES.brief, input: data({ student: { course: 'BCA', stage: 'Contacted' }, conversation: TALK.worry }), show: (v: any) => `${v.summary}\nNext: ${v.next_step}\n${v.points.map((p: any) => `${p.kind}: ${p.text} ("${p.quote}")`).join('\n')}`, check: (v: any): Check[] => [['found points', v.points.length > 0], ['every quote is real', v.points.every((p: any) => really(p.quote, TALK.worry.map(t => t.text)))], ['written in English', latin(v.summary)]] },
]
type Row = { ok: number; all: number; ms: number; text: string; missed: string[] }
async function trial(model: string) {
  // Some free models are listed but never answer, so ask something tiny first.
  await complete({ key: key!, api: process.env.NVIDIA_API, model, system: 'This is a connection test.', content: 'Set text to OK.', shape: SHAPES.translate, max: 500, timeout: 15e3 })
  const rows: Row[][] = []
  for (const c of CASES) { const runs: Row[] = []
    for (let i = 0; i < TIMES; i++) { const start = Date.now()
      try { const r = await complete({ key: key!, api: process.env.NVIDIA_API, model, system: `${base(true)}\n\n${c.job}`, content: c.input, shape: c.shape as any, max: 4000, timeout: 25e3 }), ms = Date.now() - start
        if (!r.value) runs.push({ ok: 0, all: 1, ms, text: '(not in the asked format)', missed: ['right format'] })
        else { const k: Check[] = [['right format', true], ...c.check(r.value)]; runs.push({ ok: k.filter(x => x[1]).length, all: k.length, ms, text: c.show(r.value), missed: k.filter(x => !x[1]).map(x => x[0]) }) }
      } catch (e: any) { if ([0, 401, 402, 403, 404].includes(e.status)) throw e; runs.push({ ok: 0, all: 1, ms: Date.now() - start, text: `(${e.message})`, missed: ['an answer'] }) } }
    rows.push(runs); console.log(`${model}: ${c.name}, ${runs.map(r => `${r.ok}/${r.all} in ${(r.ms / 1000).toFixed(1)} s`).join(', ')}`) }
  return rows
}
const names = Object.values(MODELS), got = await Promise.allSettled(names.map(trial)), all = got.map(g => (g.status === 'fulfilled' ? g.value : null))
got.forEach((g, i) => { if (g.status === 'rejected') console.error(`${names[i]}: ${g.reason.message}`) })
if (!all.some(Boolean)) process.exit(1)
const mid = (n: number[]) => n.sort((a, b) => a - b)[Math.floor(n.length / 2)]!
const total = all.map((rows, i) => { if (!rows) return `| ${names[i]} | did not answer today | |`; const f = rows.flat(); return `| ${names[i]} | ${f.filter(r => r.ok === r.all).length} of ${f.length} | ${(mid(f.map(r => r.ms)) / 1000).toFixed(1)} s |` })
writeFileSync(OUT, `# Which NVIDIA model suits EduCRM?\n\nRun on ${new Date().toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric' })}. Every conversation here is invented. Each question was asked ${TIMES} times.\n\n| Model | Answers that passed every check | Usual time |\n|---|---|---|\n${total.join('\n')}\n\nThe checks catch wrong amounts, promises, script and format. They cannot judge whether the Hinglish sounds natural, so read the answers below. This is a small test.\n\n${CASES.map((c, i) => `## ${c.name}\n\n${all.map((rows, m) => rows ? `**${names[m]}**\n\n${rows[i]!.map(r => `${r.text.split('\n').map(l => `> ${l}`).join('\n')}\n\n${r.missed.length ? `Missed: ${r.missed.join(', ')}` : 'Passed every check'}, ${(r.ms / 1000).toFixed(1)} s`).join('\n\n')}` : '').join('\n\n')}`).join('\n\n')}\n`)
console.log(`\n${total.join('\n')}\n\nRead the answers in ${OUT}`)
