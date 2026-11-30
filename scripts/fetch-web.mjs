#!/usr/bin/env node
/**
 * Fetch the MPUI website build (mpui-web repo) for embedding into the
 * standalone executables (`mpui ui`) and the desktop app.
 *
 * Resolution order:
 *   1. MPUI_WEB_DIST env var (a prebuilt dist directory)
 *   2. ./web-dist (already fetched; pass --force to refresh)
 *   3. clone + build https://github.com/MPUI-org/mpui-web into ./web-dist
 *
 * Usage: node scripts/fetch-web.mjs [--force]
 */
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const OUT = path.join(ROOT, "web-dist");
const WORK = path.join(ROOT, "build", "mpui-web");
const REPO = "https://github.com/MPUI-org/mpui-web.git";
const force = process.argv.includes("--force");

function run(cmd, args, cwd) {
  const res = spawnSync(cmd, args, { cwd, stdio: "inherit", shell: false });
  if (res.status !== 0) {
    throw new Error(`Command failed: ${cmd} ${args.join(" ")}`);
  }
}

function hasBuild(dir) {
  return fs.existsSync(path.join(dir, "index.html"));
}

// 1. explicit override
const envDist = process.env.MPUI_WEB_DIST;
if (envDist && hasBuild(envDist)) {
  console.log(`✓ using MPUI_WEB_DIST: ${envDist}`);
  process.exit(0);
}

// 2. previously fetched build
if (!force && hasBuild(OUT)) {
  console.log(`✓ web build already present: ${OUT} (use --force to refresh)`);
  process.exit(0);
}

// 3. clone + build the website repository
console.log("• fetching MPUI website (MPUI-org/mpui-web)");
if (fs.existsSync(path.join(WORK, ".git"))) {
  run("git", ["pull", "--ff-only"], WORK);
} else {
  fs.mkdirSync(path.dirname(WORK), { recursive: true });
  run("git", ["clone", "--depth", "1", REPO, WORK]);
}

run("npm", ["install", "--no-audit", "--no-fund"], WORK);
run("npm", ["run", "build"], WORK);

fs.rmSync(OUT, { recursive: true, force: true });
fs.cpSync(path.join(WORK, "dist"), OUT, { recursive: true });
console.log(`✓ web build ready: ${OUT}`);
