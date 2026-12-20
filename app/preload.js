// Bridge between the pages and the Electron main process: client download, and the window
// controls of the frameless window. Adds web/chrome.js (title bar controls, settings, cursors,
// sparkles) to every page of the app.
'use strict';
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('closet', {
  platform: process.platform,
  state: () => ipcRenderer.invoke('client:state'),
  download: () => ipcRenderer.invoke('client:download'),
  pause: () => ipcRenderer.invoke('client:pause'),
  cancel: () => ipcRenderer.invoke('client:cancel'),
  deleteZip: () => ipcRenderer.invoke('client:delete'),
  openPage: () => ipcRenderer.invoke('client:openPage'),
  showFolder: () => ipcRenderer.invoke('client:showFolder'),
  confirm: (msg) => ipcRenderer.invoke('app:confirm', msg),
  on: (ch, fn) => {
    if (!/^dl:(progress|done|error)$/.test(ch)) return;
    ipcRenderer.on(ch, (e, data) => fn(data));
  },
  win: {
    minimize: () => ipcRenderer.invoke('win:minimize'),
    toggleMaximize: () => ipcRenderer.invoke('win:toggleMaximize'),
    toggleFullScreen: () => ipcRenderer.invoke('win:toggleFullScreen'),
    close: () => ipcRenderer.invoke('win:close'),
    state: () => ipcRenderer.invoke('win:state'),
    onState: (fn) => ipcRenderer.on('win:state', (e, s) => fn(s)),
  },
});

window.addEventListener('DOMContentLoaded', () => {
  const s = document.createElement('script');
  s.src = '/chrome.js';
  document.head.appendChild(s);
});
