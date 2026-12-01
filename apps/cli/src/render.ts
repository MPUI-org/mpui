import pc from "picocolors";
import type { MpuiEventHandler } from "@mpui/core";

/** Terminal rendering helpers. */

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const units = ["KB", "MB", "GB", "TB"];
  let value = bytes / 1024;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${value.toFixed(1)} ${units[unit]}`;
}

let lastLineLength = 0;

export function progressLine(text: string): void {
  if (!process.stdout.isTTY) return;
  const padded = text.padEnd(lastLineLength, " ");
  process.stdout.write(`\r${padded}`);
  lastLineLength = text.length;
}

export function clearProgressLine(): void {
  if (!process.stdout.isTTY) return;
  process.stdout.write(`\r${" ".repeat(lastLineLength)}\r`);
  lastLineLength = 0;
}

export function log(message: string): void {
  console.log(message);
}

/** Simple fixed-width table. */
export function printTable(
  rows: string[][],
  headers: string[],
): void {
  const widths = headers.map((header, col) =>
    Math.max(header.length, ...rows.map((row) => (row[col] ?? "").length)),
  );
  const formatRow = (cells: string[], dim = false) =>
    cells
      .map((cell, col) => (cell ?? "").padEnd(widths[col] ?? 0))
      .join("  ")
      .trimEnd();
  log(pc.bold(formatRow(headers)));
  for (const row of rows) log(pc.dim(formatRow(row)));
}

/** Maps core engine events to colored terminal output. */
export function createEventRenderer(): MpuiEventHandler {
  return (event) => {
    switch (event.type) {
      case "resolve":
        log(pc.dim(`→ ${event.app}: resolving manifest`));
        break;
      case "cache-hit":
        log(pc.green(`✓ ${event.app}: using cached installer`));
        break;
      case "download-start":
        log(pc.blue(`↓ ${event.app}: downloading installer`));
        break;
      case "download-progress":
        progressLine(
          `  ${formatBytes(event.receivedBytes)}${
            event.totalBytes ? ` / ${formatBytes(event.totalBytes)}` : ""
          }`,
        );
        break;
      case "download-done":
        clearProgressLine();
        log(pc.green(`✓ ${event.app}: downloaded (sha256 ${event.sha256.slice(0, 12)}…)`));
        break;
      case "verify-failed":
        clearProgressLine();
        log(pc.red(`✗ ${event.app}: checksum mismatch (expected ${event.expected}, got ${event.actual})`));
        break;
      case "install-start":
        log(pc.blue(`⚙ ${event.app}: installing (${event.method})`));
        break;
      case "elevation-required":
        log(
          pc.yellow(
            `🔐 ${event.app}: waiting for administrator approval (UAC prompt)…`,
          ),
        );
        break;
      case "install-done":
        log(pc.green(`✓ ${event.app}: installer finished (exit ${event.exitCode})`));
        break;
      case "step-start":
        log(pc.dim(`  ▷ [${event.index + 1}] ${event.detail}`));
        break;
      case "step-done":
        clearProgressLine();
        break;
      case "step-failed":
        clearProgressLine();
        log(pc.red(`  ✗ [${event.index + 1}] ${event.kind}: ${event.message}`));
        break;
      case "warn":
        log(pc.yellow(`! ${event.message}`));
        break;
      case "error":
        clearProgressLine();
        log(pc.red(`✗ ${event.app ? `${event.app}: ` : ""}${event.message}`));
        break;
    }
  };
}
