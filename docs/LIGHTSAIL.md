# EduCRM ko Lightsail par chalana

[AWS.md](AWS.md) wale tareeke se yeh aasan hai aur CloudShell nahi chahiye. Badle mein backup alag S3 storage mein nahi jata aur CRM band hone par email nahi aata.

**Kharcha:** server US$12 mahina, aur snapshots US$0.05 per GB, yaani kul lagbhag US$13 (₹1,235, ₹95 per dollar par). GST aur domain alag. Daam AWS ki Mumbai price list se, 27 December 2026.

## 1. Server banao

| Page par | Kya chuno |
|---|---|
| Instance location | Mumbai, Zone A |
| Select a platform | **Linux operating system** (Linux apps nahi) |
| Select a blueprint | **Ubuntu 24.04 LTS** |
| Launch script | Khali chhodo |
| SSH key | Default key. **Download** karke rakho |
| Enable Automatic Snapshots | **On**. Yahi aapka alag backup hai |
| Network type | **Dual-stack** (IPv6-only nahi) |
| Size | **2 GB RAM, US$12**. Isse chhota nahi chalega |
| Name | `educrm` |

**Create instance** dabate hi paise lagna shuru hote hain. Naye account mein 2 GB plan band ho toh AWS Support ko likho. Chhota plan mat lo.

## 2. Pakka address aur firewall

Server **Running** ho jaye, tab uska **Networking** tab kholo.

1. **Attach static IP** dabao. Iske bina server band karke chalu karne par address badal jata hai.
2. **IPv4 Firewall** mein yeh teen rules hone chahiye:

| Application | Port | Kaun aa sakta hai |
|---|---|---|
| SSH | 22 | Sirf office ka address, aur **Allow Lightsail browser SSH** par tick |
| HTTP | 80 | Sab |
| HTTPS | 443 | Sab (yeh rule **Add rule** se jodna padega) |

3. **IPv6 firewall** mein SSH ka rule hata do.

## 3. Domain

Jahan se domain liya hai, wahan do **A record** banao. Dono mein **static IP** daalo, office ka address nahi:

| Type | Name | Value |
|---|---|---|
| A | `crm` | Static IP |
| A | `admissions` | Static IP |

Cloudflare ho toh **DNS only** (grey cloud) rakho. In naamon ke AAAA record mat banao.

## 4. Code server par lao

Lightsail mein server kholo aur **Connect using SSH** dabao. Kaali window mein:

```bash
git clone https://github.com/24f3003771/EduCrm.git
```

Repo private ho toh yeh nahi chalega. Tab PC par `& .\aws\pack.ps1` chalao, `educrm-release.tgz` ko `scp` se server par bhejo, aur wahan `tar xzf educrm-release.tgz aws` ke baad Step 5 ki doosri line chalao.

## 5. Install

```bash
cd EduCrm
sudo bash aws/lightsail.sh
```

Paanch sawaal aayenge: staff address, student address, email, office address (`/32` ke saath), aur sample students `yes` ya `no`. Domain galat jagah ja raha ho toh script wahin ruk kar batati hai. Install mein 5 se 15 minute lagte hain.

## 6. Office PCs ko andar lana

1. SSH window mein:

```bash
sudo educrm handout
```

2. PC ke PowerShell mein. `KEY.pem` ki jagah download ki hui key ka naam aur `STATIC-IP` ki jagah server ka address likho. Key kisi ko mat bhejo:

```powershell
scp -i "$HOME\Downloads\KEY.pem" ubuntu@STATIC-IP:educrm-devices.tar .
```

3. Har PC par **uski apni** `.p12` file double-click karo. Is PC par purana certificate laga ho toh pehle use hatao, kyunki naam same dikhta hai.
4. Passwords server par dekho:

```bash
sudo cat /data/educrm/secrets/demo-logins.txt
```

5. Kaam hone ke baad `educrm-devices.tar` server aur PC dono se mita do:

```bash
rm educrm-devices.tar
```

## Roz ke kaam

SSH window mein:

| Kaam | Command |
|---|---|
| Haal dekhna | `sudo educrm status` |
| Abhi backup | `sudo educrm backup` |
| Aakhri backup wapas lana | `sudo educrm restore` |
| Office ka internet badal gaya | `sudo educrm office NAYA-NUMBER/32` |
| Naya PC | `sudo educrm device "Desk 8 PC"`, phir `handout`, phir CRM mein **Allow** |
| Gmail ya WhatsApp ki key | `sudo educrm set MAIL_PASSWORD` |
| Exotel se calling | `sudo educrm set EXOTEL_SID`, phir `EXOTEL_KEY`, `EXOTEL_TOKEN`, `EXOTEL_NUMBER` aur `EXOTEL_REGION` (`mumbai` ya `singapore`) ke liye bhi wahi. Steps [CONNECT.md](CONNECT.md) ke hisse 4 mein |
| Naya version | `cd ~/EduCrm`, `git pull`, phir `sudo bash aws/lightsail.sh` |

Office ka address badle toh Lightsail firewall mein SSH wala rule bhi badlo.

## Server kho jaye

Lightsail mein **Snapshots** se naya server banao aur static IP us par laga do. Snapshot mein data, backup aur keys sab hote hain. Automatic snapshots din mein ek baar bante hain aur aakhri 7 rakhe jate hain, isliye zyada se zyada 24 ghante ka data ja sakta hai.

**Server delete karne se pehle:** automatic snapshots server ke saath hi mit jate hain. Jo rakhna hai, use pehle **Keep snapshot** se alag kar lo.

## Seemayein

- Asli Lightsail par 27 December 2026 se chal raha hai. `npm run test:lightsail` ise ek nakli server par install karta hai. Ubuntu mein Docker lagane wala hissa us test mein nahi aata.
- Snapshot mein backup aur uski key saath hote hain. AWS account ka password aur MFA isliye bahut zaroori hai.
- CRM band hone ka email nahi aata. Lightsail ke **Metrics** tab mein server ke liye alarm laga sakte ho.
- 50 logon ka load is server par test nahi hua hai.
