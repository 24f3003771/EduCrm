// Turns a short message into a tidy email: the college name on top, one clear button per private link, plain words below.
// It takes the same text WhatsApp gets, so nobody writes a message twice.
const LINKS: Record<string, [button: string, subject: string]> = {
  my: ['Open my page', 'Your admission page'], 'my-data': ['Open my choices', 'Your choice about staying in touch'], apply: ['Open my application', 'Your application form'], pay: ['See and pay', 'Your fees'],
  documents: ['Send my documents', 'Documents we need from you'], book: ['Choose a time', 'Choose a time to visit or talk'], parent: ['Open the consent page', 'A parent’s consent is needed'], video: ['Join the video session', 'Your video session is ready'],
}
const esc = (s: string) => s.replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`)
const FONT = `font-family:'Segoe UI',Roboto,Helvetica,Arial,sans-serif`

export function letter(text: string, college: string, site: string): { subject: string; html: string } {
  const safe = site.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), link = new RegExp(`${safe}/([a-z-]+)#([\\w-]+)`, 'g')
  const paths = [...text.matchAll(link)].map(m => m[1]!), first = paths.find(p => LINKS[p]), blocks: string[] = []; let small = ''
  const say = (s: string) => { const t = s.trim().replace(/:$/, '').trim(); if (/[\p{L}\p{N}]/u.test(t)) blocks.push(`<p style="margin:0 0 16px">${esc(/[.!?।:]$/.test(t) ? t : `${t}.`)}</p>`) }
  for (const line of text.split(/\n+/)) {
    let at = 0; const found = [...line.matchAll(link)].filter(m => LINKS[m[1]!])
    if (!found.length) { if (line.trim()) blocks.push(`<p style="margin:0 0 16px">${esc(line.trim())}</p>`); continue }
    for (const m of found) {
      const before = line.slice(at, m.index); at = m.index + m[0].length
      if (m[1] === 'my-data' && paths.length > 1) { small = `<a href="${esc(m[0])}" style="color:#15803d">${esc(before.trim().replace(/^[.\s]+|:$/g, '') || 'See, correct or delete your data')}</a>`; continue }
      say(before); blocks.push(`<table role="presentation" cellpadding="0" cellspacing="0" style="margin:4px 0 24px"><tr><td style="background:#15803d;border-radius:10px"><a href="${esc(m[0])}" style="display:inline-block;padding:14px 24px;color:#ffffff;font-weight:700;text-decoration:none">${LINKS[m[1]!]![0]}</a></td></tr></table>`)
    }
    say(line.slice(at))
  }
  return { subject: paths.includes('my') && paths.includes('my-data') ? 'We have your admission inquiry' : first ? LINKS[first]![1] : 'Your admission inquiry',
    html: `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head><body style="margin:0;background:#f3f6fa">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f3f6fa"><tr><td align="center" style="padding:24px 12px">
<table role="presentation" width="560" cellpadding="0" cellspacing="0" style="width:100%;max-width:560px;background:#ffffff;${FONT};font-size:16px;line-height:25px;color:#0b1a2e;border:1px solid #d5dee8;border-radius:10px">
<tr><td style="padding:24px 32px 20px;border-bottom:1px solid #d5dee8;color:#0b1a2e;font-size:22px;line-height:28px;font-weight:800">${esc(college)} <span style="color:#15803d">&#9632;</span></td></tr>
<tr><td style="padding:32px 32px 12px">${blocks.join('\n')}</td></tr>
<tr><td style="padding:20px 32px 28px;border-top:1px solid #d5dee8;font-size:13px;line-height:20px;color:#4a5b70">To write to us, reply to this email. To stop messages, reply STOP.${paths.length ? ' The link is private to you, so please do not forward it.' : ''}${small ? `<br>${small}` : ''}</td></tr>
</table></td></tr></table></body></html>` }
}
