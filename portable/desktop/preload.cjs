const { contextBridge, ipcRenderer } = require("electron");
contextBridge.exposeInMainWorld(
  "talon",
  Object.freeze({ request: (payload) => ipcRenderer.invoke("talon", payload) }),
);
