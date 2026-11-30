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

export function mpuiHome(): string {
  return process.env.MPUI_HOME ?? path.join(os.homedir(), ".mpui");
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
