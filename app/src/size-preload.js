const { contextBridge, ipcRenderer } = require("electron");
contextBridge.exposeInMainWorld("sizeAPI", {
  get: () => ipcRenderer.invoke("size:get"),
  set: (percent) => ipcRenderer.send("size:percent", percent),
  action: (name) => ipcRenderer.send("pet-menu:action", name),
  measure: (height) => ipcRenderer.send("pet-menu:measure", height),
  settings: () => ipcRenderer.invoke("pet-menu:settings"),
  onSync: (cb) => ipcRenderer.on("menu:sync", (_e, snapshot) => cb(snapshot)),
  setting: (name, value) => ipcRenderer.send("pet-menu:setting", name, value)
});
