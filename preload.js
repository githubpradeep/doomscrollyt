const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("shortsApp", {
  configureWall: (config) => ipcRenderer.invoke("wall:configure", config),
  onActivePaneChange: (callback) => {
    ipcRenderer.on("wall:active-pane", (_event, index) => callback(index));
  },
});
