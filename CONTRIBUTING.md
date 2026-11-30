# Contributing to MPUI

Thanks for your interest! MPUI is developed as an npm-workspaces monorepo.

## Development setup

Requirements: Node.js ≥ 20, npm ≥ 10.

```bash
git clone https://github.com/MPUI-org/mpui
cd mpui
npm install
npm run build
```

Useful commands:

| Command | What it does |
| --- | --- |
| `npm run build` | Build core → CLI → web → desktop |
| `npm run test` | Run the engine test suite (`node --test`) |
| `npm run fetch:web` | Fetch the website build (mpui-web) for embedding |
| `npm run dev:desktop` | Run the desktop app |
| `npm run typecheck` | Type-check every workspace |
| `npm run mpui -- <args>` | Run the CLI from source |
| `npm run build:sea` | Build standalone executables for all platforms |
| `cd catalog && npm run validate` | Validate the app catalog |

### Working on the catalog

The catalog is developed in `catalog/` (git-ignored in this repo) and published
to its own repository, [`MPUI-org/mpui-catalog`](https://github.com/MPUI-org/mpui-catalog).
Point the CLI at your local copy:

```bash
export MPUI_CATALOG_DIR=./catalog
npm run mpui -- list
```

## Project layout

```
packages/core/     engine: schema, cache, downloads, installers
apps/cli/          terminal app (commander)
apps/desktop/      Electron shell (hosts the website build)
catalog/           → its own repo (manifests + validator + CI)
                   (mpui-web: website/picker → its own repo, embedded at release time)
docs/              architecture + manifest schema
```

See [`docs/architecture.md`](docs/architecture.md) before making large changes.

## Guidelines

- **Silent-first.** Anything that can block on a UI prompt does not belong in
  the install path.
- **Typed events, no console in the core.** The engine reports progress through
  `events.ts`; rendering is the UI's job.
- **Browser-safe core subset.** `@mpui/core/browser` must never import Node
  built-ins.
- **Tests.** Engine changes ship with `node --test` tests in
  `packages/core/test/` (pure JS against the built `dist/`). Run `npm test`.

## Releasing

1. Bump the version in `apps/cli/src/version.ts` and `package.json` files.
2. Commit, then tag and push:

   ```bash
   git tag v0.2.0
   git push origin v0.2.0
   ```

3. The [release workflow](.github/workflows/release.yml) builds standalone
   executables for Windows/Linux/macOS (x64 + arm64), signs macOS binaries,
   merges `checksums.txt` and attaches everything to the GitHub release.
   Installed executables then pick the release up via `mpui self-update`.

## Pull requests

1. Fork and branch (`feature/…`, `fix/…`).
2. Keep changes focused; include `npm run build` output sanity.
3. Describe *what* and *why*; link related issues.

## Reporting bugs

Open an issue with: OS + architecture, Node version, the exact command (or UI
steps), and the output of `mpui doctor`.
