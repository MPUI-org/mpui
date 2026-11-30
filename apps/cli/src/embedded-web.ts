import fs from "node:fs/promises";
import path from "node:path";
import { getAsset, isSea } from "node:sea";

/**
 * Single-executable builds (Node SEA) embed the built web interface so
 * `mpui ui` works from a bare executable with no files next to it.
 */

export function hasEmbeddedWeb(): boolean {
  if (!isSea()) return false;
  try {
    getAsset("web-assets.json");
    return true;
  } catch {
    return false;
  }
}

/** Extract the embedded web build into `destRoot` and return its path. */
export async function extractEmbeddedWeb(destRoot: string): Promise<string> {
  const manifestRaw = getAsset("web-assets.json", "utf8") as unknown as string;
  const { files } = JSON.parse(manifestRaw) as { files: string[] };

  for (const rel of files) {
    const data = getAsset(`web/${rel}`) as unknown as ArrayBuffer;
    const dest = path.join(destRoot, rel);
    await fs.mkdir(path.dirname(dest), { recursive: true });
    await fs.writeFile(dest, Buffer.from(data));
  }
  return destRoot;
}
