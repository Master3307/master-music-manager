#!/usr/bin/env bash
# Brings the demo up to the newest master and restarts it (run by demo-hook.mjs as the demo user; the restart is allowed by sudoers).
set -Eeuo pipefail
cd "$(dirname "$0")/.."
git fetch -q origin master
git reset -q --hard origin/master
pnpm install --frozen-lockfile >/dev/null
pnpm build >/dev/null
node scripts/demo-seed.mjs "$(dirname "$PWD")/seed" >/dev/null # tags, covers and lyrics come from demo/catalog.json
sudo -n /bin/systemctl restart mmm-demo
echo "demo updated to $(git rev-parse --short HEAD)"
