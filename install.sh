#!/usr/bin/env bash
# Master Music Manager installer.
#
#   curl -fsSL https://mm-install.master3307.org | bash
#   curl -fsSL https://raw.githubusercontent.com/Master3307/master-music-manager/master/install.sh | bash
#
# Options (after `bash -s --`):
#   --dir <path>     where to install        (root: /opt/master-music-manager, else ~/.local/share/master-music-manager/app)
#   --port <n>       web port                (4545)
#   --docker         run the container image instead of installing the app (needs Docker with Compose)
#   --music <path>   (docker) your music folder   (~/Music if it exists, else <dir>/music)
#   --no-service     don't start it with the computer
#   --no-extras      don't ask about optional tools (nothing extra is installed)
#   --with <list>    optional tools to install without asking: recognition,midi,archives,spotdl,soundfont (comma separated)
#   --without <ids>  leave features out (their code is not installed): midi,shares,terminal … (mmm features list)
#   --lean           leave out sharing, radio extras, MIDI, linked instances and server tools
#   --demo           set it up as a public demo (sandboxed, limited, resets by itself); see docs/demo.md
#   --version <x.y.z> install this release    (the newest release; --branch master for the development version)
#   --branch <b>     git branch              (a release, not a branch, unless given)
#   --yes            no questions
#   --uninstall      remove the app (your music and the data folder stay); with --docker also stops the container
set -Eeuo pipefail

REPO="https://github.com/Master3307/master-music-manager.git"
BRANCH="master"
BRANCH_SET=0
VERSION=""
PORT=""
SERVICE=1
EXTRAS=1
WITH=""
WITHOUT=""
LEAN=0
DEMO=0
YES=0
UNINSTALL=0
DOCKER=0
MUSIC=""
IMAGE="${MMM_IMAGE:-ghcr.io/master3307/master-music-manager:latest}"
if [ "$(id -u)" -eq 0 ]; then DIR="/opt/master-music-manager"; else DIR="${XDG_DATA_HOME:-$HOME/.local/share}/master-music-manager/app"; fi

while [ $# -gt 0 ]; do
  case "$1" in
    --dir) DIR="$2"; shift 2 ;;
    --port) PORT="$2"; shift 2 ;;
    --no-service) SERVICE=0; shift ;;
    --no-extras) EXTRAS=0; shift ;;
    --with) WITH="$2"; shift 2 ;;
    --without) WITHOUT="$2"; shift 2 ;;
    --lean) LEAN=1; shift ;;
    --demo) DEMO=1; shift ;;
    --branch) BRANCH="$2"; BRANCH_SET=1; shift 2 ;;
    --version) VERSION="${2#v}"; shift 2 ;;
    --yes|-y) YES=1; shift ;;
    --docker) DOCKER=1; shift ;;
    --music) MUSIC="$2"; shift 2 ;;
    --uninstall) UNINSTALL=1; shift ;;
    *) echo "Unknown option: $1" >&2; exit 2 ;;
  esac
done

purple=$'\e[38;5;141m'; bold=$'\e[1m'; dim=$'\e[2m'; red=$'\e[38;5;203m'; green=$'\e[38;5;78m'; yellow=$'\e[38;5;221m'; cyan=$'\e[38;5;80m'; blue=$'\e[38;5;75m'; off=$'\e[0m'
[ -t 1 ] || { purple=''; bold=''; dim=''; red=''; green=''; yellow=''; cyan=''; blue=''; off=''; }
BAR_N=0; BAR_TOTAL=6
[ "$EXTRAS" -eq 0 ] && BAR_TOTAL=5 || true
# Every stage shows how far along the whole install is, as a bar that fills with dashes: "<-------------        > 3/5".
step() {
  BAR_N=$((BAR_N + 1)); [ "$BAR_N" -gt "$BAR_TOTAL" ] && BAR_N=$BAR_TOTAL
  local w=30 f=$((BAR_N * 30 / BAR_TOTAL)) fill="" rest="" i
  for ((i = 0; i < f; i++)); do fill+="-"; done
  for ((i = f; i < w; i++)); do rest+=" "; done
  printf '\n%s◉%s %s<%s%s%s%s>%s %s/%s  %s%s%s\n' "$purple" "$off" "$dim" "$purple" "$fill" "$dim" "$rest" "$off" "$BAR_N" "$BAR_TOTAL" "$bold" "$*" "$off"
}
info() { printf '  %s•%s %s\n' "$cyan" "$off" "$*"; }
ok() { printf '  %s✓%s %s\n' "$green" "$off" "$*"; }
warn() { printf '  %s!%s %s%s%s\n' "$yellow" "$off" "$yellow" "$*" "$off"; }
fail() { printf '\n%s✗ %s%s\n' "$red" "$*" "$off" >&2; exit 1; }

# A yes/no question. Asks on the terminal even when the script itself comes through a pipe (curl | bash); --yes or no terminal: the default.
HAVE_TTY=0; if ( : </dev/tty ) 2>/dev/null; then HAVE_TTY=1; fi
ask_yn() { # ask_yn "question" y|n
  local def="${2:-y}" a="" hint="[Y/n]"
  [ "$def" = n ] && hint="[y/N]"
  if [ "$YES" -eq 0 ] && [ "$HAVE_TTY" -eq 1 ]; then
    printf '  %s?%s %s %s%s%s ' "$purple" "$off" "$1" "$dim" "$hint" "$off" >/dev/tty
    read -r a </dev/tty || a=""
  fi
  a="${a:-$def}"
  case "$a" in [Yy]*) return 0 ;; *) return 1 ;; esac
}
# Was this tool asked for on the command line (--with a,b,c)?
wanted() { case ",$WITH," in *",$1,"*) return 0 ;; *) return 1 ;; esac; }
trap 'fail "Something went wrong on line $LINENO. Run it again, or open an issue with the output above."' ERR

SUDO=""
if [ "$(id -u)" -ne 0 ]; then
  if command -v sudo >/dev/null 2>&1; then SUDO="sudo"; else SUDO=""; fi
fi
as_root() { if [ -n "$SUDO" ]; then $SUDO "$@"; elif [ "$(id -u)" -eq 0 ]; then "$@"; else return 1; fi; }

if [ "$UNINSTALL" -eq 1 ]; then
  BAR_TOTAL=1
  step "Removing Master Music Manager"
  if [ -f "$DIR/docker-compose.yml" ] && command -v docker >/dev/null; then (cd "$DIR" && docker compose down) || true; fi
  if [ -f /etc/systemd/system/master-music-manager.service ]; then as_root systemctl disable --now master-music-manager || true; as_root rm -f /etc/systemd/system/master-music-manager.service; as_root systemctl daemon-reload || true; fi
  if [ -f "$HOME/.config/systemd/user/master-music-manager.service" ]; then systemctl --user disable --now master-music-manager || true; rm -f "$HOME/.config/systemd/user/master-music-manager.service"; fi
  as_root rm -f /usr/local/bin/mmm || rm -f "$HOME/.local/bin/mmm" || true
  if [ "$DOCKER" -eq 1 ]; then
    rm -f "$DIR/docker-compose.yml" # the data folder inside it (settings, accounts) stays
    info "Stopped and removed the container. Your settings and accounts are still in $DIR/data, and your music was not touched."
    exit 0
  fi
  rm -rf "$DIR"
  info "Removed $DIR. Your music and the data folder were not touched."
  exit 0
fi

# ---- Docker: no install, just the container image ----
if [ "$DOCKER" -eq 1 ]; then
  BAR_TOTAL=2
  step "Setting up Master Music Manager in Docker"
  command -v docker >/dev/null || fail "Docker isn't installed. Install it first (curl -fsSL https://get.docker.com | sh) and run this again."
  docker compose version >/dev/null 2>&1 || fail "Docker Compose is missing (the 'docker compose' command). Install the compose plugin and run this again."
  docker info >/dev/null 2>&1 || fail "Docker is installed but not reachable. Start it, or add yourself to the docker group, and run this again."
  PORT="${PORT:-4545}"
  if [ "$DIR" = "${XDG_DATA_HOME:-$HOME/.local/share}/master-music-manager/app" ]; then DIR="$HOME/master-music-manager"; fi
  if [ -z "$MUSIC" ]; then if [ -d "$HOME/Music" ]; then MUSIC="$HOME/Music"; else MUSIC="$DIR/music"; fi; fi
  mkdir -p "$DIR/data" "$MUSIC"
  DIR="$(cd "$DIR" && pwd)"; MUSIC="$(cd "$MUSIC" && pwd)"
  # Run as you, so the files the app tags and moves stay yours (root would be 1000, the image's own user).
  RUN_AS="$(id -u):$(id -g)"
  if [ "$(id -u)" -eq 0 ]; then RUN_AS="1000:1000"; chown 1000:1000 "$DIR/data"; fi
  cat > "$DIR/docker-compose.yml" <<YML
# Master Music Manager. Update: docker compose pull && docker compose up -d
services:
  mmm:
    image: $IMAGE
    restart: unless-stopped
    ports: ['$PORT:4545']
    user: '$RUN_AS'
    volumes:
      - ./data:/data
      - $MUSIC:/music
YML
  info "Folder: $DIR   Music: $MUSIC   Port: $PORT"
  (cd "$DIR" && { docker compose pull -q 2>/dev/null || true; docker compose up -d; })
  step "Waiting for it to start"
  for _ in $(seq 1 60); do curl -fsS "http://127.0.0.1:$PORT/api/health" >/dev/null 2>&1 && break; sleep 1; done
  curl -fsS "http://127.0.0.1:$PORT/api/health" >/dev/null 2>&1 || fail "It did not start. See: cd $DIR && docker compose logs"
  IP="$(hostname -I 2>/dev/null | awk '{print $1}' || true)"
  printf '\n%s✓ Master Music Manager is running.%s\n' "$green" "$off"
  info "Open ${bold}http://${IP:-localhost}:$PORT${off} and add /music as a library."
  info "Setup code (to create the admin from another device): $(cd "$DIR" && docker compose logs 2>/dev/null | grep -o 'setup code [A-Z0-9-]*' | tail -1 | cut -d' ' -f3 || true)"
  info "Update:  cd $DIR && docker compose pull && docker compose up -d"
  info "Remove:  curl -fsSL https://mm-install.master3307.org | bash -s -- --docker --uninstall --dir $DIR"
  exit 0
fi

printf '\n%s  ╭──────────────────────────────────────╮%s\n' "$purple" "$off"
printf '%s  │%s  %s♪%s  %sMaster Music Manager%s  %sinstaller%s     %s│%s\n' "$purple" "$off" "$cyan" "$off" "$bold" "$off" "$dim" "$off" "$purple" "$off"
printf '%s  ╰──────────────────────────────────────╯%s\n' "$purple" "$off"

# ---- system packages ----
step "Checking what's needed"
PM=""
for p in apt-get dnf pacman zypper apk brew; do command -v "$p" >/dev/null 2>&1 && { PM="$p"; break; }; done
pkg() {
  case "$PM" in
    apt-get) as_root env DEBIAN_FRONTEND=noninteractive apt-get install -y -qq "$@" >/dev/null ;;
    dnf) as_root dnf install -y -q "$@" >/dev/null ;;
    pacman) as_root pacman -S --noconfirm --needed "$@" >/dev/null ;;
    zypper) as_root zypper -q install -y "$@" >/dev/null ;;
    apk) as_root apk add -q "$@" >/dev/null ;;
    brew) brew install "$@" >/dev/null ;;
    *) return 1 ;;
  esac
}
[ "$PM" = "apt-get" ] && as_root apt-get update -qq >/dev/null || true

need=()
command -v git >/dev/null || need+=(git)
command -v curl >/dev/null || need+=(curl)
command -v ffmpeg >/dev/null || need+=(ffmpeg)
command -v zip >/dev/null || need+=(zip)
if [ ${#need[@]} -gt 0 ]; then
  info "Installing ${need[*]}"
  pkg "${need[@]}" || fail "Couldn't install ${need[*]}. Install them yourself and run this again."
fi

node_ok() { command -v node >/dev/null && [ "$(node -p 'process.versions.node.split(".")[0]')" -ge 22 ]; }
if ! node_ok; then
  info "Installing Node.js 22"
  case "$PM" in
    apt-get) curl -fsSL https://deb.nodesource.com/setup_22.x | as_root bash - >/dev/null && pkg nodejs ;;
    dnf) curl -fsSL https://rpm.nodesource.com/setup_22.x | as_root bash - >/dev/null && pkg nodejs ;;
    pacman) pkg nodejs npm ;;
    apk) pkg nodejs npm ;;
    brew) pkg node@22 ;;
    *) fail "Please install Node.js 22 or newer (https://nodejs.org) and run this again." ;;
  esac
  node_ok || fail "Node.js 22+ is still missing."
fi
info "Node $(node -v)"

if ! command -v pnpm >/dev/null; then
  info "Installing pnpm"
  if command -v corepack >/dev/null; then as_root corepack enable >/dev/null 2>&1 || corepack enable >/dev/null 2>&1 || true; fi
  command -v pnpm >/dev/null || as_root npm install -g pnpm@10 >/dev/null 2>&1 || npm install -g --prefix "$HOME/.local" pnpm@10 >/dev/null
  export PATH="$HOME/.local/bin:$PATH"
fi

# ---- optional tools: ask what is wanted (everything works without them) ----
X_RECOG=0; X_MIDI=0; X_ARCH=0; X_SPOT=0; X_FONT=0
if [ "$EXTRAS" -eq 1 ]; then
  step "Optional tools"
  printf '  %sThe app works without these; each adds something. Pick what you want.%s\n' "$dim" "$off"
  if wanted recognition || { ! command -v fpcalc >/dev/null && ask_yn "Recognise songs from their sound (Chromaprint)?" y; }; then X_RECOG=1; fi
  if wanted midi || { ! command -v fluidsynth >/dev/null && ask_yn "Play MIDI files (FluidSynth)?" y; }; then X_MIDI=1; fi
  if wanted soundfont || { ask_yn "Download the free General MIDI soundfont (32 MB) so MIDI files have instruments?" y; }; then X_FONT=1; fi
  if wanted archives || { ! command -v 7z >/dev/null && ! command -v bsdtar >/dev/null && ask_yn "Open more archive types: zip, rar, 7z (p7zip, libarchive)?" y; }; then X_ARCH=1; fi
  if wanted spotdl || { ! command -v spotdl >/dev/null && ask_yn "Download from Spotify links (spotDL, needs Python)?" n; }; then X_SPOT=1; fi
  if [ $((X_RECOG + X_MIDI + X_ARCH + X_SPOT + X_FONT)) -gt 0 ]; then
    try_pkg() { local label="$1"; shift; if [ $# -gt 0 ] && pkg "$@"; then ok "$label"; else warn "$label could not be installed (the app still works without it)"; fi; }
    if [ "$X_RECOG" -eq 1 ]; then case "$PM" in apt-get) try_pkg "Chromaprint (song recognition)" libchromaprint-tools ;; dnf) try_pkg "Chromaprint (song recognition)" chromaprint-tools ;; pacman) try_pkg "Chromaprint (song recognition)" chromaprint ;; *) try_pkg "Chromaprint (song recognition)" ;; esac; fi
    if [ "$X_MIDI" -eq 1 ]; then case "$PM" in apt-get) try_pkg "FluidSynth (MIDI)" fluidsynth fluid-soundfont-gm ;; dnf) try_pkg "FluidSynth (MIDI)" fluidsynth fluid-soundfont-gm ;; pacman) try_pkg "FluidSynth (MIDI)" fluidsynth soundfont-fluid ;; *) try_pkg "FluidSynth (MIDI)" ;; esac; fi
    if [ "$X_ARCH" -eq 1 ]; then case "$PM" in apt-get) try_pkg "Archive tools (7z, bsdtar)" libarchive-tools p7zip-full ;; dnf) try_pkg "Archive tools (7z, bsdtar)" bsdtar p7zip ;; pacman) try_pkg "Archive tools (7z, bsdtar)" libarchive 7zip ;; *) try_pkg "Archive tools (7z, bsdtar)" ;; esac; fi
    if [ "$X_SPOT" -eq 1 ]; then
      case "$PM" in apt-get) pkg python3-venv pipx || true ;; dnf) pkg pipx || true ;; pacman) pkg python-pipx || true ;; esac
      if command -v pipx >/dev/null && pipx install spotdl >/dev/null 2>&1; then ok "spotDL (Spotify links)"; else warn "spotDL could not be installed; the app can do it later (Add → Tools)"; fi
    fi
  else
    info "Nothing extra chosen. You can add any of it later in Settings → Storage."
  fi
fi

# ---- the app ----
step "Getting Master Music Manager"
# By default the newest release (a version that was finished and tested), not whatever is on the development branch.
REF="$BRANCH"
if [ -n "$VERSION" ]; then REF="v$VERSION"
elif [ "$BRANCH_SET" -eq 0 ]; then
  latest=$(curl -fsS --max-time 15 https://api.github.com/repos/Master3307/master-music-manager/releases/latest 2>/dev/null | sed -n 's/.*"tag_name": *"\(v[0-9][0-9.]*\)".*/\1/p' | head -1 || true)
  [ -n "$latest" ] && REF="$latest"
fi
info "Version: $REF"
if [ -d "$DIR/.git" ]; then
  info "Updating $DIR"
  git -C "$DIR" fetch -q --depth 1 origin "$REF" && git -C "$DIR" -c advice.detachedHead=false checkout -q --detach FETCH_HEAD
else
  mkdir -p "$(dirname "$DIR")"
  git clone -q --depth 1 --branch "$REF" "$REPO" "$DIR" 2>/dev/null || git clone -q --depth 1 "$REPO" "$DIR"
fi
cd "$DIR"
LOG="${TMPDIR:-/tmp}/mmm-install.log"
: > "$LOG"
# Runs a long command quietly (its output goes to the log), with a spinner and what it is doing, on a terminal.
run_logged() {
  local msg="$1"; shift
  "$@" >>"$LOG" 2>&1 &
  local pid=$! i=0 chars='-\|/'
  if [ -t 1 ]; then
    while kill -0 "$pid" 2>/dev/null; do printf '\r  %s%s%s %s' "$purple" "${chars:i++%4:1}" "$off" "$msg"; sleep 0.1; done
    printf '\r\033[K'
  fi
  if ! wait "$pid"; then
    printf '\n%sThis step failed: %s%s\n' "$red" "$msg" "$off" >&2
    tail -n 25 "$LOG" | sed 's/^/  │ /' >&2
    printf '  %sFull output: %s%s\n' "$dim" "$LOG" "$off" >&2
    trap - ERR
    exit 1
  fi
  info "${green}✓${off} $msg"
}
# ---- features: everything is on unless you say otherwise; what is left out is never installed ----
if [ "$LEAN" -eq 1 ]; then
  node scripts/mmm.mjs features preset lean --no-build >>"$LOG" 2>&1 && ok "Lean install: sharing, radio extras, MIDI, linked instances and server tools left out" || warn "Could not leave features out; installing everything"
elif [ -n "$WITHOUT" ]; then
  node scripts/mmm.mjs features off ${WITHOUT//,/ } --no-build >>"$LOG" 2>&1 && ok "Left out: ${WITHOUT//,/, }" || warn "Could not leave those out (mmm features list shows the names); installing everything"
elif [ "$YES" -eq 0 ] && [ "$HAVE_TTY" -eq 1 ] && ! ask_yn "Install every feature (recommended)? You can remove any later in Settings → Features." y; then
  off=""
  while IFS=$'\t' read -r fid fname _; do ask_yn "Keep: $fname?" y || off="$off $fid"; done < <(node scripts/mmm.mjs features list --plain)
  if [ -n "$off" ]; then node scripts/mmm.mjs features off $off --no-build >>"$LOG" 2>&1 && ok "Left out:$off" || warn "Could not leave those out; installing everything"; fi
fi

# pnpm switches itself to the version in package.json (packageManager).
step "Installing what it needs (this takes a minute)"
run_logged "Installing the parts" pnpm install --frozen-lockfile
step "Building the app"
run_logged "Building the web app" pnpm build
info "Version $(node -p 'require("./package.json").version')"

# ---- settings + service ----
step "Setting it up"
[ -n "$PORT" ] && export MMM_PORT="$PORT"
if [ "$SERVICE" -eq 0 ]; then
  node scripts/setup.mjs --yes --no-service </dev/null | sed 's/^/  /' || true
else
  # An update: restart the running service instead of setting it up again.
  if systemctl is-active --quiet master-music-manager 2>/dev/null; then as_root systemctl restart master-music-manager; info "Restarted the service"
  elif systemctl --user is-active --quiet master-music-manager 2>/dev/null; then systemctl --user restart master-music-manager; info "Restarted the service"
  else node scripts/setup.mjs --yes </dev/null | sed 's/^/  /' || true
  fi
fi

# The soundfont (asked about earlier): gives MIDI files their instruments.
if [ "${X_FONT:-0}" -eq 1 ]; then
  info "Downloading the soundfont (32 MB)"
  node scripts/mmm.mjs soundfont generaluser >/dev/null 2>&1 && ok "Soundfont GeneralUser GS" || warn "The soundfont could not be downloaded; get it later in Settings → MIDI sounds"
fi

# The `mmm` command.
if as_root ln -sf "$DIR/scripts/mmm.mjs" /usr/local/bin/mmm 2>/dev/null; then :; else mkdir -p "$HOME/.local/bin" && ln -sf "$DIR/scripts/mmm.mjs" "$HOME/.local/bin/mmm"; fi
chmod +x "$DIR/scripts/mmm.mjs"

PORT_USED=$(sed -n 's/^MMM_PORT=//p' .env 2>/dev/null | head -1); PORT_USED=${PORT_USED:-4545}
IPS=$(hostname -I 2>/dev/null || true)
printf '\n%s✓ Installed.%s Open one of these in your browser to finish the setup:\n' "$green$bold" "$off"
printf '  %shttp://localhost:%s%s\n' "$purple" "$PORT_USED" "$off"
for ip in $IPS; do case "$ip" in *:*) ;; *) printf '  %shttp://%s:%s%s\n' "$purple" "$ip" "$PORT_USED" "$off" ;; esac; done
printf '\n  %smmm status · mmm update · mmm logs · mmm help%s\n\n' "$dim" "$off"
