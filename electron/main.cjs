const { app, BrowserWindow, ipcMain, dialog, shell, session, safeStorage } = require('electron');
const path = require('path');
const fs = require('fs');
const { pathToFileURL } = require('url');
const {
  getUpdaterSettings,
  saveUpdaterSettings,
  checkAppUpdate,
  downloadAndApplyUpdate,
  openExternalUrl,
  cleanupStaleBackups,
} = require('./updater.cjs');
const {
  DEFAULT_GITHUB_REPO,
  extractMarkdownFileArgs,
  canonicalizeSafeDocumentLink,
  isUncPath,
  sanitizeFilename,
  validateRepoSlug,
} = require('./updaterCore.cjs');

let mainWindow = null;
let rendererReady = false;
const pendingOpenedFiles = [];
const authorizedFilePaths = new Set();

const DIST_INDEX_PATH = path.resolve(__dirname, '..', 'dist', 'index.html');
const DIST_INDEX_URL = pathToFileURL(DIST_INDEX_PATH).href;

function normalizePathKey(rawPath) {
  const resolved = path.resolve(rawPath);
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

function authorizeFilePath(rawPath) {
  if (!rawPath || typeof rawPath !== 'string' || isUncPath(rawPath)) return null;
  try {
    const resolved = path.resolve(rawPath);
    let canonical = resolved;
    if (fs.existsSync(resolved)) {
      canonical = fs.realpathSync(resolved);
    }
    authorizedFilePaths.add(normalizePathKey(resolved));
    authorizedFilePaths.add(normalizePathKey(canonical));
    return canonical;
  } catch {
    return null;
  }
}

function isAuthorizedFilePath(rawPath) {
  if (!rawPath || typeof rawPath !== 'string' || isUncPath(rawPath)) return false;
  try {
    const resolved = path.resolve(rawPath);
    if (authorizedFilePaths.has(normalizePathKey(resolved))) return true;
    if (fs.existsSync(resolved)) {
      const canonical = fs.realpathSync(resolved);
      return authorizedFilePaths.has(normalizePathKey(canonical));
    }
    return false;
  } catch {
    return false;
  }
}

function getValidatedDevUrl() {
  if (app.isPackaged || !process.env.ELECTRON_DEV_URL) return null;
  try {
    const parsed = new URL(process.env.ELECTRON_DEV_URL);
    if (
      parsed.protocol === 'http:' &&
      (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1')
    ) {
      return parsed.toString();
    }
    return null;
  } catch {
    return null;
  }
}

function isTrustedAppUrl(rawUrl) {
  if (!rawUrl || typeof rawUrl !== 'string') return false;
  const devUrl = getValidatedDevUrl();
  if (devUrl) {
    try {
      return new URL(rawUrl).origin === new URL(devUrl).origin;
    } catch {
      return false;
    }
  }
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'file:') return false;
    const expectedBase = DIST_INDEX_URL.split('#')[0].split('?')[0];
    const actualBase = parsed.href.split('#')[0].split('?')[0];
    return process.platform === 'win32'
      ? actualBase.toLowerCase() === expectedBase.toLowerCase()
      : actualBase === expectedBase;
  } catch {
    return false;
  }
}

function assertTrustedSender(event) {
  const frameUrl = event?.senderFrame?.url || event?.sender?.getURL?.() || '';
  if (!isTrustedAppUrl(frameUrl)) {
    throw new Error('安全策略拦截：拒绝来自非受信任来源的 IPC 调用。');
  }
}

function readLocalMarkdownFile(rawFilePath, baseDir) {
  if (!rawFilePath || typeof rawFilePath !== 'string' || isUncPath(rawFilePath)) return null;
  try {
    const resolved =
      baseDir && !path.isAbsolute(rawFilePath)
        ? path.resolve(baseDir, rawFilePath)
        : path.resolve(rawFilePath);
    if (!fs.existsSync(resolved)) return null;
    const stat = fs.statSync(resolved);
    if (!stat.isFile() || stat.size > 20 * 1024 * 1024) return null;
    const canonical = authorizeFilePath(resolved) || resolved;
    const rawBuf = fs.readFileSync(canonical);
    let content;
    if (rawBuf.length >= 2 && rawBuf[0] === 0xff && rawBuf[1] === 0xfe) {
      content = rawBuf.subarray(2).toString('utf16le');
    } else {
      content = rawBuf.toString('utf8').replace(/^\uFEFF/, '');
    }
    return {
      filePath: canonical,
      name: path.basename(canonical, path.extname(canonical)) || '未命名文档',
      content,
    };
  } catch {
    return null;
  }
}

function enqueueOrDispatchFile(rawFilePath, baseDir) {
  const payload = readLocalMarkdownFile(rawFilePath, baseDir);
  if (!payload) return;

  if (rendererReady && mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('file:opened', payload);
  } else {
    const normalized = normalizePathKey(payload.filePath);
    const existingIdx = pendingOpenedFiles.findIndex(
      (item) => normalizePathKey(item.filePath) === normalized
    );
    if (existingIdx >= 0) {
      pendingOpenedFiles[existingIdx] = payload;
    } else {
      pendingOpenedFiles.push(payload);
    }
  }
}

function ingestArgvFiles(argv, baseDir) {
  const filePaths = extractMarkdownFileArgs(argv, app.isPackaged);
  for (const fp of filePaths) {
    enqueueOrDispatchFile(fp, baseDir);
  }
}

function installSecurityHeaders() {
  const devUrl = getValidatedDevUrl();
  const scriptSrc = devUrl ? "'self' 'unsafe-inline'" : "'self'";
  const connectExtra = devUrl ? ` ${new URL(devUrl).origin} ws://localhost:* ws://127.0.0.1:*` : '';
  const csp = [
    "default-src 'self'",
    `script-src ${scriptSrc}`,
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
    "font-src 'self' data: https://fonts.gstatic.com",
    "img-src 'self' data: blob: https: http:",
    `connect-src 'self'${connectExtra} https: wss:`,
    "worker-src 'self' blob:",
    "object-src 'none'",
    "base-uri 'self'",
    "frame-ancestors 'none'",
  ].join('; ');

  session.defaultSession.webRequest.onHeadersReceived((details, callback) => {
    const headers = { ...(details.responseHeaders || {}) };
    if (isTrustedAppUrl(details.url)) {
      headers['Content-Security-Policy'] = [csp];
    }
    callback({ responseHeaders: headers });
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
      sandbox: true,
    },
  });

  mainWindow = win;

  win.webContents.setWindowOpenHandler(({ url }) => {
    const safeUrl = canonicalizeSafeDocumentLink(url);
    if (safeUrl) {
      void shell.openExternal(safeUrl);
    }
    return { action: 'deny' };
  });

  win.webContents.on('will-navigate', (event, url) => {
    if (!isTrustedAppUrl(url)) {
      event.preventDefault();
      const safeUrl = canonicalizeSafeDocumentLink(url);
      if (safeUrl) {
        void shell.openExternal(safeUrl);
      }
    }
  });

  win.webContents.on('will-redirect', (event, url) => {
    if (!isTrustedAppUrl(url)) {
      event.preventDefault();
    }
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

  const devUrl = getValidatedDevUrl();
  if (devUrl) {
    win.loadURL(devUrl);
  } else {
    win.loadFile(DIST_INDEX_PATH);
  }
}

function registerIpcHandlers() {
  ipcMain.handle('file:consumePending', async (event) => {
    assertTrustedSender(event);
    rendererReady = true;
    if (pendingOpenedFiles.length === 0) return [];
    return pendingOpenedFiles.splice(0, pendingOpenedFiles.length);
  });

  ipcMain.handle('dialog:openMarkdown', async (event) => {
    assertTrustedSender(event);
    const result = await dialog.showOpenDialog({
      properties: ['openFile'],
      filters: [{ name: 'Markdown 文件', extensions: ['md', 'markdown', 'mdown', 'mkd', 'txt'] }],
    });
    if (result.canceled || !result.filePaths[0]) return null;
    const selectedPath = result.filePaths[0];
    if (!isUncPath(selectedPath)) {
      try {
        const stat = fs.statSync(path.resolve(selectedPath));
        if (stat.isFile() && stat.size > 20 * 1024 * 1024) {
          await dialog.showMessageBox(mainWindow && !mainWindow.isDestroyed() ? mainWindow : undefined, {
            type: 'warning',
            title: '文件体积超出限制',
            message: '所选 Markdown 文件超过 20 MB，无法直接打开。',
            detail: '建议将超大文件拆分后导入，以免造成编辑器卡顿或内存溢出。',
            buttons: ['知道了'],
          });
          return null;
        }
      } catch {
        // Fall through to readLocalMarkdownFile error handling
      }
    }
    return readLocalMarkdownFile(selectedPath);
  });

  ipcMain.handle('dialog:saveMarkdown', async (event, payload) => {
    assertTrustedSender(event);
    if (!payload || typeof payload.content !== 'string') {
      return { saved: false, filePath: null };
    }
    const { defaultName, content, filePath } = payload;

    // Only allow silent direct overwrite for paths explicitly authorized by user open/save dialogs or OS argv
    if (filePath && typeof filePath === 'string' && isAuthorizedFilePath(filePath)) {
      try {
        const resolved = path.resolve(filePath);
        fs.writeFileSync(resolved, content, 'utf8');
        return { saved: true, filePath: resolved };
      } catch {
        // Fallback to Save Dialog if direct write fails
      }
    }

    const safeDefault = sanitizeFilename(defaultName, 'document');
    const result = await dialog.showSaveDialog({
      defaultPath: `${safeDefault}.md`,
      filters: [{ name: 'Markdown 文件', extensions: ['md'] }],
    });
    if (result.canceled || !result.filePath || isUncPath(result.filePath)) {
      return { saved: false, filePath: null };
    }
    const targetPath = path.resolve(result.filePath);
    fs.writeFileSync(targetPath, content, 'utf8');
    authorizeFilePath(targetPath);
    return { saved: true, filePath: targetPath };
  });

  ipcMain.handle('shell:showItemInFolder', async (event, rawPath) => {
    assertTrustedSender(event);
    if (!rawPath || typeof rawPath !== 'string' || !isAuthorizedFilePath(rawPath)) {
      return false;
    }
    try {
      const resolved = path.resolve(rawPath);
      if (!fs.existsSync(resolved)) return false;
      shell.showItemInFolder(resolved);
      return true;
    } catch {
      return false;
    }
  });

  ipcMain.handle('shell:openDocumentLink', async (event, rawUrl) => {
    assertTrustedSender(event);
    const safeUrl = canonicalizeSafeDocumentLink(rawUrl);
    if (!safeUrl) {
      throw new Error('安全策略拦截：仅允许通过浏览器打开 http://、https:// 或 mailto: 链接。');
    }
    await shell.openExternal(safeUrl);
    return true;
  });

  // ==================== GitHub Online Updater IPC ====================

  ipcMain.handle('updater:getSettings', async (event) => {
    assertTrustedSender(event);
    return getUpdaterSettings();
  });

  ipcMain.handle('updater:saveSettings', async (event, payload) => {
    assertTrustedSender(event);
    const current = getUpdaterSettings();
    const requestedRepo = payload?.repo ? validateRepoSlug(payload.repo) : current.repo;
    if (
      requestedRepo !== current.repo &&
      requestedRepo !== DEFAULT_GITHUB_REPO &&
      mainWindow &&
      !mainWindow.isDestroyed()
    ) {
      const confirm = await dialog.showMessageBox(mainWindow, {
        type: 'warning',
        title: '确认更改在线更新源仓库',
        message: `即将将更新源仓库更改为 ${requestedRepo}`,
        detail: '更新源决定了在线更新安装包的下载来源。请仅使用您完全信任的 GitHub 仓库。',
        buttons: ['确认更改', '取消'],
        defaultId: 1,
        cancelId: 1,
      });
      if (confirm.response !== 0) {
        throw new Error('用户取消了更新源仓库变更。');
      }
    }
    return saveUpdaterSettings(payload);
  });

  ipcMain.handle('updater:check', async (event) => {
    assertTrustedSender(event);
    return checkAppUpdate();
  });

  ipcMain.handle('updater:downloadAndApply', async (event) => {
    assertTrustedSender(event);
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

  ipcMain.handle('updater:openExternalUrl', async (event, rawUrl) => {
    assertTrustedSender(event);
    return openExternalUrl(rawUrl);
  });

  // ==================== Self-Hosted E2EE Sync Secure Credentials IPC ====================

  const getSyncCredsFilePath = () => path.join(app.getPath('userData'), 'sync-credentials.json');

  ipcMain.handle('sync:getCredentials', async (event) => {
    assertTrustedSender(event);
    try {
      const filePath = getSyncCredsFilePath();
      if (!fs.existsSync(filePath)) return null;
      const raw = JSON.parse(fs.readFileSync(filePath, 'utf8'));
      if (!raw || typeof raw !== 'object') return null;
      if (raw.encrypted && typeof raw.payload === 'string') {
        if (!safeStorage.isEncryptionAvailable()) return null;
        const decrypted = safeStorage.decryptString(Buffer.from(raw.payload, 'base64'));
        return JSON.parse(decrypted);
      }
      return raw.plain ?? null;
    } catch {
      return null;
    }
  });

  ipcMain.handle('sync:saveCredentials', async (event, creds) => {
    assertTrustedSender(event);
    if (!creds || typeof creds !== 'object') {
      throw new Error('无效的同步凭据载荷');
    }
    const filePath = getSyncCredsFilePath();
    const serialized = JSON.stringify(creds);
    let record;
    if (safeStorage.isEncryptionAvailable()) {
      const encBuf = safeStorage.encryptString(serialized);
      record = { encrypted: true, payload: encBuf.toString('base64') };
    } else {
      record = { encrypted: false, plain: creds };
    }
    fs.writeFileSync(filePath, JSON.stringify(record), { encoding: 'utf8', mode: 0o600 });
    return { ok: true, encrypted: record.encrypted };
  });

  ipcMain.handle('sync:clearCredentials', async (event) => {
    assertTrustedSender(event);
    try {
      const filePath = getSyncCredsFilePath();
      if (fs.existsSync(filePath)) {
        fs.unlinkSync(filePath);
      }
    } catch {
      // Ignore cleanup errors
    }
    return { ok: true };
  });
}

// Single-instance lock so double-clicking .md files opens inside the existing window
const gotSingleInstanceLock = app.requestSingleInstanceLock();
if (!gotSingleInstanceLock) {
  app.quit();
} else {
  // Capture cold-start file arguments immediately before ready
  ingestArgvFiles(process.argv);

  app.on('second-instance', (_event, commandLine, workingDirectory) => {
    ingestArgvFiles(commandLine, workingDirectory);
    if (mainWindow && !mainWindow.isDestroyed()) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });

  app.on('open-file', (event, filePath) => {
    event.preventDefault();
    enqueueOrDispatchFile(filePath);
    if (app.isReady() && (!mainWindow || mainWindow.isDestroyed())) {
      createWindow();
    }
  });

  registerIpcHandlers();

  app.whenReady().then(() => {
    cleanupStaleBackups();
    installSecurityHeaders();
    createWindow();
    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow();
    });
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit();
  });
}
