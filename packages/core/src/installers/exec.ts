import { spawn } from "node:child_process";

/** Thin child-process wrapper used by all installer adapters. */

export interface RunOptions {
  cwd?: string;
  env?: NodeJS.ProcessEnv;
  /** Capture output instead of streaming it to the terminal. */
  capture?: boolean;
  /** Prefix with sudo on macOS/Linux (no-op on Windows). */
  elevated?: boolean;
  /** Run through the platform shell (needed for some Windows launchers). */
  shell?: boolean;
}

export interface RunResult {
  code: number;
  stdout: string;
  stderr: string;
}

export class CommandError extends Error {
  constructor(
    readonly result: RunResult,
    readonly command: string,
  ) {
    super(
      `"${command}" failed with exit code ${result.code}${
        result.stderr || result.stdout
          ? `: ${(result.stderr || result.stdout).trim().slice(0, 2000)}`
          : ""
      }`,
    );
  }
}

export async function runCommand(
  command: string,
  args: string[],
  options: RunOptions = {},
): Promise<RunResult> {
  let exe = command;
  let fullArgs = args;
  if (options.elevated && process.platform !== "win32") {
    exe = "sudo";
    fullArgs = [command, ...args];
  }

  return new Promise((resolve, reject) => {
    const child = spawn(exe, fullArgs, {
      cwd: options.cwd,
      env: options.env ?? process.env,
      stdio: options.capture ? ["ignore", "pipe", "pipe"] : "inherit",
      shell: options.shell ?? false,
      windowsHide: true,
    });

    let stdout = "";
    let stderr = "";
    child.stdout?.on("data", (data) => (stdout += String(data)));
    child.stderr?.on("data", (data) => (stderr += String(data)));
    child.on("error", reject);
    child.on("close", (code) => {
      const result: RunResult = { code: code ?? -1, stdout, stderr };
      if (result.code === 0) resolve(result);
      else reject(new CommandError(result, `${exe} ${fullArgs.join(" ")}`));
    });
  });
}

/**
 * Run a Windows process elevated (UAC prompt, then silent execution).
 * Used when an installer requires administrator rights — spawning such an
 * exe directly fails with EACCES (ERROR_ELEVATION_REQUIRED).
 *
 * The elevation request is made by MPUI's own executable (hidden, elevated
 * re-launch of `__elevated-run`), so the UAC consent dialog names our app
 * instead of a generic shell.
 */

/** Command that acts as MPUI's elevated runner (set by the CLI at startup). */
let elevator: string[] | null = null;

export function setElevator(command: string[]): void {
  elevator = command;
}

export async function runElevatedWindows(
  file: string,
  args: string[],
): Promise<RunResult> {
  const quote = (value: string) => value.replace(/'/g, "''");
  const base = elevator ?? [process.execPath];
  const exe = base[0] ?? process.execPath;
  const forward = base.slice(1);
  // Base64: Start-Process joins ArgumentList naively and eats embedded
  // quotes — a base64 payload survives the round trip untouched.
  const payload = Buffer.from(JSON.stringify({ file, args }), "utf8").toString(
    "base64",
  );

  const argList = [
    ...forward.map((a) => `'${quote(a)}'`),
    `'__elevated-run'`,
    `'${quote(payload)}'`,
  ].join(",");

  const script = [
    `$p = Start-Process -FilePath '${quote(exe)}'`,
    `-ArgumentList @(${argList})`,
    `-Verb RunAs -Wait -WindowStyle Hidden -PassThru`,
    `; exit $p.ExitCode`,
  ].join(" ");

  return runCommand(
    "powershell",
    ["-NoProfile", "-NonInteractive", "-Command", script],
    { capture: true },
  );
}

/** True when a spawn failed because the target needs administrator rights. */
export function isElevationRequired(error: unknown): boolean {
  const err = error as NodeJS.ErrnoException;
  return (
    process.platform === "win32" &&
    (err?.code === "EACCES" || err?.code === "EPERM")
  );
}
