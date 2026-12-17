const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('kiwaDesktop', {
  isElectron: true,
  platform: process.platform,
  arch: process.arch,
  pickLocalVideo: () => ipcRenderer.invoke('kiwa:pick-video'),
});
