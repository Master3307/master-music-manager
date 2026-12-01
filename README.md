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
npx @master3307/master-music-manager        # starts the server
npm i -g @master3307/master-music-manager   # also gives you `mmm`
```

## What it does

**Listen**
- A player along the bottom of the page, or in the sidebar (one at a time, one button to move it): seven styles, your own button layout for the bar and the sidebar, a vibing cat or your own GIFs.
- Queue, real shuffle, crossfade, speed, A–B loop, sleep timer, 10-band EQ, loudness leveller, synced lyrics (word by word too), visualizer, bookmarks, a trash list for songs you never want to hear, media keys.
- Plays through your server (plays are counted) or straight from the files when there is no server. Animated covers like Spotify’s Canvas.
- Star ratings for songs, albums and artists, also in folder libraries; sort by *Highest rated*.

**Radio**
- Your stations, with logos found for you (directory, the station’s website, icons; a name tile only when nothing is found) and the format, quality and genre shown.
- Browse the community directory by country, genre, or **nearest / farthest** to you.
- **A live bar you can go back in:** the server keeps the last hour of a station (MP3, AAC), so you can skip back and jump to *Live*.
- **Capture a song** you like: pick it from what the station played (or record any part of the last hour), crop it, and it goes to the Inbox. The station’s title is only a guess, so the audio is recognized and compared with it before you import. *What was played* lists every title a station announced.

**MIDI**
- `.mid` files are songs: tagged (inside the file), played with a soundfont, recognized, de-duplicated by their notes.
- A piano-roll editor: draw, move and delete notes, change instruments, transpose, change tempo.
- Soundfonts: some come with the computer; admins upload more for everyone, and each device picks its own.

**Manage**
- A table for tens of thousands of songs with a filter language (see below), and editing of every tag for one song or a thousand.
- A command line for the library: `replace artist " & " " / "`, `set genre = Phonk where artist:kordhell`, `tidy`, `organize`. Every command shows what would change first.
- Files sorted as `Artist/Album/01 - Title` (or your layout), artist separators, names that are never split (“Simon & Garfunkel”).
- Cover editor (animated GIFs stay animated), lyrics editor with tap-to-sync, audio editor (trim, fades, loudness, speed, EQ …) with a restore point for every change.
- Importing never makes duplicates: a song already in the library is merged (the better copy stays), skipped or kept, as you choose. The Duplicates page finds identical audio even when tags differ.
- **Fill in everything:** paste links (Spotify, YouTube, Deezer, Apple Music, MusicBrainz, Bandcamp …) or nothing at all; it merges what they say, adds what it finds (MusicBrainz, Deezer, Apple Music, BPM and key from the sound) and lets you choose where sources disagree.
- Smart playlists (Navidrome rules) with a visual editor.

**Add**
- One drop area and one text field take links (Spotify, YouTube, SoundCloud, Bandcamp …, or `youtube-link|spotify-link`), a song name, files, folders, archives (zip, rar, 7z, tar) or a web page. Big uploads resume.
- Everything waits for a quick check before it enters the library; you choose the format (MP3 by default, lossless stays lossless).

**Share and more**
- Share songs, albums, artists, playlists and stations (public or with a key, with previews in Discord). Listening stats, Wrapped, history import from Last.fm / ListenBrainz / Spotify.
- Several servers and computers: shared song lists, playing each other’s songs, backups, and keeping places in sync (compared by sound, nothing copied twice).
- Accounts and roles, two-step login, Discord login, Navidrome / Jellyfin login. Installs as an app. Themes (also your own CSS). WebDAV, backups, a privacy mode where nothing leaves your network, API keys for dashboards (Homepage, Homarr …).
- Links that make sense: `/album/abc123/modal-soul`, `/library?q=artist:nujabes`, and `#now=l:42&t=1:23&queue=…` for “this song, this moment, my queue” on another screen. Settings → Library has an optional `MANAGED_BY` tag; Settings → Storage cleans up disk space; Settings → Terminal runs `mmm` in the browser.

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
```

<details>
<summary>Filter language</summary>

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
