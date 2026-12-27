#!/bin/bash
# Runs on the AWS server, as root. After the first install it is also the command "educrm".
set -euo pipefail
LOCAL= # 1 on Lightsail: no S3, Secrets Manager or alarms. Copies there are the snapshots of the whole server.
. "${EDUCRM_CONF:-/etc/educrm.conf}"
D=${EDUCRM_DIR:-/data/educrm}; BIN=${EDUCRM_BIN:-/usr/local/bin/educrm}; UNITS=${EDUCRM_UNITS:-/etc/systemd/system}
export PATH="$PATH:/snap/bin" HOME="${HOME:-/root}" # AWS runs this without a home folder
die() { echo "$*" >&2; exit 1; }
dc() { (cd "$D" && docker compose --progress quiet "$@"); }
# put NAME VALUE: one line in .env
put() { touch "$D/.env"; chmod 600 "$D/.env"; { grep -v "^$1=" "$D/.env" || true; echo "$1=$2"; } > "$D/.env.new"; chmod 600 "$D/.env.new"; mv "$D/.env.new" "$D/.env"; }
answers() { dc exec -T app wget -qO /dev/null http://127.0.0.1:3001/p/start 2>/dev/null; }
healthy() { local i; for i in $(seq "${WAIT:-90}"); do answers && return 0; sleep 2; done; return 1; }

# The keys go to Secrets Manager only when they changed. Device files are left out: they belong on the office PCs.
save_keys() (
  [ -z "$LOCAL" ] || return 0
  cd "$D"; umask 077; t=$(mktemp); trap 'rm -f "$t"' EXIT
  sum=$(cat .env $(find secrets/owner secrets/app secrets/tls secrets/tls-ca -type f | sort) | sha256sum | cut -d' ' -f1)
  [ "$(cat .keys-saved 2>/dev/null || true)" = "$sum" ] && return 0
  tar czf - .env secrets/owner secrets/app secrets/tls secrets/tls-ca | base64 -w0 > "$t"
  [ "$(stat -c %s "$t")" -lt 65000 ] || die "The keys are too large for Secrets Manager."
  aws secretsmanager put-secret-value --secret-id "$KEYS" --secret-string "file://$t" > /dev/null
  echo "$sum" > .keys-saved
)
load_keys() (
  [ -z "$LOCAL" ] || return 0
  cd "$D"; umask 022; v=$(aws secretsmanager get-secret-value --secret-id "$KEYS" --query SecretString --output text)
  [ "$v" = none ] && return 0
  echo "$v" | base64 -d | tar xzf - --no-same-owner
  chmod 600 .env; echo "Keys brought back from Secrets Manager."
)
unpack() { # code only: students, keys, settings and backups stay
  rm -rf "$D/.new"; mkdir -p "$D/.new"; tar xzf "$1" -C "$D/.new" --no-same-owner
  [ -f "$D/.new/docker-compose.yml" ] && [ -f "$D/.new/aws/compose.yml" ] || die "That is not an EduCRM release."
  find "$D" -mindepth 1 -maxdepth 1 ! -name secrets ! -name backups ! -name anchors ! -name '.env' ! -name '.keys-saved' ! -name .new ! -name '*.tgz' -exec rm -rf {} +
  cp -a "$D/.new/." "$D/"; rm -rf "$D/.new"
}
start() { dc build -q setup && dc up -d --remove-orphans && healthy; }
timer() {
  cp "$D/aws/server.sh" "$BIN.new"; chmod 755 "$BIN.new"; mv "$BIN.new" "$BIN"
  [ -z "$LOCAL" ] || return 0
  printf '[Unit]\nDescription=EduCRM backups to S3 and health numbers\n[Service]\nType=oneshot\nExecStart=%s sync\n' "$BIN" > "$UNITS/educrm-sync.service"
  printf '[Unit]\nDescription=EduCRM sync every 10 minutes\n[Timer]\nOnBootSec=3min\nOnUnitActiveSec=10min\n[Install]\nWantedBy=timers.target\n' > "$UNITS/educrm-sync.timer"
  systemctl daemon-reload; systemctl enable --now educrm-sync.timer
}
name_ok() { [[ $1 =~ ^([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)+[a-z][a-z0-9-]*$ ]] || die "Not a domain name: $1"; }
office_ok() { [[ $1 =~ ^[0-9]{1,3}(\.[0-9]{1,3}){3}/[0-9]{1,2}(,[0-9]{1,3}(\.[0-9]{1,3}){3}/[0-9]{1,2})*$ ]] || die "Write the office address like 203.0.113.7/32"; [[ ,$1 != *,0.0.0.0/* ]] || die "That would open the office check to everyone."; }

case "${1:-}" in
  install) # install FILE [STAFF STUDENT EMAIL OFFICE SAMPLE]
    f=${2:?file}; mkdir -p "$D"; chmod 700 "$D"
    if [ "$#" -ge 7 ]; then name_ok "$3"; name_ok "$4"; [ "$3" != "$4" ] || die "Staff and students need two different names."; office_ok "$6"; [[ $7 = true || $7 = false ]] || die "Sample data is true or false."; fi
    old=; if [ -f "$D/docker-compose.yml" ] && answers; then old=1; echo "Backing up first."; dc exec -T backup node server/backup.ts now; fi
    [ -d "$D/secrets" ] || load_keys
    unpack "$f"
    put COMPOSE_FILE docker-compose.yml:aws/compose.yml; put COMPOSE_PROJECT_NAME educrm
    if [ "$#" -ge 7 ]; then put STAFF_DOMAIN "$3"; put STUDENT_DOMAIN "$4"; put ACME_EMAIL "$5"; put OFFICE_NETWORKS "$6"; put SAMPLE_DATA "$7"; put DEMO_MODE "$7"; fi
    if start; then mv -f "$D/current.tgz" "$D/previous.tgz" 2>/dev/null || true; cp "$f" "$D/current.tgz"
    else
      dc logs --tail 30 app migrate >&2 || true
      if [ -n "$old" ] && [ -f "$D/current.tgz" ]; then echo "The new version did not start. Going back to the old one."; unpack "$D/current.tgz"; start || die "The old version did not start either. Look at: docker compose logs"; die "The old version is running again. The new one was not installed."; fi
      die "EduCRM did not start."
    fi
    timer; save_keys; docker image prune -f > /dev/null; docker builder prune -f --filter until=168h > /dev/null 2>&1 || true
    echo "EduCRM is running." ;;
  sync)
    [ -z "$LOCAL" ] || exit 0
    ok=0; answers && ok=1; age=999
    if aws s3 sync "$D/backups" "s3://$BACKUPS/backups/" --exclude '*' --include 'educrm-*.backup' --size-only --only-show-errors; then
      new=$(ls -t "$D"/backups/educrm-*.backup 2>/dev/null | head -1 || true); [ -z "$new" ] || age=$(( ($(date +%s) - $(stat -c %Y "$new")) / 3600 )); fi
    m() { aws cloudwatch put-metric-data --namespace EduCRM --metric-name "$1" --value "$2" --dimensions "Stack=$STACK"; }
    m Answering "$ok"; m BackupAgeHours "$age"; m DiskUsedPercent "$(df --output=pcent / "$D" | tr -dc "0-9\n" | sort -n | tail -1)"
    [ ! -f "$D/anchors/audit-heads.log" ] || aws s3 cp "$D/anchors/audit-heads.log" "s3://$BACKUPS/anchors/audit-heads.log" --only-show-errors
    save_keys ;;
  office) office_ok "${2:?address}"; put OFFICE_NETWORKS "$2"; dc up -d; healthy; save_keys; echo "Staff can now sign in from $2" ;;
  set) # asks for the value, so it is never in the command history
    n=${2:?name}; [[ $n =~ ^(MAIL|WHATSAPP|EXOTEL|TWILIO|RAZORPAY|META|AI|NVIDIA|TURN)_[A-Z_]+$ ]] || die "Unknown setting: $n"
    read -rsp "Paste $n and press Enter (it stays hidden): " v; echo; v=${v//[[:space:]]/}
    [[ $v != *[\'\"\`\$\#\\]* ]] || die "That does not look right. Nothing changed."
    put "$n" "$v"; dc up -d; healthy; save_keys; echo "$n is saved." ;;
  device) # device "Desk 8 PC" [hours]
    [[ ${2:-} =~ ^[A-Za-z0-9][A-Za-z0-9\ -]{0,39}$ ]] || die "Give the device a simple name, like Desk 8 PC"; [[ ${3:-0} =~ ^[0-9]{1,4}$ ]] || die "Hours must be a number."
    dc run --rm -T setup node setup/setup.mjs device "$2" ${3:+"$3"}; save_keys ;;
  handout)
    if [ -n "$LOCAL" ]; then # a file the person who used sudo can copy to the office
      u=${SUDO_USER:-root}; o=$(getent passwd "$u" | cut -d: -f6)/educrm-devices.tar; (umask 077; cd "$D/secrets/devices" && tar cf "$o" -- *.p12); chown "$u" "$o"; echo "Ready: $o. Delete it after copying."; exit 0; fi
    aws s3 cp "$D/secrets/devices" "s3://$FILES/handout/" --recursive --exclude '*' --include '*.p12' --only-show-errors; echo "Device files are ready to collect." ;;
  backup) dc exec -T backup node server/backup.ts now; "$0" sync ;;
  restore) # restore [FILE]: without a name, the newest one
    [ -z "$LOCAL" ] || set -- restore "${2:-$(ls "$D/backups" | grep "^educrm-.*backup$" | sort | tail -1)}"
    f=${2:-$(aws s3 ls "s3://$BACKUPS/backups/" | awk '{print $4}' | sort | tail -1)}; [[ $f =~ ^educrm-[0-9-]+\.backup$ ]] || die "No such backup."
    [ -f "$D/backups/$f" ] || [ -z "$LOCAL" ] || die "No such backup."
    [ -f "$D/backups/$f" ] || aws s3 cp "s3://$BACKUPS/backups/$f" "$D/backups/$f" --only-show-errors
    dc stop app; dc exec -T backup node server/backup.ts restore "$f"; dc up -d; healthy; echo "Back to $f" ;;
  demo|empty) # demo: sample students. empty: nobody, for real work. Both replace what is there now, after a backup.
    n=$(dc exec -T db psql -U educrm_owner educrm -Atc 'select count(*) from leads where not is_sample' < /dev/null | tr -dc 0-9) || die "The database does not answer. Nothing changed."
    echo "This removes every student and login in the live CRM ($n of the students are not samples). A backup is made first."
    read -rp "Type yes to go on: " v; [ "${v%$'\r'}" = yes ] || die "Nothing changed."
    dc exec -T backup node server/backup.ts now < /dev/null || die "The backup failed. Nothing changed."
    s=true; [ "$1" = demo ] || s=false; put SAMPLE_DATA $s; put DEMO_MODE $s
    dc stop app; dc run --rm -T migrate node server/migrate.ts --reset < /dev/null; dc up -d; healthy || die "EduCRM did not start. Look at: docker compose logs"; save_keys
    if [ "$1" = demo ]; then echo "Sample students are in. Sign in as priya, sameer, neha or vikram @educrm.test."; else echo "The CRM is empty. Sign in as admin@educrm.test."; fi ;;
  exotel) # which office number the Exotel account has, and why the last calls failed. Shows no key and calls nobody.
    f=$(dirname "$0")/exotel.mjs; [ -f "$f" ] || f="$D/aws/exotel.mjs"
    dc exec -T app node --input-type=module - < "$f" || true
    echo "Last errors from Exotel:"; dc logs --no-log-prefix --since 24h app 2>/dev/null | grep '^Exotel [0-9]' | tail -5 || echo "None since the last start." ;;
  video) # a relay, so video also works on mobile data. The firewall of the server must let it through.
    grep -q '^TURN_SECRET=.' "$D/.env" || put TURN_SECRET "$(openssl rand -hex 32)"
    ip=$(curl -4 -fsS --max-time 20 https://checkip.amazonaws.com) || die "This server has no internet."
    own=$(ip -4 route get 1.1.1.1 | sed -n 's/.* src \([0-9.]*\).*/\1/p'); [ "$own" = "$ip" ] || ip="$ip/$own"
    site=$(grep '^STUDENT_DOMAIN=' "$D/.env" | cut -d= -f2-); put TURN_IP "$ip"
    put TURN_URL "turn:$site:3478?transport=udp,turn:$site:3478?transport=tcp"; put COMPOSE_PROFILES video
    dc up -d; healthy; save_keys; sleep 2
    [ -n "$(dc ps -q --status running turn)" ] || { dc logs --tail 10 turn >&2; die "The video relay did not start."; }
    echo "The video relay is on. In the server's firewall, open: UDP 3478, TCP 3478 and UDP 49160-49259." ;;
  template) # lets the office write first on WhatsApp: asks Meta for approval, and switches it on once approved
    val() { grep "^WHATSAPP_$1=" "$D/.env" | cut -d= -f2- || true; }
    [ -n "$(val TOKEN)" ] || die "Connect WhatsApp first."
    id=${2:-$(val ACCOUNT_ID)}; [ -n "$id" ] || read -rp "WhatsApp Business Account ID (from API Setup in Meta), then Enter: " id || true
    id=${id//[^0-9]/}; [ -z "$id" ] || put WHATSAPP_ACCOUNT_ID "$id"
    f=$(dirname "$0")/template.mjs; [ -f "$f" ] || f="$D/aws/template.mjs"
    echo "Asking Meta. This can take three minutes."
    out=$(dc exec -T -e ACCOUNT="$id" app node --input-type=module - < "$f" || true); grep -v '^APPROVED ' <<< "$out" || true
    read -r _ name lang <<< "$(grep '^APPROVED ' <<< "$out" || true)" || true
    if [ -n "${name:-}" ]; then
      if [ "$(val TEMPLATE)" != "$name" ]; then put WHATSAPP_TEMPLATE "$name"; put WHATSAPP_TEMPLATE_LANG "$lang"; dc up -d; healthy; save_keys; fi
      echo "It is on. The office can now write first on WhatsApp."
    fi ;;
  whatsapp) # what is filled in and what Meta sent. Shows no key.
    val() { grep "^WHATSAPP_$1=" "$D/.env" | cut -d= -f2- || true; }
    for n in PHONE_ID TOKEN APP_SECRET VERIFY_TOKEN; do v=$(val $n); echo "$n: ${#v} letters"; done
    site=$(grep '^STUDENT_DOMAIN=' "$D/.env" | cut -d= -f2- || true)
    c=$(printf 'url = "https://%s/hooks/whatsapp?hub.challenge=1&hub.verify_token=%s"\n' "$site" "$(val VERIFY_TOKEN)" | curl -s -m 15 -o /dev/null -w '%{http_code}' -K - || true)
    [ "$c" = 200 ] && echo "Address and verify token: OK" || echo "Address and verify token: NOT OK ($c)"
    c=$(printf 'url = "https://graph.facebook.com/v25.0/%s?fields=display_phone_number"\nheader = "Authorization: Bearer %s"\n' "$(val PHONE_ID)" "$(val TOKEN)" | curl -s -m 15 -K - || true)
    num=$(sed -n 's/.*"display_phone_number":"\([^"]*\)".*/\1/p' <<< "$c"); [ -n "$num" ] && echo "The CRM uses this number: $num" || echo "Meta refused the token or Phone number ID (code $(sed -n 's/.*"code":\([0-9]*\).*/\1/p' <<< "$c"))"
    f=$(dirname "$0")/whatsapp.mjs; [ -f "$f" ] || f="$D/aws/whatsapp.mjs"
    [ -z "$(val TOKEN)" ] || dc exec -T -e ACCOUNT="${2:-}" app node --input-type=module - < "$f" || true
    n=$(dc exec -T db psql -U educrm_owner educrm -Atc "select count(*) from audit_log where action='Unsigned whatsapp message' and at > now()-interval '1 day'" < /dev/null | tr -dc 0-9 || true)
    [ "${n:-0}" = 0 ] || echo "Refused today: $n messages with a wrong signature. The App secret was wrong when they came."
    echo "Last from Meta:"; dc logs --no-log-prefix --since 24h app 2>/dev/null | grep '^WhatsApp from Meta' | tail -5 || echo "Nothing has arrived since the last start. Is the app published, and is messages subscribed?" ;;
  status) dc ps --format 'table {{.Service}}\t{{.Status}}'; answers && echo "EduCRM answers." || echo "EduCRM does NOT answer."; df -h "$D" | tail -1; ls -t "$D/backups" | head -3 ;;
  *) echo "educrm status | backup | restore [file] | device NAME [hours] | handout | office ADDRESS | set NAME | whatsapp [account ID] | template [account ID] | exotel | video | demo | empty" ;;
esac
