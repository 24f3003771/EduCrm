# Connect real email, WhatsApp, calls, SMS, AI, fees and ad leads

**All of this is optional.** EduCRM works without it, and the README says how. Connect only what you want.

Do email first. It takes a few minutes. WhatsApp needs a Meta developer account. Calls and SMS need an Exotel or Twilio account.

All settings go in the `.env` file in the project folder. After every change to it, run:

```powershell
docker compose up -d
```

To check the result, sign in as Vikram (Desk 3 certificate) and open **Office settings > Channels**. It says "Connected", or what is wrong.

## 1. Email

1. Make a **new Gmail address** just for EduCRM. Do not use your own: every personal email that arrives would show in the counsellors' inbox.
2. In that Google account, turn on **2-Step Verification**.
3. Open <https://myaccount.google.com/apppasswords> and make an app password.
4. In `.env`, fill in `MAIL_USER` (the address) and `MAIL_PASSWORD` (the 16 letters, without spaces). Then run the command above.

EduCRM only reads the mailbox. It never deletes mail or marks it as read. Mail that was there before you connected is ignored, and so are newsletters and automatic replies.

**Try it:** fill in the form at <https://localhost:8444/inquiry> with your own details, using a different email address from the office one. You should get an email. Reply to it, and the reply appears on the student's timeline within seconds. Answer from EduCRM with **Send on Email**.

## 2. A public address

Meta must be able to reach your PC to deliver WhatsApp messages. This starts a free Cloudflare tunnel:

```powershell
docker compose --profile online up -d
```

```powershell
docker compose logs tunnel
```

Look for an address like `https://some-words.trycloudflare.com`. Put it in `.env` as `PUBLIC_URL`, so the links students receive open on their phones. Then run the first command again.

This puts the **student pages** on the internet: the form, web chat, walk-in form and private links. Staff pages and the demo phone are not on it. The address changes each time the tunnel restarts, and then you must update both `.env` and Meta. For lasting use, get a fixed address.

To take it off the internet:

```powershell
docker compose --profile online stop tunnel
```

## 3. WhatsApp

1. At <https://developers.facebook.com>, create an app and add **WhatsApp**. Meta gives you a free test number that can message up to 5 phones.
2. On the WhatsApp **API Setup** page, add your own phone as a recipient and confirm the code.
3. Fill in `.env`:

| Setting | Where to find it |
|---|---|
| `WHATSAPP_PHONE_ID` | API Setup, "Phone number ID". This is not the phone number itself |
| `WHATSAPP_TOKEN` | API Setup, "Generate access token". This one expires quickly. For lasting use, make a system user token |
| `WHATSAPP_APP_SECRET` | App settings > Basic > App secret |
| `WHATSAPP_VERIFY_TOKEN` | Make up any long random words |

4. Run `docker compose up -d`.
5. In Meta, open WhatsApp > **Configuration**. Set the callback URL to `https://your-tunnel-address/hooks/whatsapp` and the verify token to the words you made up. Save, then subscribe to **messages**.

6. Meta delivers real messages only to a **published** app. Under App settings > Basic, set the privacy policy address to `https://your-student-address/privacy`, then publish. EduCRM serves that page. Read it first and make sure it is true for you.

If Meta gives you a second number, `WHATSAPP_PHONE_ID` must be the ID of the number students write to. Messages for another number are ignored, and **Office settings > Channels** says so.

**Try it:** fill in the form with your own number. Send "Hi" from your WhatsApp to the test number. It appears on the timeline. Answer with **Send on WhatsApp**, and it arrives on your phone. The timeline then shows Sent, Delivered or Read.

### Meta's 24-hour rule

You can write freely only within 24 hours of the student's last WhatsApp message. Otherwise Meta allows only a template it has approved. Without one, EduCRM explains this to the counsellor, and private links go by email instead.

To write first, you need one approved message. On the server, `sudo educrm template` sends it to Meta, waits for the answer and switches it on. If Meta needs longer, up to 24 hours, run it again. On a PC, create it in WhatsApp Manager and put its name in `WHATSAPP_TEMPLATE`:

> Hello {{1}}, this is the admissions office about the inquiry you sent us. {{2}} You can reply to this message and a counsellor will answer you here. Reply STOP to stop messages.

The first blank is the student's first name. The second is the counsellor's message. Meta decides whether to approve it, and charges for template messages. Use it only for the student's own inquiry, not for offers: Meta approves it as a service message.

Once it is on, every new student gets the thank-you message on WhatsApp at once, and the counsellor can write first. The student's reply opens 24 hours of free writing.

## 4. Calls and SMS

Choose one phone service. **Exotel** gives an Indian office number. Twilio calls India from a foreign number. If both are filled in, Exotel makes the calls.

### Exotel

1. Make an account at <https://my.exotel.com>, finish its KYC and get an **ExoPhone**. That is the number students see. Ask Exotel these before you pay: may an ExoPhone call your students' numbers, what one call costs when both people are rung, and is recording switched on for the whole account. An account-wide setting overrides EduCRM's request not to record.
2. In the Exotel dashboard, open the API settings and copy the **account SID**, **API key** and **API token**. Note the region: `api.in.exotel.com` is Mumbai and `api.exotel.com` is Singapore.
3. Fill in `EXOTEL_SID`, `EXOTEL_KEY`, `EXOTEL_TOKEN` and `EXOTEL_NUMBER` in `.env`. For Singapore, also set `EXOTEL_REGION=singapore`. Then run `docker compose up -d`.
4. Sign in as Vikram and open **Office settings > Channels**. Click to call must say **Connected**. Then open **People** and set the **Call phone** of each counsellor.

**On the free trial**, calls reach only numbers you verified under **Settings > Whitelist Numbers**, at most 10. Verify both the counsellor's phone and the student's. Exotel gives one test number, so use that as `EXOTEL_NUMBER`. One page of theirs says the trial lasts 7 days and another says 15. Calling real students needs KYC and a paid plan.

**Try it:** press **Call** on a new inquiry made with your own number. The counsellor's phone rings first, then the student's. EduCRM asks Exotel not to record. The length arrives up to two minutes after the call. A counsellor who does not want to wait types it.

**Missed calls** to the ExoPhone reach the CRM by themselves, about 20 seconds to 3 minutes after the call. No public address is needed. In Exotel, give the number a call flow, for example a greeting and then your counsellors' phones. Calls that a person answered are not listed as missed.

**SMS** also needs DLT registration, which India requires. Fill in `EXOTEL_SMS_SENDER` (the approved sender name) and `EXOTEL_DLT_ENTITY`. The text must match an approved template, so free text from a counsellor can be refused. `EXOTEL_DLT_TEMPLATE` is one template ID used for every SMS. Leave it empty to let Exotel find the template. SMS replies to Exotel do not come into EduCRM. If you do not use DLT, leave these empty and use WhatsApp and email.

This was built from Exotel's documentation on 27 December 2026 and tested on a stand-in, not yet on a real Exotel account.

### Twilio

1. Make an account at <https://www.twilio.com>, **upgrade it to a paid one** and buy a number that can make calls and send SMS. The free trial is not enough: it does not join two phones or send your own SMS text.
2. In **Voice > Geographic permissions** and **Messaging > Geo permissions**, allow **India**.
3. Fill in `TWILIO_SID`, `TWILIO_TOKEN` and `TWILIO_NUMBER` in `.env`, then run `docker compose up -d`.
4. Sign in as Vikram, open **Office settings > People** and set the **Call phone** of each counsellor.

**Try it:** press **Call** on a new inquiry made with your own number. The counsellor's phone rings first. When they answer, the student's phone rings and shows the Twilio number. The call's length is saved. Nothing is recorded, so the counsellor writes the note.

Calling and sending need no public address. To receive SMS and missed calls, set these on the number in Twilio, both as **HTTP POST**. `PUBLIC_URL` in `.env` must be the same address:

| Setting | Address |
|---|---|
| A call comes in | `https://your-tunnel-address/hooks/twilio/voice` |
| A message comes in | `https://your-tunnel-address/hooks/twilio/sms` |

Twilio's limits, checked on 27 December 2026:

- Calls to India go out from a foreign number. For an Indian office number, use Exotel.
- SMS to India with a registered sender name needs DLT registration.

## 5. Video between different networks

This works without any setup on most home and mobile networks. A strict office firewall may block it. Mobile data often does too. On the Lightsail or AWS server, `sudo educrm video` starts a relay for this, and you open UDP 3478, TCP 3478 and UDP 49160-49259 in the server's firewall. Elsewhere, rent a TURN server and fill in the `TURN_` settings.

## 6. AI

EduCRM uses Claude. Without a key the AI buttons stay hidden, and the chat assistant follows simple rules.

1. Sign in at [platform.claude.com](https://platform.claude.com) and add credit under **Billing**. A claude.ai chat plan is a separate thing.
2. Set a monthly spending limit there.
3. Create an API key, open `.env` and paste it after `AI_API_KEY=`. Do not send the key to anyone.
4. Run this:

```powershell
docker compose up -d
```

5. Sign in as Vikram, open **Office settings > AI** and press **Check the connection**. You can switch each tool on or off there and see what it costs.

**Try it:** open a student as Priya and press **Sum up this student**.

- The model is `claude-opus-5-6`. It costs $4 for a million tokens in and $20 for a million out. A brief or a reply should cost about 1 to 3 US cents. This is an estimate, so check the AI tab after a day.
- For a cheaper model, set `AI_MODEL=claude-sonnet-5-6` or `AI_MODEL=claude-haiku-5-5`. Test the answers again after changing it.
- `claude-opus-5-6` needs an account that allows 30 days of data retention.
- If the model declines a request for safety reasons, Anthropic may answer it with another Claude model. This is on for every model except Haiku.
- At most 300 requests run in 24 hours, and web visitors can use half of them. Change this with `AI_DAILY_LIMIT`.

### A free NVIDIA key, for the demo only

[NVIDIA's trial terms](https://assets.ngc.nvidia.com/products/api-catalog/legal/NVIDIA%20API%20Trial%20Terms%20of%20Service.pdf) allow testing only and forbid personal data. So with this key EduCRM sends **sample students and nobody else**. Web chat keeps using the fee sheet. A Claude key, if there is one, is used instead.

1. Sign in at [build.nvidia.com](https://build.nvidia.com/nvidia/nemotron-3.5-super-vl-120b-a12b) and create an API key.
2. Run `& .\setup\set-key.ps1 NVIDIA_API_KEY` and paste it. It stays hidden. Do not send the key to anyone.
3. Compare the models on invented Hinglish chats. This needs Node 24 and `npm ci`:

```powershell
npm run ai:compare
```

4. Read `test/ai-compare.md`. EduCRM uses `nvidia/nemotron-3.5-super-vl-120b-a12b`. Change it with `NVIDIA_MODEL=`. On 26 December 2026 it answered in about a second, while Inkling 2 Small, GLM-5.3-Flash and Qwen4 were listed but never answered. Its page says it is made for English, so read every Hindi draft.
5. Run `docker compose up -d`, then check the connection as in step 5 above.

- Do not type a real person's details into a sample student, and do not upload a real document for one.
- NVIDIA may limit, slow or stop the free service at any time. Try it just before a demo. On 27 December 2026 text worked, but every photo was refused because NVIDIA's own safety check was down. So keep **Check a document photo** off with this key.

## 7. Online fees with Razorpay

You do not need this to take fees. The manager can enter the college UPI ID in **Settings**, and a team lead checks each payment in the bank. Razorpay confirms payments by itself.

1. Make an account at <https://razorpay.com>. Start in **Test Mode**: it needs no business papers and moves no real money. Live Mode opens after Razorpay checks the college's documents.
2. In the dashboard, create an API key. Fill in `RAZORPAY_KEY_ID` and `RAZORPAY_KEY_SECRET` in `.env`, then run `docker compose up -d`.
3. With a public address (section 2), add a webhook: address `https://your-tunnel-address/hooks/pay`, event **payment_link.paid**, and a secret you make up. Put the same secret in `RAZORPAY_WEBHOOK_SECRET`.

The webhook is optional. Without it, EduCRM asks Razorpay about open payments about once a minute, and when the student returns to the page.

**Try it:** make a new inquiry with your own details, press **Ask for a payment** on the student's page, and pay from the link with Razorpay's test details.

- EduCRM never sees a card, a bank account or a UPI PIN. It sends Razorpay the amount and a receipt number, not the student's name or contact.
- Razorpay charges a fee for each payment. Check its current prices.
- Refunds are made in the Razorpay dashboard. EduCRM does not record them yet.
- The receipt is a simple record of payment, not a tax invoice.

## 8. Facebook and Instagram ad forms

You need a Facebook Page, a Meta app, a public address (section 2) and an ad with an **Instant Form**.

1. In the form, ask for full name, phone number and city. Add two questions: **Which course?**, with answers spelled as on the Fees page, and **Are you 18 or older?** with Yes and No.
2. Add a **custom disclaimer** with a required tick box that says the college may call and message about admission. Without a clear yes, EduCRM puts the lead in the Inbox and contacts nobody.
3. In the Meta app, add **Webhooks**, choose **Page**, set the address to `https://your-tunnel-address/hooks/leads` with your verify token, and subscribe to **leadgen**. Then subscribe the Page itself to the app.
4. Get a Page access token with the `leads_retrieval`, `pages_manage_metadata`, `pages_show_list` and `pages_read_engagement` permissions. Meta must review the app before it can receive leads from people outside your team.
5. Fill in `META_PAGE_TOKEN` and `META_PAGE_ID`. If this is not the same app as WhatsApp, also fill in `META_APP_SECRET` and `META_VERIFY_TOKEN`. Run `docker compose up -d`.

**Try it:** Meta has a **Lead Ads Testing Tool** that sends a test lead.

## Automatic follow-ups on real WhatsApp

These are off until the manager turns them on. Meta's 24-hour rule applies to them too. Most go out after 24 hours, so you need the approved template from section 3. Without it they go by email, and a student with no email address gets nothing.

## Good to know

- **The 480 sample students are never messaged for real.** Test with a new inquiry using your own details.
- With real accounts connected, any number typed into the form can be messaged. Do not type invented ones.
