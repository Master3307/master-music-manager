#!/usr/bin/env bash
# Turn this machine (a PC, a server, a Proxmox container) into a SOCKS5 proxy, so Master Music Manager can send its downloads
# out through this machine's internet address (one at home is the least likely to be blocked).
#
#   curl -fsSL https://raw.githubusercontent.com/Master3307/master-music-manager/master/scripts/proxy-server.sh | sudo bash
#   ... | sudo bash -s -- --port 1080 --user me --pass secret --bind 0.0.0.0
#   ... | sudo bash -s -- --remove
#
# Options: --port <n> (1080)  --bind <ip> (0.0.0.0; 127.0.0.1 when you reach it through ssh or Tailscale)
#          --user <name> --pass <secret> (made for you when left out: an open proxy would be used by strangers)
set -Eeuo pipefail
PORT=1080; BIND="0.0.0.0"; USER_=""; PASS_=""; REMOVE=0
while [ $# -gt 0 ]; do
  case "$1" in
    --port) PORT="$2"; shift 2 ;; --bind) BIND="$2"; shift 2 ;; --user) USER_="$2"; shift 2 ;; --pass) PASS_="$2"; shift 2 ;;
    --remove) REMOVE=1; shift ;; *) echo "Unknown option: $1" >&2; exit 2 ;;
  esac
done
p=$'\e[38;5;141m'; g=$'\e[38;5;78m'; y=$'\e[38;5;221m'; r=$'\e[38;5;203m'; d=$'\e[2m'; o=$'\e[0m'
[ -t 1 ] || { p=''; g=''; y=''; r=''; d=''; o=''; }
say() { printf '%s•%s %s\n' "$p" "$o" "$*"; }
die() { printf '%s✗ %s%s\n' "$r" "$*" "$o" >&2; exit 1; }
[ "$(id -u)" -eq 0 ] || die "Run this as root (sudo bash)."
command -v systemctl >/dev/null || die "This needs systemd (Debian, Ubuntu, Fedora, Arch …). On macOS or Windows use: ssh -N -D 1080 user@this-pc  (see docs/proxy.md)."

if [ "$REMOVE" -eq 1 ]; then
  systemctl disable --now mmm-proxy 2>/dev/null || true; rm -f /etc/systemd/system/mmm-proxy.service; systemctl daemon-reload
  say "The proxy was removed."; exit 0
fi

if ! command -v microsocks >/dev/null; then
  say "Installing microsocks (a tiny SOCKS5 server)"
  if command -v apt-get >/dev/null; then
    apt-get update -qq >/dev/null; DEBIAN_FRONTEND=noninteractive apt-get install -y -qq microsocks >/dev/null 2>&1 || true
  elif command -v dnf >/dev/null; then dnf install -y -q microsocks >/dev/null 2>&1 || true
  elif command -v pacman >/dev/null; then pacman -S --noconfirm --needed microsocks >/dev/null 2>&1 || true
  fi
fi
if ! command -v microsocks >/dev/null; then
  say "No package for it here: building it from source (needs git, make and a compiler)"
  command -v git >/dev/null && command -v make >/dev/null && command -v cc >/dev/null || {
    command -v apt-get >/dev/null && DEBIAN_FRONTEND=noninteractive apt-get install -y -qq git build-essential >/dev/null
  }
  tmp="$(mktemp -d)"; git clone -q --depth 1 https://github.com/rofl0r/microsocks "$tmp/m"; make -C "$tmp/m" -s >/dev/null
  install -m 0755 "$tmp/m/microsocks" /usr/local/bin/microsocks; rm -rf "$tmp"
fi
BIN="$(command -v microsocks)"

[ -n "$USER_" ] || USER_="mmm"
[ -n "$PASS_" ] || PASS_="$(head -c 18 /dev/urandom | base64 | tr -dc 'A-Za-z0-9' | head -c 20)"
cat > /etc/systemd/system/mmm-proxy.service <<UNIT
[Unit]
Description=SOCKS5 proxy for Master Music Manager downloads
After=network-online.target
Wants=network-online.target

[Service]
ExecStart=$BIN -i $BIND -p $PORT -u $USER_ -P $PASS_
Restart=always
DynamicUser=yes
NoNewPrivileges=yes
ProtectSystem=strict
ProtectHome=yes

[Install]
WantedBy=multi-user.target
UNIT
chmod 600 /etc/systemd/system/mmm-proxy.service
systemctl daemon-reload; systemctl enable --now mmm-proxy >/dev/null
sleep 1
systemctl is-active --quiet mmm-proxy || die "The proxy did not start: journalctl -u mmm-proxy"

IP="$(hostname -I 2>/dev/null | awk '{print $1}' || true)"; [ "$BIND" = "127.0.0.1" ] && IP="127.0.0.1"
printf '\n%s✓ The proxy is running.%s\n' "$g" "$o"
printf '  Put this in Master Music Manager (Settings → Downloads → Proxy), or run  mmm proxy set  with it:\n\n    %ssocks5://%s:%s@%s:%s%s\n\n' "$p" "$USER_" "$PASS_" "${IP:-this-machine}" "$PORT" "$o"
if [ "$BIND" = "0.0.0.0" ]; then printf '  %s! It listens on every address of this machine. It asks for the password above, but keep port %s closed to the internet (firewall / router), and only reachable from the machine that runs Master Music Manager.%s\n' "$y" "$PORT" "$o"; fi
printf '  %sRemove it again:  sudo bash proxy-server.sh --remove%s\n' "$d" "$o"
