#!/bin/bash
# Runs inside the pretend Lightsail server. There is no aws command here, so any use of it fails the test.
set -uo pipefail; export WAIT=60; bad=0
is() { if [ "$2" = "$3" ]; then echo "ok   $1"; else echo "FAIL $1: got $2, wanted $3"; bad=1; fi; }
sql() { (cd /data/educrm && docker compose exec -T db psql -U educrm_owner educrm -Atc "$1"); }
case $1 in
  install) mkdir -p /home/u; cp /rel/educrm-release.tgz /home/u; cd /home/u; tar xzf educrm-release.tgz aws
    mkdir -p clone/.git; tar xzf educrm-release.tgz -C clone; cd clone # like a git clone: code, and no release file
    # The first DNS answer is wrong on purpose. Later answers are right.
    printf '#!/bin/sh\necho 10.78.0.2\n' > /usr/local/bin/curl
    printf '#!/bin/sh\n[ "$1" = passwd ] && { echo root:x:0:0:root:/root:/bin/sh; exit; }\nif [ -f /tmp/asked ]; then echo "10.78.0.2 STREAM"; else touch /tmp/asked; echo "9.9.9.9 STREAM"; fi\n' > /usr/local/bin/getent; chmod +x /usr/local/bin/curl /usr/local/bin/getent
    a='staff.educrm.localhost\napply.educrm.localhost\nme@example.com\n10.78.0.10/32\nyes\n'
    printf "${a}stop\n" | bash aws/lightsail.sh > /tmp/o 2>&1; is "a wrong DNS record stops the install" "$(grep -c 'Nothing was installed' /tmp/o)$(ls /data/educrm 2>/dev/null)" 1
    rm /tmp/asked; printf "$a\n" | bash aws/lightsail.sh > /tmp/o 2>&1; tail -4 /tmp/o; is "the wrong record was shown" "$(grep -c 'Now it points to: 9.9.9.9' /tmp/o)" 1
    is "480 sample students" "$(sql "select count(*)>=480 from leads")" t; is ".env is private" "$(stat -c %a /data/educrm/.env)" 600
    is "a second first-install is refused" "$(cd /home/u; bash aws/lightsail.sh 2>&1 | grep -c 'already here')" 1 ;;
  daily) sql "update leads set city='Testpur' where id=(select min(id) from leads)" > /dev/null; educrm backup | tail -1; sql "update leads set city='Wrong' where city='Testpur'" > /dev/null
    educrm restore | tail -1; is "restore brings the data back" "$(sql "select count(*) from leads where city='Testpur'")" 1
    is "a missing backup is refused" "$(educrm restore educrm-2020-01-01.backup 2>&1)" "No such backup."
    educrm device "Desk 8 PC" | tail -1; educrm handout; is "device files are packed" "$(tar tf /root/educrm-devices.tar | grep -c desk-8-pc.p12)" 1; is "the pack is private" "$(stat -c %a /root/educrm-devices.tar)" 600
    educrm office 10.78.0.10/32; (cd /home/u/clone; bash aws/lightsail.sh | tail -1); is "students stay after an update" "$(sql "select count(*) from leads where city='Testpur'")" 1; educrm status | tail -5
    printf 'abc123word\n' | educrm set WHATSAPP_VERIFY_TOKEN | tail -1; w=$(educrm whatsapp); is "the WhatsApp check counts letters and shows no key" "$(grep -c 'VERIFY_TOKEN: 10 letters' <<< "$w") $(grep -c abc123word <<< "$w")" "1 0"
    is "demo without a yes changes nothing" "$(echo no | educrm demo 2>&1 | tail -1) $(sql "select count(*) from leads where city='Testpur'")" "Nothing changed. 1"
    echo yes | educrm empty | tail -1; is "empty leaves nobody and two logins" "$(sql "select (select count(*) from leads)||' '||(select count(*) from users)")" "0 2"
    echo yes | educrm demo | tail -1; is "demo brings fresh sample students" "$(sql "select count(*)>=480 and max(created_at)>now()-interval '1 day' from leads")" t; is "Priya can sign in again" "$(sql "select count(*) from users where email='priya@educrm.test'")" 1 ;;
esac
exit $bad
