const { app, BrowserWindow, ipcMain, dialog, shell } = require('electron');
const path = require('path');
const fs = require('fs');
const {
  getUpdaterSettings,
  saveUpdaterSettings,
  checkAppUpdate,
  downloadAndApplyUpdate,
  openExternalUrl,
} = require('./updater.cjs');
const { extractMarkdownFileArgs, isSafeDocumentLink } = require('./updaterCore.cjs');

let mainWindow = null;
let rendererReady = false;
const pendingOpenedFiles = [];

function readLocalMarkdownFile(rawFilePath) {
  try {
    const resolved = path.resolve(rawFilePath);
    if (!fs.existsSync(resolved)) return null;
    const stat = fs.statSync(resolved);
    if (!stat.isFile() || stat.size > 20 * 1024 * 1024) return null;
    const content = fs.readFileSync(resolved, 'utf8');
    return {
      filePath: resolved,
      name: path.basename(resolved, path.extname(resolved)) || '未命名文档',
      content,
    };
  } catch {
    return null;
  }
}

function enqueueOrDispatchFile(rawFilePath) {
  const payload = readLocalMarkdownFile(rawFilePath);
  if (!payload) return;

  if (rendererReady && mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('file:opened', payload);
  } else {
    const normalized = payload.filePath.toLowerCase();
    const existingIdx = pendingOpenedFiles.findIndex(
      (item) => item.filePath.toLowerCase() === normalized
    );
    if (existingIdx >= 0) {
      pendingOpenedFiles[existingIdx] = payload;
    } else {
      pendingOpenedFiles.push(payload);
    }
  }
}

function ingestArgvFiles(argv) {
  const filePaths = extractMarkdownFileArgs(argv, app.isPackaged);
  for (const fp of filePaths) {
    enqueueOrDispatchFile(fp);
  }
}

// Single-instance lock so double-clicking .md files opens inside the existing window
const gotSingleInstanceLock = app.requestSingleInstanceLock();
if (!gotSingleInstanceLock) {
  app.quit();
} else {
  // Capture cold-start file arguments immediately before ready
  ingestArgvFiles(process.argv);

  app.on('second-instance', (_event, commandLine) => {
    ingestArgvFiles(commandLine);
    if (mainWindow && !mainWindow.isDestroyed()) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });

  app.on('open-file', (event, filePath) => {
    event.preventDefault();
    enqueueOrDispatchFile(filePath);
  });
}

function createWindow() {
  rendererReady = false;
  const win = new BrowserWindow({
    width: 1360,
    height: 860,
    minWidth: 880,
    minHeight: 580,
    show: false,
    title: '墨简 Markdown',
    autoHideMenuBar: true,
    backgroundColor: '#0D1117',
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  mainWindow = win;

  win.webContents.setWindowOpenHandler(({ url }) => {
    if (isSafeDocumentLink(url)) {
      const trimmed = String(url).trim();
      const normalized = /^www\./i.test(trimmed) ? `https://${trimmed}` : trimmed;
      void shell.openExternal(normalized);
    }
    return { action: 'deny' };
  });

  win.webContents.on('did-start-loading', () => {
    if (mainWindow === win) {
      rendererReady = false;
    }
  });

  win.once('ready-to-show', () => {
    if (!win.isDestroyed()) {
      win.show();
    }
  });

  win.on('closed', () => {
    if (mainWindow === win) {
      mainWindow = null;
      rendererReady = false;
    }
  });

  if (process.env.ELECTRON_DEV_URL) {
    win.loadURL(process.env.ELECTRON_DEV_URL);
  } else {
    win.loadFile(path.join(__dirname, '..', 'dist', 'index.html'));
  }
}

ipcMain.handle('file:consumePending', async () => {
  rendererReady = true;
  if (pendingOpenedFiles.length === 0) return [];
  return pendingOpenedFiles.splice(0, pendingOpenedFiles.length);
});

ipcMain.handle('dialog:openMarkdown', async () => {
  const result = await dialog.showOpenDialog({
    properties: ['openFile'],
    filters: [{ name: 'Markdown 文件', extensions: ['md', 'markdown', 'mdown', 'txt'] }],
  });
  if (result.canceled || !result.filePaths[0]) return null;
  return readLocalMarkdownFile(result.filePaths[0]);
});

ipcMain.handle('dialog:saveMarkdown', async (_event, { defaultName, content, filePath }) => {
  if (filePath && typeof filePath === 'string') {
    try {
      fs.writeFileSync(filePath, content, 'utf8');
      return { saved: true, filePath };
    } catch {
      // Fallback to Save Dialog if direct write fails
    }
  }
  const result = await dialog.showSaveDialog({
    defaultPath: `${defaultName || 'document'}.md`,
    filters: [{ name: 'Markdown 文件', extensions: ['md'] }],
  });
  if (result.canceled || !result.filePath) return { saved: false, filePath: null };
  fs.writeFileSync(result.filePath, content, 'utf8');
  return { saved: true, filePath: result.filePath };
});

ipcMain.handle('shell:showItemInFolder', async (_event, rawPath) => {
  if (!rawPath || typeof rawPath !== 'string') return false;
  try {
    const resolved = path.resolve(rawPath);
    if (!fs.existsSync(resolved)) return false;
    shell.showItemInFolder(resolved);
    return true;
  } catch {
    return false;
  }
});

ipcMain.handle('shell:openDocumentLink', async (_event, rawUrl) => {
  if (!isSafeDocumentLink(rawUrl)) {
    throw new Error('安全策略拦截：仅允许通过浏览器打开 http://、https:// 或 mailto: 链接。');
  }
  const trimmed = String(rawUrl).trim();
  const normalized = /^www\./i.test(trimmed) ? `https://${trimmed}` : trimmed;
  await shell.openExternal(normalized);
  return true;
});

// ==================== GitHub Online Updater IPC ====================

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
    try {
      app.releaseSingleInstanceLock();
    } catch {
      // Ignore release errors
    }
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

if (gotSingleInstanceLock) {
  app.whenReady().then(() => {
    createWindow();
    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow();
    });
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit();
  });
}
