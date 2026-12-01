#!/usr/bin/env bash
# Use a WireGuard VPN (Mullvad, Proton, your own …) for the downloads, without sending the rest of this machine through it.
#
#   sudo bash vpn-proxy.sh --wg ~/mullvad-se-got.conf                 # any WireGuard provider
#   sudo bash vpn-proxy.sh --wg ~/mullvad-se-got.conf --mullvad-socks  # Mullvad only: use their own SOCKS5 inside the tunnel
#   sudo bash vpn-proxy.sh --remove
#
# How: a small SOCKS5 proxy runs as its own user, and only that user's traffic is sent through the tunnel (policy routing).
# If the tunnel drops, that user is blocked rather than falling back to your normal connection (no leaks). Master Music Manager
# then uses  socks5://127.0.0.1:1080  (Settings → Downloads → Proxy, or: mmm proxy set socks5://127.0.0.1:1080).
# Options: --port <n> (1080)   --bind <ip> (127.0.0.1)   --wg <file>   --mullvad-socks   --remove
set -Eeuo pipefail
WG=""; PORT=1080; BIND="127.0.0.1"; MULLVAD=0; REMOVE=0; NAME="mmmvpn"; TABLE=51871
while [ $# -gt 0 ]; do
  case "$1" in
    --wg) WG="$2"; shift 2 ;; --port) PORT="$2"; shift 2 ;; --bind) BIND="$2"; shift 2 ;;
    --mullvad-socks) MULLVAD=1; shift ;; --remove) REMOVE=1; shift ;; *) echo "Unknown option: $1" >&2; exit 2 ;;
  esac
done
p=$'\e[38;5;141m'; g=$'\e[38;5;78m'; y=$'\e[38;5;221m'; r=$'\e[38;5;203m'; d=$'\e[2m'; o=$'\e[0m'
[ -t 1 ] || { p=''; g=''; y=''; r=''; d=''; o=''; }
say() { printf '%s•%s %s\n' "$p" "$o" "$*"; }
die() { printf '%s✗ %s%s\n' "$r" "$*" "$o" >&2; exit 1; }
[ "$(id -u)" -eq 0 ] || die "Run this as root (sudo bash)."
command -v systemctl >/dev/null || die "This needs systemd."

if [ "$REMOVE" -eq 1 ]; then
  systemctl disable --now mmmvpn-socks "wg-quick@$NAME" 2>/dev/null || true
  rm -f /etc/systemd/system/mmmvpn-socks.service "/etc/wireguard/$NAME.conf"; systemctl daemon-reload
  id "$NAME" >/dev/null 2>&1 && userdel "$NAME" 2>/dev/null || true
  say "Removed the VPN proxy."; exit 0
fi
[ -n "$WG" ] && [ -r "$WG" ] || die "Give the WireGuard file: --wg /path/to/your.conf (download it from your VPN provider's account page)."

pkg() {
  if command -v apt-get >/dev/null; then DEBIAN_FRONTEND=noninteractive apt-get install -y -qq "$@" >/dev/null
  elif command -v dnf >/dev/null; then dnf install -y -q "$@" >/dev/null
  elif command -v pacman >/dev/null; then pacman -S --noconfirm --needed "$@" >/dev/null
  else die "Install these yourself: $*"; fi
}
command -v apt-get >/dev/null && apt-get update -qq >/dev/null || true
command -v wg-quick >/dev/null || { say "Installing WireGuard tools"; pkg wireguard-tools; }
command -v ip >/dev/null || pkg iproute2
if [ "$MULLVAD" -eq 0 ] && ! command -v microsocks >/dev/null; then
  say "Installing microsocks"; pkg microsocks || {
    command -v git >/dev/null && command -v make >/dev/null && command -v cc >/dev/null || pkg git build-essential
    t="$(mktemp -d)"; git clone -q --depth 1 https://github.com/rofl0r/microsocks "$t/m"; make -C "$t/m" -s >/dev/null; install -m 0755 "$t/m/microsocks" /usr/local/bin/microsocks; rm -rf "$t"; }
fi

mkdir -p /etc/wireguard; umask 077
if [ "$MULLVAD" -eq 1 ]; then
  # Mullvad's own SOCKS5 proxy (10.64.0.1:1080) is only reachable inside their tunnel: route just that one address through it.
  awk '
    /^\[Interface\]/ { print; print "Table = off"; print "PostUp = ip -4 route add 10.64.0.1/32 dev %i"; print "PostDown = ip -4 route del 10.64.0.1/32 dev %i || true"; inif=1; next }
    /^\[/ { inif=0 }
    inif && /^[[:space:]]*(DNS|Table|PostUp|PostDown|PreUp|PreDown|SaveConfig)[[:space:]]*=/ { next }
    /^[[:space:]]*AllowedIPs[[:space:]]*=/ { print "AllowedIPs = 10.64.0.1/32"; next }
    { print }' "$WG" > "/etc/wireguard/$NAME.conf"
  systemctl enable --now "wg-quick@$NAME" >/dev/null
  sleep 2
  URL="socks5://10.64.0.1:1080"
else
  id "$NAME" >/dev/null 2>&1 || useradd --system --no-create-home --shell /usr/sbin/nologin "$NAME"
  UID_="$(id -u "$NAME")"
  # Only this user's traffic uses the tunnel (table $TABLE); a blocking rule below it means no tunnel = no traffic, never a leak.
  awk -v t="$TABLE" -v u="$UID_" '
    /^\[Interface\]/ { print; print "Table = " t;
      print "PostUp = ip rule add uidrange " u "-" u " lookup " t " priority 100";
      print "PostUp = ip -6 rule add uidrange " u "-" u " lookup " t " priority 100 || true";
      print "PostDown = ip rule del uidrange " u "-" u " lookup " t " priority 100 || true";
      print "PostDown = ip -6 rule del uidrange " u "-" u " lookup " t " priority 100 || true"; inif=1; next }
    /^\[/ { inif=0 }
    inif && /^[[:space:]]*(DNS|Table|PostUp|PostDown|PreUp|PreDown|SaveConfig)[[:space:]]*=/ { next }
    { print }' "$WG" > "/etc/wireguard/$NAME.conf"
  AUTH=""; [ "$BIND" = "127.0.0.1" ] || { PASS_="$(head -c 18 /dev/urandom | base64 | tr -dc 'A-Za-z0-9' | head -c 20)"; AUTH="-u mmm -P $PASS_"; }
  cat > /etc/systemd/system/mmmvpn-socks.service <<UNIT
[Unit]
Description=SOCKS5 proxy that leaves through the VPN (Master Music Manager downloads)
After=wg-quick@$NAME.service
Requires=wg-quick@$NAME.service

[Service]
User=$NAME
ExecStartPre=+/bin/sh -c 'ip rule add uidrange $UID_-$UID_ prohibit priority 101 2>/dev/null; ip -6 rule add uidrange $UID_-$UID_ prohibit priority 101 2>/dev/null; true'
ExecStart=$(command -v microsocks) -i $BIND -p $PORT $AUTH
ExecStopPost=+/bin/sh -c 'ip rule del uidrange $UID_-$UID_ prohibit priority 101 2>/dev/null; ip -6 rule del uidrange $UID_-$UID_ prohibit priority 101 2>/dev/null; true'
Restart=always
NoNewPrivileges=yes

[Install]
WantedBy=multi-user.target
UNIT
  chmod 600 /etc/systemd/system/mmmvpn-socks.service
  systemctl daemon-reload
  systemctl enable --now "wg-quick@$NAME" >/dev/null
  systemctl enable --now mmmvpn-socks >/dev/null
  sleep 2
  URL="socks5://${AUTH:+mmm:$PASS_@}$BIND:$PORT"
fi

# Does it work, and is it really another address?
direct="$(curl -s -m 10 https://api.ipify.org || true)"
if [ "$MULLVAD" -eq 1 ]; then via="$(curl -s -m 12 --socks5-hostname 10.64.0.1:1080 https://api.ipify.org || true)"; else via="$(curl -s -m 12 -x "socks5h://${AUTH:+mmm:$PASS_@}$BIND:$PORT" https://api.ipify.org || true)"; fi
if [ -n "$via" ] && [ "$via" != "$direct" ]; then
  printf '\n%s✓ It works.%s Websites see %s%s%s instead of %s.\n' "$g" "$o" "$p" "$via" "$o" "${direct:-this machine}"
else
  printf '\n%s! The proxy did not answer through the VPN yet.%s Check: wg show   and   journalctl -u wg-quick@%s -u mmmvpn-socks\n' "$y" "$o" "$NAME"
  [ "$MULLVAD" -eq 1 ] || printf '  %s(In a Proxmox container the VPN needs /dev/net/tun, see docs/proxy.md.)%s\n' "$d" "$o"
fi
printf '\n  Put this in Master Music Manager (Settings → Downloads → Proxy), or run:\n\n    %smmm proxy set %s%s\n\n' "$p" "$URL" "$o"
printf '  %sRemove it again: sudo bash vpn-proxy.sh --remove%s\n' "$d" "$o"
