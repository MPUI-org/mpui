# MPUI architecture

MPUI is an npm-workspaces monorepo producing three user-facing apps on top of
one engine, plus a separate catalog repository.

## Components

| Component | Package | Role |
| --- | --- | --- |
| Core engine | `@mpui/core` | Manifest schema, catalog access, installer cache, resumable downloads, silent installers |
| Terminal app | `@mpui/cli` (`mpui`) | Scriptable installs, cache management, bundles, offline manifests, serves the web UI |
| Website | [`mpui-web`](https://github.com/MPUI-org/mpui-web) | Ninite-style picker; builds `.mpuibundle` files and bootstrap scripts; static site hosted separately |
| Desktop app | `@mpui/desktop` | Electron shell hosting the website build + IPC access to the engine |

The website is developed in its own repository and **embedded** into the
desktop app and standalone executables at release build time
(`npm run fetch:web`), keeping the offline `mpui ui` command self-contained.

## Repository strategy

| Repository | Why it is separate |
| --- | --- |
| `mpui` (this repo) | Engine + CLI + desktop ship as **one product** (the standalone exe bundles core+CLI; the desktop app wraps the engine). They change in lockstep and release atomically — a split would only add version-skew choreography. |
| `mpui-web` | Different concern: a static website with its own deploy target (cPanel) and cadence (redeploy without a versioned release). Zero runtime coupling (vendored catalog client). |
| `mpui-catalog` | Community-contributed **data**, validated independently from the code. |

**When to split core/CLI/desktop into separate repos:** if `@mpui/core` gains
external consumers, if the desktop app starts releasing independently, or if
separate teams maintain them. Until then the monorepo wins: one atomic commit,
one atomic release, one set of self-update checksums. The workspace layout
(each package has its own `package.json`/exports/tests) makes such a split
mechanical if the triggers ever fire; publishing `@mpui/core` / `@mpui/cli` to
npm *from* this monorepo is the preferred intermediate step.
| Catalog | `MPUI-org/mpui-catalog` | `index.json` + `apps/*.yaml`, validated by its own CI |

### `@mpui/core` modules

| Module | Responsibility |
| --- | --- |
| `manifest.ts` | Zod schemas + types for manifests, catalog index, bundles |
| `catalog-client.ts` | Fetches index/manifests from raw.githubusercontent.com (browser-safe) |
| `catalog-local.ts` | Reads a local catalog directory (development) |
| `cache.ts` | Installer cache: store, lookup, verify, LRU prune, clear |
| `download.ts` | Resumable downloads (HTTP Range), streaming SHA-256 verification |
| `plan.ts` | Bundle → install plan (per-platform/arch artifact selection) |
| `install.ts` | Orchestration: cache/download → verify → install |
| `installers/` | Platform adapters (Windows/macOS/Linux) |
| `detect.ts` | Platform/arch detection, tool availability (`doctor`) |
| `config.ts` | data-home resolution (`data/` next to the app, marker, `MPUI_HOME`) + config file/env |
| `events.ts` | Typed progress events consumed by CLI/desktop UIs |

The entry points split the package for bundlers: `@mpui/core` (Node) and
`@mpui/core/browser` (no Node built-ins — used by browser tooling; the
website repo vendors an equivalent lightweight client).

## Install data flow

```
bundle (ids) ──▶ resolveBundle()
                   │  catalog.getIndex()      index.json (raw.githubusercontent.com)
                   │  catalog.getManifest()   apps/<id>.yaml
                   ▼
               InstallPlan { items[], skipped[] }
                   │
                   ▼ per item
               ensureArtifact()
                   ├─ cache hit  → <home>/cache/objects/<file>   (verified, touched)
                   └─ miss       → download (resume) → sha256 check → cache.add()
                   ▼
               installArtifact()  → msiexec / winget / dmg-copy / installer /
                                    brew / apt / dnf / appimage / flatpak / snap
                   ▼
               InstallResult { installed | skipped | failed }
```

Per-item failures never abort the run; results are aggregated and the CLI exits
non-zero when anything failed.

## Installer cache design

- Location: `<home>/cache` where `<home>` is `data/` **alongside the app** for
  standalone executables (the cache travels with the app), `~/.mpui` for runs
  from source (override: `MPUI_HOME`, `MPUI_CACHE_DIR`).
- Key: `app@version:platform-arch`; file names include a URL hash so changed
  download URLs never collide.
- `index.json` tracks size, checksum, `cachedAt`/`lastUsedAt` and whether the
  file was checksum-verified at admission time. Every entry also gets a
  `<file>.meta.json` **sidecar** (full metadata incl. app name) next to its
  installer, and the index **self-heals** from those sidecars when missing
  (copied cache folders keep working).
- Explicit cache actions (*Cache only*, `mpui download`) are **update
  actions**: installers are re-fetched and compared by checksum, reporting
  `cache up to date` or `cache updated` and replacing stale entries in place
  (changed URL/manifest checksum, rolling `latest` versions).
- `cache verify` re-hashes everything; `cache prune` evicts LRU entries against
  `--max-age`/`--max-size` limits; `cache clean` wipes the cache.
- Downloads stream to `<cache>/downloads/*.part` and are renamed into
  `objects/` only after checksum verification (atomic admission).
- Interrupted downloads resume via `Range` requests.

## Silent install strategies

| Platform | Formats | Mechanism |
| --- | --- | --- |
| Windows | `msi`, `exe`, `msix`/`appx`, `winget` | `msiexec /qn`, exe + `silentArgs`, `Add-AppxPackage`, `winget install --silent` |
| macOS | `dmg`, `pkg`, `brew` | `hdiutil` mount + copy `.app`, `installer -pkg`, `brew install --cask` |
| Linux | `deb`, `rpm`, `appimage`, `flatpak`, `snap` | `apt-get`/`dpkg`, `dnf`/`rpm`, `~/.local/bin` + desktop entry, `flatpak install`, `snap install` |

Exe installers without `silentArgs` are refused: MPUI must never block on a
GUI wizard. Root-requiring commands are prefixed with `sudo` on macOS/Linux.

## Portable mode & standalone executables

- **Data alongside the app**: standalone MPUI executables keep config,
  installer cache and catalog snapshot in `data/` next to the executable by
  default — copy the folder anywhere (USB drive) and the cache comes with it.
  If that folder is not writable, MPUI falls back to `~/.mpui`. A
  `mpui-portable.txt` marker (created by `mpui portable init`) pins the same
  behavior for source runs; `MPUI_HOME` overrides everything.
- **Offline catalog**: `mpui catalog snapshot` writes `index.json` + manifests
  into `<home>/catalog-snapshot` (`LocalCatalog`-compatible). `--offline`
  (or `MPUI_OFFLINE=1`) uses only the snapshot; otherwise `FallbackCatalog`
  transparently switches to it when the remote catalog is unreachable. The
  app also **refreshes the snapshot automatically** while online (at most
  once per 24h), so the offline fallback is populated without thinking.
- **Startup checks**: `mpui app` (and the engine API `/api/app`) reports the
  cache contents (count + size) and whether a newer MPUI release exists
  (`checkForUpdate`, shared with `mpui doctor` and `mpui self-update`), and
  shows which catalog source is in use (`remote` / `snapshot` / `local`).
- **Single executables** (`npm run build:sea`): esbuild bundles the CLI +
  engine into one CJS file, the built web UI is embedded as SEA assets
  (`web-assets.json` manifest drives extraction for `mpui ui`), and the SEA
  blob is injected into the official Node.js binary per target
  (postject + sentinel fuse). `checksums.txt` is published next to the
  binaries so `mpui self-update` can verify downloads before swapping the
  running executable (rename-based, atomic on all platforms).

## Generated installers (Ninite-style bundle trailer)

The website (and `mpui bundle embed`) produce custom installer executables by
appending a small trailer to a clean MPUI binary:

```
[ MPUI executable ][ "MPUIBUNDLE1" ][ uint32 LE length ][ JSON payload ]
```

The payload (`BundledPayload`) carries the app selection **and the raw manifest
texts**, so a generated installer resolves everything locally and works fully
offline (`EmbeddedCatalog` implements `CatalogSource` over the embedded
manifests). Behavior of a generated `MPUI-*.exe`:

- run **without arguments** → bundled installer mode: installs the embedded
  selection (cached installers, per-item error reporting, pause on close)
- run **with arguments** → normal `mpui …` CLI
- `mpui bundle inspect <file>` shows the embedded selection
- `mpui self-update` preserves the trailer across updates

Generation happens either **client-side in the browser** (fetch template +
append trailer; the template is same-origin and browser-cached) or via the
**PHP endpoint** `api/build.php` in the `mpui-web` repo (server-side merge,
cached per selection, shareable `?apps=` links). Trailer encoding lives in
`packages/core/src/bundled.ts` and must stay in sync with
`mpui-web/src/lib/bundled.ts` and `mpui-web/api/build.php`.

### Installer GUI

A generated installer runs with a **GUI, not a text UI** (override:
`--console` or `MPUI_GUI=0`):

- The GUI is a **standalone TypeScript-built page**
  (`mpui-web/src/installer-ui/` → `installer-ui.html`, one self-contained
  HTML file) that serves three roles: the installer window, a website app
  (mini picker + client-side installer generation from `?apps=` links) and the
  template the PHP backend (`api/page.php`) builds on the go for shareable
  links.
- The engine serves the page from localhost with a `state.json` next to it
  (written atomically and serialized by `gui/front-end.ts`; the pure
  `gui-state.ts` → `GuiStateTracker` reducer produces the document) and opens
  it as a chrome-less **application window** via Edge/Chrome `--app=` mode,
  falling back to the default browser. On Windows the engine re-launches
  itself hidden so no console window appears when double-clicked.
- If no GUI front-end can start, the installer degrades to the text UI.
- Diagnostics: `%TEMP%/mpui-gui.log` (or `/tmp/mpui-gui.log`).

## Security posture

- Downloads use HTTPS only (catalog validator enforces it) and are verified
  against manifest SHA-256 checksums when present.
- Only silent, unattended install strategies are allowed; package-manager
  strategies inherit the platform manager's trust model (winget/brew/flatpak).
- The web UI runs with `contextIsolation` + `sandbox` in Electron; the preload
  exposes only four typed IPC methods and external links open in the system
  browser.
- The static server used by `mpui ui` refuses paths outside the served root.
- Bundles are plain JSON and validated with Zod before use.

## Configuration precedence

`defaults < <home>/config.json < environment variables`

| Env | Config key | Default |
| --- | --- | --- |
| `MPUI_CATALOG_URL` | `catalogUrl` | `https://raw.githubusercontent.com/MPUI-org/mpui-catalog/main` |
| `MPUI_CATALOG_DIR` | `catalogDir` | *(unset — use GitHub)* |
| `MPUI_CACHE_DIR` | `cacheDir` | `<home>/cache` |
| `MPUI_MAX_CACHE_MB` | `maxCacheBytes` | `0` (unlimited) |
| `MPUI_HOME` | — | `data/` next to the app (standalone) / `~/.mpui` |
