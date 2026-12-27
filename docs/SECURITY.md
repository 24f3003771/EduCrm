# EduCRM security note

Staff can open student data only on a registered device, on the office network, after signing in, and only what their role allows. The server checks all four on every request.

"Tested" means an automated test attacks the running app. The tests are in `test/live.test.ts`, `test/admission.test.ts`, `test/alone.test.ts`, `test/university.test.ts` and `test/providers.test.ts`.

| Risk | Control | Status |
|---|---|---|
| Login from home or a personal phone | Device certificate and office network check. Refusals are logged | Device: tested. Network: refusal checked by hand, but see limits |
| Stolen password | Useless without a registered device. The refusal does not say whether the password was right, but the manager's log does | Tested |
| Stolen session | A session works only on the device where it began. It locks after 10 quiet minutes | Device: tested. Lock: built |
| Copying numbers | The server sends `98••••••10`. Calls start from a lead ID. The manager can choose to show numbers for calls dialled by hand; it is off at first, logged, and counts towards the viewing limits | Tested |
| Numbers inside messages | Phone and email patterns are removed before saving, including spaced digits, Hindi digits and digits spelled out | Tested |
| Bulk copying | No export. 25 rows a page. 15 students a minute and 60 an hour, then viewing pauses and the manager is told | 15 a minute: tested. 60 an hour: built |
| Curious insider | Opening a decoy student pauses the account and alerts the manager | Tested |
| Opening a colleague's student | Checked in the app and again by row rules in PostgreSQL | Tested |
| Stolen database | Contacts use AES-256-GCM, and the key is kept outside the database. Names and message text are not encrypted | Built |
| Bug in a staff screen | Staff screens use a database user that has no permission to read contacts | Checked by hand |
| Changed logs | Entries can only be added, and each holds a hash of the one before. The latest hash is copied to a file outside the database | Checked by hand |
| Seeing a full number | A reason, then a team lead, then a manager. Shown once | Tested |
| Lost device or leaver | Access ends at once and the open screen closes | Device: tested. Leaver: built |
| Forged provider messages | Signature checked before anything is read | Tested |
| Internet address for WhatsApp | Carries only the student pages and the webhook. Staff pages and the demo phone are not on it | Tested |
| Messaging an invented person | Sample students and demo-phone senders always stay simulated | Tested |
| Lost or damaged data | Daily encrypted backups. Each is restored into a scratch database and its audit chain checked. A damaged file is refused | Tested |
| Documents | Encrypted, no download button, and every view is logged. The office admin cannot open them. Deleted at once when the student asks for deletion | Tested |
| Application answers | Encrypted. Only the student's own team can open them, and every view is logged. Not shown again on the student's page after sending. Deleted at once when the student asks for deletion | Tested |
| A forged "payment received" message | The signature is checked, and then EduCRM asks Razorpay itself. One payment is counted once | Tested against a stand-in |
| Money taken at the office | Only a team lead can record it, with a receipt number. It is logged | Tested |
| A false "I paid by UPI" | It is only a claim. A team lead must find the reference in the bank account. One reference can pay for one thing | Tested |
| A child agreeing as the parent | The page alone unlocks nothing. A staff member must see the parent's ID, and their name is saved | Tested |
| Staff handing over a student's link | Logged, and anything done with that link is marked with the name of the staff member who gave it | Tested |
| Two people giving away the last seat or visit time | The database locks it for the first one | Tested |
| Automatic messages | Same contact rules as a person. Daytime only, one a day, stopped by a reply. Off at first | Tested |
| Agents | See only totals. The first one to bring a student is credited, and a commission can be recorded once | Tested |
| Ad leads | The signature is checked. Without a clear yes, the lead waits for a person and nobody is contacted | Tested against a stand-in |
| Uploaded lists | Every row needs a source, an inquiry date and proof of consent. Nobody is messaged automatically | Tested |
| Office admin resetting a password | The person must replace it before anything opens, and a registered device is still needed | Tested |
| Sharing a student with a university without asking | The Applied stage is refused until the student agrees on their own page. The wording, time and answer are saved. It covers one university and can be withdrawn. EduCRM sends nothing to a university itself, so it cannot stop a person sharing by other means | Tested |
| Someone else's number typed with a new email | The private link goes only to an address already on the record | Tested |

## AI

- The student's and counsellor's names are replaced, and phone numbers and emails are removed, before text goes to the AI service. Other details a student wrote, such as a parent's name or their city, can still be sent.
- With a free NVIDIA key, only invented sample students are sent. The server refuses a real student, and a sample student with a real record merged into it. This is tested. It cannot know if someone types real details into a sample student.
- AI sees only a student the signed-in person may open. It counts towards the viewing limits and is written in the audit log. The log never holds the words.
- It is not used for a student who said stop, or for one under 18 without a parent's consent.
- A point is shown only when its quote is really in the source. A chat reply with an amount that is not on the course sheet, a link or a guarantee is stopped, and the audit log records it.
- AI cannot send a message, change a stage or save a note. The one exception is web chat, where it answers by itself.
- AI does not score or rank students.
- Document photo checks are off at first, because the photo itself is sent. When they are on, the upload page says so. Older photos cannot be checked.
- With a Claude key set, the consent wording mentions the AI service. **Students who agreed before that saw the older wording.** Ask a lawyer whether they must be told again, and sign the AI provider's data terms before using real student data.

## DPDP readiness

- Consent wording, version and proof are saved with each lead. Telecom consent and data consent are separate records.
- Students can see, correct, stop or delete from a private link.
- Students under 18 stay locked until a parent agrees and staff see their ID.
- Deletion hides the record from staff at once. The data is removed after 365 days, because the Rules set a one-year minimum for some records.
- The incident page lists possibly affected students and shows the 72-hour deadline.
- Audit entries are never deleted by the app.

This describes technical controls. It is not a claim of legal compliance.

## Not built yet

- **Passkeys.** Sign-in uses a password plus the device certificate.
- **DigiLocker.** It is open only to approved partners, so staff check a parent's ID themselves.
- **Call recording and transcripts.**
- **Virus scanning of documents.** Only JPG and PNG files are accepted. The student's browser redraws the photo, which removes hidden details such as location.
- **Backups away from this PC**, when it runs on a PC. They stay in the `backups` folder until someone copies them. On AWS they go to a separate S3 bucket every 10 minutes.

## On AWS

See [AWS.md](AWS.md). `npm run test:aws` installs it on a pretend server. It has not been run on a real AWS account yet.

- There is no SSH port. The server is managed through AWS Session Manager.
- Staff need a registered device and must come from the office internet address. Linux shows the real address, so both checks work. Tested from two addresses.
- Disks are encrypted. The server may add backups but not delete them, and old versions are kept.
- The backup key is in Secrets Manager, away from the backups. Restoring on an empty server with only those two is tested.
- Containers cannot ask for the server's AWS rights.

On **Lightsail** ([LIGHTSAIL.md](LIGHTSAIL.md)) the device and office checks are the same, but there is no separate backup bucket or key store. Copies are daily snapshots of the whole server, so whoever controls the AWS account has both the backups and their key. SSH is open only to the office address and the Lightsail browser window.

## What this cannot stop

- A forged sender address on an email. EduCRM relies on the mail provider's spam checks, so confirm anything important by phone.
- Someone who can read `.env` or run Docker on the server. They can see the email and WhatsApp keys.
- Visitors from another network, when hosted on Docker Desktop for Windows. It hides real addresses, so only the device check protects there. Host on Linux to use both.
- Someone photographing the screen. Masking limits the loss and the watermark names the viewer.
- A student reading a number aloud, or sending it inside an image.
- A server administrator who holds both the database and the key.
- Remote-control apps on an office PC. Block them by device policy and at the firewall.
- Copying a certificate file. In production, create keys inside each PC's security chip instead of handing out .p12 files.
- Someone typing another person's number into the public form. The form does not verify numbers.
- Video uses Cloudflare's public STUN server to connect. It sees both people's internet addresses, not the video.
- WhatsApp, phone and email providers seeing the contact details they need for delivery.

## Packages

`npm audit` reported no known problems on 26 December 2026. Run it again before going live.
