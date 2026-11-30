import fs from "node:fs/promises";
import pc from "picocolors";
import type { Command } from "commander";
import {
  CatalogClient,
  bundleSchema,
  detectTarget,
  installApps,
  resolveBundle,
  describePlan,
  type Bundle,
} from "@mpui/core";
import { createCache, createCatalog } from "../catalog-source.js";
import { createEventRenderer, log } from "../render.js";

/** Ninite-style bundles: a JSON file listing apps to install in one go. */

export function registerBundleCommands(program: Command): void {
  const bundle = program
    .command("bundle")
    .description("Create and install Ninite-style app bundles");

  bundle
    .command("create")
    .description("Write a .mpuibundle file for a list of apps")
    .argument("<file>", "output file (e.g. my-apps.mpuibundle)")
    .argument("<apps...>", "app ids from the catalog")
    .option("--name <name>", "human-readable bundle name", "MPUI bundle")
    .action(async (file: string, ids: string[], options: { name: string }) => {
      const data: Bundle = bundleSchema.parse({
        name: options.name,
        createdAt: new Date().toISOString(),
        apps: ids.map((id) => ({ id })),
      });
      await fs.writeFile(file, JSON.stringify(data, null, 2));
      log(pc.green(`✓ wrote ${file} (${ids.length} apps)`));
    });

  bundle
    .command("show")
    .description("Show the contents of a bundle file")
    .argument("<file>")
    .action(async (file: string) => {
      const data = CatalogClient.parseBundle(await fs.readFile(file, "utf8"));
      log(pc.bold(data.name) + pc.dim(` — ${data.apps.length} apps`));
      for (const app of data.apps) {
        log(`  - ${app.id}${app.version ? pc.dim(` (${app.version})`) : ""}`);
      }
    });

  bundle
    .command("install")
    .description("Install every app in a bundle file")
    .argument("<file>")
    .option("--dry-run", "show the install plan without installing")
    .action(async (file: string, options: { dryRun?: boolean }) => {
      const data = CatalogClient.parseBundle(await fs.readFile(file, "utf8"));
      const catalog = createCatalog();
      const target = detectTarget();

      if (options.dryRun) {
        const plan = await resolveBundle(data, catalog, target);
        for (const line of describePlan(plan)) log(line);
        return;
      }

      const result = await installApps(data, {
        catalog,
        target,
        cache: createCache(),
        onEvent: createEventRenderer(),
      });
      if (result.items.some((item) => item.status === "failed")) {
        process.exitCode = 1;
      }
    });
}
