# MPUI — Multi Platform Universal Installer

**Pick your apps. Install them all at once. On any platform.**

MPUI is an open-source, Ninite-style universal installer for **Windows, macOS
and Linux**. It installs applications silently from a shared, community-driven
catalog — and **caches every installer** so re-installs and offline installs
are fast.

It comes in three flavors that share one engine:

| Flavor | What it is |
| --- | --- |
| 🌐 **Web** | Ninite-style app picker: select apps, download a bundle + bootstrap script |
| 🖥️ **Desktop** | Native Electron window around the web UI with the engine built in |
| 💻 **CLI** | `mpui install firefox vlc git` — scriptable, CI-friendly, terminal app |

## Why MPUI?

- **Universal** — one catalog, three operating systems, x64 + ARM64. The same
  bundle installs everywhere; MPUI picks the right build per machine.
- **Silent installs** — every catalog entry must install unattended. No
  click-through wizards, no toolbars, no "next, next, finish". On Windows,
  per-machine installers (VLC, 7-Zip, …) that need administrator rights are
  retried elevated automatically — a single UAC prompt that names **MPUI**
  (the app elevates itself to run the installer, not a generic shell).
- **Installer caching** — each installer is downloaded **once**, checksum-verified
  and stored in the cache **alongside the app** (`<app folder>/data/cache` for
  standalone executables). Re-installing, repairing or setting up a second
  machine reuses the cached file. `mpui download` pre-caches for fully offline use.
- **No lock-in** — plain YAML manifests on GitHub, fetched from
  `raw.githubusercontent.com`. Fork the catalog, run your own, or point MPUI at
  a local directory.
- **Bundles** — save your selection as a `.mpuibundle` file and share it;
  `mpui bundle install my-apps.mpuibundle` does the rest.
- **Generated installers (Ninite-style)** — the website (or
  `mpui bundle embed`) produces a custom `MPUI-*.exe` with your selection
  **embedded in the binary**: double-click → a **GUI installer window**
  (native window on Windows, browser UI on macOS/Linux) installs those apps
  silently, fully offline-capable (manifests travel inside the exe). Use
  `--console` for the text UI. It remains a full MPUI, and
  `mpui self-update` keeps the embedded selection.
- **Offline manifests** — describe your own local payload (folders, installers,
  shortcuts, PATH, commands) in a YAML file next to it and run
  `mpui local install` — perfect for USB drives and air-gapped machines.
- **Starts informed** — on launch the app reports what is already cached and
  whether a newer MPUI is available; when the catalog is unreachable it falls
  back to the **cached catalog snapshot** (kept fresh automatically while
  online) and marks itself offline.

## Repositories

| Repository | Contents |
| --- | --- |
| [`MPUI-org/mpui`](https://github.com/MPUI-org/mpui) (this repo) | Core engine, CLI, desktop app, standalone executables |
| [`MPUI-org/mpui-web`](https://github.com/MPUI-org/mpui-web) | The website: Ninite-style picker → static `dist/` for any hosting (cPanel-ready) |
| [`MPUI-org/mpui-catalog`](https://github.com/MPUI-org/mpui-catalog) | App manifests (`index.json` + `apps/*.yaml`) |

## Quickstart

### Standalone executable (no prerequisites)

Grab `mpui-win-x64.exe`, `mpui-linux-x64`, `mpui-macos-arm64`… from
[Releases](https://github.com/MPUI-org/mpui/releases) — one self-contained
binary per platform with the engine **and the web UI inside**:

```bash
mpui install firefox vlc git   # downloads, caches, installs silently
mpui ui                        # serves the Ninite-style picker (embedded)
mpui self-update               # updates itself after confirmation
```

### Portable mode (USB drive / folder)

Run `mpui portable init <folder>` (e.g. your USB stick) to set up a folder in
portable mode (standalone executables already keep their data alongside
themselves — the marker also pins source runs to a folder):

```
E:\mpui\
├── mpui.exe              ← copied automatically
├── mpui-portable.txt     ← marker enabling portable mode
└── data\                 ← config, installer cache, catalog snapshot
```

While the marker is present, **everything lives in `data\` next to the
executable** — the installer cache travels with the stick:

```bash
# on an online machine
mpui catalog snapshot                 # save the catalog for offline use
mpui download firefox vlc git 7zip    # pre-cache the installers on the stick

# later, anywhere — even fully offline
mpui --offline install firefox vlc git 7zip
```

### Offline manifests (your own files, your own steps)

Ship a small YAML manifest next to your own payload on the flash drive and let
MPUI run the steps — copy-paste folders, create `.lnk`/desktop shortcuts,
run bundled installers, extend PATH, or raw multi-command sequences:

```bash
mpui local show E:\my-tool       # preview the expanded plan
mpui local install E:\my-tool    # execute the steps in order
```

Full step reference: [`docs/local-manifests.md`](docs/local-manifests.md) ·
examples: [`examples/local-manifests/`](examples/local-manifests).

### Web (hostable static site)

The website lives in its own repository,
[`MPUI-org/mpui-web`](https://github.com/MPUI-org/mpui-web) — a fully static
build (`npm run build` → `dist/`) you can upload to any hosting (it ships a
`.cpanel.yml` for cPanel Git deployment). The desktop app and standalone
executables embed the same build for offline use:

```bash
npm install
npm run fetch:web           # fetch + build the website into ./web-dist
npm run mpui -- ui          # opens the picker at http://127.0.0.1:4173
```

Select apps → download the `.mpuibundle` and/or the generated bootstrap script.

### CLI (from source)

```bash
npm install
npm run build

npm run mpui -- search editor
npm run mpui -- info vlc
npm run mpui -- install firefox vlc git     # downloads, caches, installs silently
npm run mpui -- install 7zip --dry-run      # show the plan first
npm run mpui -- download firefox vlc        # pre-cache installers (offline prep)
```

> Once published to npm: `npx -y @mpui/cli@latest install firefox vlc git`

### Desktop

```bash
npm install
npm run fetch:web          # fetch the website build for the app UI
npm run build:desktop
npm run dev:desktop        # requires the Electron binary (see below)
```

> The Electron binary is ~100 MB. If you installed with
> `ELECTRON_SKIP_BINARY_DOWNLOAD=1`, run `node node_modules/electron/install.js`
> once before starting the desktop app.

## Installer cache

The cache lives **alongside the app**: standalone MPUI executables keep their
data in `data/` next to the executable (the whole folder — e.g. on a USB
drive — travels with its installers). Runs from source use `~/.mpui` unless a
`mpui-portable.txt` marker or `MPUI_HOME` says otherwise.

```
<app folder>/              (e.g. E:\mpui\ — or ~/.mpui/ for source runs)
├── mpui.exe
└── data/
    ├── config.json        # optional: catalogUrl, cacheDir, maxCacheBytes
    ├── cache/
    │   ├── index.json     # cache metadata (keyed by app@version:platform-arch)
    │   ├── objects/       # cached installers
    │   └── downloads/     # in-progress downloads (resumable)
    └── catalog-snapshot/  # offline catalog (mpui catalog snapshot)
```

| Command | Purpose |
| --- | --- |
| `mpui cache list` | show cached installers and sizes |
| `mpui cache verify` | re-check checksums of cached files |
| `mpui cache prune --max-age 90 --max-size 2048` | LRU-prune old/large entries |
| `mpui cache clean --yes` | delete everything |
| `mpui download <apps…>` | pre-cache installers without installing |

Each cached installer is stored **with its metadata**: a `<file>.meta.json`
sidecar (app name, version, source URL, checksum, timestamps) sits next to the
installer in `cache/objects/`, so the folder is self-describing — copy it to
another machine and MPUI rebuilds its index automatically.

Caching is also an **update action**: ticking apps and hitting *Cache only*
(or `mpui download`) re-fetches their installers and reports `cache updated`
or `cache up to date`, replacing stale entries (changed URL/checksum or
rolling `latest` versions) in place.

Unchecking *Cache installers for offline use* means **no cache footprint**:
MPUI downloads fresh and installs without storing anything — but if the
machine is offline and an installer is already cached, it is used as a
fallback rather than blocking the install.

Downloads are resumable (HTTP Range) and verified against the manifest's
`sha256` when present. Cached files are reused across installs and bundles.

## Offline use

| Command | Purpose |
| --- | --- |
| `mpui catalog snapshot` | save `index.json` + all manifests locally |
| `mpui download <apps…>` | pre-cache installers without installing |
| `mpui --offline …` | use only the local snapshot (no network) |

If the network is unavailable, MPUI automatically falls back to the snapshot.
Together with the installer cache this makes `mpui install` work **fully
offline** — ideal for field installs from a USB drive.

## Self-update

Standalone executables can update themselves:

```bash
mpui self-update --check   # report only
mpui self-update           # asks before installing
mpui self-update --yes     # unattended
```

It checks [Releases](https://github.com/MPUI-org/mpui/releases) for your
platform/arch, verifies the downloaded binary against the published
`checksums.txt`, and swaps the executable atomically (the old version is kept
as `*.old` until the next run).

## Configuration

| Env variable | Meaning |
| --- | --- |
| `MPUI_CATALOG_URL` | Catalog base URL (default: this catalog on raw.githubusercontent.com) |
| `MPUI_CATALOG_DIR` | Use a local catalog directory instead of GitHub |
| `MPUI_CACHE_DIR` | Override the installer cache location |
| `MPUI_MAX_CACHE_MB` | Soft cap for the cache (LRU-pruned) |
| `MPUI_HOME` | Override the data directory (default: `data/` next to the app, else `~/.mpui`) |

## Architecture

```
  ┌────────────────────────────────────┐       ┌──────────────────────────────┐
  │ MPUI-org/mpui (this repo)          │       │ MPUI-org/mpui-web            │
  │  @mpui/core engine                 │       │  website / Ninite-style      │
  │  ├── CLI (mpui …)                  │embeds │  picker, static dist/ for    │
  │  ├── Desktop (Electron)   ─────────┼──────▶│  any hosting (cPanel-ready)  │
  │  └── standalone exes (Node SEA)    │ build │                              │
  └────────────────┬───────────────────┘       └──────────────┬───────────────┘
                   │                                          │
                   └──────────────────┬───────────────────────┘
                                      ▼
             raw.githubusercontent.com/MPUI-org/mpui-catalog
                    (index.json + apps/*.yaml manifests)
```

More detail: [`docs/architecture.md`](docs/architecture.md) ·
manifest reference: [`docs/manifest-schema.md`](docs/manifest-schema.md)

## Development

```bash
npm install                # workspaces: packages/*, apps/*
npm run build              # core → cli → desktop
npm run fetch:web          # fetch the website build (mpui-web repo) for embedding
npm run typecheck
```

Use a local catalog while hacking on manifests:

```bash
export MPUI_CATALOG_DIR=./catalog     # (or set it in ~/.mpui/config.json)
npm run mpui -- list
```

### Building standalone executables

```bash
npm run build          # required first (engine + CLI + web)
npm run build:sea      # all targets: win-x64/arm64, linux-x64/arm64, macos-x64/arm64
npm run build:sea:host # just this machine's platform
```

Output lands in `build/sea/out/` with a `checksums.txt` used by
`mpui self-update`. The packager bundles the app with esbuild, embeds the web
UI into the binary (Node SEA) and injects it into the official Node.js runtime
for each target. macOS executables must be signed on macOS before release.

The catalog repo is developed in `catalog/` (git-ignored here) and published to
[`MPUI-org/mpui-catalog`](https://github.com/MPUI-org/mpui-catalog). It has
its own validator and CI: `cd catalog && npm install && npm run validate`.

## Roadmap

- [x] Manifest catalog + checksum-verified installer cache
- [x] CLI, web picker, desktop shell
- [x] Portable mode (USB drive / folder) with offline catalog snapshot
- [x] Standalone single-file executables + self-update
- [x] Offline manifests (multi-step: copy folders, shortcuts, PATH, commands)
- [ ] Uninstall / repair support
- [ ] Auto-update of cached apps (`mpui update` exists; smarter diffs coming)
- [ ] Signed bundles and manifest signing
- [ ] Electron portable builds (currently build from source)
- [ ] Plugin hooks (post-install scripts, configuration steps)

## License

[MIT](LICENSE) © Mykola Kikets. App names and trademarks belong to their
respective owners.
