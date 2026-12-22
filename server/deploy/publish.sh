#!/bin/sh
# Installs or updates Helios on the online server, from this computer (needs `npm run services` for the tests).
#   sh deploy/publish.sh <ssh host> <public IP address>
set -eu
[ $# -eq 2 ] || { echo "usage: publish.sh <ssh host> <public IP address>" >&2; exit 2; }
cd "$(dirname "$0")/.."
npm run -s typecheck
npm test >/dev/null || { echo "tests failed: nothing was sent" >&2; exit 1; }
npm run -s build
tar -cz schema.sql grafana deploy -C dist helios-server.cjs fake-tracker.cjs |
  ssh "$1" 'rm -rf ~/helios-release && mkdir -m 700 ~/helios-release && tar -xz -C ~/helios-release'
ssh "$1" "sudo sh ~/helios-release/deploy/install.sh '$2'"
