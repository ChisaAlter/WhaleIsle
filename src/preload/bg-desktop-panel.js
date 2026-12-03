'use strict';

const { contextBridge, ipcRenderer } = require('electron');

const CHANNELS = {
  state: 'shell:bg-desktop-panel-state',
  command: 'shell:bg-desktop-panel-command',
  close: 'shell:bg-desktop-panel-close',
  changed: 'shell:bg-desktop-panel-changed',
};

const api = {
  getState: () => ipcRenderer.invoke(CHANNELS.state),
  sendCommand: (/** @type {Record<string, unknown>} */ payload) => ipcRenderer.invoke(CHANNELS.command, payload),
  close: () => {
    ipcRenderer.send(CHANNELS.close);
  },
  onState: (/** @type {(snapshot: unknown) => void} */ listener) => {
    const receive = (/** @type {Electron.IpcRendererEvent} */ _event, /** @type {unknown} */ snapshot) => {
      listener(snapshot);
    };
    ipcRenderer.on(CHANNELS.changed, receive);
    return () => {
      ipcRenderer.removeListener(CHANNELS.changed, receive);
    };
  },
  onTheme: (/** @type {(theme: unknown) => void} */ listener) => {
    const receive = (/** @type {Electron.IpcRendererEvent} */ _event, /** @type {unknown} */ theme) => {
      listener(theme);
    };
    ipcRenderer.on('shell:theme', receive);
    return () => {
      ipcRenderer.removeListener('shell:theme', receive);
    };
  },
};

if (process.isMainFrame && /^file:.*bg-desktop-panel\.html(?:[?#].*)?$/u.test(location.href)) {
  contextBridge.exposeInMainWorld('dshBgDesktopPanel', api);
}
