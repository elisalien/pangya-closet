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
  gpu: {
    get: () => ipcRenderer.invoke('gpu:get'),
    set: (noGpu) => ipcRenderer.invoke('gpu:set', !!noGpu), // restarts the app
  },
  update: {
    version: () => ipcRenderer.invoke('app:version'),
    check: (force) => ipcRenderer.invoke('update:check', !!force),
    download: () => ipcRenderer.invoke('update:download'),
    cancel: () => ipcRenderer.invoke('update:cancel'),
    install: () => ipcRenderer.invoke('update:install'),
    openPage: () => ipcRenderer.invoke('update:openPage'),
    onProgress: (fn) => ipcRenderer.on('up:progress', (e, p) => fn(p)),
    onOpen: (fn) => ipcRenderer.on('up:open', () => fn()),
  },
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
