#!/bin/bash
# First install on a Lightsail server (Ubuntu 24.04, 2 GB or more). Guide: docs/LIGHTSAIL.md
#   git clone https://github.com/24f3003771/EduCrm.git && cd EduCrm && sudo bash aws/lightsail.sh
# For a new version: git pull, then the same command again.
set -euo pipefail
cd "$(dirname "$0")/.."; here=$(pwd); TGZ=${TGZ:-$here/educrm-release.tgz}
die() { echo "$*" >&2; exit 1; }
ask() { local v; read -rp "$1${2:+ [$2]}: " v; echo "${v:-${2:-}}"; }
[ "$(id -u)" = 0 ] || die "Run it like this: sudo bash aws/lightsail.sh"
if [ -d .git ]; then # a git clone: pack the code from here
  tar czf "$TGZ" --exclude=web/dist aws setup server web Dockerfile .dockerignore docker-compose.yml Caddyfile package.json package-lock.json tsconfig.json
  [ ! -f /data/educrm/current.tgz ] || exec bash aws/server.sh install "$TGZ"
fi
[ -f "$TGZ" ] || die "Copy educrm-release.tgz to this server first."
[ ! -f /data/educrm/current.tgz ] || die "EduCRM is already here. For a new version: sudo educrm install $TGZ"
[ "$(awk '/MemTotal/{print int($2/1024)}' /proc/meminfo)" -ge 1700 ] || die "This server has too little memory. Choose the 2 GB plan or a larger one."

staff=$(ask "Staff address, like crm.example.com"); student=$(ask "Student address, like admissions.example.com")
email=$(ask "Your email, for the HTTPS certificates"); office=$(ask "Office internet address, like 203.0.113.7/32")
sample=$(ask "Start with invented sample students? yes or no" no); [ "$sample" = yes ] && sample=true || sample=false

# Asking for certificates before the names point here fails, and too many failures block new tries for a while.
ip=$(curl -4 -fsS --max-time 20 https://checkip.amazonaws.com) || die "This server has no internet."
for name in "$staff" "$student"; do
  while got=$(getent ahostsv4 "$name" | awk '{print $1}' | sort -u | tr '\n' ' ') || true; [ "$got" != "$ip " ]; do
    echo "$name must point to $ip. Now it points to: ${got:-nothing}"
    [ "$(ask "Fix the A record, wait five minutes and press Enter, or type stop")" != stop ] || die "Nothing was installed. Run this again when the names are ready."
  done; echo "$name points here."
done

export DEBIAN_FRONTEND=noninteractive
if ! command -v docker > /dev/null; then
  echo "Preparing the server. This takes a few minutes."
  [ -f /swapfile ] || { fallocate -l 2G /swapfile; chmod 600 /swapfile; mkswap /swapfile > /dev/null; swapon /swapfile; echo "/swapfile none swap sw 0 0" >> /etc/fstab; }
  # A new server can still be updating itself, so wait for that.
  apt-get -o DPkg::Lock::Timeout=600 update -q > /dev/null; apt-get -o DPkg::Lock::Timeout=600 install -yq docker.io docker-compose-v2 docker-buildx > /dev/null
  # Security updates restart the server at 3:30 at night in India when they need to.
  printf 'Unattended-Upgrade::Automatic-Reboot "true";\nUnattended-Upgrade::Automatic-Reboot-Time "22:00";\n' > /etc/apt/apt.conf.d/60educrm
fi
echo "LOCAL=1" > /etc/educrm.conf
echo "Installing EduCRM. This takes 5 to 10 minutes."
bash aws/server.sh install "$TGZ" "$staff" "$student" "$email" "$office" "$sample"
echo; echo "Staff:    https://$staff"; echo "Students: https://$student"; echo "Next: sudo educrm handout"
