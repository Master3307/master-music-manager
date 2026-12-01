#!/usr/bin/env bash
source <(curl -fsSL https://raw.githubusercontent.com/community-scripts/ProxmoxVE/main/misc/build.func)
# Copyright (c) 2021-2026 community-scripts ORG
# Author: Master3307
# License: MIT | https://github.com/community-scripts/ProxmoxVE/raw/main/LICENSE
# Source: https://github.com/Master3307/master-music-manager

APP="Master Music Manager"
var_tags="${var_tags:-music;media}"
var_cpu="${var_cpu:-2}"
var_ram="${var_ram:-2048}"
var_disk="${var_disk:-8}"
var_os="${var_os:-debian}"
var_version="${var_version:-13}"
var_unprivileged="${var_unprivileged:-1}"

header_info "$APP"
variables
color
catch_errors

function update_script() {
  header_info
  check_container_storage
  check_container_resources
  if [[ ! -d /opt/master-music-manager ]]; then
    msg_error "No ${APP} installation found!"
    exit
  fi
  if check_for_gh_release "master-music-manager" "Master3307/master-music-manager"; then
    msg_info "Stopping Service"
    systemctl stop master-music-manager
    msg_ok "Stopped Service"

    # The data folder (/var/lib/master-music-manager) and what was taken out in Settings → Features are never touched.
    fetch_and_deploy_gh_release "master-music-manager" "Master3307/master-music-manager" "tarball" "latest" "/opt/master-music-manager"

    msg_info "Updating ${APP}"
    cd /opt/master-music-manager || exit
    $STD pnpm install --frozen-lockfile
    $STD node -e "import('./server/src/features.js').then(F=>F.applyState({root:process.cwd(),dataDir:'/var/lib/master-music-manager'}))"
    $STD pnpm build
    msg_ok "Updated ${APP}"

    msg_info "Starting Service"
    systemctl start master-music-manager
    msg_ok "Started Service"
    msg_ok "Updated successfully!"
  fi
  exit
}

start
build_container
description

msg_ok "Completed successfully!\n"
echo -e "${CREATING}${GN}${APP} setup has been successfully initialized!${CL}"
echo -e "${INFO}${YW} Access it using the following URL:${CL}"
echo -e "${TAB}${GATEWAY}${BGN}http://${IP}:4545${CL}"
