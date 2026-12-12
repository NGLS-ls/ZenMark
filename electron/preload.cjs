const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('mojianDesktop', {
  isElectron: true,
  openMarkdownFile: () => ipcRenderer.invoke('dialog:openMarkdown'),
  saveMarkdownFile: (defaultName, content) =>
    ipcRenderer.invoke('dialog:saveMarkdown', { defaultName, content }),
  updater: {
    getSettings: () => ipcRenderer.invoke('updater:getSettings'),
    saveSettings: (payload) => ipcRenderer.invoke('updater:saveSettings', payload),
    checkUpdate: () => ipcRenderer.invoke('updater:check'),
    downloadAndApply: () => ipcRenderer.invoke('updater:downloadAndApply'),
    openExternalUrl: (url) => ipcRenderer.invoke('updater:openExternalUrl', url),
    onProgress: (callback) => {
      if (typeof callback !== 'function') return () => {};
      const handler = (_event, payload) => callback(payload);
      ipcRenderer.on('updater:progress', handler);
      return () => {
        ipcRenderer.removeListener('updater:progress', handler);
      };
    },
  },
});
