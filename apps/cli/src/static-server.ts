import http from "node:http";
import fs from "node:fs/promises";
import { createReadStream } from "node:fs";
import path from "node:path";

/** Minimal static file server for the built web interface. */

const MIME_TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".ico": "image/x-icon",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".map": "application/json",
  ".txt": "text/plain; charset=utf-8",
};

export interface StaticServerOptions {
  /**
   * MPUI executable served at /api/template.php so the website's
   * "Download installer" button works during local development.
   */
  templateFile?: string;
  /**
   * Engine API hook: return true when the request was handled
   * (used by `mpui ui` to expose install/cache actions to the page).
   */
  api?: (
    req: http.IncomingMessage,
    res: http.ServerResponse,
    url: URL,
  ) => Promise<boolean>;
}

export function startStaticServer(
  root: string,
  port: number,
  options: StaticServerOptions = {},
): Promise<http.Server> {
  const server = http.createServer(async (req, res) => {
    try {
      const requestUrl = new URL(req.url ?? "/", "http://localhost");

      if (options.api && (await options.api(req, res, requestUrl))) {
        return;
      }

      // Generated-installer template (mirrors mpui-web/api/template.php).
      if (requestUrl.pathname.endsWith("/api/template.php")) {
        if (options.templateFile) {
          try {
            const stat = await fs.stat(options.templateFile);
            res.writeHead(200, {
              "content-type": "application/vnd.microsoft.portable-executable",
              "content-length": String(stat.size),
              "cache-control": "public, max-age=86400",
              "access-control-allow-origin": "*",
            });
            createReadStream(options.templateFile).pipe(res);
            return;
          } catch {
            // fall through to 404
          }
        }
        res
          .writeHead(404, { "content-type": "text/plain" })
          .end(
            "Installer template not found. Build one with \"npm run build:sea\" (or set MPUI_TEMPLATE).",
          );
        return;
      }

      let filePath = path.resolve(root, `.${decodeURIComponent(requestUrl.pathname)}`);

      // Refuse anything outside the served root.
      if (!filePath.startsWith(path.resolve(root))) {
        res.writeHead(403).end("Forbidden");
        return;
      }

      try {
        const stat = await fs.stat(filePath);
        if (stat.isDirectory()) filePath = path.join(filePath, "index.html");
      } catch {
        // SPA fallback: unknown paths get the app shell.
        filePath = path.join(root, "index.html");
      }

      const body = await fs.readFile(filePath);
      const ext = path.extname(filePath).toLowerCase();
      res.writeHead(200, {
        "content-type": MIME_TYPES[ext] ?? "application/octet-stream",
        "cache-control": "no-cache",
      });
      res.end(body);
    } catch {
      res.writeHead(404).end("Not found");
    }
  });

  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "127.0.0.1", () => resolve(server));
  });
}
