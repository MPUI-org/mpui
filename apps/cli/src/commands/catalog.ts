import pc from "picocolors";
import type { Command } from "commander";
import {
  detectTarget,
  selectArtifact,
  writeCatalogSnapshot,
  type AppManifest,
  type ArchId,
  type PlatformId,
} from "@mpui/core";
import { createCatalog, createRemoteCatalog, snapshotDir } from "../catalog-source.js";
import { log, printTable } from "../render.js";

function manifestRows(manifest: AppManifest): string[][] {
  const target = detectTarget();
  const rows: string[][] = [];
  for (const [platform, byArch] of Object.entries(manifest.platforms)) {
    for (const [arch, artifact] of Object.entries(byArch ?? {})) {
      const isTarget =
        platform === target.platform &&
        (arch === target.arch || arch === "universal");
      rows.push([
        isTarget ? "*" : " ",
        platform,
        arch,
        artifact?.version ?? "?",
        artifact?.format ?? "?",
        artifact?.packageId ?? artifact?.url ?? "",
      ]);
    }
  }
  return rows;
}

export function registerCatalogCommands(program: Command): void {
  program
    .command("search")
    .description("Search the app catalog")
    .argument("<query>", "search text")
    .action(async (query: string) => {
      const apps = await createCatalog().list(query);
      if (apps.length === 0) {
        log(pc.yellow(`No apps match "${query}"`));
        return;
      }
      printTable(
        apps.map((app) => [
          app.id,
          app.name,
          app.platforms.join(","),
          app.description.slice(0, 64),
        ]),
        ["ID", "NAME", "PLATFORMS", "DESCRIPTION"],
      );
    });

  program
    .command("list")
    .description("List every app in the catalog")
    .option("--platform <platform>", "filter by platform (windows|macos|linux)")
    .action(async (options: { platform?: string }) => {
      let apps = await createCatalog().list();
      if (options.platform) {
        apps = apps.filter((app) => app.platforms.includes(options.platform as PlatformId));
      }
      printTable(
        apps.map((app) => [
          app.id,
          app.name,
          app.platforms.join(","),
          app.description.slice(0, 64),
        ]),
        ["ID", "NAME", "PLATFORMS", "DESCRIPTION"],
      );
    });

  program
    .command("info")
    .description("Show details for one catalog app")
    .argument("<app>", "app id")
    .action(async (id: string) => {
      const manifest = await createCatalog().getManifest(id);
      log(pc.bold(manifest.name) + pc.dim(` (${manifest.id})`));
      if (manifest.vendor) log(`Vendor:     ${manifest.vendor}`);
      if (manifest.description) log(`Description:${" "}${manifest.description}`);
      if (manifest.homepage) log(`Homepage:   ${manifest.homepage}`);
      if (manifest.license) log(`License:    ${manifest.license}`);
      if (manifest.categories.length > 0) {
        log(`Categories: ${manifest.categories.join(", ")}`);
      }
      log("");
      printTable(manifestRows(manifest), [
        "",
        "PLATFORM",
        "ARCH",
        "VERSION",
        "FORMAT",
        "SOURCE",
      ]);

      const target = detectTarget();
      const artifact = selectArtifact(
        manifest,
        target.platform,
        target.arch as ArchId,
      );
      if (artifact) {
        log("");
        log(pc.green(`→ ${target.platform}/${target.arch} build: ${artifact.version}`));
      } else {
        log("");
        log(pc.yellow(`No build available for ${target.platform}/${target.arch}`));
      }
    });

  const catalog = program
    .command("catalog")
    .description("Manage the app catalog");

  catalog
    .command("snapshot")
    .description("Save the catalog locally for offline use")
    .option("--dir <dir>", "target directory (default: <mpui home>/catalog-snapshot)")
    .action(async (options: { dir?: string }) => {
      const dest = options.dir ?? snapshotDir();
      log(`Saving catalog snapshot to ${dest}…`);
      const result = await writeCatalogSnapshot(
        createRemoteCatalog(),
        dest,
        (id, done, total) => log(pc.dim(`  [${done}/${total}] ${id}`)),
      );
      log(pc.green(`✓ snapshot with ${result.apps} apps saved to ${result.dir}`));
      log(pc.dim("Combine with \"mpui download <apps…>\" for fully offline installs."));
    });
}
