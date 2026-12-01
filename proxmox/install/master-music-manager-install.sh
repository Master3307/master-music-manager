#!/usr/bin/env bash

# Copyright (c) 2021-2026 community-scripts ORG
# Author: Master3307
# License: MIT | https://github.com/community-scripts/ProxmoxVE/raw/main/LICENSE
# Source: https://github.com/Master3307/master-music-manager

source /dev/stdin <<<"$FUNCTIONS_FILE_PATH"
color
verb_ip6
catch_errors
setting_up_container
network_check
update_os

msg_info "Installing Dependencies"
$STD apt install -y ffmpeg build-essential python3 git
msg_ok "Installed Dependencies"

NODE_VERSION="22" NODE_MODULE="pnpm" setup_nodejs
fetch_and_deploy_gh_release "master-music-manager" "Master3307/master-music-manager" "tarball" "latest" "/opt/master-music-manager"

msg_info "Setting up Master Music Manager"
cd /opt/master-music-manager || exit
$STD pnpm install --frozen-lockfile
$STD pnpm build
mkdir -p /var/lib/master-music-manager /srv/music
msg_ok "Set up Master Music Manager"

msg_info "Creating Service"
cat <<EOT >/etc/systemd/system/master-music-manager.service
[Unit]
Description=Master Music Manager
After=network.target

[Service]
WorkingDirectory=/opt/master-music-manager
Environment=MMM_DATA_DIR=/var/lib/master-music-manager
Environment=MMM_MANAGED=Proxmox
# Features left out at the start (see Settings → Features), e.g. midi,terminal:
Environment=MMM_FEATURES_OFF=
ExecStart=/usr/bin/node server/src/index.js
Restart=on-failure

[Install]
WantedBy=multi-user.target
EOT
systemctl enable -q --now master-music-manager
msg_ok "Created Service"

motd_ssh
customize
cleanup_lxc
