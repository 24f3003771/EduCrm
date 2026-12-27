// Makes docs/EduCRM-guide-book.pdf from docs/GUIDE.md. Needs Chrome. Run: npm run guide
import { readFileSync, writeFileSync, unlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { createRequire } from 'node:module'
import { pathToFileURL } from 'node:url'
const root = process.cwd().replaceAll('\\', '/'), { chromium } = createRequire(root + '/package.json')('playwright-core')
const esc = s => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
const inl = s => esc(s).replace(/`([^`]+)`/g, '<code>$1</code>').replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>').replace(/&lt;(https?:[^&]+)&gt;/g, '<a href="$1">$1</a>').replace(/\[([^\]]+)\]\(([^)]+)\)/g, '<b>$1</b>')
const b64 = f => readFileSync(f).toString('base64'), lines = readFileSync(root + '/docs/GUIDE.md', 'utf8').split(/\r?\n/), out = []; let li = null, i = 0
const close = () => { if (li) { out.push(`</${li}>`); li = null } }
for (; i < lines.length; i++) { const l = lines[i]; let m
  if (l.startsWith('```')) { const c = []; while (!lines[++i].startsWith('```')) c.push(lines[i]); const o = li; out.push(`<pre>${esc(c.join('\n'))}</pre>`); li = o; continue }
  if (!l.trim()) { const n = lines.slice(i + 1).find(x => x.trim()) ?? ''; if (!/^(\d+\. |- |```)/.test(n)) close(); continue }
  if (m = l.match(/^(#+) (.*)/)) { close(); out.push(`<h${m[1].length}>${inl(m[2])}</h${m[1].length}>`); continue }
  if (m = l.match(/^!\[(.*)\]\((.*)\)/)) { close(); const f = `${root}/docs/guide/${m[2].split('/').pop()}`, phone = /74-/.test(f); out.push(`<figure class="${phone ? 'phone' : ''}"><img src="data:image/png;base64,${b64(f)}"><figcaption>${inl(m[1])}</figcaption></figure>`); continue }
  if (l.startsWith('|')) { close(); const r = []; while (lines[i]?.startsWith('|')) r.push(lines[i++]); i--; const cells = x => x.slice(1, -1).split('|').map(c => inl(c.trim())); out.push('<table><thead><tr>' + cells(r[0]).map(c => `<th>${c}</th>`).join('') + '</tr></thead><tbody>' + r.slice(2).map(x => '<tr>' + cells(x).map(c => `<td>${c}</td>`).join('') + '</tr>').join('') + '</tbody></table>'); continue }
  if (m = l.match(/^(\d+)\. (.*)/)) { if (li !== 'ol') { close(); li = 'ol'; out.push(`<ol start="${m[1]}">`) } out.push(`<li value="${m[1]}">${inl(m[2])}</li>`); continue }
  if (m = l.match(/^- (.*)/)) { if (li !== 'ul') { close(); li = 'ul'; out.push('<ul>') } out.push(`<li>${inl(m[1])}</li>`); continue }
  close(); out.push(`<p>${inl(l)}</p>`) }
close()
const heads = lines.filter(l => l.startsWith('## ')).map(l => `<li>${inl(l.slice(3).replace(/^\d+\. /, ''))}</li>`).join('')
const body = out.join('\n').replace(/<h1>.*?<\/h1>\n(<p>.*?<\/p>)/s, (_, p) => `<header><img src="data:image/svg+xml;base64,${b64(root + '/web/public/tawg-logo.svg')}"><h1>EduCRM guide book</h1>${p}<ol class="toc">${heads}</ol></header>`)
const html = `<!doctype html><meta charset="utf-8"><title>EduCRM guide book</title><style>
@page{size:A4;margin:17mm 16mm}body{font:10.5pt/1.55 "Segoe UI",sans-serif;color:#0b1b33;margin:0}header img{height:44px}h1{font-size:28pt;line-height:1.1;margin:18px 0 8px}h2{font-size:16pt;margin:26px 0 8px;break-after:avoid}h3{font-size:12pt;margin:18px 0 4px;break-after:avoid}
header{break-after:page}.toc{columns:2;margin-top:24px;padding-left:22px}.toc li{margin:0 0 8px}p{margin:6px 0}li{margin:3px 0}code{font:9.3pt Consolas,monospace;background:#eef3f9;padding:1px 4px;border-radius:3px;overflow-wrap:anywhere}pre{font:9.3pt/1.45 Consolas,monospace;background:#f2f6fb;border:1px solid #d5dfea;border-radius:6px;padding:8px 10px;white-space:pre-wrap;break-inside:avoid}
table{border-collapse:collapse;width:100%;margin:10px 0}th{text-align:left;border-bottom:1.5px solid #0b1b33;padding:5px 8px 5px 0}td{border-bottom:1px solid #d5dfea;padding:5px 8px 5px 0;vertical-align:top}tr{break-inside:avoid}a{color:#157f3d}figure{margin:12px 0;break-inside:avoid}figure img{width:100%;border:1px solid #d5dfea;border-radius:6px}figure.phone img{width:auto;height:150mm}figcaption{font-size:9pt;color:#4a5b70}</style>${body}`
const f = (process.argv[2] ?? tmpdir()) + '/guide.html'; writeFileSync(f, html)
const b = await chromium.launch({ channel: 'chrome' }), p = await b.newPage(); await p.goto(pathToFileURL(f).href)
await p.pdf({ path: root + '/docs/EduCRM-guide-book.pdf', preferCSSPageSize: true, displayHeaderFooter: true, headerTemplate: '<i></i>', footerTemplate: '<div style="font-size:8px;width:100%;text-align:center;color:#4a5b70"><span class="pageNumber"></span></div>' })
if (process.argv[2]) { await p.setViewportSize({ width: 800, height: 1100 }); await p.screenshot({ path: process.argv[2] + '/guide.png', fullPage: true }) }
await b.close(); unlinkSync(f); console.log('Made docs/EduCRM-guide-book.pdf')
