// Bridge between the web UI and the desktop app (window buttons, overlay window, clipboard).
// OBS loads the same page without this, so the page always checks for window.desktop first.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('desktop', {
  minimize: () => ipcRenderer.send('win', 'minimize'),
  maximize: () => ipcRenderer.send('win', 'maximize'),
  close: () => ipcRenderer.send('win', 'close'),
  onWindowState: (cb) => ipcRenderer.on('win:state', (_e, s) => cb(s)),
  overlay: {
    set: (opts) => ipcRenderer.invoke('overlay:set', opts),
    get: () => ipcRenderer.invoke('overlay:get'),
    onState: (cb) => ipcRenderer.on('overlay:state', (_e, s) => cb(s)),
  },
  copy: (text) => ipcRenderer.invoke('clipboard', text),
  openExternal: (url) => ipcRenderer.invoke('open-external', url),
  openData: () => ipcRenderer.invoke('open-data'),
  info: () => ipcRenderer.invoke('app:info'),
  update: {
    get: () => ipcRenderer.invoke('update:get'),
    check: () => ipcRenderer.invoke('update:check'),
    download: () => ipcRenderer.invoke('update:download'),
    install: () => ipcRenderer.invoke('update:install'),
    onState: (cb) => ipcRenderer.on('update:state', (_e, s) => cb(s)),
  },
  settings: {
    get: () => ipcRenderer.invoke('settings:get'),
    set: (patch) => ipcRenderer.invoke('settings:set', patch),
  },
});
