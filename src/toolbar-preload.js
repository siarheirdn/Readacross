'use strict';
const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('readacross', {
  send: (action, value) => ipcRenderer.send('toolbar', action, value),
  onState: (fn) => ipcRenderer.on('state', (_, s) => fn(s)),
  onFocus: (fn) => ipcRenderer.on('focus-address', () => fn()),
});
