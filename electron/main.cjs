const { app, BrowserWindow, ipcMain, dialog } = require('electron');
const path = require('path');
const fs = require('fs');
const {
  getUpdaterSettings,
  saveUpdaterSettings,
  checkAppUpdate,
  downloadAndApplyUpdate,
  openExternalUrl,
} = require('./updater.cjs');

function createWindow() {
  const win = new BrowserWindow({
    width: 1360,
    height: 860,
    minWidth: 880,
    minHeight: 580,
    title: '墨简 Markdown',
    autoHideMenuBar: true,
    backgroundColor: '#0D1117',
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  if (process.env.ELECTRON_DEV_URL) {
    win.loadURL(process.env.ELECTRON_DEV_URL);
  } else {
    win.loadFile(path.join(__dirname, '..', 'dist', 'index.html'));
  }
}

ipcMain.handle('dialog:openMarkdown', async () => {
  const result = await dialog.showOpenDialog({
    properties: ['openFile'],
    filters: [{ name: 'Markdown 文件', extensions: ['md', 'markdown', 'txt'] }],
  });
  if (result.canceled || !result.filePaths[0]) return null;
  const filePath = result.filePaths[0];
  const content = fs.readFileSync(filePath, 'utf8');
  return { filePath, name: path.basename(filePath, path.extname(filePath)), content };
});

ipcMain.handle('dialog:saveMarkdown', async (_event, { defaultName, content }) => {
  const result = await dialog.showSaveDialog({
    defaultPath: `${defaultName || 'document'}.md`,
    filters: [{ name: 'Markdown 文件', extensions: ['md'] }],
  });
  if (result.canceled || !result.filePath) return false;
  fs.writeFileSync(result.filePath, content, 'utf8');
  return true;
});

// ==================== GitHub Portable Updater IPC ====================

ipcMain.handle('updater:getSettings', async () => {
  return getUpdaterSettings();
});

ipcMain.handle('updater:saveSettings', async (_event, payload) => {
  return saveUpdaterSettings(payload);
});

ipcMain.handle('updater:check', async () => {
  return checkAppUpdate();
});

ipcMain.handle('updater:downloadAndApply', async () => {
  const broadcastProgress = (payload) => {
    for (const win of BrowserWindow.getAllWindows()) {
      if (!win.isDestroyed()) {
        win.webContents.send('updater:progress', payload);
      }
    }
  };

  const cleanupBeforeExit = () => {
    for (const win of BrowserWindow.getAllWindows()) {
      if (!win.isDestroyed()) {
        win.destroy();
      }
    }
  };

  return downloadAndApplyUpdate(broadcastProgress, cleanupBeforeExit);
});

ipcMain.handle('updater:openExternalUrl', async (_event, rawUrl) => {
  return openExternalUrl(rawUrl);
});

app.whenReady().then(() => {
  createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
