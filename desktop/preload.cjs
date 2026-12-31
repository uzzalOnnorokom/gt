// What the page may ask of the desktop app (src/client/desktop.ts): signing in through the browser, and the data folder.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('examghorDesktop', {
  server: ipcRenderer.sendSync('desktop:server'),
  signIn: () => ipcRenderer.invoke('desktop:sign-in'),
  cancelSignIn: () => ipcRenderer.invoke('desktop:cancel-sign-in'),
  dataInfo: () => ipcRenderer.invoke('desktop:data-info'),
  openDataDir: () => ipcRenderer.invoke('desktop:open-data-dir'),
  changeDataDir: () => ipcRenderer.invoke('desktop:change-data-dir'),
});
