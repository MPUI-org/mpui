import pc from "picocolors";
import type { Command } from "commander";
import {
  bundleSchema,
  describePlan,
  detectTarget,
  ensureArtifact,
  installApps,
  resolveBundle,
  selectArtifact,
  type Bundle,
} from "@mpui/core";
import { createCache, createCatalog } from "../catalog-source.js";
import { createEventRenderer, log } from "../render.js";

function buildBundle(
  ids: string[],
  version: string | undefined,
  name: string,
): Bundle {
  if (version && ids.length > 1) {
    throw new Error("--version can only pin a single app");
  }
  return bundleSchema.parse({
    name,
    apps: ids.map((id) => (version ? { id, version } : { id })),
  });
}

export function registerInstallCommands(program: Command): void {
  program
    .command("install")
    .description("Install apps from the catalog (installers are cached)")
    .argument("<apps...>", "app ids from the catalog")
    .option("--version <version>", "pin a specific version (single app only)")
    .option("--dry-run", "show the install plan without installing")
    .option("--no-cache", "do not reuse cached installers")
    .option("--no-store", "do not store downloaded installers in the cache")
    .action(
      async (
        ids: string[],
        options: {
          version?: string;
          dryRun?: boolean;
          cache: boolean;
          store: boolean;
        },
      ) => {
        const bundle = buildBundle(ids, options.version, "cli selection");
        const catalog = createCatalog();
        const target = detectTarget();

        if (options.dryRun) {
          const plan = await resolveBundle(bundle, catalog, target);
          for (const line of describePlan(plan)) log(line);
          return;
        }

        const result = await installApps(bundle, {
          catalog,
          target,
          cache: createCache(),
          useCache: options.cache,
          storeInCache: options.store,
          onEvent: createEventRenderer(),
        });

        log("");
        for (const item of result.items) {
          const label =
            item.status === "installed"
              ? pc.green(`✓ ${item.name} (${item.method}${item.fromCache ? ", cached" : ""})`)
              : item.status === "skipped"
                ? pc.yellow(`- ${item.name}: ${item.message ?? "skipped"}`)
                : pc.red(`✗ ${item.name}: ${item.message ?? "failed"}`);
          log(label);
        }
        if (result.items.some((item) => item.status === "failed")) {
          process.exitCode = 1;
        }
      },
    );

  program
    .command("update")
    .description("Install the latest catalog version of apps (default: every app in the cache)")
    .argument("[apps...]", "app ids (omit to update everything in the cache)")
    .option("--dry-run", "show what would be updated")
    .action(async (ids: string[], options: { dryRun?: boolean }) => {
      const catalog = createCatalog();
      const cache = createCache();
      const target = detectTarget();

      let targets = ids;
      if (targets.length === 0) {
        targets = [...new Set((await cache.list()).map((entry) => entry.id))];
      }
      if (targets.length === 0) {
        log(pc.dim("Nothing to update (cache is empty)."));
        return;
      }

      const outdated: { id: string; from?: string; to: string }[] = [];
      for (const id of targets) {
        const manifest = await catalog.getManifest(id);
        const artifact = selectArtifact(manifest, target.platform, target.arch);
        if (!artifact) continue;
        const cached = await cache.find({ id });
        const versions = new Set(cached.map((entry) => entry.version));
        if (!versions.has(artifact.version)) {
          outdated.push({
            id,
            from: cached.at(-1)?.version,
            to: artifact.version,
          });
        }
      }

      if (outdated.length === 0) {
        log(pc.green("Everything is up to date."));
        return;
      }

      for (const item of outdated) {
        log(
          `${item.id}: ${item.from ?? pc.dim("(not cached)")} → ${pc.bold(item.to)}`,
        );
      }
      if (options.dryRun) return;

      const bundle = bundleSchema.parse({
        name: "mpui update",
        apps: outdated.map((item) => ({ id: item.id })),
      });
      const result = await installApps(bundle, {
        catalog,
        target,
        cache,
        onEvent: createEventRenderer(),
      });
      if (result.items.some((item) => item.status === "failed")) {
        process.exitCode = 1;
      }
    });

  program
    .command("download")
    .description("Pre-cache installers without installing (offline preparation)")
    .argument("<apps...>", "app ids from the catalog")
    .action(async (ids: string[]) => {
      const bundle = buildBundle(ids, undefined, "cli download");
      const catalog = createCatalog();
      const cache = createCache();
      await cache.init();

      const plan = await resolveBundle(bundle, catalog, detectTarget());
      for (const skip of plan.skipped) {
        log(pc.yellow(`- ${skip.id}: ${skip.reason}`));
      }
      for (const item of plan.items) {
        if (!item.needsDownload) {
          log(pc.dim(`- ${item.manifest.id}: uses ${item.artifact.format} (${item.artifact.packageId}), nothing to cache`));
          continue;
        }
        const ensured = await ensureArtifact(item, {
          catalog,
          cache,
          onEvent: createEventRenderer(),
          refresh: true,
        });
        const note =
          ensured.status === "updated"
            ? "cache updated"
            : ensured.status === "current"
              ? "cache up to date"
              : ensured.status === "cached"
                ? "cached"
                : "downloaded";
        log(
          pc.green(
            `✓ ${item.manifest.id}: ${note} → ${ensured.path}`,
          ),
        );
      }
    });
}
