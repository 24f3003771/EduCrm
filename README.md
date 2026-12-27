# EduCRM

A CRM for education counsellors. It opens student data only on registered office devices, and puts seven channels on one student timeline. It is set up for a service like TAWG Edu, which helps students choose an online degree while the university takes the application and the fee. It works by itself: WhatsApp, email, phone, Razorpay and AI accounts are optional extras. The sample data is invented.

## Start it

You need Docker Desktop.

```powershell
docker compose up --build
```

The first start makes the keys, device certificates, database and 480 sample students. Then:

1. Open `secrets\demo-logins.txt` for the sign-ins and passwords.
2. Install a device certificate: run `& .\setup\install-device.ps1 desk-4-pc` in PowerShell, or double-click `secrets\devices\desk-4-pc.p12`, keep "Current User", and enter the .p12 password from that file. Restart the browser.
3. Open <https://localhost:8443>. Accept the warning about the self-signed certificate, choose **Desk 4 PC**, and sign in as Priya.

To play an unregistered laptop, use another browser profile and press **Cancel** when it asks for a certificate.

| Address | Who it is for |
|---|---|
| <https://localhost:8443> | Staff, registered devices only |
| <https://localhost:8444> | Student site. It opens on the universities, to compare and show interest. Also `/inquiry` (the form, in English and Hindi), `/chat` and `/walk-in` |
| <https://localhost:8444/demo-phone> | Plays the student's handset. Demo mode only |

## Two ways to work

The manager chooses under **Settings > Who takes the fee?**

- **The university** (the default). Counsellors compare 25 universities, send a shortlist, ask the student for permission to share details, and record each step on the university's portal. EduCRM takes no application and no fee.
- **We do.** For a single college. EduCRM takes applications and fees, and counts seats.

The fee sheet starts from `server/universities.json`: 126 online programmes, taken from the public pages of tawgedu.in, with the university's own fee page linked for each. Fees were checked on 27 December 2026. Fourteen have no published total. The manager updates them under **Universities**, and an update is never overwritten by a restart.

## Use it for real

Before the first start, put these two lines in `.env`. You then begin with no sample students, and nothing is simulated:

```
SAMPLE_DATA=false
DEMO_MODE=false
```

1. Sign in as **manager@educrm.test** (Desk 2 certificate). The password is in `secrets\demo-logins.txt`, and you must choose a new one. Fill in **Settings** and check the fees under **Universities**. For a single college, add your courses under **Fees**.
2. Sign in as **admin@educrm.test** (Desk 3 certificate). Add your teams and people.
3. Team leads and counsellors sign in and press **Add a student**, or upload a list.

If you already started with sample data, these lines do not remove it. The refresh command below wipes everything and starts again with your settings.

### What works without any outside account

| Job | How |
|---|---|
| New students | Website form, web chat, walk-in form, **Add a student**, or an uploaded list |
| Messages | The student's own page. **Give their page link** shows a QR code to scan. The student gets no alert, so they must open the page |
| Calls | Dial on the office phone and save the result. The manager decides whether counsellors see the number |
| Fees, if you take them yourself | The college's UPI ID, or at the office. A team lead checks the bank before a payment counts |
| A parent's consent | The parent agrees on the page, then staff check their ID at reception or on video |
| Reports | By course, university, source, counsellor, month and city |

These still need an outside line: sending WhatsApp, SMS or email, ringing a phone from the screen, and confirming a payment automatically. Video needs an internet connection when the two people are on different networks.

Phones can open the student pages only if they can reach this PC. Set `SERVER_NAMES` and `PUBLIC_URL` for that (see Settings).

## Everyday commands

Watch a slow demo in Chrome, on a separate copy with sample data (needs Node 24 and `npm ci`):

```powershell
npm run demo
```

Start again from the beginning. **This wipes every student and the audit log:**

```powershell
docker compose run --rm migrate node server/migrate.ts --reset
```

Make a pass for a judge that ends after 4 hours. A manager must then allow it in EduCRM:

```powershell
docker compose run --rm setup node setup/setup.mjs device "Judge pass" 4
```

Run the checks (needs Node 24 and `npm ci`). The live and provider tests make their own temporary copies, so your data is not touched. The provider tests use a local mail server and a stand-in for Meta:

```powershell
npm test
```

```powershell
npm run test:live
```

```powershell
npm run test:providers
```

```powershell
npm run test:admission
```

```powershell
npm run test:ai
```

```powershell
npm run test:nvidia
```

This one checks the university steps:

```powershell
npm run test:university
```

This one installs the AWS version on a pretend server, with no AWS account and no cost. Run it in Git Bash, after `aws\pack.ps1`:

```bash
npm run test:aws
```

This one runs a whole college with nothing connected and no sample data:

```powershell
npm run test:alone
```

## From inquiry to enrolment

When the university takes the fee:

| Step | Student | Staff |
|---|---|---|
| Choose | Compares fees, NAAC grade and exams on `/universities` and presses **I’m interested** | Presses **Insert a shortlist** to send up to three universities, then saves the choice |
| Agree to share | Says yes or no on their own page. The answer covers one university and can be taken back | Asks for it. Nobody can answer for the student |
| DEB ID | Makes it on the UGC website | Marks it ready |
| Apply | Applies on the university's portal | Records it. This is refused until the student has agreed |
| Pay | Pays the university | Records it. The student becomes enrolled |

When you take the fee yourself:

| Step | Student | Staff |
|---|---|---|
| Apply | Fills in the form from a private link. It saves as they type | Reads it, or sends it back with a note |
| Visit | Books a time and shows a QR code at reception | Team lead opens times under **Visits**. Anyone on the team checks visitors in |
| Offer | Sees it on their page | An offer holds a seat. A full course cannot get another offer |
| Pay | Pays from the link and gets a receipt | Asks for the first payment or monthly parts, never more than the course fee |
| Enrol | Sees that they are enrolled | Happens by itself when the first payment arrives after an offer |

The manager sets seats on **Admissions**, adds agents under **Agents**, and writes and turns on messages under **Automatic follow-up**.

## What is real and what is simulated

| Channel | In this build |
|---|---|
| Website form, web chat, walk-in form | Real |
| Video | Real, browser to browser. A strict firewall may need a TURN server |
| Email | Real sending and receiving once a mailbox is set. Simulated until then in demo mode |
| WhatsApp | Real sending, receiving and delivery status once a Meta account is set. Simulated until then |
| SMS | Real once an Exotel account with DLT registration, or a Twilio account, is set. Simulated until then in demo mode |
| Calls | Real. With Exotel or Twilio, EduCRM rings both phones. Without it, staff dial and save the result |
| Messages on the student's page | Real |
| Documents | Real. Students send photos from a private link, and they are stored encrypted |
| Chat assistant | Real. It answers fees, length and who can apply from the fee sheet, and leaves everything else to a person. With an AI key it understands any language. Without one it follows rules |
| AI tools | Real with a key: student brief, replies, translation and document photo checks. Without a key the buttons are hidden. A free NVIDIA key works with sample students only |
| Application form, campus visits, seats, agents, automatic follow-ups | Real. Their messages go out by WhatsApp or email, as above |
| Fees by UPI | Real once the manager enters the college UPI ID. A team lead confirms each one |
| Fees by Razorpay | Real once an account is set. In demo mode, with no Razorpay and no UPI ID, payment is simulated and labelled |
| Facebook and Instagram ad leads | Real once a Facebook Page is set. Until then, the demo phone page can send a pretend ad form |
| Backups | Real. Daily, encrypted, and each one is restored and checked |

To connect your accounts, follow [Connect your accounts](docs/CONNECT.md).

Sample students always use the simulators, so an invented number can never be messaged.

## Backups

EduCRM makes a backup every 24 hours in the `backups` folder and keeps 14. If the PC was asleep, it catches up after waking. See the results in **Office settings > Backups**.

Copy `secrets/owner/backup_key` and `secrets/app` somewhere safe, away from the backups. **Without them a backup cannot be used on another PC.**

Make one now:

```powershell
docker compose exec backup node server/backup.ts now
```

Bring one back. This replaces the live data, and keeps the replaced data as a separate database:

```powershell
docker compose exec backup node server/backup.ts restore educrm-2026-12-25-10-00-00.backup
```

## How it fits together

```mermaid
flowchart LR
  S[Students and providers] -->|public listener 8444| G[Gateway: one event format]
  G --> DB[(PostgreSQL)]
  P[Office PC with certificate] -->|staff listener 8443| C[Caddy checks the certificate]
  C --> A[Access gate: device, network, person, role]
  A -->|staff database user, row rules| DB
  G -->|contacts encrypted| V[(Contact vault)]
  A -.->|lead ID only| X[Call and message adapters]
  X --> V
```

| Folder | What is in it |
|---|---|
| `server/gate.ts` | The checks on every staff request |
| `server/gateway.ts`, `server/providers.ts` | Everything students send, and one adapter per channel |
| `server/schema.sql` | Tables, row rules, database permissions and the audit chain |
| `server/ai.ts`, `server/nvidia.ts`, `server/aijobs.ts`, `server/aitext.ts`, `server/aiwork.ts` | The AI connection with its limits, the checks on its answers, and the AI tools |
| `server/admission.ts`, `server/pay.ts`, `server/visits.ts` | Applications and seats, payments, campus visits |
| `server/universities.ts`, `server/unisetup.ts` | Universities, fees, permission to share and portal steps |
| `server/college.ts`, `server/settings.ts` | Adding and editing students, notes, reports, people and college settings |
| `server/auto.ts`, `server/agents.ts`, `server/ads.ts` | Automatic follow-ups, agents, ad leads |
| `server/admitrules.ts` | The rules behind those six, without a database |
| `server/rules.ts`, `server/redact.ts` | Contact clock, queue, allocation, and number hiding |
| `web/src/theme.css` | The only file with colours and sizes |

## Settings

Set these in the `.env` file next to `docker-compose.yml`. Email, WhatsApp, call and SMS settings are in [docs/CONNECT.md](docs/CONNECT.md).

| Name | Meaning |
|---|---|
| `OFFICE_NETWORKS` | Address ranges that count as the office. The default allows all private ranges, so narrow it for real use |
| `SERVER_NAMES`, `PUBLIC_URL` | Set both before the first start if other PCs or phones will connect, for example `localhost,192.168.1.20` and `https://192.168.1.20:8444` |
| `DEMO_MODE` | `true` by default. `false` removes the demo phone and all simulated sending |
| `SAMPLE_DATA` | `true` by default. `false` makes a new database start empty |

**Network check on Docker Desktop.** Docker Desktop for Windows hides visitors' real addresses: in our test every visitor appeared as `172.19.0.1`. So on Windows this check cannot tell the office from elsewhere. The device check is not affected. For a real office, run this on a Linux server and confirm that the audit log shows real addresses.

More: [hosting on AWS](docs/AWS.md), [guide book in Hinglish](docs/GUIDE.md), [security note](docs/SECURITY.md), [cost sheet](docs/COST.md), [demo script](docs/DEMO.md), [licences](docs/LICENCES.md), [why it works this way](docs/RESEARCH.md).
