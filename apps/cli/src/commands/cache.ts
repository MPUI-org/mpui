import pc from "picocolors";
import type { Command } from "commander";
import { checkForUpdate, getConfig, isPortable, mpuiHome, doctorReport } from "@mpui/core";
import { createCache, createCatalog } from "../catalog-source.js";
import { formatBytes, log, printTable } from "../render.js";
import { VERSION } from "../version.js";

export function registerCacheCommands(program: Command): void {
  const cache = program
    .command("cache")
    .description("Manage the installer cache");

  cache
    .command("list")
    .description("List cached installers")
    .action(async () => {
      const entries = await createCache().list();
      if (entries.length === 0) {
        log(pc.dim("Cache is empty."));
        return;
      }
      printTable(
        entries.map((entry) => [
          entry.id,
          entry.version,
          `${entry.platform}-${entry.arch}`,
          formatBytes(entry.sizeBytes),
          entry.verified ? "verified" : "unverified",
          entry.lastUsedAt.slice(0, 10),
        ]),
        ["ID", "VERSION", "TARGET", "SIZE", "CHECKSUM", "LAST USED"],
      );
      log("");
      log(`Total: ${formatBytes(await createCache().totalBytes())}`);
    });

  cache
    .command("verify")
    .description("Verify checksums of cached installers")
    .action(async () => {
      const { ok, corrupt } = await createCache().verify();
      log(pc.green(`✓ ${ok.length} entries verified`));
      for (const entry of corrupt) {
        log(pc.red(`✗ corrupt or missing: ${entry.id} ${entry.version} (${entry.fileName})`));
      }
      if (corrupt.length > 0) {
        log(pc.dim('Run "mpui cache prune" or "mpui cache clean" to drop bad entries.'));
        process.exitCode = 1;
      }
    });

  cache
    .command("prune")
    .description("Remove old cached installers (LRU first)")
    .option("--max-age <days>", "drop entries not used for N days")
    .option("--max-size <mb>", "shrink the cache to at most N MB")
    .action(async (options: { maxAge?: string; maxSize?: string }) => {
      const cache = createCache();
      const removed = await cache.prune({
        maxAgeDays: options.maxAge ? Number(options.maxAge) : undefined,
        maxBytes: options.maxSize ? Number(options.maxSize) * 1024 * 1024 : undefined,
      });
      for (const entry of removed) {
        log(pc.dim(`- ${entry.id} ${entry.version} (${formatBytes(entry.sizeBytes)})`));
      }
      log(`Removed ${removed.length} entries. Total now: ${formatBytes(await cache.totalBytes())}`);
    });

  cache
    .command("clean")
    .description("Delete every cached installer")
    .option("-y, --yes", "confirm deletion")
    .action(async (options: { yes?: boolean }) => {
      if (!options.yes) {
        log(pc.yellow("This deletes all cached installers. Re-run with --yes to confirm."));
        process.exitCode = 1;
        return;
      }
      await createCache().clear();
      log(pc.green("Cache cleared."));
    });
}

export function registerDoctorCommand(program: Command): void {
  program
    .command("doctor")
    .description("Show environment info, configuration and tool availability")
    .action(async () => {
      const report = await doctorReport();
      const config = getConfig();
      const cache = createCache();

      log(pc.bold("Environment"));
      log(`  Node:     ${report.node}`);
      log(`  Platform: ${report.platform} / ${report.arch}`);
      log("");

      log(pc.bold("Configuration"));
      log(`  MPUI home:  ${mpuiHome()}${isPortable() ? pc.green(" (portable)") : ""}`);
      log(`  Catalog:    ${config.catalogDir ?? config.catalogUrl}`);
      log(`  Cache dir:  ${config.cacheDir}`);
      log(
        `  Cache size: ${formatBytes(await cache.totalBytes())}${
          config.maxCacheBytes ? ` (cap ${formatBytes(config.maxCacheBytes)})` : ""
        }`,
      );
      log("");

      log(pc.bold("System tools"));
      for (const [command, exists] of Object.entries(report.commands)) {
        log(`  ${exists ? pc.green("✓") : pc.red("✗")} ${command}`);
      }
      log("");

      log(pc.bold("Update"));
      const update = await checkForUpdate(VERSION);
      if (update.updateAvailable) {
        log(pc.yellow(`  ↗ v${update.latest} available — run "mpui self-update"`));
      } else if (update.error) {
        log(pc.dim(`  check failed: ${update.error}`));
      } else {
        log(pc.green(`  ✓ up to date (v${VERSION})`));
      }
      log("");

      log(pc.bold("Catalog"));
      try {
        const index = await createCatalog().getIndex();
        log(`  ✓ reachable — ${index.apps.length} apps listed`);
      } catch (error) {
        log(`  ✗ ${(error as Error).message}`);
        process.exitCode = 1;
      }
    });
}
