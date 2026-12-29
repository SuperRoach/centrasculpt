const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("connector", {
  read: () => ipcRenderer.invoke("read"),
  observe: (refresh) => ipcRenderer.on("changed", () => refresh()),
  copy: (field, label) => ipcRenderer.invoke("copy", field, label),
  setupCodex: () => ipcRenderer.invoke("setup-codex"),
  extension: () => ipcRenderer.invoke("extension"),
  open: (editor) => ipcRenderer.invoke("open", editor),
  approve: (assistant, editor, suggestionKey, rememberCodex) =>
    ipcRenderer.invoke("approve", assistant, editor, suggestionKey, rememberCodex === true),
  forgetCodex: () => ipcRenderer.invoke("forget-codex"),
  reject: (editor) => ipcRenderer.invoke("reject", editor),
  disconnect: (cancel) => ipcRenderer.invoke("disconnect", cancel),
});
