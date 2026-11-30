import path from "node:path";
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import { app, BrowserWindow, ipcMain, shell } from "electron";
import {
  InstallerCache,
  bundleSchema,
  doctorReport,
  getConfig,
  installApps,
  CatalogClient,
  LocalCatalog,
  type CatalogSource,
} from "@mpui/core";

/**
 * MPUI desktop shell: hosts the MPUI web interface in a native window and
 * exposes the install engine to the renderer over IPC.
 */

const here = path.dirname(fileURLToPath(import.meta.url));

function createCatalog(): CatalogSource {
  const config = getConfig();
  return config.catalogDir
    ? new LocalCatalog(config.catalogDir)
    : new CatalogClient({ baseUrl: config.catalogUrl });
}

function webDist(): string | undefined {
  const candidates = [
    process.env.MPUI_WEB_DIST,
    // repo layout: fetched website build (npm run fetch:web)
    path.resolve(here, "../../../web-dist"),
    // legacy monorepo layout
    path.resolve(here, "../../web/dist"),
  ].filter((p): p is string => Boolean(p));
  return candidates.find((dir) =>
    fs.existsSync(path.join(dir, "index.html")),
  );
}

function createWindow(): void {
  const win = new BrowserWindow({
    width: 1200,
    height: 820,
    minWidth: 860,
    minHeight: 600,
    title: "MPUI — Multi Platform Universal Installer",
    backgroundColor: "#f7f7fb",
    webPreferences: {
      preload: path.join(here, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  // External links open in the user's browser, never inside the app.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith("https://") || url.startsWith("http://")) {
      void shell.openExternal(url);
    }
    return { action: "deny" };
  });

  const devUrl = process.env.MPUI_DEV_URL;
  const dist = webDist();
  if (devUrl) {
    void win.loadURL(devUrl);
  } else if (dist) {
    void win.loadFile(path.join(dist, "index.html"));
  } else {
    void win.loadURL(
      "data:text/html,<html><body style='font-family:sans-serif;padding:2em'><h1>MPUI</h1><p>Web build not found. Run <code>npm run build:web</code> first.</p></body></html>",
    );
  }
}

function registerIpc(): void {
  ipcMain.handle("mpui:doctor", () => doctorReport());

  ipcMain.handle("mpui:search", (_event, query: string) =>
    createCatalog().list(query),
  );

  ipcMain.handle("mpui:cache-list", async () =>
    new InstallerCache(getConfig().cacheDir).list(),
  );

  ipcMain.handle("mpui:install", (_event, rawBundle: unknown) => {
    const bundle = bundleSchema.parse(rawBundle);
    return installApps(bundle, {
      catalog: createCatalog(),
      cache: new InstallerCache(getConfig().cacheDir),
    });
  });
}

void app.whenReady().then(() => {
  registerIpc();
  createWindow();

  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});
