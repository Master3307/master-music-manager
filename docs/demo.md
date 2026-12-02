# The public demo

`MMM_DEMO=1` makes an instance safe to leave open to everybody: one shared "Demo visitor" account with no login, a library of free-licensed music (Kevin MacLeod, CC BY 4.0), and walls around everything else.

- **Default-deny.** Only listening, browsing, playlists, favourites, uploads, editing and sharing work. Users, settings, logs, terminal, storage, downloads, radio, backups and updates are refused (`server/src/demo.js`).
- **Rate limits per visitor address** (the real address from Cloudflare's `CF-Connecting-IP`, trusted only from this machine): 150 requests a minute, 500 media requests a minute, 10 heavy actions a minute and 90 an hour, 8 share links an hour. Looking up details online (MusicBrainz, Deezer, Apple Music, lyrics: all without keys) is allowed with 6 lookups a minute and 40 an hour per visitor and 500 an hour for everybody together; pasted links are off (looking a song up by its sound works). Over a limit gives a 429 with `Retry-After`.
- **Hard disk cap**: 690 MB for data and library together (`MMM_DEMO_MAX_MB`). Uploads are refused when it is nearly full, and a tidy-up removes what visitors added, newest first, if it is ever passed. One upload is 25 MB at most.
- **Short-lived files**: uploads, exports and the inbox are removed after 20 minutes (`MMM_DEMO_TTL_MIN`).
- **Everybody is separate**: all visitors share one account, so playback sync, remote control and "continue where the account was" are switched off. Each window keeps its own queue and position.
- **Reset**: the server exits every 3 hours (`MMM_DEMO_RESET_HOURS`) and the service manager starts it again; on start the data and library folders are emptied and copied again from the seed. The folders must contain a file called `.demo`, so a wrong path can never be wiped.
- **Privacy**: nothing leaves the machine (full-local mode), and a notice in the app says everybody shares the account.

Make the seed with `node scripts/demo-seed.mjs <folder>`, then run with `MMM_DEMO=1 MMM_DEMO_LIBRARY=<library folder> MMM_DEMO_SEED=<folder> MMM_DATA_DIR=<data folder>`. `scripts/demo-install.sh` does all of it on a small Debian/Ubuntu machine or container: a user without rights, systemd with `Restart=always` and limits, a Cloudflare tunnel, and an updater that a GitHub webhook triggers.

## What is in it

The account looks used: three albums with covers, every song fully tagged with lyrics, favourites, playlists, six weeks of listens (some songs untouched for months, so "Not played in a while" has something to show), radio stations, items in the trash, shares that open, and a custom theme to play with. The information lookup searches online for real (see the limits above). Settings pages that could change the machine are shown greyed out. Everything is rebuilt on every start.
