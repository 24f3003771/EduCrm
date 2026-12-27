#!/bin/bash
# Walks through aws/educrm.sh with a pretend AWS, and runs what it sends to the server in a plain sh, as AWS does.
set -uo pipefail; bad=0; is() { if grep -qF -- "$2" <<< "$3"; then echo "ok   $1"; else echo "FAIL $1: wanted [$2] in: $3"; bad=1; fi; }
mkdir -p /w/bin /w/repo /s3/files /data; cp -r /code/aws /w/repo/; cp /code/educrm-release.tgz /w/repo/; cd /w/repo || exit 1
cat > /w/bin/aws <<'S'
#!/bin/bash
echo "$*" >> /s3/calls
case "$1 $2" in
  "sts get-caller-identity") echo 111122223333 ;;
  "cloudformation describe-stacks") [ -f /s3/stack ] || exit 254; case "$*" in *Ip*) echo 203.0.113.50 ;; *"'Server'"*) echo i-0abc ;; *"'Files'"*) echo files ;; *AmiId*) echo ami-old ;; esac ;;
  "cloudformation deploy") touch /s3/stack ;;
  "ssm get-parameter") echo ami-new ;;
  "ssm describe-instance-information") echo Online ;;
  "ssm send-command") while [ $# -gt 0 ]; do [ "$1" = --parameters ] && jq -r '.commands[0]' <<< "$2" > /s3/cmd; shift; done; if grep -q educrm.ready /s3/cmd; then echo ready > /s3/out; echo Success > /s3/st; elif env -u HOME sh /s3/cmd > /s3/out 2>&1; then echo Success > /s3/st; else echo Failed > /s3/st; fi; echo cmd-1 ;;
  "ssm get-command-invocation") case "$*" in *Status*) cat /s3/st ;; *) cat /s3/out ;; esac ;;
  "s3 cp") a=${3/s3:\/\//\/s3\/}; b=${4/s3:\/\//\/s3\/}; mkdir -p "$(dirname "$b")"; cp "$a" "$b" ;;
esac
S
printf '#!/bin/sh\nfor a in "$@"; do echo "[$a]"; done\n' > /w/bin/educrm; chmod +x /w/bin/*; cp /w/bin/* /usr/local/bin/; echo 'FILES=files' > /etc/educrm.conf
# the server's own script is replaced by one that shows what it was given
mkdir -p /w/pack/aws; tar xzf educrm-release.tgz -C /w/pack; printf 'for a in "$@"; do echo "[$a]"; done\n' > /w/pack/aws/server.sh; tar czf educrm-release.tgz -C /w/pack .  --transform 's|^\./||'
export POLL=0 AWS_REGION=ap-south-1
o=$(printf 'crm.example.com\napply.example.com\nme@example.com\n203.0.113.7/32\nno\n30\nno\n' | bash aws/educrm.sh up 2>&1); is "nothing is made without a yes" "Nothing was created." "$o"; [ ! -f /s3/stack ] && echo "ok   no stack" || bad=1
o=$(printf 'crm.example.com\napply.example.com\nme@example.com\n203.0.113.7/32\nyes\n30\nyes\n\n' | bash aws/educrm.sh up 2>&1); is "up finishes" "Students: https://apply.example.com" "$o"; is "the address is shown" "203.0.113.50" "$o"
for a in crm.example.com apply.example.com me@example.com 203.0.113.7/32 true; do is "the server is given $a" "[$a]" "$o"; done
is "the first image is the newest" "AmiId=ami-new" "$(cat /s3/calls)"
o=$(bash aws/educrm.sh up 2>&1 < /dev/null); is "a second up is refused" "already here" "$o"
o=$(bash aws/educrm.sh update 2>&1); is "update installs" "[install]" "$o"
o=$(printf 'crm.example.com\napply.example.com\nme@example.com\n203.0.113.7/32\nyes\n30\nyes\n\n' | AGAIN=1 bash aws/educrm.sh up 2>&1); is "trying again keeps the same image, so the server is not replaced" "AmiId=ami-old" "$(grep 'cloudformation deploy' /s3/calls | tail -1)"
o=$(bash aws/educrm.sh device "Desk 8 PC" 4 2>&1); is "a name with spaces stays whole" "[Desk 8 PC]" "$o"
o=$(bash aws/educrm.sh device 'x; touch /s3/hacked' 2>&1); [ ! -f /s3/hacked ] && echo "ok   a strange name runs nothing" || { echo "FAIL strange name ran"; bad=1; }
exit $bad
