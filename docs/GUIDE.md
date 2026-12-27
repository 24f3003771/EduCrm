# EduCRM guide book

Yeh guide aapke liye hai: CRM kaise chalu karna hai, kiski ID kaise banani hai, student aane ke baad kya hota hai, aur kuch atke toh kya karna hai. Buttons ke naam waise hi likhe hain jaise screen par dikhte hain.

## 1. Pehle yeh samajh lo

EduCRM ke do darwaze hain.

| Internet par | Is PC par | Kiske liye | Kya chahiye |
|---|---|---|---|
| <https://crm.mybuildspace.in> | <https://localhost:8443> | Staff | Registered PC + email + password |
| <https://admissions.mybuildspace.in> | <https://localhost:8444> | Student | Kuch nahi, bas link |

Dono jagah ka data **alag** hai. Internet wali copy asli students ke liye hai aur khali shuru hui hai. PC wali copy mein sample students hain, demo ke liye. Ek jagah ka student ya password doosri jagah nahi dikhta.

Staff ke liye sirf password kaafi nahi hai. PC par ek **device certificate** bhi hona chahiye. Yeh ek file hai jo batati hai ki "yeh office ka PC hai". Isliye password leak ho jaye, tab bhi ghar ke laptop se CRM nahi khulta.

`localhost` ka matlab hai "yahi PC", isliye woh links sirf aapke PC par khulte hain. Section 2 se 7 mein PC wale address likhe hain. Internet wali copy mein screens wahi hain, sirf commands alag hain: section 9 dekho.

## 2. Roz chalu aur band karna

1. **Docker Desktop** kholo aur uske ready hone ka wait karo.
2. PowerShell mein project folder kholo:

```powershell
cd "D:\Personal files\crm"
```

3. CRM chalu karo:

```powershell
docker compose up -d
```

4. Browser mein <https://localhost:8443> kholo. "Not secure" jaisi warning aayegi, kyunki certificate humne khud banaya hai. **Advanced**, phir **Proceed** dabao.

Band karna ho toh yeh chalao. Data safe rehta hai:

```powershell
docker compose stop
```

## 3. Pehli baar sign in

Sample accounts pehle se bane hain. Passwords `secrets\demo-logins.txt` file mein hain. Yeh file kisi ko mat bhejo.

| Naam | Kaam | Email | Certificate |
|---|---|---|---|
| Priya | Counsellor | priya@educrm.test | desk-4-pc |
| Kavya | Counsellor | kavya@educrm.test | desk-7-pc |
| Sameer | Team lead | sameer@educrm.test | desk-1-pc |
| Neha | Manager | neha@educrm.test | desk-2-pc |
| Vikram | Office admin | vikram@educrm.test | desk-3-pc |

Desk 4 aapke Windows mein pehle se installed hai. Doosra certificate aise install hota hai:

```powershell
& .\setup\install-device.ps1 desk-2-pc
```

Phir browser **poora band** karke dobara kholo, 8443 par jao, certificate chuno aur sign in karo.

- Ek browser profile ek hi certificate yaad rakhta hai. Neha aur Priya dono ek saath kholne hain toh Chrome mein do profiles banao.
- Certificate hatana ho toh peeche `-Remove` lagao: `& .\setup\install-device.ps1 desk-2-pc -Remove`

![Sign in screen. Hari patti batati hai ki PC registered hai](guide/02-signin.png)

## 4. Naye staff ki ID banana

Do cheezein banti hain: insaan ki ID, aur uske PC ka certificate.

### Insaan ki ID

1. **Vikram** se sign in karo. **Office settings > People and roles** khulega.
2. Nayi team chahiye toh pehle **Add a team**.
3. **Add a person** dabao. Naam, work email, role aur team bharo.
4. Counsellor ke liye languages aur **Most open students at once** bhi bharo. Naya student isi hisaab se baanta jata hai.
5. **Add this person** dabao. Screen par temporary password **sirf ek baar** dikhega. Saamne baith kar de do.
6. Woh pehli baar sign in karke apna password khud banayega. Kam se kam 12 characters.

![Vikram ki screen. Yahan ID banti hai, password reset hota hai aur access band hota hai](guide/27-people.png)

### Naye PC ka certificate

1. Certificate banao. Naam apni marzi ka rakho:

```powershell
docker compose run --rm setup node setup/setup.mjs device "Desk 8 PC"
```

2. File `secrets\devices\desk-8-pc.p12` ban jayegi. Usse naye PC par USB se le jao aur double-click karo. **Current User** rakho. File ka password `secrets\demo-logins.txt` mein hai.
3. **Vikram** se **Office settings > Devices** kholo, ya **Neha** se **Admissions** page par **Registered devices** dekho. "Desk 8 PC" ke saamne **Allow** dabao. Isse pehle woh PC nahi khulega.
4. Doosre PC se kholne ke liye section 9 wali setting bhi chahiye.

Kisi mehmaan ya judge ke liye 4 ghante ka pass, jo khud khatam ho jata hai:

```powershell
docker compose run --rm setup node setup/setup.mjs device "Judge pass" 4
```

### Baaki kaam

| Kaam | Kahan |
|---|---|
| Password bhool gaya | People and roles > **Reset** |
| Kuch din ke liye band | People and roles > **Suspend**, baad mein **Restore** |
| Naukri chhod di | **Someone is leaving** > naam chuno > **Complete exit**. Sign out, PC band, aur students team mein bant jate hain |
| PC kho gaya | Devices > **Remove access** |

## 5. Kaun kya kar sakta hai

| Role | Roz ka kaam |
|---|---|
| Counsellor | Student se baat, follow-up, university steps. Sirf apne students dikhte hain |
| Team lead | Team ka load, students idhar-udhar dena, chhutti, list upload, duplicates |
| Manager | Reports, alerts, universities aur fees, agents, automatic messages, settings |
| Office admin | IDs, PCs, channels, AI, backups. **Student ka naam bhi nahi dikhta** |

Number sabko chhupa hua dikhta hai, jaise `98••••••10`. Poora number chahiye toh counsellor maangta hai, team lead aur phir manager haan bolte hain. Student list download karne ka button kisi ke paas nahi hai.

## 6. Student ka poora safar

### Student ki taraf se

1. Student <https://localhost:8444> kholta hai. Universities seedha saamne aa jati hain, campus ki photo ke saath.
2. Course chunta hai, budget aur filters lagata hai, aur teen universities tak **Compare** karta hai: fee, NAAC, NIRF, exams, kaun apply kar sakta hai.
3. **I'm interested** dabata hai, chhota form bharta hai aur contact ki permission deta hai.
4. Use "What happens next" dikhta hai: aage ke paanch kadam.

![Student site ka pehla page](guide/81-home.png)

![Teen universities saath-saath](guide/82-side-by-side.png)

### CRM khud kya karta hai

1. Student ka record banta hai. Same number pehle se ho toh doosra record nahi banta.
2. Course, language aur kaam ke load se counsellor chunta hai. Wajah **Why them** mein likhi hoti hai.
3. Student ko turant jawab jata hai.
4. Counsellor ko dikhta hai ki kaunsi university pasand aayi aur kin se compare kiya.
5. 5 minute tak jawab na mile toh student doosre counsellor ko chala jata hai. Aisa zyada se zyada do baar hota hai.
6. **Contact clock** 7 din ka chalta hai. Uske baad student ki haan ke bina contact band.

![Staff ko turant dikhta hai ki student ne kya dekha](guide/88-counsellor.png)

### Counsellor ke kadam

1. **My day** kholo. Sabse zaroori student sabse upar hai, wajah ke saath.
2. **Call** dabao. Baat ke baad result chuno, note likho, agla time do, **Save the call**.
3. **Insert a shortlist** se teen tak universities reply mein daalo. Padho, phir bhejo.
4. Student decide kare toh right side mein **University** chuno.
5. **Ask for permission to share** dabao. Haan sirf student apne page se bol sakta hai. Staff uski jagah nahi bol sakta.
6. Student DEB ID banaye toh **DEB ID is ready**.
7. University ke portal par apply ho jaye toh application number likho, **Applied on the portal**.
8. **The university said yes**.
9. Student university ko fee de de toh **Fee paid to the university**. Student **Enrolled** ho jata hai.

Portal wale steps counsellor khud likhta hai. EduCRM kisi university ke portal se juda nahi hai. Fee bhi humare paas kabhi nahi aati.

![Student ka apna page. Haan ya na yahin se hoti hai](guide/74-share.png)

### Student ka apna page

Student ko private link milta hai. Email ya WhatsApp juda nahi hai toh **Give their page link** dabao aur QR code scan karwa do. Us page par student steps dekhta hai, message likhta hai, call book karta hai, documents bhejta hai, aur apna data dekh ya delete karwa sakta hai.

### Student aane ke baaki raaste

| Raasta | Kaise |
|---|---|
| Website form | <https://localhost:8444/inquiry> |
| Web chat | `/chat` page |
| Reception | Counsellor ka **Walk-in form**, QR ke saath |
| Haath se | **Add a student** |
| Excel list | Team lead > **Upload leads**. Excel mein pehle Save As > CSV karo |
| WhatsApp, SMS, email, ads | Section 8 ke baad |

Anjaan number ya email se aaya message **Inbox** mein rukta hai, jab tak koi insaan use sahi student se na jode.

### 18 se chhota student

Parent ki permission tak contact band rehta hai. **Request parent consent** dabao. Parent page par haan bolta hai, phir staff unki ID reception ya video par check karta hai.

## 7. University, fee aur logo

**Neha** se sign in karo aur **Universities** kholo.

- **Fee badalni hai:** course chuno, **Update** dabao, nayi fee aur official page ka link daalo, **Save, checked today**.
- **Nayi university:** **Add a university**. Ek baar mein ek course judta hai. Doosre course ke liye dobara karo, naam bilkul same rakho.
- **Admission band:** **Update** mein **Taking new students** ka tick hatao.
- **Logo:** 25 universities ke liye PNG file `web\public\uni\` folder mein rakho. Naam university ke short naam jaisa hona chahiye, jaise `andhra-university.png`. Phir `docker compose up -d --build` chalao. Logo na ho toh naam ke letters dikhte hain.

25 universities ki NAAC, NIRF aur exam ki jaankari tawgedu.in par di hui details se li gayi hai, aur page par **Source** link bhi hai. Jo nahi mili, uski jagah "Ask us" likha hai. Demo se pehle do-teen fees official page par khud mila lo.

**Settings** mein Neha naam, intake, aur "Who takes the fee?" badal sakti hain. TAWG ke liye **The university** hi rakho.

## 8. Bahar ke accounts jodna

Inke bina bhi CRM chalta hai. Jo chahiye bas wahi jodo. Har account **aapko khud banana hai**. Poore steps [CONNECT.md](CONNECT.md) mein hain, yahan chhota hisaab hai.

| Cheez | Account | Abhi ka haal |
|---|---|---|
| Email | Nayi Gmail + app password | Juda hua hai. Student ka reply aana asli mail se abhi check nahi hua |
| WhatsApp | Meta developer | Code tayyar, account baaki |
| Ek click se call, missed call | Exotel (Indian number) ya Twilio | Code tayyar. Exotel ka trial account bana hai, keys daalna baaki |
| SMS | Exotel + DLT registration, ya Twilio | Code tayyar, account baaki |
| Facebook aur Instagram ads | Facebook Page + Meta app | Code tayyar, account baaki |
| AI | NVIDIA free ya Claude | NVIDIA juda hai, sirf sample students ke liye |

### Exotel ka free trial

Trial Exotel ki website ke hisaab se, 27 December 2026 ko dekha gaya:

- Call sirf un numbers par jati hai jo aapne verify kiye hain, zyada se zyada 10. Naya number: Exotel mein **Settings > Whitelist Numbers**, phir OTP.
- Ek test number milta hai. Student ko wahi dikhta hai.
- Trial 7 din ka maano. Unke doosre page par 15 din likha hai. Free credits dobara nahi milte.
- Asli students ko call karne ke liye KYC (business ke papers) aur paid plan chahiye.

Ek call mein do phone bajte hain: pehle counsellor ka, phir student ka. Trial mein dono number verified hone chahiye.

### Key daalne ka tareeka

Har baar same tareeka hai (internet wali copy ke liye section 9):

1. Account banao aur key lo.
2. Key ko `.env` file mein daalo. Mail password aur AI key ke liye yeh chalao, likha hua dikhega nahi:

```powershell
& .\setup\set-key.ps1 MAIL_PASSWORD
```

`MAIL_PASSWORD` ki jagah `NVIDIA_API_KEY` ya `AI_API_KEY` bhi chalta hai.

3. `docker compose up -d` chalao.
4. **Vikram > Office settings > Channels** mein "Connected" dekho. AI ke liye **AI** tab mein **Check the connection**.

Yaad rakho:

- Key ya password ka screenshot kabhi mat lo. Dikh jaye toh purana delete karke naya banao.
- 480 sample students ko asli message **kabhi** nahi jata. Unke message par "Simulated" likha hota hai. Asli test ke liye apne number ya email se naya form bharo.
- Free NVIDIA key ke saath sample student mein kisi asli insaan ki detail mat likho.
- WhatsApp mein student ke aakhri message ke 24 ghante baad sirf Meta ka approved template jata hai.

## 9. Internet wali copy aur doosre PC

### Live server

CRM Amazon Lightsail ke server par chal raha hai. Lightsail mein server kholo, **Connect using SSH** dabao, aur kaali window mein yeh chalao:

| Kaam | Command |
|---|---|
| Haal dekhna | `sudo educrm status` |
| Key ya password daalna | `sudo educrm set EXOTEL_KEY` (naam badal kar koi bhi) |
| Naye PC ka certificate | `sudo educrm device "Desk 8 PC"`, phir `sudo educrm handout` |
| Office ka internet badal gaya | `sudo educrm office NAYA-NUMBER/32` |
| Abhi backup | `sudo educrm backup` |

Naya version lagana ho toh yeh chalao. Pehle backup banta hai, data safe rehta hai:

```bash
cd ~/EduCrm && git pull && sudo bash aws/lightsail.sh
```

Poore steps [LIGHTSAIL.md](LIGHTSAIL.md) mein hain. Passwords server par hi `/data/educrm/secrets/demo-logins.txt` file mein hain, PC wale se alag.

### Is PC wali copy ko phone par kholna

Live server hai, toh iski zaroorat aksar nahi padegi. **Student pages internet par:** Cloudflare ka free tunnel lagta hai. CONNECT.md section 2 follow karo. Isse student pages poori duniya ko dikhte hain, staff pages nahi. Kaam ke baad band karo:

```powershell
docker compose --profile online stop tunnel
```

**Office ke doosre PC se staff page:** `.env` mein is PC ka office wala IP likhna hota hai, `SERVER_NAMES` aur `PUBLIC_URL` mein. Yeh sabse pehli baar chalane se **pehle** hona chahiye, kyunki website ka certificate usi waqt banta hai. Abhi wale setup mein yeh nahi kiya gaya, isliye demo is PC se hi dikhao.

## 10. Backup

Yeh PC wali copy ke liye hai. Live server ke liye section 9 dekho.

Har 24 ghante mein apne aap encrypted backup banta hai aur check bhi hota hai. Haal **Office settings > Backups** mein dikhta hai. Abhi banana ho:

```powershell
docker compose exec backup node server/backup.ts now
```

Backup wapas lana ho toh `backups` folder se file ka naam daalo. **Yeh abhi wale data ki jagah le leta hai**, purana data alag se rakha jata hai:

```powershell
docker compose exec backup node server/backup.ts restore FILE-KA-NAAM.backup
```

`secrets\owner\backup_key` aur `secrets\app` folder ki copy ek alag safe jagah rakho. Inke bina backup doosre PC par nahi khulega.

## 11. Is PC par khali CRM

Asli students ke liye live server istemaal karo, woh pehle se khali hai. Is PC wali copy ko bhi khali karna ho toh:

1. `.env` mein yeh do lines daalo:

```text
SAMPLE_DATA=false
DEMO_MODE=false
```

2. Upar wala backup banao.
3. Yeh command **saare students aur poora log mita deti hai**:

```powershell
docker compose run --rm migrate node server/migrate.ts --reset
```

4. `docker compose up -d` chalao.
5. Ab sirf do IDs hongi: `manager@educrm.test` (Desk 2) aur `admin@educrm.test` (Desk 3). Password `secrets\demo-logins.txt` mein hai, aur pehli baar mein badalna padega.
6. Section 4 se apni team banao.

Live server ka doosra, bada tareeka [AWS.md](AWS.md) mein hai. Windows ke Docker mein visitor ka asli network address nahi dikhta, isliye office network wala check poora kaam nahi karta. Device certificate wala check theek chalta hai.

## 12. Demo ke din

28 December, 6:00 se 8:30 PM, Teams par.

**Ek din pehle**

- Chrome mein chaar profiles banao: ek bina certificate, Priya (Desk 4), Kavya (Desk 7), Neha (Desk 2).
- [DEMO.md](DEMO.md) ki teen minute ki script do baar bolo aur ek recording rakho.

**Ek ghanta pehle** (kadam 2 is PC wali copy ke liye hai)

1. Laptop charger par, sleep band, notifications band.
2. Sample data taaza karo, taaki "3 minutes ago" sahi dikhe. Yeh **sab kuch mita kar** naya sample data daalta hai, toh pehle backup lo. Command section 11 ke step 3 wali hai, par `.env` ki do lines **mat** daalna. Phir `docker compose up -d`.
3. Chaaron profiles mein sign in karke dekho. 10 minute khali rehne par screen lock ho jati hai.
4. AI dikhana hai toh **Check the connection** ek baar daba lo.

**Demo ke waqt**

- Demo **live site** se dikhao. Ek ghanta pehle yeh chalao. Isse live CRM mein taaza nakli students aate hain aur yeh PC live site ke liye tayyar hota hai. Live ke purane students hat jate hain, backup ke baad:

```powershell
powershell -ExecutionPolicy Bypass -File .\setup\live-pc.ps1 -Demo
```

- **No access dikhana:** Incognito window, certificate ke popup par **Cancel**, phir sahi password. Phone par bhi yahi hota hai.
- **Access dikhana:** normal window, **Desk 4 PC** chuno, wahi email aur password.
- Live site na chale toh `live-pc.ps1 -Back` chala kar is PC wali copy dikhao.
- Exotel se asli call dikhani ho toh ek din pehle do verified phones se ek baar chala kar dekho. Na chale toh haath se call wala tareeka dikhao.
- Screen share karte samay `.env` aur `secrets` folder mat kholna.
- Kavya ka account decoy step se pehle mat kholna. Woh nakli record kholte hi pause ho jata hai, yahi dikhana hai.
- Jo simulated hai use simulated hi bolo.

## 13. Kuch atak jaye toh

| Dikkat | Kya karo |
|---|---|
| Page khul nahi raha | Docker Desktop chalu hai? Phir `docker compose up -d`, ek minute ruko |
| "This device is not registered" jaisa page | Certificate install karo, browser poora band karke kholo. Naya PC hai toh Vikram se **Allow** karwao |
| Galat certificate chun liya | Browser poora band karke dobara kholo aur sahi wala chuno |
| Account paused | Bahut tez records khule ya decoy khula. Neha > **Alerts and incidents** > wajah likho > **False alarm, restore access** |
| Password bhool gaya | Vikram > **Reset** |
| Message par "Simulated" | Woh sample student hai, ya channel juda nahi hai |
| Message button band hai | **Contact clock** dekho: 7 din khatam, student ne stop bola, ya parent ki permission baaki |
| Email nahi ja raha | Vikram > Channels mein wajah padho. Aksar app password badalna hota hai |
| Exotel "Connected" nahi dikhata | Vikram > Channels mein wajah padho. Keys sahi hain toh `EXOTEL_REGION` badal kar dekho: `singapore` ya `mumbai` |
| Call par KYC wala message | Trial mein woh number verified nahi hai. Exotel mein **Whitelist Numbers** dekho |
| AI buttons nahi dikhte | Key nahi hai, ya free NVIDIA key ke saath asli student khula hai |
| Aur kuch | Neeche wali command ki aakhri lines dekho |

```powershell
docker compose logs --tail 50 app
```

## 14. Yeh kabhi mat karna

- `docker compose down -v` mat chalana. `-v` poora database mita deta hai.
- `secrets` folder ya `.env` kisi ko mat bhejna, Git par bhi nahi.
- `--reset` wali command backup ke bina mat chalana.
