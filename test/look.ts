// Takes pictures of the student pages on a computer and a phone, for a person to look at. Run it inside a check copy.
import { chromium } from 'playwright-core'
const P = process.argv[2] ?? 'https://localhost:8444', b = await chromium.launch({ channel: 'chrome' })
for (const [n, width, height] of [['desktop', 1366, 768], ['phone', 390, 844]] as const) { const p = await (await b.newContext({ ignoreHTTPSErrors: true, viewport: { width, height } })).newPage()
  for (const path of ['', 'compare', 'chat', 'walk-in']) { await p.goto(`${P}/${path}`); await (path === 'compare' ? p.getByText('See the official page').first() : p.getByLabel('Full name')).waitFor(); await p.waitForTimeout(300); await p.screenshot({ path: `test/shots/look-${path || 'form'}-${n}.png` }); if (await p.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1)) { console.log(`${path} is wider than the ${n} screen`); process.exitCode = 1 } } }
await b.close()
