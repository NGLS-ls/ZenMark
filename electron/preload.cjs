const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('mojianDesktop', {
  isElectron: true,
  openMarkdownFile: () => ipcRenderer.invoke('dialog:openMarkdown'),
  saveMarkdownFile: (defaultName, content) =>
    ipcRenderer.invoke('dialog:saveMarkdown', { defaultName, content }),
});
