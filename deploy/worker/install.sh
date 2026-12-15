#!/usr/bin/env bash
# Puts a new version of the bridge on the machine that runs Claude for the
# calls, and restarts it there. whisper, its models, Claude Code, the keys
# and the archive in ~/jdmeet stay as they are.
#   WORKER_HOST=user@address ./deploy/worker/install.sh
set -e
cd "$(dirname "$0")/../.."
HOST=${WORKER_HOST:?set WORKER_HOST to user@address}
LIB=${JDBASIC_LIB:?set JDBASIC_LIB to the lib folder of jdBasic}
SSH="ssh -o BatchMode=yes -o ConnectTimeout=8 $HOST"
STAGE=$(mktemp -d); trap 'rm -rf "$STAGE"' EXIT
mkdir "$STAGE/app" "$STAGE/lib" "$STAGE/units"
cp bridge.jdb prompt_live.txt prompt_minutes.txt deploy/worker/bridge.json "$STAGE/app/"
cp "$LIB"/*.jdb "$STAGE/lib/"; cp deploy/worker/*.service "$STAGE/units/"
find "$STAGE" -type f -exec sed -i 's/\r$//' {} +
tar -C "$STAGE" -cf - . | $SSH 'bash -c "
set -e
mkdir -p -m 700 ~/jdmeet ~/jdmeet/archive; mkdir -p ~/.config/systemd/user
tar -C ~/jdmeet -xf -
sed -i s,@HOME@,\$HOME,g ~/jdmeet/app/bridge.json
mv ~/jdmeet/units/*.service ~/.config/systemd/user/; rmdir ~/jdmeet/units
systemctl --user daemon-reload
if systemctl --user is-enabled -q jdmeet-bridge 2>/dev/null; then systemctl --user restart jdmeet-bridge; sleep 3; systemctl --user is-active jdmeet-whisper jdmeet-tunnel jdmeet-bridge; fi"'
