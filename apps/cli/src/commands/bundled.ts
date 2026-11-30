import fs from "node:fs/promises";
import path from "node:path";
import pc from "picocolors";
import { createInterface } from "node:readline/promises";
import {
  EmbeddedCatalog,
  installApps,
  readBundledPayload,
  type Bundle,
  type BundledPayload,
} from "@mpui/core";
import { createCache } from "../catalog-source.js";
import { createEventRenderer, log } from "../render.js";

/**
 * "Bundled installer" mode: a generated MPUI executable that carries its app
 * selection (and the manifests) in a trailer. Double-clicking it — or running
 * it without arguments — installs that exact selection.
 */
export async function runBundledInstaller(
  payload: BundledPayload,
): Promise<void> {
  const bundle: Bundle = {
    schemaVersion: 1,
    name: payload.name,
    apps: payload.apps,
  };

  log(pc.bold(`MPUI bundled installer — ${payload.name}`));
  log(pc.dim(`  ${payload.apps.length} app(s): ${payload.apps.map((a) => a.id).join(", ")}`));
  log(pc.dim("  installers are cached locally for fast offline re-installs"));
  log("");

  const result = await installApps(bundle, {
    catalog: new EmbeddedCatalog(payload),
    cache: createCache(),
    onEvent: createEventRenderer(),
  });

  log("");
  let failed = 0;
  for (const item of result.items) {
    if (item.status === "installed") {
      log(pc.green(`✓ ${item.name} (${item.method}${item.fromCache ? ", cached" : ""})`));
    } else if (item.status === "skipped") {
      log(pc.yellow(`- ${item.name}: ${item.message ?? "skipped"}`));
    } else {
      failed += 1;
      log(pc.red(`✗ ${item.name}: ${item.message ?? "failed"}`));
    }
  }
  log("");
  log(
    failed === 0
      ? pc.green(`✓ ${payload.name}: all done`)
      : pc.red(`✗ ${payload.name}: ${failed} app(s) failed`),
  );
  process.exitCode = failed === 0 ? 0 : 1;

  // Keep the window open when double-clicked from Explorer.
  if (process.stdout.isTTY && process.env.MPUI_NO_PAUSE !== "1") {
    const rl = createInterface({ input: process.stdin, output: process.stdout });
    await rl.question(pc.dim("Press Enter to close… "));
    rl.close();
  }
}

/** Entry helper used by the CLI: returns true when bundled mode ran. */
export async function tryBundledInstallerMode(): Promise<boolean> {
  if (process.argv.length > 2) return false;
  const payload = await readBundledPayload(process.execPath);
  if (!payload) return false;
  await runBundledInstaller(payload);
  return true;
}

/** `mpui bundle embed` — generate a custom installer executable. */
export async function embedBundleIntoExecutable(options: {
  template: string;
  output: string;
  name: string;
  apps: { id: string; version?: string }[];
  manifests: Record<string, string>;
}): Promise<void> {
  const { writeBundledExecutable, makeBundledPayload } = await import(
    "@mpui/core"
  );
  const payload = makeBundledPayload({
    name: options.name,
    apps: options.apps,
    manifests: options.manifests,
  });
  await writeBundledExecutable(
    path.resolve(options.template),
    path.resolve(options.output),
    payload,
  );
  const stat = await fs.stat(path.resolve(options.output));
  log(
    pc.green(
      `✓ wrote ${options.output} (${(stat.size / 1024 / 1024).toFixed(1)} MB, ${options.apps.length} apps embedded)`,
    ),
  );
}

/** `mpui bundle inspect` — show what a generated installer contains. */
export async function inspectExecutable(file: string): Promise<void> {
  const payload = await readBundledPayload(path.resolve(file));
  if (!payload) {
    log(pc.dim("No bundled selection found in this file (plain MPUI executable)."));
    return;
  }
  log(pc.bold(`${payload.name}`) + pc.dim(` — ${payload.apps.length} app(s)`));
  if (payload.createdAt) log(pc.dim(`  created ${payload.createdAt}`));
  for (const app of payload.apps) {
    log(`  - ${app.id}${app.version ? pc.dim(` (${app.version})`) : ""}`);
  }
}
