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
 */
export async function runElevatedWindows(
  file: string,
  args: string[],
): Promise<RunResult> {
  const quote = (value: string) => value.replace(/'/g, "''");
  const argList = args.map((a) => `'${quote(a)}'`).join(",");
  return runCommand(
    "powershell",
    [
      "-NoProfile",
      "-NonInteractive",
      "-Command",
      `Start-Process -FilePath '${quote(file)}' -ArgumentList @(${argList}) -Verb RunAs -Wait`,
    ],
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
