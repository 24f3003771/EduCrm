#!/bin/bash
# Runs inside the pretend server. Each part is one thing that can happen to a real one.
set -uo pipefail
export EDUCRM_CONF=/etc/educrm.conf WAIT=60; bad=0
is() { if [ "$2" = "$3" ]; then echo "ok   $1"; else echo "FAIL $1: got $2, wanted $3"; bad=1; fi; }
S="bash /data/in/aws/server.sh"; [ -x /usr/local/bin/educrm ] && S=educrm
sql() { (cd /data/educrm && docker compose exec -T db psql -U educrm_owner educrm -Atc "$1"); }
case $1 in
  prepare) apk add -q bash coreutils tar curl >/dev/null; printf 'BACKUPS=bk\nFILES=files\nKEYS=k\nSTACK=educrm\nexport AWS_DEFAULT_REGION=ap-south-1\n' > /etc/educrm.conf
    mkdir -p /s3 /data/in /etc/systemd/system; cp /t/aws /usr/local/bin/aws; printf '#!/bin/sh\necho "$@" >> /s3/systemctl.log\n' > /usr/local/bin/systemctl; chmod +x /usr/local/bin/{aws,systemctl}
    cp /rel/educrm-release.tgz /data/in/r.tgz; cd /data/in; tar xzf r.tgz aws/server.sh ;;
  install) $S install /data/in/r.tgz staff.educrm.localhost apply.educrm.localhost me@example.com "$2" true 2>&1 | tail -5; is "480 sample students" "$(sql "select count(*)>=480 from leads")" t
    is "the timer is on" "$(grep -c 'enable --now' /s3/systemctl.log)" 1; is ".env is private" "$(stat -c %a /data/educrm/.env)" 600 ;;
  daily) sql "update leads set city='Testpur' where id=(select min(id) from leads)" >/dev/null; $S backup | tail -1; $S device "Desk 8 PC" | tail -2; $S handout; $S status | tail -6
    for i in $(seq 75); do [ -s /data/educrm/anchors/audit-heads.log ] && break; sleep 1; done; $S sync # the app writes this file once a minute
    is "backups are in S3" "$(ls /s3/bk/backups | grep -c '^educrm-')" "$(ls /data/educrm/backups | grep -c '^educrm-')"; is "the audit log head is in S3" "$(test -s /s3/bk/anchors/audit-heads.log && echo yes)" yes; is "device files are ready" "$(ls /s3/files/handout | grep -c desk-8-pc.p12)" 1
    is "no device file among the saved keys" "$(base64 -d /s3/secret | tar tzf - | grep -c 'secrets/devices')" 0; is "the backup key is among them" "$(base64 -d /s3/secret | tar tzf - | grep -c backup_key)" 1
    is "bad office address is refused" "$($S office '0.0.0.0/0' 2>&1)" "That would open the office check to everyone."; is "bad device name is refused" "$($S device 'x;reboot' >/dev/null 2>&1; echo $?)" 1
    echo "nvapi-test" | $S set NVIDIA_API_KEY | tail -1; is "a key is saved" "$(grep -c '^NVIDIA_API_KEY=nvapi-test$' /data/educrm/.env)" 1; echo "" | $S set NVIDIA_API_KEY > /dev/null ;;
  badupdate) cd /data/in; rm -rf b; mkdir b; tar xzf r.tgz -C b; echo 'throw new Error("broken on purpose")' > b/server/main.ts; tar czf bad.tgz -C b $(ls -A b); WAIT=12 $S install /data/in/bad.tgz 2>&1 | grep -v '|' | tail -3
    is "the old version answers again" "$(cd /data/educrm && docker compose exec -T app wget -qO- http://127.0.0.1:3001/p/start | grep -c demo)" 1; is "students are still there" "$(sql "select count(*) from leads where city='Testpur'")" 1 ;;
  lost) (cd /data/educrm && docker compose down -v >/dev/null 2>&1); rm -rf /data/educrm /usr/local/bin/educrm; S="bash /data/in/aws/server.sh"
    $S install /data/in/r.tgz staff.educrm.localhost apply.educrm.localhost me@example.com "$2" false 2>&1 | tail -3; is "the new server starts empty" "$(sql "select count(*) from leads")" 0
    educrm restore 2>&1 | tail -2; is "students are back from S3" "$(sql "select count(*) from leads where city='Testpur'")" 1; is "their numbers can be opened with the saved keys" "$(sql "select count(*)>0 from contact_vault")" t ;;
esac
exit $bad
