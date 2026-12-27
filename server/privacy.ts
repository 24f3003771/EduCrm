// The privacy page. Plain HTML from the server, so Meta and people without JavaScript can read it. It says only what EduCRM really does.
import { DEMO } from './config.ts'
import * as ai from './ai.ts'
import { settings } from './settings.ts'

const esc = (s: string) => s.replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`)
export async function privacyPage() {
  const name = esc((await settings()).college), part = (h: string, ...p: string[]) => `<h2>${h}</h2>${p.map(x => `<p>${x}</p>`).join('')}`
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Privacy policy</title>
<style>body{font:17px/1.6 system-ui,sans-serif;color:#0b1b33;max-width:42rem;margin:0 auto;padding:2rem 1.25rem 4rem}h1{line-height:1.2}h2{font-size:1.2rem;margin-top:2rem}a{color:#166534}.note{background:#fef3c7;border-radius:12px;padding:1rem}</style></head><body>
<h1>Privacy policy</h1>${DEMO ? '<p class="note"><b>This is a demonstration of EduCRM.</b> The students in it are invented. Please do not send real documents or private details.</p>' : ''}
<p>This page explains what happens to your details when you ask ${DEMO ? 'this site' : name} about admission by form, web chat, WhatsApp, phone, SMS or email.</p>
${part('What we collect', 'Your name, phone number, email address, city, the course you want and the languages you speak. Also the messages you send us, notes about calls and visits, and any application answers, documents or payment references you choose to give.')}
${part('What we use it for', 'Only to answer your admission inquiry and handle your application. We do not sell your details. We share them with a university only after you agree on your own page.')}
${part('WhatsApp', 'If you write to us on WhatsApp, Meta delivers the message to us with your number. We use it to reply about admission. Reply STOP to end messages.')}
${part('Who else handles it', `The companies that deliver messages, calls and payments for us, and the company that hosts this site. Each gets what it needs for that job.${ai.on && !ai.trial ? ' An AI service helps our team write and sum up. Your phone number and email are removed first.' : ''}`)}
${part('How we protect it', 'Phone numbers, email addresses, application answers and documents are encrypted. Staff can open student records only on registered office devices, and every opening is logged.')}
${part('Your choices', 'Use the private link in our message to you to see, correct or delete your details, or to stop all contact. You can also ask in a reply to any message from us.', 'When you delete your details, staff can no longer see them. Documents and application answers are deleted at once. The other records are deleted after one year, because the law asks us to keep some of them that long.')}
${part('Under 18', 'If you are under 18, a parent or guardian must agree before we continue.')}
<p>Last changed on 27 December 2026. <a href="/">Back to the site</a></p></body></html>`
}
