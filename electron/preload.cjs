const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('mojianDesktop', {
  isElectron: true,
  openMarkdownFile: () => ipcRenderer.invoke('dialog:openMarkdown'),
  saveMarkdownFile: (defaultName, content, filePath) =>
    ipcRenderer.invoke('dialog:saveMarkdown', { defaultName, content, filePath }),
  showItemInFolder: (filePath) => ipcRenderer.invoke('shell:showItemInFolder', filePath),
  openDocumentLink: (url) => ipcRenderer.invoke('shell:openDocumentLink', url),
  consumePendingFiles: () => ipcRenderer.invoke('file:consumePending'),
  onFileOpened: (callback) => {
    if (typeof callback !== 'function') return () => {};
    const handler = (_event, payload) => callback(payload);
    ipcRenderer.on('file:opened', handler);
    return () => {
      ipcRenderer.removeListener('file:opened', handler);
    };
  },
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
  sync: {
    getCredentials: () => ipcRenderer.invoke('sync:getCredentials'),
    saveCredentials: (creds) => ipcRenderer.invoke('sync:saveCredentials', creds),
    clearCredentials: () => ipcRenderer.invoke('sync:clearCredentials'),
  },
});
