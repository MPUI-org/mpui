import os from "node:os";
import path from "node:path";
import fs from "node:fs";
import { isSea } from "node:sea";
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

export interface HomeResolution {
  /** Directory holding config, installer cache and catalog snapshot. */
  dir: string;
  /** True when the data lives alongside the app (traveling cache). */
  portable: boolean;
}

function dirHasMarker(dir: string): boolean {
  return fs.existsSync(path.join(dir, "mpui-portable.txt"));
}

function tryCreate(dir: string): boolean {
  try {
    fs.mkdirSync(dir, { recursive: true });
    return true;
  } catch {
    return false;
  }
}

/**
 * Where MPUI keeps its data (config, installer cache, catalog snapshot):
 * 1. `MPUI_HOME` environment variable — explicit override
 * 2. a `mpui-portable.txt` marker next to the executable or in the working
 *    directory -> `<that folder>/data`
 * 3. standalone executable -> `<app folder>/data` when writable: the cache
 *    lives alongside the app, so the whole folder (e.g. on a USB drive)
 *    travels with its installers
 * 4. `~/.mpui` (typical for runs from source)
 */
export function resolveHome(): HomeResolution {
  const env = process.env.MPUI_HOME;
  if (env) return { dir: env, portable: false };

  for (const dir of [path.dirname(process.execPath), process.cwd()]) {
    if (dirHasMarker(dir)) {
      return { dir: path.join(dir, "data"), portable: true };
    }
  }

  if (isSea()) {
    const home = path.join(path.dirname(process.execPath), "data");
    if (tryCreate(home)) return { dir: home, portable: true };
  }

  return { dir: path.join(os.homedir(), ".mpui"), portable: false };
}

export function mpuiHome(): string {
  return resolveHome().dir;
}

/** True when MPUI keeps its data alongside the app (traveling cache). */
export function isPortable(): boolean {
  return resolveHome().portable;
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
    env.MPUI_CACHE_DIR ?? file.cacheDir ?? path.join(mpuiHome(), "cache");

  const maxCacheMb = Number(env.MPUI_MAX_CACHE_MB ?? 0);

  return {
    catalogUrl:
      env.MPUI_CATALOG_URL ?? file.catalogUrl ?? DEFAULT_CATALOG_URL,
    catalogDir: env.MPUI_CATALOG_DIR ?? file.catalogDir,
    cacheDir,
    maxCacheBytes:
      Number.isFinite(maxCacheMb) && maxCacheMb > 0
        ? maxCacheMb * 1024 * 1024
        : (file.maxCacheBytes ?? 0),
  };
}