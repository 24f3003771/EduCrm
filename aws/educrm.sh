#!/bin/bash
# Runs in AWS CloudShell. Start here:  bash aws/educrm.sh up
set -euo pipefail
cd "$(dirname "$0")/.."
STACK=${STACK:-educrm}; TGZ=${TGZ:-educrm-release.tgz}
die() { echo "$*" >&2; exit 1; }
out() { aws cloudformation describe-stacks --stack-name "$STACK" --query "Stacks[0].Outputs[?OutputKey=='$1'].OutputValue" --output text; }
ask() { local v; read -rp "$1${2:+ [$2]}: " v; echo "${v:-${2:-}}"; }
# Runs one command on the server and shows what it said.
on() {
  local id s i server; server=$(out Server)
  id=$(aws ssm send-command --instance-ids "$server" --document-name AWS-RunShellScript --parameters "$(jq -n --arg c "$1" '{commands:[$c],executionTimeout:["3000"]}')" --query Command.CommandId --output text)
  for i in $(seq 900); do sleep "${POLL:-4}"; s=$(aws ssm get-command-invocation --command-id "$id" --instance-id "$server" --query Status --output text 2>/dev/null || echo Pending); case $s in Pending|InProgress|Delayed) ;; *) break ;; esac; done
  aws ssm get-command-invocation --command-id "$id" --instance-id "$server" --query '[StandardOutputContent,StandardErrorContent]' --output text
  [ "$s" = Success ] || die "That did not work ($s)."
}
ready() { local i; echo "Waiting for the server to be ready. The first time takes about five minutes."
  for i in $(seq 90); do [ "$(aws ssm describe-instance-information --filters "Key=InstanceIds,Values=$(out Server)" --query 'InstanceInformationList[0].PingStatus' --output text)" = Online ] && break; sleep "${POLL:-10}"; done
  on 'for i in $(seq 90); do [ -f /etc/educrm.ready ] && exit 0; sleep 10; done; tail -20 /var/log/cloud-init-output.log; exit 1'; }
send() { [ -f "$TGZ" ] || die "Upload $TGZ first (Actions > Upload file)."; R="releases/$(date -u +%Y%m%d-%H%M%S).tgz"; aws s3 cp "$TGZ" "s3://$(out Files)/$R" --only-show-errors; }
install() { # the arguments are quoted for the server's shell
  send; local a=; [ "$#" = 0 ] || a=$(printf ' %q' "$@")
  echo "Installing. This takes a few minutes."
  on "set -e; export HOME=/root PATH=\$PATH:/snap/bin; . /etc/educrm.conf; mkdir -p /data/in; cd /data/in; aws s3 cp s3://\$FILES/$R r.tgz --only-show-errors; tar xzf r.tgz aws/server.sh; bash aws/server.sh install /data/in/r.tgz$a"; }

case "${1:-}" in
  up)
    who=$(aws sts get-caller-identity --query Account --output text); region=${AWS_REGION:-${AWS_DEFAULT_REGION:-}}
    echo "AWS account $who, region $region. Mumbai is ap-south-1."
    ! aws cloudformation describe-stacks --stack-name "$STACK" > /dev/null 2>&1 || [ -n "${AGAIN:-}" ] || die "EduCRM is already here. For a new version: bash aws/educrm.sh update. If the first install stopped halfway: AGAIN=1 bash aws/educrm.sh up"
    staff=$(ask "Staff address, like crm.example.com"); student=$(ask "Student address, like admissions.example.com")
    email=$(ask "Your email, for warnings and certificates"); office=$(ask "Office internet address, like 203.0.113.7/32 (open checkip.amazonaws.com on the office PC)")
    sample=$(ask "Start with invented sample students? yes or no" no); [ "$sample" = yes ] && sample=true || sample=false
    budget=$(ask "Warn me above how many US dollars a month?" 30)
    echo; echo "This creates a server that costs money every hour until you delete it. See docs/AWS.md for the cost."
    [ "$(ask 'Type yes to create it')" = yes ] || die "Nothing was created."
    ami=$(aws ssm get-parameter --name /aws/service/canonical/ubuntu/server/24.04/stable/current/arm64/hvm/ebs-gp3/ami-id --query Parameter.Value --output text)
    ! was=$(aws cloudformation describe-stacks --stack-name "$STACK" --query "Stacks[0].Parameters[?ParameterKey=='AmiId'].ParameterValue" --output text 2>/dev/null) || ami=${was:-$ami}
    aws cloudformation deploy --stack-name "$STACK" --template-file aws/template.yaml --capabilities CAPABILITY_IAM --no-fail-on-empty-changeset --parameter-overrides "AmiId=$ami" "AlertEmail=$email" "BudgetUsd=$budget"
    aws cloudformation update-termination-protection --stack-name "$STACK" --enable-termination-protection > /dev/null
    echo; echo "Now, where you bought the domain, add two A records:"; echo "  $staff    ->  $(out Ip)"; echo "  $student  ->  $(out Ip)"
    ask "Press Enter when both are saved" > /dev/null
    ready
    if [ -n "${OLD_KEYS:-}" ] && [ -n "${OLD_BACKUPS:-}" ]; then # a new server that takes over from a lost one
      echo "Bringing the keys and backups of the old server."; t=$(mktemp); chmod 600 "$t"; aws secretsmanager get-secret-value --secret-id "$OLD_KEYS" --query SecretString --output text > "$t"
      aws secretsmanager put-secret-value --secret-id "$(out Keys)" --secret-string "file://$t" > /dev/null; rm -f "$t"; aws s3 sync "s3://$OLD_BACKUPS/backups/" "s3://$(out Backups)/backups/" --only-show-errors
      last=$(aws s3 ls "s3://$OLD_BACKUPS/backups/" | awk '{print $4}' | sort | tail -1)
    fi
    install "$staff" "$student" "$email" "$office" "$sample"; [ -z "${last:-}" ] || on "educrm restore $last"
    echo; echo "Staff:    https://$staff"; echo "Students: https://$student"; echo "Next: bash aws/educrm.sh handout" ;;
  update) install ;;
  handout) on "educrm handout"; mkdir -p ~/educrm-devices; aws s3 mv "s3://$(out Files)/handout/" ~/educrm-devices/ --recursive --only-show-errors; ls ~/educrm-devices; (cd ~ && tar cf educrm-devices.tar educrm-devices); echo "Download it with Actions > Download file: educrm-devices.tar. Then delete it here: rm -r ~/educrm-devices*" ;;
  device|office|backup|restore|status) c=$(printf ' %q' "$@"); on "educrm$c" ;;
  shell) aws ssm start-session --target "$(out Server)" ;;
  *) echo "bash aws/educrm.sh up | update | status | device NAME [hours] | handout | office ADDRESS | backup | restore [file] | shell" ;;
esac
