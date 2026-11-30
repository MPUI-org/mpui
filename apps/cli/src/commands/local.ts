import fs from "node:fs/promises";
import path from "node:path";
import { parse as parseYaml } from "yaml";
import pc from "picocolors";
import type { Command } from "commander";
import {
  placeholderVars,
  runLocalManifest,
  validateLocalManifestText,
  type LocalManifest,
} from "@mpui/core";
import { createEventRenderer, log } from "../render.js";

/**
 * Offline ("local") manifests: install from files that already live next to
 * the manifest — USB drives, air-gapped machines, pre-staged folders.
 */

async function resolveManifestPath(input: string): Promise<string> {
  const resolved = path.resolve(input);
  const stat = await fs.stat(resolved).catch(() => undefined);
  if (stat?.isDirectory()) {
    const candidate = path.join(resolved, "mpui-local.yaml");
    if (await fs.access(candidate).then(() => true, () => false)) {
      return candidate;
    }
    throw new Error(
      `No mpui-local.yaml found in ${resolved} (pass a manifest file explicitly)`,
    );
  }
  if (!stat) throw new Error(`Manifest not found: ${resolved}`);
  return resolved;
}

async function loadManifest(file: string): Promise<LocalManifest> {
  const text = await fs.readFile(file, "utf8");
  return validateLocalManifestText(text, path.basename(file), parseYaml);
}

export function registerLocalCommands(program: Command): void {
  const local = program
    .command("local")
    .description(
      "Install from local/offline manifests (USB drives, air-gapped machines)",
    );

  local
    .command("install")
    .description("Execute one or more offline manifests step by step")
    .argument(
      "<manifests...>",
      "manifest YAML files, or folders containing mpui-local.yaml",
    )
    .option("--dry-run", "show the planned steps without executing")
    .option("--continue-on-error", "keep going when a step fails")
    .action(
      async (
        inputs: string[],
        options: { dryRun?: boolean; continueOnError?: boolean },
      ) => {
        let allOk = true;
        for (const input of inputs) {
          const file = await resolveManifestPath(input);
          const manifest = await loadManifest(file);
          const manifestDir = path.dirname(file);

          log(pc.bold(`▶ ${manifest.name} ${manifest.version}`) + pc.dim(` (${file})`));
          if (manifest.description) log(pc.dim(`  ${manifest.description}`));

          const result = await runLocalManifest(manifest, {
            manifestDir,
            dryRun: options.dryRun,
            continueOnError: options.continueOnError,
            onEvent: createEventRenderer(),
          });

          log("");
          for (const step of result.steps) {
            const label =
              step.status === "ok"
                ? pc.green(`✓ [${step.index + 1}] ${step.detail}`)
                : step.status === "planned"
                  ? pc.cyan(`○ [${step.index + 1}] ${step.detail}`)
                  : step.status === "failed"
                    ? pc.red(`✗ [${step.index + 1}] ${step.detail}: ${step.message ?? "failed"}`)
                    : pc.dim(`- [${step.index + 1}] ${step.detail} (skipped)`);
            log(label);
          }
          if (!result.ok) allOk = false;
          log("");
        }
        if (!allOk) process.exitCode = 1;
      },
    );

  local
    .command("show")
    .description("Print the expanded execution plan (no changes)")
    .argument("<manifests...>", "manifest YAML files or folders")
    .action(async (inputs: string[]) => {
      for (const input of inputs) {
        const file = await resolveManifestPath(input);
        const manifest = await loadManifest(file);
        log(pc.bold(`${manifest.name} ${manifest.version}`) + pc.dim(` (${file})`));
        const result = await runLocalManifest(manifest, {
          manifestDir: path.dirname(file),
          dryRun: true,
        });
        for (const step of result.steps) {
          log(`  ${pc.cyan(`${step.index + 1}.`)} [${step.kind}] ${step.detail}`);
        }
        log("");
      }
    });

  local
    .command("validate")
    .description("Validate manifest files against the schema")
    .argument("<manifests...>", "manifest YAML files or folders")
    .action(async (inputs: string[]) => {
      let allOk = true;
      for (const input of inputs) {
        const file = await resolveManifestPath(input);
        try {
          const manifest = await loadManifest(file);
          log(pc.green(`✓ ${file}`) + pc.dim(` — ${manifest.steps.length} step(s)`));
        } catch (error) {
          allOk = false;
          log(pc.red(`✗ ${file}`));
          log(`  ${(error as Error).message}`);
        }
      }
      if (!allOk) process.exitCode = 1;
    });

  local
    .command("vars")
    .description("List the placeholders available on this machine")
    .action(() => {
      const vars = placeholderVars(process.cwd());
      for (const [name, value] of Object.entries(vars)) {
        log(`  {{${name}}}`.padEnd(22) + pc.dim(value));
      }
    });
}
