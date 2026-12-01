import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import pc from "picocolors";
import type { Command } from "commander";
import { detectTarget, mpuiHome } from "@mpui/core";
import { log } from "../render.js";
import { startStaticServer } from "../static-server.js";
import { createEngineApi } from "../engine-api.js";
import { extractEmbeddedWeb, hasEmbeddedWeb } from "../embedded-web.js";

function findWebDist(): string | undefined {
  const candidates = [
    process.env.MPUI_WEB_DIST,
    // repo layout: fetched website build (npm run fetch:web)
    path.resolve(
      path.dirname(fileURLToPath(import.meta.url)),
      "../../../../web-dist",
    ),
    // legacy monorepo layout
    path.resolve(
      path.dirname(fileURLToPath(import.meta.url)),
      "../../../web/dist",
    ),
  ].filter((p): p is string => Boolean(p));

  return candidates.find((dir) =>
    fs.existsSync(path.join(dir, "index.html")),
  );
}

/** Locate the web interface: embedded in the exe (SEA), env override, or built. */
async function resolveWebRoot(): Promise<string | undefined> {
  if (hasEmbeddedWeb()) {
    return extractEmbeddedWeb(path.join(mpuiHome(), "web"));
  }
  return findWebDist();
}

/** Locate a template executable for the "Download installer" button. */
function findTemplateFile(): string | undefined {
  const { platform, arch } = detectTarget();
  const name = `mpui-${platform}-${arch}${platform === "windows" ? ".exe" : ""}`;
  const repoRoot = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
    "../../../../",
  );
  const candidates = [
    process.env.MPUI_TEMPLATE,
    path.join(repoRoot, "build", "sea", "out", name),
    path.join(repoRoot, "web-dist", name),
    path.join(repoRoot, "build", "sea", "out", "mpui-win-x64.exe"),
  ].filter((p): p is string => Boolean(p));
  return candidates.find((file) => fs.existsSync(file));
}

function openBrowser(url: string): void {
  const [command, args] =
    process.platform === "win32"
      ? ["cmd", ["/c", "start", "", url]]
      : process.platform === "darwin"
        ? ["open", [url]]
        : ["xdg-open", [url]];
  spawn(command, args, { detached: true, stdio: "ignore" }).unref();
}

export function registerUiCommand(program: Command): void {
  program
    .command("ui")
    .description("Serve the MPUI web interface locally (Ninite-style app picker)")
    .option("--port <port>", "port to listen on", "4173")
    .option("--no-open", "do not open the browser automatically")
    .action(async (options: { port: string; open: boolean }) => {
      const root = await resolveWebRoot();
      if (!root) {
        throw new Error(
          "Web build not found. Run \"npm run build:web\" first (or set MPUI_WEB_DIST).",
        );
      }

      const port = Number(options.port);
      const templateFile = findTemplateFile();
      const engine = createEngineApi();
      await startStaticServer(root, port, {
        templateFile,
        api: (req, res, url) => engine.handle(req, res, url),
      });
      const url = `http://127.0.0.1:${port}`;
      log(pc.green(`✓ MPUI web interface at ${url}`));
      log(pc.dim(`  serving ${root}`));
      if (templateFile) {
        log(pc.dim(`  installer template: ${templateFile}`));
      } else {
        log(pc.dim("  installer template: none found (button falls back to bundles)"));
      }
      log(pc.dim("  press Ctrl+C to stop"));
      if (options.open) openBrowser(url);
    });
}
