import os from "node:os";
import path from "node:path";
import fs from "node:fs";
import { DEFAULT_CATALOG_URL } from "./catalog-client.js";

/** MPUI configuration: defaults < config file < environment variables. */

export interface MpuiConfig {
  /** Base URL of the manifest catalog (raw.githubusercontent.com). */
  catalogUrl: string;
  /**
   * Optional local catalog directory. When set, manifests are read from disk
   * instead of GitHub (useful while developing the catalog).
   */
  catalogDir?: string;
  /** Directory holding cached installers. */
  cacheDir: string;
  /** Soft cap for the installer cache in bytes (0 = unlimited). */
  maxCacheBytes: number;
}

/**
 * MPUI home directory resolution:
 * 1. `MPUI_HOME` environment variable
 * 2. portable mode: a `mpui-portable.txt` marker next to the executable or in
 *    the working directory -> `<that folder>/data` (USB-stick friendly)
 * 3. `~/.mpui`
 */
export function mpuiHome(): string {
  if (process.env.MPUI_HOME) return process.env.MPUI_HOME;

  const portableMarker = "mpui-portable.txt";
  const candidates = [path.dirname(process.execPath), process.cwd()];
  for (const dir of candidates) {
    if (fs.existsSync(path.join(dir, portableMarker))) {
      return path.join(dir, "data");
    }
  }
  return path.join(os.homedir(), ".mpui");
}

/** True when MPUI runs in portable mode (see `mpuiHome`). */
export function isPortable(): boolean {
  return (
    Boolean(process.env.MPUI_HOME) === false &&
    [path.dirname(process.execPath), process.cwd()].some((dir) =>
      fs.existsSync(path.join(dir, "mpui-portable.txt")),
    )
  );
}

function readConfigFile(): Partial<MpuiConfig> {
  const file = path.join(mpuiHome(), "config.json");
  try {
    return JSON.parse(fs.readFileSync(file, "utf8")) as Partial<MpuiConfig>;
  } catch {
    return {};
  }
}

export function getConfig(): MpuiConfig {
  const file = readConfigFile();
  const env = process.env;

  const cacheDir =
    env.MPUI_CACHE_DIR ??
    file.cacheDir ??
    path.join(mpuiHome(), "cache");

  const maxCacheMb = Number(env.MPUI_MAX_CACHE_MB ?? 0);

  return {
    catalogUrl:
      env.MPUI_CATALOG_URL ?? file.catalogUrl ?? DEFAULT_CATALOG_URL,
    catalogDir: env.MPUI_CATALOG_DIR ?? file.catalogDir,
    cacheDir,
    maxCacheBytes:
      Number.isFinite(maxCacheMb) && maxCacheMb > 0
        ? maxCacheMb * 1024 * 1024
        : file.maxCacheBytes ?? 0,
  };
}
