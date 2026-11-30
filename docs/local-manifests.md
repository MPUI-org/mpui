# Offline (local) manifests

An **offline manifest** is a YAML file that ships *next to its payload* — on a
USB drive, a network share or a pre-staged folder — and tells MPUI how to
install from those **local files**. No catalog, no internet: MPUI walks the
declared steps in order.

Typical uses:

- install a portable app by **copy-pasting a folder** and creating a
  `.lnk` / desktop shortcut
- run bundled installers (silent or not) plus follow-up commands
- set up a machine in the field from a flash drive

## Quick example

Folder on the flash drive:

```
E:\my-tool\
├── mpui-local.yaml        ← the manifest
├── files\app\...          ← the app folder to copy
└── installers\setup.exe   ← an optional bundled installer
```

```yaml
# mpui-local.yaml
schemaVersion: 1
id: my-tool
name: My Tool
version: "1.2"
description: Portable deployment of My Tool
steps:
  - type: run                        # run the bundled installer first
    file: installers/setup.exe
    args: ["/S"]
  - type: copy                       # then copy-paste the app folder
    from: files/app
    to: "{{localappdata}}/MyTool"
  - type: shortcut                   # and create a desktop shortcut (.lnk)
    name: My Tool
    target: "{{localappdata}}/MyTool/app.exe"
    location: desktop
  - type: path                       # optionally add it to PATH
    dir: "{{localappdata}}/MyTool"
```

Run it:

```bash
mpui local show E:\my-tool                 # preview the plan (expanded paths)
mpui local install E:\my-tool              # execute the steps
mpui local install E:\my-tool --dry-run    # same as show
mpui local validate E:\my-tool             # schema check only
mpui local vars                            # list placeholders on this machine
```

`install` accepts several manifests at once, or a folder that contains a
`mpui-local.yaml`.

## Manifest fields

| Field | Required | Description |
| --- | --- | --- |
| `schemaVersion` | — | Currently `1` (default). |
| `id` | ✅ | Lowercase kebab-case identifier. |
| `name` | ✅ | Display name. |
| `version` | — | Display version (default `1.0`). |
| `description` | — | Shown before the plan. |
| `steps` | ✅ | Ordered list of steps (at least one). |

Steps execute **in order**. By default execution **stops at the first
failure** (`--continue-on-error` keeps going; failed/skipped steps are
reported). `--dry-run` prints the expanded plan without touching the system.

## Step types

### `run` — execute a local file

```yaml
- type: run
  file: installers/setup.exe   # relative to the manifest
  args: ["/S", "/norestart"]   # optional
  cwd: .                        # optional (defaults to the file's folder)
  elevated: true                # optional: UAC on Windows, sudo on Unix
```

### `command` — raw shell command (multi-command escape hatch)

```yaml
- type: command
  shell: powershell             # auto | cmd | powershell | sh (default auto)
  command: 'Copy-Item "files\*" "{{appdata}}\MyTool" -Recurse'
  cwd: .                        # optional
  elevated: false               # optional
```

Use several `command` steps (or combine with other steps) for multi-command
sequences.

### `copy` — copy-paste a file or folder

```yaml
- type: copy
  from: files/app               # file or directory tree
  to: "{{localappdata}}/MyTool"
  overwrite: true               # default true
```

### `mkdir` / `delete`

```yaml
- type: mkdir
  path: "{{localappdata}}/MyTool/config"
- type: delete
  path: "{{localappdata}}/MyTool/old"
  recursive: true
```

### `shortcut` — .lnk / desktop entry / symlink

```yaml
- type: shortcut
  name: My Tool                 # shortcut name ({{...}} allowed)
  target: "{{localappdata}}/MyTool/app.exe"
  args: "--tray"                # optional
  icon: files/my-tool.ico       # optional
  cwd: .                        # optional working directory
  location: desktop             # desktop | startmenu | startup
```

Created as: Windows → `.lnk` (WScript.Shell), Linux → `.desktop` entry,
macOS → symlink (works in Finder/Dock/Launchpad).

### `path` — add a directory to the user's PATH

```yaml
- type: path
  dir: "{{localappdata}}/MyTool"
```

Windows updates the *User* PATH via the registry (new terminals pick it up);
Unix appends `export PATH=...` to `~/.profile` when missing.

### `message`

```yaml
- type: message
  text: Installation finished — start My Tool from the desktop.
```

## Placeholders

Usable in every path/argument; unknown names are an error (typos never break
installs silently). `mpui local vars` prints the resolved values.

| Placeholder | Windows | Linux / macOS |
| --- | --- | --- |
| `{{home}}` | user profile | `~` |
| `{{manifest_dir}}` | folder of the manifest | same |
| `{{desktop}}` | `Desktop` | `~/Desktop` |
| `{{startmenu}}` | Start Menu Programs | `~/.local/share/applications` |
| `{{startup}}` | Startup folder | `~/.config/autostart` |
| `{{localappdata}}` | `%LOCALAPPDATA%` | `~/.local/share` |
| `{{appdata}}` | `%APPDATA%` | `~/.config` |
| `{{programfiles}}` | `C:\Program Files` | `/usr/local` |
| `{{temp}}` | `%TEMP%` | `/tmp` |

Relative paths always resolve against the manifest's directory, so a manifest
and its payload can be moved anywhere together (that's the point of the flash
drive workflow).

## Safety notes

- Steps can run arbitrary commands — only use manifests you trust. MPUI shows
  every expanded step in `local show` / `--dry-run` so you can review first.
- `delete` refuses to remove non-existing paths and is non-recursive unless
  `recursive: true`.
- `elevated: true` triggers a UAC prompt on Windows — such steps are clearly
  marked in the plan.

## Examples

Ready-to-copy manifests live in
[`examples/local-manifests/`](../examples/local-manifests):
`portable-app.yaml` (copy folder + shortcut + PATH) and
`installer-bundle.yaml` (run installers + multi-command follow-ups).
