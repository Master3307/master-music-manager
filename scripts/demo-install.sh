#!/usr/bin/env bash
# Sets up the public demo on a small Debian/Ubuntu machine or container (run as root). See docs/demo.md.
#   CF_TUNNEL_TOKEN=…  (optional) Cloudflare tunnel token: runs cloudflared as a service
#   HOOK_SECRET=…      (optional) GitHub webhook secret: the demo then updates itself on every push to master
#   DEMO_URL=https://demo-mmm.master3307.org
set -Eeuo pipefail
[ "$(id -u)" -eq 0 ] || { echo "Run as root" >&2; exit 1; }
U=mmmdemo; HOME_DIR=/opt/mmm-demo; DATA=/var/lib/mmm-demo
export DEBIAN_FRONTEND=noninteractive
apt-get update -qq && apt-get install -y -qq curl git ca-certificates build-essential python3 ffmpeg sudo >/dev/null
command -v node >/dev/null && node -v | grep -qE '^v(2[2-9]|[3-9])' || { curl -fsSL https://deb.nodesource.com/setup_22.x | bash - >/dev/null; apt-get install -y -qq nodejs >/dev/null; }
corepack enable >/dev/null 2>&1 || npm i -g pnpm >/dev/null
id $U >/dev/null 2>&1 || useradd --system --create-home --home-dir $HOME_DIR --shell /usr/sbin/nologin $U
[ -d $HOME_DIR/.git ] || sudo -u $U git clone -q https://github.com/Master3307/master-music-manager "$HOME_DIR/app"
APP=$HOME_DIR/app
sudo -u $U bash -c "cd $APP && pnpm install --frozen-lockfile >/dev/null && pnpm build >/dev/null && node scripts/demo-seed.mjs $HOME_DIR/seed"
install -d -o $U -g $U $DATA/data $DATA/library; touch $DATA/data/.demo $DATA/library/.demo; chown $U:$U $DATA/data/.demo $DATA/library/.demo
cat > /etc/systemd/system/mmm-demo.service <<UNIT
[Unit]
Description=Master Music Manager public demo
After=network-online.target
[Service]
User=$U
WorkingDirectory=$APP
Environment=MMM_DEMO=1 MMM_HOST=127.0.0.1 MMM_PORT=4545 MMM_DATA_DIR=$DATA/data MMM_DEMO_LIBRARY=$DATA/library MMM_DEMO_SEED=$HOME_DIR/seed MMM_DEMO_URL=${DEMO_URL:-}
ExecStart=$(command -v node) server/src/index.js
Restart=always
RestartSec=3
MemoryMax=700M
TasksMax=200
NoNewPrivileges=yes
ProtectSystem=strict
ReadWritePaths=$DATA
PrivateTmp=yes
[Install]
WantedBy=multi-user.target
UNIT
echo "$U ALL=(root) NOPASSWD: /bin/systemctl restart mmm-demo" > /etc/sudoers.d/mmm-demo; chmod 440 /etc/sudoers.d/mmm-demo
systemctl daemon-reload; systemctl enable --now mmm-demo >/dev/null
if [ -n "${HOOK_SECRET:-}" ]; then
  cat > /etc/systemd/system/mmm-demo-hook.service <<UNIT
[Unit]
Description=Demo auto-update (GitHub webhook)
[Service]
User=$U
WorkingDirectory=$APP
Environment=MMM_HOOK_SECRET=$HOOK_SECRET
ExecStart=$(command -v node) scripts/demo-hook.mjs
Restart=always
[Install]
WantedBy=multi-user.target
UNIT
  chmod 600 /etc/systemd/system/mmm-demo-hook.service
  systemctl daemon-reload; systemctl enable --now mmm-demo-hook >/dev/null
fi
if [ -n "${CF_TUNNEL_TOKEN:-}" ]; then
  curl -fsSL -o /tmp/cloudflared.deb "https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-linux-$(dpkg --print-architecture).deb" && dpkg -i /tmp/cloudflared.deb >/dev/null
  cloudflared service install "$CF_TUNNEL_TOKEN" >/dev/null
fi
echo "Demo is running on 127.0.0.1:4545"
