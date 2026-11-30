// MPUI desktop preload (CommonJS by Electron requirement).
// Exposes a minimal, safe IPC surface to the renderer via contextBridge.
//
// @ts-check
/// <reference path="./renderer.d.ts" />

const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("mpui", {
  doctor: () => ipcRenderer.invoke("mpui:doctor"),
  search: (query) => ipcRenderer.invoke("mpui:search", query),
  cacheList: () => ipcRenderer.invoke("mpui:cache-list"),
  install: (bundle) => ipcRenderer.invoke("mpui:install", bundle),
});
