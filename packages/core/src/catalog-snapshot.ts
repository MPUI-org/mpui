import fs from "node:fs/promises";
import path from "node:path";
import { stringify as stringifyYaml } from "yaml";
import type { CatalogSource } from "./catalog-client.js";

/**
 * Offline catalog snapshots: copy the whole catalog (index + manifests) to a
 * local directory so MPUI can resolve apps with no connectivity. Combine with
 * `mpui download` (cached installers) for fully offline installs.
 */

export interface SnapshotResult {
  apps: number;
  dir: string;
}

export async function writeCatalogSnapshot(
  source: CatalogSource,
  destDir: string,
  onProgress?: (id: string, done: number, total: number) => void,
): Promise<SnapshotResult> {
  const index = await source.getIndex({ refresh: true });
  await fs.mkdir(path.join(destDir, "apps"), { recursive: true });

  let done = 0;
  for (const entry of index.apps) {
    const manifest = await source.getManifest(entry.id);
    await fs.writeFile(
      path.join(destDir, "apps", `${entry.id}.yaml`),
      stringifyYaml(manifest),
      "utf8",
    );
    done += 1;
    onProgress?.(entry.id, done, index.apps.length);
  }

  const outIndex = {
    ...index,
    generatedAt: new Date().toISOString(),
    apps: index.apps.map((entry) => ({
      ...entry,
      manifest: `apps/${entry.id}.yaml`,
    })),
  };
  await fs.writeFile(
    path.join(destDir, "index.json"),
    JSON.stringify(outIndex, null, 2),
    "utf8",
  );
  await fs.writeFile(
    path.join(destDir, "snapshot.json"),
    JSON.stringify(
      { createdAt: outIndex.generatedAt, apps: index.apps.length },
      null,
      2,
    ),
    "utf8",
  );

  return { apps: index.apps.length, dir: destDir };
}
