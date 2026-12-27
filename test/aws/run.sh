#!/bin/bash
# Installs the AWS version on a pretend server: real Linux Docker, pretend AWS, no account and no cost. Takes about five minutes.
# Run: npm run test:aws
set -uo pipefail
export MSYS_NO_PATHCONV=1; cd "$(dirname "$0")/../.."; here=$(pwd -W 2>/dev/null || pwd); N=educrm-awstest; bad=0
clean() { docker rm -f $N $N-out > /dev/null 2>&1; docker volume rm $N > /dev/null 2>&1; docker network rm $N > /dev/null 2>&1; }
[ -z "$(docker ps -aq -f name=^$N$)" ] || { echo "The AWS test is already running."; exit 1; }
docker run --rm -v "$here:/code:ro" educrm-app sh -c "apk add -q bash jq coreutils tar >/dev/null 2>&1; bash /code/test/aws/cloudshell.sh" || bad=1
trap clean EXIT; [ -f educrm-release.tgz ] || { echo "Pack first: & .\\aws\\pack.ps1"; exit 1; }
docker network create --subnet 10.77.0.0/24 $N > /dev/null
docker run -d --privileged --name $N --network $N --ip 10.77.0.2 -v $N:/data -v "$here/test/aws:/t:ro" -v "$here/educrm-release.tgz:/rel/educrm-release.tgz:ro" -e DOCKER_TLS_CERTDIR= docker:dind --data-root /data/docker > /dev/null
for i in $(seq 40); do docker exec $N docker info > /dev/null 2>&1 && break; sleep 1; done
docker save postgres:17-alpine caddy:2-alpine | docker exec -i $N docker load -q # the PC has these already
in_() { docker exec $N "$@" || bad=1; }
visit() { docker run --rm --network $N --ip "$1" -v "$here/test/aws:/t:ro" -v "$2:/sec:ro" educrm-app node /t/client.mjs 10.77.0.2 /sec "$3" || bad=1; }
tmp="$here/test/aws/.secrets"; rm -rf "$tmp"
docker exec $N sh -c 'apk add -q bash' ; in_ bash /t/inside.sh prepare
in_ bash /t/inside.sh install 10.77.0.10/32
docker cp -q $N:/data/educrm/secrets "$tmp"; visit 10.77.0.10 "$tmp" allowed; visit 10.77.0.99 "$tmp" outside
in_ bash /t/inside.sh daily; in_ bash /t/inside.sh badupdate; in_ bash /t/inside.sh lost 10.77.0.10/32; visit 10.77.0.10 "$tmp" allowed
rm -rf "$tmp"; [ $bad = 0 ] && echo "AWS test: everything passed." || echo "AWS test: something FAILED."; exit $bad
