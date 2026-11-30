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
  click-through wizards, no toolbars, no "next, next, finish".
- **Installer caching** — each installer is downloaded **once**, checksum-verified
  and stored in `~/.mpui/cache`. Re-installing, repairing or setting up a second
  machine reuses the cached file. `mpui download` pre-caches for fully offline use.
- **No lock-in** — plain YAML manifests on GitHub, fetched from
  `raw.githubusercontent.com`. Fork the catalog, run your own, or point MPUI at
  a local directory.
- **Bundles** — save your selection as a `.mpuibundle` file and share it;
  `mpui bundle install my-apps.mpuibundle` does the rest.

## Repositories

| Repository | Contents |
| --- | --- |
| [`MPUI-org/mpui`](https://github.com/MPUI-org/mpui) (this repo) | Core engine, CLI, web app, desktop app |
| [`MPUI-org/mpui-catalog`](https://github.com/MPUI-org/mpui-catalog) | App manifests (`index.json` + `apps/*.yaml`) |

## Quickstart

### Web (no install)

```bash
npm install
npm run build:web
npm run mpui -- ui          # opens the Ninite-style picker at http://127.0.0.1:4173
```

Select apps → download the `.mpuibundle` and/or the generated bootstrap script.

### CLI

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
npm run build:web
npm run build:desktop
npm run dev:desktop        # requires the Electron binary (see below)
```

> The Electron binary is ~100 MB. If you installed with
> `ELECTRON_SKIP_BINARY_DOWNLOAD=1`, run `node node_modules/electron/install.js`
> once before starting the desktop app.

## Installer cache

```
~/.mpui/
├── config.json          # optional: catalogUrl, cacheDir, maxCacheBytes
└── cache/
    ├── index.json       # cache metadata (keyed by app@version:platform-arch)
    ├── objects/         # cached installers
    └── downloads/       # in-progress downloads (resumable)
```

| Command | Purpose |
| --- | --- |
| `mpui cache list` | show cached installers and sizes |
| `mpui cache verify` | re-check checksums of cached files |
| `mpui cache prune --max-age 90 --max-size 2048` | LRU-prune old/large entries |
| `mpui cache clean --yes` | delete everything |
| `mpui download <apps…>` | pre-cache installers without installing |

Downloads are resumable (HTTP Range) and verified against the manifest's
`sha256` when present. Cached files are reused across installs and bundles.

## Configuration

| Env variable | Meaning |
| --- | --- |
| `MPUI_CATALOG_URL` | Catalog base URL (default: this catalog on raw.githubusercontent.com) |
| `MPUI_CATALOG_DIR` | Use a local catalog directory instead of GitHub |
| `MPUI_CACHE_DIR` | Override the installer cache location |
| `MPUI_MAX_CACHE_MB` | Soft cap for the cache (LRU-pruned) |
| `MPUI_HOME` | Override `~/.mpui` |

## Architecture

```
                 ┌────────────────────────────────────────────┐
                 │                @mpui/core                  │
                 │  manifest schema · catalog client · cache   │
                 │  downloader (resume+sha256) · installers    │
                 └───────┬───────────────┬───────────────┬────┘
                         │               │               │
                    ┌────┴───┐      ┌────┴────┐     ┌────┴─────┐
                    │  CLI   │      │  Web UI │     │ Desktop  │
                    │ mpui … │      │ (Ninite)│     │(Electron)│
                    └────┬───┘      └────┬────┘     └────┬─────┘
                         │               │               │
                         └───────────────┼───────────────┘
                                         ▼
              raw.githubusercontent.com/MPUI-org/mpui-catalog
                     (index.json + apps/*.yaml manifests)
```

More detail: [`docs/architecture.md`](docs/architecture.md) ·
manifest reference: [`docs/manifest-schema.md`](docs/manifest-schema.md)

## Development

```bash
npm install                # workspaces: packages/*, apps/*
npm run build              # core → cli → web → desktop
npm run dev:web            # Vite dev server for the web UI
npm run typecheck
```

Use a local catalog while hacking on manifests:

```bash
export MPUI_CATALOG_DIR=./catalog     # (or set it in ~/.mpui/config.json)
npm run mpui -- list
```

The catalog repo is developed in `catalog/` (git-ignored here) and published to
[`MPUI-org/mpui-catalog`](https://github.com/MPUI-org/mpui-catalog). It has
its own validator and CI: `cd catalog && npm install && npm run validate`.

## Roadmap

- [x] Manifest catalog + checksum-verified installer cache
- [x] CLI, web picker, desktop shell
- [ ] Uninstall / repair support
- [ ] Auto-update of cached apps (`mpui update` exists; smarter diffs coming)
- [ ] Signed bundles and manifest signing
- [ ] Pre-built standalone binaries per platform
- [ ] Plugin hooks (post-install scripts, configuration steps)

## License

[MIT](LICENSE) © Mykola Kikets. App names and trademarks belong to their
respective owners.
