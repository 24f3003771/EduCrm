# Cost per user

Quote both figures, because other entries may show only the first.

| At 50 seats, per seat a month | Before GST |
|---|---:|
| **Platform only** | **₹55.10** |
| **Platform, calls and messages** | **₹732.91** |
| The same with 18% GST | ₹864.83 |

## Platform

| Seats | Server and storage, US$ a month | ₹ per seat a month |
|---:|---:|---:|
| 10 | 29 | 275.50 |
| 25 | 29 | 110.20 |
| 50 | 29 | 55.10 |
| 100 | 54 | 51.30 |
| 200 | 104 | 49.40 |

Lightsail servers at $24, $44 and $84, plus 50, 100 and 200 GB of storage at $0.10 a GB. Exchange rate assumed: ₹95 to the dollar.

### The AWS server that is ready to use

[AWS.md](AWS.md) sets up one `t4g.small` in Mumbai for US$15.56 a month: server 8.18, internet address 3.65, disks 3.28, key storage 0.40, backups about 0.05. At 50 seats that is ₹29.56 a seat, before GST and the domain. The prices come from the AWS price list on 27 December 2026. The totals on this page still use the higher Lightsail figure, because this server has not been load-tested with 50 people.

## Usage for one counsellor

| Item | Monthly assumption | ₹ |
|---|---|---:|
| Calls | 30 minutes a day for 22 days, ₹0.63 for both sides | 415.80 |
| Phone number | ₹200, shared by five | 40.00 |
| WhatsApp marketing | 100 messages | 86.31 |
| WhatsApp service replies | 600, less 20 free | 66.70 |
| WhatsApp utility | 400 messages | 46.00 |
| SMS | 100 messages | 18.00 |
| Email | 500 messages | 5.00 |
| Platform | From the table above | 55.10 |
| **Total** | | **732.91** |

## Does the server size hold up?

A 10-second test on a developer laptop with 480 sample students and 50 requests at a time gave 452 requests a second, a 101 ms median and no failures. The app process used about 230 MB of memory at the end. This suggests a small server has room for 50 seats, but it was not run on Lightsail, so repeat it there before relying on the 100 and 200 seat rows.

## AI tools

Not in the totals above, and billed by Anthropic in US dollars. `claude-opus-5-6` costs $4 for a million tokens in and $20 for a million out. With about 2,000 tokens in and 700 out, one request costs about 2 cents. A counsellor making 20 requests a day for 25 days would cost about $11 a month. This is an estimate: the AI tab shows the real use. No real requests have been measured yet.

## Not included

Razorpay's fee on each payment, and what the college spends on ads. Staff time, support, setup, and AI transcription (about ₹330 more a seat before GST if every call were transcribed). Prices come from the research plan and were not checked again for this sheet.
