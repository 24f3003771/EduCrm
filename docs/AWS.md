# EduCRM ko AWS par chalana

CloudShell na khule ya aasan tareeka chahiye toh [LIGHTSAIL.md](LIGHTSAIL.md) dekho.

Ek chhota server Mumbai mein, asli HTTPS address, aur backup alag jagah. SSH band hai, isliye koi server key sambhalni nahi padti.

```mermaid
flowchart LR
  S[Student] -->|HTTPS| C[Caddy]
  O[Office PC + certificate] -->|HTTPS| C
  subgraph Server in Mumbai
    C --> A[EduCRM] --> D[(PostgreSQL)]
    D --> B[Daily backup]
  end
  B --> S3[(S3, versions kept)]
  A -.keys.-> K[Secrets Manager]
  You[Aap] -->|CloudShell| M[Session Manager] --> A
```

## Kharcha

AWS ki apni Mumbai price list se, 27 December 2026. Dollar ka rate ₹95 maana hai. GST alag.

| Cheez | US$ mahina |
|---|---:|
| Server t4g.small (2 CPU, 2 GB), 730 ghante | 8.18 |
| Public internet address | 3.65 |
| Disk, 36 GB | 3.28 |
| Keys ki safe copy | 0.40 |
| Backup ka storage, 2 GB maan kar | 0.05 |
| **Total** | **15.56, yaani lagbhag ₹1,478** |

- Domain ka kharcha alag hai.
- Internet traffic aur bahut zyada CPU use ka charge alag lagta hai.
- WhatsApp, SMS aur calls ke paise unki company leti hai.
- $30 se upar jaane lage toh email aata hai. Yeh sirf warning hai, server band nahi hota.

## Pehle yeh teen cheezein chahiye

1. **AWS account.** Aap khud banao, card lagega. Root user par MFA (phone wala code) zaroor chalu karo.
2. **Domain.** Isme do naam lagenge, jaise `crm.example.com` staff ke liye aur `admissions.example.com` students ke liye.
3. **Office ka internet address.** Office ke PC par <https://checkip.amazonaws.com> kholo. Jo number aaye uske peeche `/32` lagao, jaise `203.0.113.7/32`. Staff page sirf is address se khulega.

## Pehli baar lagana

1. Apne PC par code pack karo. Isme password, `.env`, backup ya student data nahi jata:

```powershell
powershell -ExecutionPolicy Bypass -File .\aws\pack.ps1
```

2. [AWS Console](https://console.aws.amazon.com) mein sign in karo. Upar right mein region **Asia Pacific (Mumbai)** chuno.
3. **CloudShell** kholo (upar `>_` ka icon). **Actions > Upload file** se `educrm-release.tgz` daalo.
4. CloudShell mein yeh do lines chalao:

```bash
tar xzf educrm-release.tgz aws
bash aws/educrm.sh up
```

5. Sawaalon ke jawab do. Sample students demo ke liye chahiye toh `yes`, asli kaam ke liye `no`. **`yes` likhne ke baad hi server banta hai aur paise lagna shuru hote hain.**
6. Woh ek IP address dikhayega. Jahan se domain liya hai, wahan dono naam ke liye **A record** mein yahi IP daalo. Phir Enter.
7. 10 se 15 minute mein dono links mil jayenge. HTTPS certificate apne aap banta hai aur renew hota hai.
8. AWS ka email aayega, **Confirm subscription** dabao. Warna warnings nahi milengi.

## Office PCs ko andar lana

1. CloudShell mein:

```bash
bash aws/educrm.sh handout
```

2. `educrm-devices.tar` download karo (**Actions > Download file**). Har PC par **uski apni** `.p12` file double-click karo.
3. Password dekhne ke liye server ke andar jao:

```bash
bash aws/educrm.sh shell
```

```bash
sudo cat /data/educrm/secrets/demo-logins.txt
```

4. Install ke baad `.p12` files CloudShell aur PC ke Downloads se mita do.

Yeh certificates naye hain. Aapke PC wale purane Desk 4 certificate se AWS wala CRM nahi khulega. Naam dono ka same dikhega, isliye purana pehle hata do.

## Roz ke kaam

Sab CloudShell mein:

| Kaam | Command |
|---|---|
| Haal dekhna | `bash aws/educrm.sh status` |
| Naya version | Naya `educrm-release.tgz` upload, phir `bash aws/educrm.sh update` |
| Abhi backup | `bash aws/educrm.sh backup` |
| Backup wapas lana | `bash aws/educrm.sh restore` (file ka naam na do toh sabse naya) |
| Naya PC | `bash aws/educrm.sh device "Desk 8 PC"`, phir `handout`, phir CRM mein **Allow** |
| Office ka internet badal gaya | `bash aws/educrm.sh office 203.0.113.9/32` |

Naya version lagne se pehle backup apne aap hota hai. Naya version chalu na ho toh purana wapas lag jata hai.

`restore` abhi wale data ki jagah le leta hai. Purana data server par alag naam se rakha jata hai.

**Gmail, WhatsApp, AI ki key:** `shell` se andar jao aur yeh chalao. Likha hua dikhega nahi:

```bash
sudo educrm set MAIL_PASSWORD
```

`MAIL_USER`, `WHATSAPP_TOKEN` aur [CONNECT.md](CONNECT.md) ke baaki naam bhi aise hi. Tunnel ki ab zaroorat nahi hai. Meta mein webhook ka address `https://admissions.example.com/hooks/whatsapp` hoga.

## Kya kahan safe hai

| Cheez | Kahan |
|---|---|
| Students ka data | Encrypted disk par, Mumbai mein |
| Backup | Roz, encrypted, S3 mein. Server khud use mita nahi sakta |
| Backup kholne ki key | Secrets Manager mein, backup se alag |
| Audit log ka saboot | Har 10 minute mein S3 mein |

Email aata hai jab: server ya CRM band ho, 30 ghante se backup na pahuncha ho, disk 80% bhare, ya CPU ek ghanta busy rahe.

## Server poora kho jaye

1. AWS Console mein purane server ka backup bucket aur secret dhundho. Stack delete hone par bhi yeh dono bachte hain.
2. Naya server unhi se banao. `STACK` mein naya naam do:

```bash
STACK=educrm2 OLD_KEYS=purane-secret-ka-arn OLD_BACKUPS=purane-bucket-ka-naam bash aws/educrm.sh up
```

3. Domain ke A records mein naya IP daalo. Office PCs ke certificates wahi chalte rahenge.

Aage ke har command mein bhi `STACK=educrm2` lagana hoga.

## Band karna

Pehle backup lo. Phir **CloudFormation > educrm** mein termination protection hatao aur **Delete** dabao. Server ka kharcha ruk jata hai. Backup bucket, files bucket, keys aur disk ka snapshot bache rehte hain aur unka thoda kharcha lagta hai. Unhe tabhi mitao jab data sach mein nahi chahiye.

## Abhi ki seemayein

- **Yeh ek server hai.** Kharab ho toh thodi der CRM band rahega. App live updates apni memory mein rakhta hai, isliye do server ek saath abhi nahi chal sakte.
- Aakhri backup ke baad ka data, zyada se zyada 24 ghante ka, server khone par ja sakta hai.
- Office ka internet address badalta rehta ho toh staff bahar ho jayega. Internet company se fixed address lo.
- Strict firewall ke peeche video ke liye TURN server alag chahiye.
- Asli students se pehle kisi vakeel se DPDP ke niyam check karwao.
