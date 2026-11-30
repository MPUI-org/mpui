#!/usr/bin/env node
/**
 * Build standalone MPUI executables (Node Single Executable Application).
 *
 * For every target platform/arch this script:
 *   1. bundles the CLI + core engine + dependencies into one CommonJS file
 *   2. embeds the built web interface as SEA assets (for `mpui ui`)
 *   3. produces the SEA blob
 *   4. downloads the official Node.js binary for the target
 *   5. injects the blob with postject -> `build/sea/out/mpui-<platform>-<arch>[.exe]`
 *   6. writes `checksums.txt` (used by `mpui self-update`)
 *
 * Usage:
 *   node scripts/build-sea.mjs                 # all targets
 *   node scripts/build-sea.mjs host             # only the current platform/arch
 *   node scripts/build-sea.mjs win-x64 linux-x64
 *
 * Note: macOS executables must be signed on macOS (`codesign`); builds made
 * elsewhere are produced unsigned and should be re-signed in CI.
 */
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const WORK = path.join(ROOT, "build", "sea");
const OUT = path.join(WORK, "out");
const require_ = createRequire(import.meta.url);

const NODE_VERSION = process.version.slice(1); // e.g. "24.22.1"
// Sentinel fuse documented by the Node.js single-executable project.
const FUSE = "NODE_SEA_FUSE_fce680ab2cc467b6e072b8b5df1996b2";

/** target id -> node dist name + output file name */
const TARGETS = {
  "win-x64": { dist: "win-x64", ext: ".exe", asset: "mpui-win-x64.exe" },
  "win-arm64": { dist: "win-arm64", ext: ".exe", asset: "mpui-win-arm64.exe" },
  "linux-x64": { dist: "linux-x64", ext: "", asset: "mpui-linux-x64" },
  "linux-arm64": { dist: "linux-arm64", ext: "", asset: "mpui-linux-arm64" },
  "macos-x64": { dist: "darwin-x64", ext: "", asset: "mpui-macos-x64" },
  "macos-arm64": { dist: "darwin-arm64", ext: "", asset: "mpui-macos-arm64" },
};

const hostTarget =
  process.platform === "win32"
    ? `win-${process.arch}`
    : process.platform === "darwin"
      ? `macos-${process.arch}`
      : `linux-${process.arch}`;

function run(cmd, args, opts = {}) {
  const res = spawnSync(cmd, args, { stdio: "inherit", shell: false, ...opts });
  if (res.status !== 0) {
    throw new Error(`Command failed: ${cmd} ${args.join(" ")}`);
  }
}

function log(msg) {
  console.log(msg);
}

// ---- 1. prerequisites -----------------------------------------------------

const cliDist = path.join(ROOT, "apps", "cli", "dist", "index.js");
const coreDist = path.join(ROOT, "packages", "core", "dist", "index.js");
const webDist = [
  process.env.MPUI_WEB_DIST,
  path.join(ROOT, "web-dist"),
  path.join(ROOT, "apps", "web", "dist"),
]
  .filter(Boolean)
  .find((dir) => fs.existsSync(path.join(dir, "index.html")));

for (const required of [cliDist, coreDist]) {
  if (!fs.existsSync(required)) {
    console.error(`Missing ${path.relative(ROOT, required)} — run "npm run build" first.`);
    process.exit(1);
  }
}
if (!webDist) {
  console.error('Missing web build — run "npm run fetch:web" first (or set MPUI_WEB_DIST).');
  process.exit(1);
}

let requested = process.argv.slice(2).filter((a) => !a.startsWith("-"));
if (requested.length === 0) requested = Object.keys(TARGETS);
if (requested.includes("host")) requested = [hostTarget];

for (const id of requested) {
  if (!TARGETS[id]) {
    console.error(`Unknown target "${id}". Known: ${Object.keys(TARGETS).join(", ")}, host`);
    process.exit(1);
  }
}

fs.rmSync(WORK, { recursive: true, force: true });
fs.mkdirSync(OUT, { recursive: true });

// ---- 2. bundle the app into one CommonJS file ------------------------------

log("• bundling CLI + engine (esbuild)");
const esbuild = require_.resolve("esbuild/bin/esbuild");
run(process.execPath, [
  esbuild,
  path.join(ROOT, "apps", "cli", "dist", "index.js"),
  "--bundle",
  "--platform=node",
  "--target=node20",
  "--format=cjs",
  "--outfile=" + path.join(WORK, "app.cjs"),
]);

// ---- 3. embed the web build as assets --------------------------------------

log("• embedding web interface");
const assets = {};
const webFiles = [];
(function walk(dir, rel = "") {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const relPath = rel ? `${rel}/${entry.name}` : entry.name;
    const abs = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walk(abs, relPath);
    } else {
      assets[`web/${relPath}`] = abs;
      webFiles.push(relPath);
    }
  }
})(webDist);

const webAssetsJson = path.join(WORK, "web-assets.json");
fs.writeFileSync(webAssetsJson, JSON.stringify({ files: webFiles }, null, 2));
assets["web-assets.json"] = webAssetsJson;

// ---- 4. SEA blob + per-target executables ----------------------------------

function buildSeaBlob(useCodeCache) {
  const seaConfig = path.join(WORK, "sea-config.json");
  fs.writeFileSync(
    seaConfig,
    JSON.stringify(
      {
        main: path.join(WORK, "app.cjs"),
        output: path.join(WORK, "sea-prep.blob"),
        disableExperimentalSEAWarning: true,
        useSnapshot: false,
        // V8 code cache is platform-specific — only safe for the host target.
        useCodeCache,
        assets,
      },
      null,
      2,
    ),
  );
  run(process.execPath, ["--experimental-sea-config", seaConfig]);
}

function resolvePostject() {
  const pkgPath = require_.resolve("postject/package.json");
  const pkg = JSON.parse(fs.readFileSync(pkgPath, "utf8"));
  const bin = typeof pkg.bin === "string" ? pkg.bin : pkg.bin?.postject;
  return path.join(path.dirname(pkgPath), bin);
}

function downloadNodeBinary(target, destZip) {
  const ext = target.dist.startsWith("win") ? "zip" : "tar.gz";
  const url = `https://nodejs.org/dist/v${NODE_VERSION}/node-v${NODE_VERSION}-${target.dist}.${ext}`;
  log(`  · downloading ${url}`);
  const res = spawnSync(
    "curl",
    ["-fsSL", "-o", destZip, url],
    { stdio: ["ignore", "ignore", "pipe"], shell: false },
  );
  if (res.status !== 0) {
    throw new Error(`Download failed for ${url}`);
  }
}

function extractNodeBinary(target, zipPath, workDir) {
  fs.mkdirSync(workDir, { recursive: true });
  // bsdtar (ships with Windows 10+, macOS, Linux) handles zip and tar.gz.
  run("tar", ["-xf", zipPath, "-C", workDir]);
  const root = fs.readdirSync(workDir)[0];
  const binRel = target.dist.startsWith("win")
    ? path.join(root, "node.exe")
    : path.join(root, "bin", "node");
  return path.join(workDir, binRel);
}

function signMacos(file) {
  const res = spawnSync("codesign", ["--version"], { stdio: "ignore", shell: false });
  if (res.status !== 0) {
    log("  ! codesign not available — leaving unsigned (sign on macOS before release)");
    return;
  }
  run("codesign", ["--remove-signature", file]);
  run("codesign", ["--sign", "-", file]);
}

const postjectBin = resolvePostject();
const checksums = [];

for (const id of requested) {
  const target = TARGETS[id];
  log(`• target ${id}`);

  log("  · creating SEA blob");
  buildSeaBlob(id === hostTarget);

  const zipPath = path.join(WORK, `node-${id}.${target.dist.startsWith("win") ? "zip" : "tar.gz"}`);
  const extractDir = path.join(WORK, `node-${id}`);

  let nodeBin;
  if (id === hostTarget) {
    // The local Node binary matches the host — no download required.
    nodeBin = process.execPath;
  } else {
    downloadNodeBinary(target, zipPath);
    nodeBin = extractNodeBinary(target, zipPath, extractDir);
  }

  const outFile = path.join(OUT, target.asset);
  fs.copyFileSync(nodeBin, outFile);

  const postjectArgs = [
    postjectBin,
    outFile,
    "NODE_SEA_BLOB",
    path.join(WORK, "sea-prep.blob"),
    "--sentinel-fuse",
    FUSE,
  ];
  if (id.startsWith("macos")) {
    postjectArgs.push("--macho-segment-name", "NODE_SEA");
  }
  run(process.execPath, postjectArgs);
  if (!target.dist.startsWith("win")) {
    fs.chmodSync(outFile, 0o755);
  }

  if (id.startsWith("macos")) signMacos(outFile);

  const hash = createHash("sha256").update(fs.readFileSync(outFile)).digest("hex");
  checksums.push(`${hash}  ${target.asset}`);
  log(`  ✓ ${target.asset} (${(fs.statSync(outFile).size / 1024 / 1024).toFixed(1)} MB)`);
}

fs.writeFileSync(path.join(OUT, "checksums.txt"), checksums.join("\n") + "\n");
log(`\n✓ done — executables in ${OUT}`);
log(`  checksums.txt written (${checksums.length} files) for "mpui self-update"`);
