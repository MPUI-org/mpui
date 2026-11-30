import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import pc from "picocolors";
import type { Command } from "commander";
import { mpuiHome } from "@mpui/core";
import { log } from "../render.js";
import { startStaticServer } from "../static-server.js";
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
      await startStaticServer(root, port);
      const url = `http://127.0.0.1:${port}`;
      log(pc.green(`✓ MPUI web interface at ${url}`));
      log(pc.dim(`  serving ${root}`));
      log(pc.dim("  press Ctrl+C to stop"));
      if (options.open) openBrowser(url);
    });
}
