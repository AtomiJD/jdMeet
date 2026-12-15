#!/usr/bin/env bash
# Puts a new version of the app on the box: stages it, runs meet_test.jdb
# there with the box's own runtime, switches, checks, and goes back to the
# version before when the check fails. Config of nginx, coturn and the
# firewall is not touched.
#   MEET_HOST=user@address ./deploy/deploy.sh
set -e
cd "$(dirname "$0")/.."
HOST=${MEET_HOST:?set MEET_HOST to user@address of the box}
LIB=${JDBASIC_LIB:?set JDBASIC_LIB to the lib folder of jdBasic}
SSH="ssh -o BatchMode=yes $HOST"
STAGE=$(mktemp -d); trap 'rm -rf "$STAGE"' EXIT
mkdir "$STAGE/lib"; cp -r ./*.jdb static "$STAGE/"; cp deploy/meet.json "$STAGE/"
for m in jdweb tmpl secret testkit; do cp "$LIB/$m.jdb" "$STAGE/lib/"; done
# older runtimes do not know the type name VARIANT
find "$STAGE" -name '*.jdb' -exec sed -i -E 's/ AS VARIANT//g; s/\r$//' {} +
tar -C "$STAGE" -cf - . | $SSH 'rm -rf ~/jdmeet_stage && mkdir -m 700 ~/jdmeet_stage && tar -C ~/jdmeet_stage -xf -'
$SSH 'bash -s' <<'REMOTE'
set -e
cd ~/jdmeet_stage
cp /opt/jdmeet/jdBasic .
JDBASIC_PATH=$PWD/lib timeout 90 ./jdBasic meet_test.jdb > test.log 2>&1 || { grep -v '  ok  ' test.log; echo "test failed, nothing changed"; exit 1; }
tail -1 test.log
sudo -n rm -rf /opt/jdmeet.prev; sudo -n cp -a /opt/jdmeet /opt/jdmeet.prev
sudo -n install -m 644 -o root -g root meet.jdb hmacsha1.jdb add_host.jdb meet.json lib/jdweb.jdb lib/tmpl.jdb lib/secret.jdb /opt/jdmeet/
sudo -n install -m 644 -o root -g root static/* /opt/jdmeet/static/
sudo -n systemctl restart jdmeet; sleep 3
if [ "$(curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:8130/)" = 200 ] && curl -sI http://127.0.0.1:8130/ -X GET | grep -qi '^content-security-policy:'; then
    echo "jdMeet is live"
else
    sudo -n rm -rf /opt/jdmeet; sudo -n mv /opt/jdmeet.prev /opt/jdmeet; sudo -n systemctl restart jdmeet; echo "check failed, the version before is back"; exit 1
fi
rm -rf ~/jdmeet_stage
REMOTE
