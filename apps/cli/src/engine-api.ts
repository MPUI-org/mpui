import type { IncomingMessage, ServerResponse } from "node:http";
import os from "node:os";
import {
  bundleSchema,
  checkForUpdate,
  detectTarget,
  ensureArtifact,
  installApps,
  resolveBundle,
  GuiStateTracker,
  getConfig,
  InstallerCache,
  type Bundle,
  type CatalogSource,
  type GuiFinishItem,
  type GuiState,
  type MpuiEvent,
} from "@mpui/core";
import {
  createCache,
  createCatalog,
  catalogOrigin,
  maybeRefreshSnapshot,
} from "./catalog-source.js";
import { VERSION } from "./version.js";

/**
 * Engine API for `mpui ui`: the shared installer-ui page detects the app
 * (GET /api/app) and offers "install now" / "cache for offline use" actions,
 * with live progress through GET /api/status. This is what turns the local
 * web UI into the base app: select apps -> install or cache them here.
 */

export interface EngineApi {
  handle(
    req: IncomingMessage,
    res: ServerResponse,
    url: URL,
  ): Promise<boolean>;
}

function json(res: ServerResponse, status: number, body: unknown): void {
  const text = JSON.stringify(body);
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "content-length": String(Buffer.byteLength(text)),
    "cache-control": "no-store",
    "access-control-allow-origin": "*",
  });
  res.end(text);
}

async function readJsonBody(req: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(chunk as Buffer);
  return JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
}

export function createEngineApi(): EngineApi {
  let statusDoc: GuiState | null = null;
  let busy = false;

  const runJob = async (
    kind: "install" | "download",
    ids: string[],
    catalog: CatalogSource,
    cache: InstallerCache,
    cacheInstallers = true,
  ): Promise<void> => {
    const bundle: Bundle = {
      schemaVersion: 1,
      name: kind === "install" ? "mpui ui install" : "mpui ui cache",
      apps: ids.map((id) => ({ id })),
    };

    const plan = await resolveBundle(bundle, catalog, detectTarget());
    const tracker = new GuiStateTracker(
      kind === "install"
        ? `Installing ${plan.items.length} app(s)`
        : `Caching ${plan.items.length} installer(s)`,
      [
        ...plan.items.map((item) => ({
          id: item.manifest.id,
          name: item.manifest.name,
        })),
        ...plan.skipped.map((skip) => ({ id: skip.id })),
      ],
    );
    tracker.begin();
    statusDoc = tracker.state;

    const onEvent = (event: MpuiEvent) => {
      tracker.apply(event);
      statusDoc = tracker.state;
    };

    let items: GuiFinishItem[] = [];
    if (kind === "install") {
      const result = await installApps(bundle, {
        catalog,
        target: detectTarget(),
        cache,
        useCache: cacheInstallers,
        storeInCache: cacheInstallers,
        downloadDir: cacheInstallers ? undefined : os.tmpdir(),
        onEvent,
      });
      items = result.items.map((item) => ({
        id: item.id,
        name: item.name,
        status: item.status,
        message: item.message,
      }));
    } else {
      items = [];
      for (const item of plan.items) {
        if (!item.needsDownload) {
          items.push({
            id: item.manifest.id,
            name: item.manifest.name,
            status: "skipped",
            message: `uses ${item.artifact.format}, nothing to cache`,
          });
          continue;
        }
        try {
          const ensured = await ensureArtifact(item, {
            catalog,
            cache,
            onEvent,
            // Explicit cache action: update the cache (re-fetch + compare).
            refresh: true,
          });
          items.push({
            id: item.manifest.id,
            name: item.manifest.name,
            status: "installed",
            message:
              ensured.status === "updated"
                ? "cache updated"
                : ensured.status === "current"
                  ? "cache up to date"
                  : ensured.status === "cached"
                    ? "cached"
                    : "downloaded",
          });
        } catch (error) {
          items.push({
            id: item.manifest.id,
            name: item.manifest.name,
            status: "failed",
            message: (error as Error).message,
          });
        }
      }
      for (const skip of plan.skipped) {
        items.push({
          id: skip.id,
          name: skip.id,
          status: "skipped",
          message: skip.reason,
        });
      }
    }

    tracker.finish(items);
    statusDoc = tracker.state;
    busy = false;
  };

  return {
    async handle(req, res, url) {
      if (!url.pathname.startsWith("/api/")) return false;

      if (url.pathname === "/api/app" && req.method === "GET") {
        const config = getConfig();
        // Warm the catalog lookup so the origin below is accurate, and keep
        // the offline snapshot fresh while we are online.
        await createCatalog()
          .getIndex()
          .catch(() => {});
        maybeRefreshSnapshot();
        const entries = await createCache()
          .list()
          .catch(() => []);
        const update = await checkForUpdate(VERSION);
        json(res, 200, {
          app: "mpui",
          version: VERSION,
          target: detectTarget(),
          offline: process.env.MPUI_OFFLINE === "1",
          catalog: config.catalogDir ?? config.catalogUrl,
          catalogSource: catalogOrigin(),
          cache: {
            count: entries.length,
            bytes: entries.reduce((sum, e) => sum + e.sizeBytes, 0),
            entries: entries.map((e) => ({ id: e.id, version: e.version })),
          },
          update,
        });
        return true;
      }

      if (url.pathname === "/api/catalog" && req.method === "GET") {
        try {
          const index = await createCatalog().getIndex();
          maybeRefreshSnapshot();
          json(res, 200, { apps: index.apps, source: catalogOrigin() });
        } catch (error) {
          json(res, 502, { error: (error as Error).message });
        }
        return true;
      }

      if (url.pathname === "/api/status" && req.method === "GET") {
        json(res, 200, statusDoc ?? { idle: true });
        return true;
      }

      if (
        (url.pathname === "/api/install" || url.pathname === "/api/download") &&
        req.method === "POST"
      ) {
        if (busy) {
          json(res, 409, { error: "another job is running" });
          return true;
        }
        let ids: string[];
        let cacheInstallers = true;
        try {
          const body = (await readJsonBody(req)) as { ids?: unknown; cache?: unknown };
          ids = Array.isArray(body.ids)
            ? body.ids.filter(
                (id): id is string =>
                  typeof id === "string" && /^[a-z0-9][a-z0-9-]*$/.test(id),
              )
            : [];
          if (body.cache === false) cacheInstallers = false;
        } catch {
          json(res, 400, { error: "invalid JSON body" });
          return true;
        }
        if (ids.length === 0) {
          json(res, 400, { error: "no app ids given" });
          return true;
        }

        busy = true;
        statusDoc = null;
        const kind = url.pathname === "/api/install" ? "install" : "download";
        const catalog = createCatalog();
        const cache = createCache();
        void cache.init();
        void runJob(kind, ids, catalog, cache, cacheInstallers).catch((error) => {
          busy = false;
          statusDoc = {
            title: "MPUI",
            phase: "done",
            apps: [],
            overallPercent: 100,
            message: (error as Error).message,
            ok: false,
          };
        });
        json(res, 202, { started: true, kind, ids });
        return true;
      }

      json(res, 404, { error: "unknown api route" });
      return true;
    },
  };
}
