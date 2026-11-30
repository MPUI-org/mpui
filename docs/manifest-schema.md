# Manifest schema reference (schemaVersion 1)

Manifests describe one installable app. They live in the
[catalog repository](https://github.com/MPUI-org/mpui-catalog) as YAML and are
consumed by MPUI via `raw.githubusercontent.com`.

Two files are involved:

- `index.json` — list of all apps (used for search/list without fetching every manifest)
- `apps/<id>.yaml` — the full manifest for one app

## App manifest

```yaml
schemaVersion: 1            # currently always 1
id: 7zip                    # required. lowercase kebab-case; must match filename
name: 7-Zip                 # required. display name
vendor: Igor Pavlov         # optional
description: Free and open-source file archiver.
homepage: https://www.7-zip.org   # optional
license: LGPL-2.1-or-later  # optional. SPDX id recommended
categories: [utilities, archiving]  # optional. used by the web picker
tags: [compression, zip]    # optional. extra search terms
platforms:                  # required. see below
  windows:
    x64: { ... }
```

### `platforms`

Keys are platforms: `windows`, `macos`, `linux`.
Nested keys are architectures: `x64`, `arm64`, `universal`.

- Use `universal` for builds that run on any architecture (typical for macOS).
- MPUI selects the artifact with **exact arch first, then `universal`**.
- A missing platform/arch simply means "not available here" (the app is
  disabled in the web picker and skipped by the CLI).

## Artifact fields

| Field | Required | Description |
| --- | --- | --- |
| `version` | ✅ | Version string. Used for cache keys and update checks. May be `latest`/`stable` for rolling download endpoints. |
| `format` | ✅ | One of the formats below. |
| `url` | file formats | Direct HTTPS download URL. |
| `packageId` | manager formats | winget id / brew formula-or-cask / flatpak id / snap name. |
| `silentArgs` | `exe` | Arguments passed to the exe for an unattended install. |
| `sha256` | recommended | 64 hex chars. Enables checksum verification (required for cache trust). |
| `sizeBytes` | optional | Expected download size (informational). |
| `notes` | optional | Shown by `mpui info`. |

### Formats

| `format` | Kind | Installs via | Notes |
| --- | --- | --- | --- |
| `exe` | file | `<exe> <silentArgs>` | `silentArgs` mandatory (e.g. `/S`, `/VERYSILENT /NORESTART`) |
| `msi` | file | `msiexec /i … /qn /norestart` | |
| `msix` / `appx` | file | `Add-AppxPackage` | per-user |
| `dmg` | file | mount + copy `.app` → `/Applications` | elevates only when needed |
| `pkg` | file | `sudo installer -pkg … -target /` | |
| `deb` | file | `apt-get install` (fallback `dpkg -i`) | |
| `rpm` | file | `dnf install` (fallback `rpm -Uvh`) | |
| `appimage` | file | `~/.local/bin` + `.desktop` entry | per-user, no root |
| `archive` | file | *(reserved)* | not installed automatically yet |
| `winget` | manager | `winget install --id … --silent` | Windows only |
| `brew` | manager | `brew install --cask …` → `brew install …` | macOS only |
| `flatpak` | manager | `flatpak install -y flathub …` | |
| `snap` | manager | `snap install …` | |

## Full examples

### File-based (Windows exe)

```yaml
platforms:
  windows:
    x64:
      version: "25.01"
      url: https://www.7-zip.org/a/7z2501-x64.exe
      sha256: 8c2f1b1c2b6d0e36b2f1c3b76c1c53c2e88a9e03d0d0a3b64b9a6f6c3d1e0f22
      sizeBytes: 1600000
      format: exe
      silentArgs: /S
```

### Package-manager-based (Linux flatpak)

```yaml
platforms:
  linux:
    x64:
      version: "latest"
      format: flatpak
      packageId: org.videolan.VLC
```

### Rolling endpoint (macOS dmg)

```yaml
platforms:
  macos:
    universal:
      version: "stable"
      url: https://code.visualstudio.com/sha/download?build=stable&os=darwin-universal
      format: dmg
```

## `index.json`

```json
{
  "schemaVersion": 1,
  "generatedAt": "2026-11-30T00:00:00.000Z",
  "apps": [
    {
      "id": "7zip",
      "name": "7-Zip",
      "vendor": "Igor Pavlov",
      "description": "Free and open-source file archiver.",
      "categories": ["utilities", "archiving"],
      "tags": ["compression"],
      "platforms": ["windows"],
      "versions": { "windows": "25.01" },
      "manifest": "apps/7zip.yaml"
    }
  ]
}
```

| Field | Required | Description |
| --- | --- | --- |
| `id`, `name` | ✅ | Must match the manifest. |
| `manifest` | ✅ | Path of the YAML file inside the catalog repo. |
| `platforms` | ✅ | Platforms the app supports (drives the web picker). |
| `versions` | recommended | Latest version per platform (display + update hints). |
| `description`, `vendor`, `categories`, `tags` | optional | Display/search metadata. |

## Bundles (`.mpuibundle`)

A bundle is the shareable output of the web picker and the input of
`mpui bundle install`:

```json
{
  "schemaVersion": 1,
  "name": "Work laptop",
  "createdAt": "2026-11-30T12:00:00.000Z",
  "apps": [
    { "id": "firefox" },
    { "id": "vlc", "version": "3.0.21" }
  ]
}
```

`version` is optional and pins the catalog version; when the catalog serves a
different version, the app is skipped with an explanation.

## Versioning semantics

- Concrete `version` + versioned URL → cache entries are exact and safe.
- `latest`/`stable` rolling endpoints: MPUI keys the cache by that literal, so
  the cache is not invalidated automatically when the vendor releases. Bump the
  `version` field (and/or `sha256`) when you want clients to re-download, or
  tell users to run `mpui cache prune`.
- `mpui update` re-installs whenever the catalog's version for a cached app
  differs from what is cached.
