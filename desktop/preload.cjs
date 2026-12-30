// SPDX-License-Identifier: AGPL-3.0-only
const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("saksoDesktop", {
  isDesktop: true,
  chooseOutputFolder: () => ipcRenderer.invoke("sakso:choose-output-folder"),
  clearOutputFolder: () => ipcRenderer.invoke("sakso:clear-output-folder"),
});
