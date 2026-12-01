# Features: take out what you don't want

Everything is on by default. If you run your own server you can switch off what you never use. A removed feature is **deleted from the computer** (its code is gone from disk, not loaded, not running) and the web app is built again without it. You can put any of it back later, and it stays removed through updates.

- **In the app:** Settings → Features (admins). Tick what you want, press Apply.
- **In a terminal:** `mmm features` (list), `mmm features off midi shares`, `mmm features on shares`, `mmm features preset lean`, `mmm features all`.
- **When installing:** `--without midi,terminal`, or `--lean`, or answer the question the installer asks. Left-out features are never installed.
- **Containers and scripts:** `MMM_FEATURES_OFF=midi,terminal` takes them out at start.

Putting a feature back downloads its files again from this repository (the git copy when there is one, else GitHub, at the version you have installed).

| Feature | What goes |
|---|---|
| `midi` | MIDI files: playing, the piano-roll editor, soundfonts |
| `radio-directory` | Browsing the radio directory (country, genre, distance) |
| `radio-logos` | The station logo finder |
| `radio-capture` | Keeping songs from radio, and what stations played |
| `shares` | Sharing links, share pages, artist pages, the Shares page |
| `federation` | Linked instances and keeping places in sync |
| `webdav` | WebDAV file access and app passwords |
| `integration` | The dashboard API (Homepage, Homarr …) |
| `terminal` | The browser terminal |
| `inventory` | The dependency inventory in Settings → Storage |

(`mmm features list` shows the current list; it is `features/registry.json`.)

## How it works

- `features/registry.json` in the repo is the index: every feature, its files, what it needs, and whether it is on by default.
- What an install has removed is `features.json` in its data folder. Updates never touch it: after an update the removed files are taken out again before the web app is built.
- A few files are replaced by tiny stand-ins (`features/stubs/`) so the rest of the app, which imports them, still starts. They do nothing.
- A feature marked `"default": false` in the registry starts out **removed** on every install and update that has not seen it before. A person who then switches it on keeps it on.

## Adding a feature (for developers)

1. Keep the feature's code in its own files. Load its server code through `loadFeature('<id>', './file.js')` in `server/src/index.js` (a module exporting `register(app)`), not with a static import.
2. Add it to `features/registry.json`: `id`, `name`, `group`, `description`, `default`, `server` (modules to load), `files` (everything that belongs to it, including its tests and web files), `requires` (other feature ids), `stubs` (`{ "path/in/repo": "features/stubs/…" }` for files that other code imports).
3. For every file that core code imports, write a stand-in in `features/stubs/` with the same exports that does nothing.
4. In the web app, hide its entry points with `const { has } = useApp()` and `has('<id>')`: nav items, routes, menu entries, buttons.
5. Run `pnpm test:features`. It copies the repo, removes every feature, builds, starts the server, runs the remaining tests, puts everything back and compares every file. CI runs it too.
