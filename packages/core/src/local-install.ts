import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { runCommand } from "./installers/exec.js";
import { noopEventHandler, type MpuiEventHandler } from "./events.js";
import {
  expandPlaceholders,
  localManifestSchema,
  type LocalManifest,
  type LocalStep,
} from "./local-manifest.js";

/**
 * Executor for offline/local manifests: runs the declared steps in order
 * (copy folders, create shortcuts, run installers, extend PATH, shell out).
 */

export interface LocalInstallOptions {
  /** Directory the manifest lives in; relative step paths resolve against it. */
  manifestDir: string;
  /** Plan only — describe every step without touching the system. */
  dryRun?: boolean;
  /** Keep executing after a failed step (default: stop). */
  continueOnError?: boolean;
  onEvent?: MpuiEventHandler;
}

export interface StepResult {
  index: number;
  kind: string;
  detail: string;
  status: "ok" | "planned" | "failed" | "skipped";
  message?: string;
}

export interface LocalInstallResult {
  ok: boolean;
  manifest: LocalManifest;
  steps: StepResult[];
}

/** Placeholder values available in step paths. */
export type LocalPlaceholders = {
  home: string;
  manifest_dir: string;
  desktop: string;
  startmenu: string;
  startup: string;
  localappdata: string;
  appdata: string;
  programfiles: string;
  temp: string;
};

/** Placeholder values available in step paths. */
export function placeholderVars(manifestDir: string): LocalPlaceholders {
  const home = os.homedir();
  const appData =
    process.env.APPDATA ?? path.join(home, "AppData", "Roaming");
  return {
    home,
    manifest_dir: manifestDir,
    desktop: path.join(home, "Desktop"),
    startmenu:
      process.platform === "win32"
        ? path.join(appData, "Microsoft", "Windows", "Start Menu", "Programs")
        : path.join(home, ".local", "share", "applications"),
    startup:
      process.platform === "win32"
        ? path.join(
            appData,
            "Microsoft",
            "Windows",
            "Start Menu",
            "Programs",
            "Startup",
          )
        : path.join(home, ".config", "autostart"),
    localappdata:
      process.env.LOCALAPPDATA ?? path.join(home, ".local", "share"),
    appdata: appData,
    programfiles:
      process.env.ProgramFiles ??
      (process.platform === "win32" ? "C:\\Program Files" : "/usr/local"),
    temp: os.tmpdir(),
  };
}

function expand(value: string, vars: LocalPlaceholders): string {
  return expandPlaceholders(value, vars);
}

function resolvePath(
  value: string,
  manifestDir: string,
  vars: LocalPlaceholders,
): string {
  const expanded = expand(value, vars);
  return path.isAbsolute(expanded)
    ? path.normalize(expanded)
    : path.resolve(manifestDir, expanded);
}

function psQuote(value: string): string {
  return value.replace(/'/g, "''");
}

/** Human-readable one-line description of a step (used in plans and logs). */
export function describeStep(
  step: LocalStep,
  manifestDir: string,
  vars: LocalPlaceholders,
): string {
  const p = (v: string) => resolvePath(v, manifestDir, vars);
  switch (step.type) {
    case "run":
      return `run ${p(step.file)}${step.args.length ? ` ${step.args.join(" ")}` : ""}${step.elevated ? " (elevated)" : ""}`;
    case "command":
      return `${step.shell === "auto" ? "shell" : step.shell}: ${expand(step.command, vars)}`;
    case "copy":
      return `copy ${p(step.from)} → ${p(step.to)}`;
    case "mkdir":
      return `mkdir ${p(step.path)}`;
    case "delete":
      return `delete ${p(step.path)}`;
    case "shortcut":
      return `shortcut "${expand(step.name, vars)}" (${step.location}) → ${p(step.target)}`;
    case "path":
      return `add to PATH: ${p(step.dir)}`;
    case "message":
      return `message: ${step.text}`;
    default:
      return (step as { type: string }).type;
  }
}

async function runElevatedWindows(file: string, args: string[]): Promise<void> {
  const argList = args.map((a) => `'${psQuote(a)}'`).join(",");
  await runCommand(
    "powershell",
    [
      "-NoProfile",
      "-NonInteractive",
      "-Command",
      `Start-Process -FilePath '${psQuote(file)}' -ArgumentList @(${argList}) -Verb RunAs -Wait`,
    ],
    { capture: true },
  );
}

async function execCommandStep(step: Extract<LocalStep, { type: "command" }>, manifestDir: string, vars: LocalPlaceholders): Promise<void> {
  const command = expand(step.command, vars);
  const cwd = step.cwd ? resolvePath(step.cwd, manifestDir, vars) : manifestDir;
  const shell = step.shell === "auto"
    ? process.platform === "win32" ? "cmd" : "sh"
    : step.shell;

  const runner =
    shell === "powershell"
      ? { exe: "powershell", args: ["-NoProfile", "-NonInteractive", "-Command", command] }
      : shell === "cmd"
        ? { exe: "cmd", args: ["/d", "/s", "/c", command] }
        : { exe: "sh", args: ["-c", command] };

  await runCommand(runner.exe, runner.args, {
    cwd,
    elevated: step.elevated && process.platform !== "win32",
    capture: true,
  });
}

async function createShortcut(
  step: Extract<LocalStep, { type: "shortcut" }>,
  manifestDir: string,
  vars: LocalPlaceholders,
): Promise<void> {
  const name = expand(step.name, vars);
  const target = resolvePath(step.target, manifestDir, vars);
  const locationDir =
    step.location === "desktop"
      ? vars.desktop
      : step.location === "startmenu"
        ? vars.startmenu
        : vars.startup;
  await fs.mkdir(locationDir, { recursive: true });

  if (process.platform === "win32") {
    const lnk = path.join(locationDir, `${name}.lnk`);
    const script = [
      `$ws = New-Object -ComObject WScript.Shell`,
      `$s = $ws.CreateShortcut('${psQuote(lnk)}')`,
      `$s.TargetPath = '${psQuote(target)}'`,
      step.args ? `$s.Arguments = '${psQuote(step.args)}'` : "",
      step.cwd ? `$s.WorkingDirectory = '${psQuote(resolvePath(step.cwd, manifestDir, vars))}'` : "",
      step.icon ? `$s.IconLocation = '${psQuote(resolvePath(step.icon, manifestDir, vars))}'` : "",
      `$s.Save()`,
    ]
      .filter(Boolean)
      .join("; ");
    await runCommand(
      "powershell",
      ["-NoProfile", "-NonInteractive", "-Command", script],
      { capture: true },
    );
  } else if (process.platform === "linux") {
    const desktopFile = path.join(locationDir, `${name}.desktop`);
    const exec = `${target}${step.args ? ` ${step.args}` : ""}`;
    const entry = [
      "[Desktop Entry]",
      "Type=Application",
      `Name=${name}`,
      `Exec=${exec}`,
      step.cwd ? `Path=${resolvePath(step.cwd, manifestDir, vars)}` : "",
      step.icon ? `Icon=${resolvePath(step.icon, manifestDir, vars)}` : "",
      "Terminal=false",
      "Categories=Utility;",
      "",
    ]
      .filter(Boolean)
      .join("\n");
    await fs.writeFile(desktopFile, entry, "utf8");
    await fs.chmod(desktopFile, 0o755);
  } else {
    // macOS: symlink (works in Finder, Dock and Launchpad).
    const dest = path.join(locationDir, name);
    await fs.rm(dest, { recursive: true, force: true });
    await fs.symlink(target, dest);
  }
}

async function addToPath(dir: string): Promise<void> {
  if (process.platform === "win32") {
    const script = [
      `$d = '${psQuote(dir)}'`,
      `$p = [Environment]::GetEnvironmentVariable('Path','User')`,
      `if (($p -split ';') -notcontains $d) { [Environment]::SetEnvironmentVariable('Path', ($p.TrimEnd(';') + ';' + $d), 'User') }`,
    ].join("; ");
    await runCommand(
      "powershell",
      ["-NoProfile", "-NonInteractive", "-Command", script],
      { capture: true },
    );
  } else {
    const profile = path.join(os.homedir(), ".profile");
    const line = `export PATH="${dir}:$PATH"`;
    const current = await fs.readFile(profile, "utf8").catch(() => "");
    if (!current.includes(line)) {
      await fs.appendFile(profile, `\n# added by MPUI\n${line}\n`, "utf8");
    }
  }
}

async function executeStep(
  step: LocalStep,
  manifestDir: string,
  vars: LocalPlaceholders,
): Promise<void> {
  switch (step.type) {
    case "run": {
      const file = resolvePath(step.file, manifestDir, vars);
      const args = step.args.map((a) => expand(a, vars));
      const cwd = step.cwd
        ? resolvePath(step.cwd, manifestDir, vars)
        : path.dirname(file);
      if (step.elevated && process.platform === "win32") {
        await runElevatedWindows(file, args);
      } else {
        await runCommand(file, args, {
          cwd,
          elevated: step.elevated,
          capture: true,
        });
      }
      return;
    }

    case "command":
      return execCommandStep(step, manifestDir, vars);

    case "copy": {
      const from = resolvePath(step.from, manifestDir, vars);
      const to = resolvePath(step.to, manifestDir, vars);
      await fs.mkdir(path.dirname(to), { recursive: true });
      await fs.cp(from, to, {
        recursive: true,
        force: step.overwrite,
        errorOnExist: !step.overwrite,
      });
      return;
    }

    case "mkdir":
      await fs.mkdir(resolvePath(step.path, manifestDir, vars), {
        recursive: true,
      });
      return;

    case "delete":
      await fs.rm(resolvePath(step.path, manifestDir, vars), {
        recursive: step.recursive,
        force: false,
      });
      return;

    case "shortcut":
      return createShortcut(step, manifestDir, vars);

    case "path":
      await addToPath(resolvePath(step.dir, manifestDir, vars));
      return;

    case "message":
      return;

    default:
      throw new Error(`Unknown step type: ${(step as { type: string }).type}`);
  }
}

/** Execute (or plan) all steps of a local manifest, in order. */
export async function runLocalManifest(
  manifest: LocalManifest,
  options: LocalInstallOptions,
): Promise<LocalInstallResult> {
  const onEvent = options.onEvent ?? noopEventHandler;
  const vars = placeholderVars(options.manifestDir);
  const steps: StepResult[] = [];
  let ok = true;
  let failed = false;

  for (const [index, step] of manifest.steps.entries()) {
    if (failed && !options.continueOnError) {
      steps.push({
        index,
        kind: step.type,
        detail: describeStep(step, options.manifestDir, vars),
        status: "skipped",
      });
      continue;
    }

    const detail = describeStep(step, options.manifestDir, vars);
    onEvent({ type: "step-start", index, kind: step.type, detail });

    if (options.dryRun) {
      steps.push({ index, kind: step.type, detail, status: "planned" });
      onEvent({ type: "step-done", index, kind: step.type });
      continue;
    }

    try {
      await executeStep(step, options.manifestDir, vars);
      steps.push({ index, kind: step.type, detail, status: "ok" });
      onEvent({ type: "step-done", index, kind: step.type });
    } catch (error) {
      const message = (error as Error).message;
      ok = false;
      failed = true;
      steps.push({ index, kind: step.type, detail, status: "failed", message });
      onEvent({ type: "step-failed", index, kind: step.type, message });
    }
  }

  return { ok, manifest, steps };
}

/** Validate raw manifest text (throws with a readable message on errors). */
export function validateLocalManifestText(
  text: string,
  source: string,
  parseYaml: (text: string) => unknown,
): LocalManifest {
  const raw = parseYaml(text);
  const parsed = localManifestSchema.safeParse(raw);
  if (!parsed.success) {
    throw new Error(
      `Invalid local manifest ${source}:\n` +
        parsed.error.issues
          .map((i) => `  - ${i.path.join(".") || "(root)"}: ${i.message}`)
          .join("\n"),
    );
  }
  return parsed.data;
}
