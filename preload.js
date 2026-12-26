'use strict';

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('netlifyWidget', {
  platform: process.platform,
  hasBalanceKey: () => ipcRenderer.invoke('deepseek-key:has'),
  saveBalanceKey: (key) => ipcRenderer.invoke('deepseek-key:save', key),
  removeBalanceKey: () => ipcRenderer.invoke('deepseek-key:remove'),
  getSettings: () => ipcRenderer.invoke('settings:get'),
  updateSettings: (patch) => ipcRenderer.invoke('settings:update', patch),
  refresh: () => ipcRenderer.invoke('credits:refresh'),
  refreshProvider: (id) => ipcRenderer.invoke('provider:refresh', id),
  localSync: () => ipcRenderer.invoke('app:local-sync'),
  login: (id) => ipcRenderer.invoke('auth:login', id),
  openProvider: (id) => ipcRenderer.invoke('app:open-provider', id),
  hide: () => ipcRenderer.invoke('widget:hide'),
  minimizeWindow: () => ipcRenderer.invoke('widget:minimize'),
  toggleMaximize: () => ipcRenderer.invoke('widget:toggle-maximize'),
  isMaximized: () => ipcRenderer.invoke('widget:is-maximized'),
  onMaximizedChanged: (callback) => {
    const listener = (_event, maximized) => callback(maximized);
    ipcRenderer.on('widget:maximized-changed', listener);
    return () => ipcRenderer.removeListener('widget:maximized-changed', listener);
  },
  quit: () => ipcRenderer.invoke('app:quit'),
  onProviderState: (callback) => {
    const listener = (_event, state) => callback(state);
    ipcRenderer.on('provider:state', listener);
    return () => ipcRenderer.removeListener('provider:state', listener);
  },
  onSettings: (callback) => {
    const listener = (_event, settings) => callback(settings);
    ipcRenderer.on('settings:changed', listener);
    return () => ipcRenderer.removeListener('settings:changed', listener);
  },
});
