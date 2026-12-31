<p align="center"><img src="brand/banner.png" alt="Master Music Manager" width="100%"></p>

<p align="center">
  <b>Manage, tag, play and share your music library.</b><br>
  For <b>Navidrome</b>, <b>Jellyfin</b>, any <b>OpenSubsonic</b> server, or just a folder.
</p>

<p align="center">
  <a href="https://github.com/Master3307/master-music-manager/releases"><img alt="Release" src="https://img.shields.io/github/v/release/Master3307/master-music-manager?filter=v*&color=8b5cf6"></a>
  <a href="https://github.com/Master3307/master-music-manager/actions"><img alt="CI" src="https://img.shields.io/github/actions/workflow/status/Master3307/master-music-manager/ci.yml?branch=master"></a>
  <a href="LICENSE"><img alt="License" src="https://img.shields.io/badge/license-Apache%202.0-8b5cf6"></a>
</p>

## Install

One line, on Linux (Debian, Ubuntu, Arch, Fedora, Proxmox containers …):

```bash
curl -fsSL https://mm-install.master3307.org | bash
```

It installs what’s missing (Node 22, FFmpeg …), puts the app in `/opt/master-music-manager` (or your home folder without root), starts it with the computer and prints the address. The rest is set up in the browser; it finds your Navidrome and music folders by itself.

<details>
<summary>Options, and other ways</summary>

```bash
curl -fsSL https://mm-install.master3307.org | bash -s -- --port 4545 --no-service
#   --dir <path>   where to install       --port <n>     web port (4545)
#   --no-service   don't start with the computer
#   --no-extras    skip spotDL / Chromaprint / archive tools
#   --uninstall    remove the app (music and data stay)
```

By hand: `git clone https://github.com/Master3307/master-music-manager.git && cd master-music-manager && pnpm install && pnpm setup && pnpm start`

Needs Node 22+ and FFmpeg. Optional: spotDL (Spotify links), yt-dlp (YouTube and ~1800 sites), Chromaprint `fpcalc` (recognizing songs), FluidSynth (playing MIDI files), `bsdtar` or `7z` (more archives).

</details>

**Updating:** Settings → System & updates → Update, or `mmm update`, or run the installer again.

## Packages

Each release is also published on GitHub Packages:

**Container** (the whole app with FFmpeg, FluidSynth and the helpers; `amd64` and `arm64`; no login needed to pull). One command sets it up and starts it (needs Docker with Compose):

```bash
curl -fsSL https://mm-install.master3307.org | bash -s -- --docker
#   --music <path>  your music folder (default ~/Music)     --port <n>  web port (4545)
#   --dir <path>    where the compose file and data go (~/master-music-manager)
```

It writes a `docker-compose.yml`, runs the container as you (so the files it tags stay yours), waits until it is up and prints the address. Update with `docker compose pull && docker compose up -d` in that folder; remove with the same command plus `--uninstall` (your settings stay in `data/`).

Or by hand: `docker run -d --name mmm -p 4545:4545 -v mmm-data:/data -v /path/to/music:/music ghcr.io/master3307/master-music-manager`, or the [`docker-compose.yml`](docker-compose.yml) in this repo, or build it yourself: `docker build -t mmm https://github.com/Master3307/master-music-manager.git`. Tags: `1.6.3`, `1.6`, `latest` (older releases have their own version tags). If your music folder isn’t owned by uid 1000, add `--user <uid>:<gid>`.

**npm** (`@master3307/master-music-manager`; the app and the `mmm` command; Node 22+ and FFmpeg needed). GitHub Packages asks for a token with `read:packages` even for public packages:

```bash
echo "@master3307:registry=https://npm.pkg.github.com" >> ~/.npmrc
echo "//npm.pkg.github.com/:_authToken=<token>" >> ~/.npmrc
pnpm --allow-build=better-sqlite3 dlx @master3307/master-music-manager      # starts the server
pnpm add -g --allow-build=better-sqlite3 @master3307/master-music-manager   # also gives you `mmm`
```

## Try it

**[demo-mmm.master3307.org](https://demo-mmm.master3307.org)**: a shared demo with mock data, no sign-up. Everything that could change the machine is locked. It starts over every 3 hours ([how it works](docs/demo.md)).

## What it does

| | |
|---|---|
| **Listen** | Player in the bar or the sidebar (seven styles), queue with the lyrics under it, real shuffle, crossfade, speed, A–B loop, sleep timer, 10-band EQ, loudness leveller, synced lyrics, visualizer, bookmarks, star ratings. Plays through your server (plays are counted) or straight from the files; Queue and Lyrics open in a resizable sidebar next to the bar. |
| **Everywhere** | Playback follows your account: open a second window or your phone and it shows what is playing, controls it, or takes it over ("Play here"), like Spotify Connect; a Devices button picks the window or sound output. A full-screen player made for leaving on a TV: controls, queue and tabs appear only when the mouse is near, lyrics scroll, it can dim, drift and stay awake. |
| **Your Home** | A Home you build: featured albums in the colours of their covers, widgets for your listening stats, explore tiles, shelves, playlists, radio, a clock, a note and shortcuts, with presets and per-widget setup, saved to your account. Playlists and radio stations can be private or public. |
| **Radio** | Your stations with logos found for you; browse the community directory by country, genre or distance; go back up to an hour in a live station; capture a song from what it played. |
| **MIDI** | `.mid` files as songs: tagged, played with a soundfont, piano-roll editor. |
| **Manage** | Table for tens of thousands of songs with a [filter language](#filter-language); edit every tag for one song or a thousand; a command line for the library (`replace artist " & " " / "`); files sorted as `Artist/Album/01 - Title`; cover, lyrics and audio editors with a restore point for every change; duplicates found by sound; smart playlists. |
| **Fill in everything** | Paste links (Spotify, YouTube, Deezer, Apple Music, MusicBrainz, Bandcamp …) or nothing at all: it merges what they say, adds what it finds (MusicBrainz, Deezer, Apple Music, lyrics, BPM and key) and lets you choose. |
| **Add** | One box for links, song names, files, folders, archives and web pages; big uploads resume. Everything waits for a quick check before it enters the library, and a song already there is merged, skipped or kept as you choose. |
| **Share** | Songs, albums, artists, playlists and stations as links with pages and Discord previews; listening stats, Wrapped, history import from Last.fm, ListenBrainz and Spotify. |
| **Several servers** | Shared song lists, playing each other’s songs, keeping places in sync (compared by sound, nothing copied twice). |
| **Run it** | Accounts and roles, two-step login, Discord and Navidrome / Jellyfin login, themes (also your own CSS), WebDAV, API keys for dashboards, a privacy mode where nothing leaves your network, a download proxy or VPN ([guide](docs/proxy.md)), versions with changelogs and downgrade. |
| **Homelab** | Settings → Homelab: scheduled database backups with retention, messages to ntfy, Discord or a webhook, Prometheus metrics, and ready-made Caddy, nginx and Traefik settings. On Proxmox: [helper-script files](docs/proxmox.md). |

Links that make sense: `/album/abc123/modal-soul`, `/library?q=artist:nujabes`, and `#now=l:42&t=1:23&queue=…` for "this song, this moment, my queue" on another screen.

## Take out what you don't want

Everything is on by default. On your own server you can switch off features you never use (Settings → Features, `mmm features`, or `--without` / `--lean` when installing): their code is **deleted from the computer** and not running, and you can put it back any time. It stays removed through updates. See [docs/features.md](docs/features.md).

## The Navidrome plugin

Optional, recommended. It sends every play to Master Music Manager the moment it happens (from every app), copies Navidrome’s listening history once, and shows the artist texts you write here inside Navidrome. Install it with `mmm plugin` on the Navidrome machine, or download `master-music-manager.ndp` from the [releases](https://github.com/Master3307/master-music-manager/releases?q=plugin); Settings → Navidrome plugin gives you the command.

## Security

Strict Content-Security-Policy, `nosniff`, frame and permissions policies, HSTS on https. Changes need the app’s own request header. Logins are rate limited, passwords use scrypt, sessions are `HttpOnly` cookies. Every route needs a permission (anything unlisted needs an admin). Outgoing requests refuse addresses inside your network, checked again when connecting. The browser terminal runs only a short list of `mmm` commands, without a shell. Found something? Please open a private security advisory on GitHub.

## The command line

```text
mmm status            is it running, version, addresses
mmm update            update and restart
mmm logs -f           follow the log
mmm scan --full       read every library folder again
mmm backup out.json   settings, accounts, playlists… (no music)
mmm password <user>   new password for someone
mmm open-login        turn "require logging in" off if you locked yourself out
mmm doctor            check FFmpeg, spotDL, yt-dlp, FluidSynth, permissions
mmm tools [update]    helper programs and whether they have a newer version
mmm duplicates        find duplicates in every library (--merge: merge identical ones)
mmm service on|off    start with the computer
mmm plugin            install the Navidrome plugin here
mmm versions          every version, its changelog; pin / unpin / install one
mmm features          take features out (code deleted) or put them back
mmm proxy             downloads through a proxy or a WireGuard VPN
mmm soundfont         download the default MIDI soundfont
```

<details>
<summary id="filter-language">Filter language</summary>

| Write | Finds |
|---|---|
| `daft punk` | words in title, artist, album or file name |
| `artist:"daft punk"` | a field contains |
| `genre=house` | exactly (any case) |
| `filename:*remix*` | wildcards: `*` anything, `?` one character |
| `title~/^intro$/i` | a regular expression |
| `year>=2010` `year:2000..2009` | compare, ranges |
| `duration:3:00..5:00` `size>10MB` | lengths and sizes |
| `added:30d` | added in the last 30 days |
| `-genre:rock` `NOT has:cover` | leave out |
| `a OR b` `(x OR y) z` | or, groups |
| `missing:album` `is:lossless` | empty fields, flags |
| `tag.MOOD:chill` | any custom tag |
| `sort:-year,album` | sorting |

</details>

<details>
<summary>Theme header</summary>

```css
/* ==MMMTheme==
@name        Neon Nights
@author      You
@version     1.2.0
@description Pink accents on deep navy
@license     MIT
@updateURL   https://your.server/share/AbCdEf1234/theme.css
@base        midnight
==/MMMTheme== */
:root { --accent: #ff4d8d; }
```

Share a theme from Settings → Look, and everyone who installed it gets your changes.

</details>

## Development

```bash
pnpm install
pnpm dev          # server with restarts + web app with hot reload (http://localhost:5173)
pnpm test
pnpm brand        # draws the logo, icons, social card and banner from code
pnpm plugin:build # the Navidrome plugin (TinyGo, or Docker)
```

Server: Node 22, Express 5, SQLite (better-sqlite3), music-metadata, sharp, FFmpeg, FluidSynth. Web: React 19 and Vite. Plugin: Go with Navidrome’s PDK (Extism / WebAssembly).

## License

[Apache 2.0](LICENSE). See [NOTICE](NOTICE). Made by [MrKoby07](https://home.master3307.org).
