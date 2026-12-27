#!/bin/bash
# Installs the Lightsail version on a pretend server: real Linux Docker, no account and no cost. Run: npm run test:lightsail
set -uo pipefail
export MSYS_NO_PATHCONV=1; cd "$(dirname "$0")/../.."; here=$(pwd -W 2>/dev/null || pwd); N=educrm-lstest; bad=0; tmp="$here/test/aws/.secrets-ls"
clean() { docker rm -f $N > /dev/null 2>&1; docker volume rm $N > /dev/null 2>&1; docker network rm $N > /dev/null 2>&1; rm -rf "$tmp"; }
[ -z "$(docker ps -aq -f name=^$N$)" ] || { echo "The Lightsail test is already running."; exit 1; }
trap clean EXIT; docker network create --subnet 10.78.0.0/24 $N > /dev/null
docker run -d --privileged --name $N --network $N --ip 10.78.0.2 -p 127.0.0.1:20022:22 -v $N:/data -v "$here/test/aws:/t:ro" -v "$here/educrm-release.tgz:/rel/educrm-release.tgz:ro" -e DOCKER_TLS_CERTDIR= docker:dind --data-root /data/docker > /dev/null
for i in $(seq 40); do docker exec $N docker info > /dev/null 2>&1 && break; sleep 1; done
docker save postgres:17-alpine caddy:2-alpine | docker exec -i $N docker load -q > /dev/null
visit() { docker run --rm --network $N --ip "$1" -v "$here/test/aws:/t:ro" -v "$tmp:/sec:ro" educrm-app node /t/client.mjs 10.78.0.2 /sec "$2" || bad=1; }
docker exec $N sh -c 'apk add -q bash coreutils tar'; docker exec $N bash /t/lightsail-inside.sh install || bad=1
docker cp -q $N:/data/educrm/secrets "$tmp"; docker exec $N bash /t/lightsail-inside.sh daily || bad=1
visit 10.78.0.10 allowed; visit 10.78.0.99 outside
# The office PC script, on Windows, against the same server and a certificate store of its own.
if command -v powershell > /dev/null; then
  k="$tmp/pem"; ssh-keygen -q -t ed25519 -N '' -f "$k"; docker exec $N apk add -q openssh sudo shadow
  docker exec -i $N sh -c 'adduser -D ubuntu; usermod -p "*" ubuntu; echo "ubuntu ALL=(ALL) NOPASSWD:ALL" > /etc/sudoers.d/u; mkdir -p /home/ubuntu/.ssh; cat > /home/ubuntu/.ssh/authorized_keys; chown -R ubuntu /home/ubuntu/.ssh; chmod 700 /home/ubuntu/.ssh; rm -f /usr/local/bin/getent; ssh-keygen -A > /dev/null; /usr/sbin/sshd' < "$k.pub"
  powershell -NoProfile -ExecutionPolicy Bypass -File test/aws/live-pc-test.ps1 "$k" < /dev/null || bad=1
fi
[ $bad = 0 ] && echo "Lightsail test: everything passed." || echo "Lightsail test: something FAILED."; exit $bad
