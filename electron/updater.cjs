const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { spawn } = require('child_process');
const { app, net, shell } = require('electron');
const {
  DEFAULT_GITHUB_REPO,
  MIN_INSTALLER_BYTES,
  validateRepoSlug,
  isNewerVersion,
  selectReleaseAssets,
  parseSha256ForAsset,
  verifyPeMagicHeader,
  isAllowedExternalUrl,
  formatErrorChain,
  buildWindowsPsLauncherArgs,
  buildWindowsSwapScript,
  buildWindowsNsisUpdateScript,
  sanitizeSettingsForRenderer,
} = require('./updaterCore.cjs');

let updateInProgress = false;

function getCurrentVersion() {
  try {
    const v = app.getVersion();
    if (v && v !== '0.0.0') return v;
  } catch {
    // Fallback to package.json
  }
  try {
    const pkg = JSON.parse(
      fs.readFileSync(path.join(__dirname, '..', 'package.json'), 'utf8')
    );
    return pkg.version || '1.0.0';
  } catch {
    return '1.0.0';
  }
}

function getPortablePaths() {
  const portableExeFile = process.env.PORTABLE_EXECUTABLE_FILE || '';
  const portableExeDir = process.env.PORTABLE_EXECUTABLE_DIR || '';
  const dataDir = portableExeDir
    ? path.join(portableExeDir, 'MoJian-Markdown.data')
    : app.getPath('userData');
  const updatesDir = path.join(dataDir, 'updates');
  const settingsPath = path.join(dataDir, 'updater.json');
  return { portableExeFile, portableExeDir, dataDir, updatesDir, settingsPath };
}

function isDevProtectedEnvironment(portableExeFile) {
  if (!app.isPackaged) return true;
  const execLower = String(portableExeFile || process.execPath || '').toLowerCase();
  return (
    execLower.includes('\\node_modules\\') ||
    execLower.includes('\\target\\debug\\') ||
    execLower.includes('\\target\\release\\')
  );
}

function readRawSettings() {
  const { settingsPath } = getPortablePaths();
  try {
    if (!fs.existsSync(settingsPath)) {
      return { repo: DEFAULT_GITHUB_REPO, github_token: '' };
    }
    const parsed = JSON.parse(fs.readFileSync(settingsPath, 'utf8'));
    let repo = DEFAULT_GITHUB_REPO;
    if (parsed && typeof parsed.repo === 'string' && parsed.repo.trim()) {
      try {
        repo = validateRepoSlug(parsed.repo);
      } catch {
        repo = DEFAULT_GITHUB_REPO;
      }
    }
    const github_token =
      parsed && typeof parsed.github_token === 'string' ? parsed.github_token.trim() : '';
    return { repo, github_token };
  } catch {
    return { repo: DEFAULT_GITHUB_REPO, github_token: '' };
  }
}

function writeRawSettings(nextSettings) {
  const { dataDir, settingsPath } = getPortablePaths();
  fs.mkdirSync(dataDir, { recursive: true });
  const tmpPath = `${settingsPath}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(nextSettings, null, 2), 'utf8');
  fs.renameSync(tmpPath, settingsPath);
}

function getUpdaterSettings() {
  const raw = readRawSettings();
  return sanitizeSettingsForRenderer(raw, {
    currentVersion: getCurrentVersion(),
    platform: process.platform === 'win32' ? 'windows' : process.platform,
    canSelfUpdate: process.platform === 'win32',
  });
}

function saveUpdaterSettings(payload) {
  const current = readRawSettings();
  const repo = validateRepoSlug(payload?.repo || current.repo || DEFAULT_GITHUB_REPO);
  let github_token = current.github_token;

  if (payload?.clear_token) {
    github_token = '';
  } else if (typeof payload?.github_token === 'string' && payload.github_token.trim()) {
    github_token = payload.github_token.trim();
  }

  writeRawSettings({ repo, github_token });
  return getUpdaterSettings();
}

function buildGithubHeaders(token, accept = 'application/vnd.github+json') {
  const headers = {
    Accept: accept,
    'X-GitHub-Api-Version': '2022-11-28',
    'User-Agent': `MoJian-Markdown/${getCurrentVersion()}`,
  };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  return headers;
}

async function fetchWithRetry(url, options, label, timeoutMs = 20000) {
  const backoffs = [500, 1200];
  for (let attempt = 0; attempt <= backoffs.length; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(new Error(`请求超时 (${timeoutMs}ms)`)), timeoutMs);
    try {
      const resp = await net.fetch(url, { ...options, signal: controller.signal });
      clearTimeout(timer);
      return resp;
    } catch (err) {
      clearTimeout(timer);
      if (attempt < backoffs.length) {
        await new Promise((resolve) => setTimeout(resolve, backoffs[attempt]));
      } else {
        throw new Error(`${label}: ${formatErrorChain(err)}`);
      }
    }
  }
  throw new Error(`${label}: 请求失败`);
}

async function fetchLatestRelease(repo, token) {
  const latestUrl = `https://api.github.com/repos/${repo}/releases/latest`;
  const headers = buildGithubHeaders(token);
  const resp = await fetchWithRetry(latestUrl, { method: 'GET', headers }, '查询 GitHub 最新 Release 失败');

  if (resp.ok) {
    return { status: resp.status, release: await resp.json(), headers: resp.headers };
  }

  if (resp.status === 404) {
    const listUrl = `https://api.github.com/repos/${repo}/releases?per_page=5`;
    const listResp = await fetchWithRetry(listUrl, { method: 'GET', headers }, '回退查询 GitHub Releases 列表失败');
    if (listResp.ok) {
      const releases = await listResp.json();
      const firstPublished = Array.isArray(releases)
        ? releases.find((r) => r && !r.draft)
        : null;
      if (firstPublished) {
        return { status: 200, release: firstPublished, headers: listResp.headers };
      }
      return { status: 404, release: null, emptyPublicRepo: true, headers: listResp.headers };
    }
    return { status: listResp.status, release: null, headers: listResp.headers };
  }

  return { status: resp.status, release: null, headers: resp.headers };
}

async function checkAppUpdate() {
  const raw = readRawSettings();
  const repo = validateRepoSlug(raw.repo);
  const token = raw.github_token;
  const hasToken = Boolean(token);
  const currentVersion = getCurrentVersion();

  const { status, release, emptyPublicRepo, headers } = await fetchLatestRelease(repo, token);

  if (!release) {
    if (status === 401) {
      return {
        current_version: currentVersion,
        latest_version: null,
        tag_name: null,
        has_update: false,
        auth_required: true,
        has_token: hasToken,
        repo,
        platform: 'windows',
        can_self_update: process.platform === 'win32',
        release_title: null,
        release_notes: null,
        release_url: `https://github.com/${repo}/releases`,
        published_at: null,
        asset_name: null,
        asset_size: null,
        download_url: null,
        api_asset_url: null,
        checksum_url: null,
        checksum_api_url: null,
        detail: 'GitHub Token 无效或已过期，请重新填写私有仓库访问令牌。',
      };
    }

    if (status === 403) {
      const remaining = headers?.get?.('x-ratelimit-remaining');
      const isRateLimit = remaining === '0';
      return {
        current_version: currentVersion,
        latest_version: null,
        tag_name: null,
        has_update: false,
        auth_required: !isRateLimit,
        has_token: hasToken,
        repo,
        platform: 'windows',
        can_self_update: process.platform === 'win32',
        release_title: null,
        release_notes: null,
        release_url: `https://github.com/${repo}/releases`,
        published_at: null,
        asset_name: null,
        asset_size: null,
        download_url: null,
        api_asset_url: null,
        checksum_url: null,
        checksum_api_url: null,
        detail: isRateLimit
          ? 'GitHub API 匿名请求频率已达上限，请稍后重试或配置 GitHub Token 提高限额。'
          : '访问仓库 Release 被拒绝，请检查仓库权限或配置 GitHub Token。',
      };
    }

    return {
      current_version: currentVersion,
      latest_version: null,
      tag_name: null,
      has_update: false,
      auth_required: !hasToken && !emptyPublicRepo,
      has_token: hasToken,
      repo,
      platform: 'windows',
      can_self_update: process.platform === 'win32',
      release_title: null,
      release_notes: null,
      release_url: `https://github.com/${repo}/releases`,
      published_at: null,
      asset_name: null,
      asset_size: null,
      download_url: null,
      api_asset_url: null,
      checksum_url: null,
      checksum_api_url: null,
      detail: emptyPublicRepo
        ? '当前仓库尚未发布任何 GitHub Release 版本。'
        : hasToken
        ? '未找到可用的 Release 版本，请确认仓库地址及发版标签。'
        : '未找到公开 Release；如为私有仓库，请展开下方设置填写 GitHub Token。',
    };
  }

  const tagName = String(release.tag_name || '').trim();
  const latestVersion = tagName.replace(/^[vV]/, '');
  const hasUpdate = isNewerVersion(currentVersion, tagName);
  const { primaryAsset, checksumAsset } = selectReleaseAssets(release.assets, 'windows');

  return {
    current_version: currentVersion,
    latest_version: latestVersion || null,
    tag_name: tagName || null,
    has_update: hasUpdate,
    auth_required: false,
    has_token: hasToken,
    repo,
    platform: 'windows',
    can_self_update: process.platform === 'win32',
    release_title: release.name || tagName || null,
    release_notes: release.body || null,
    release_url: release.html_url || `https://github.com/${repo}/releases`,
    published_at: release.published_at || null,
    asset_name: primaryAsset?.name || null,
    asset_size: typeof primaryAsset?.size === 'number' ? primaryAsset.size : null,
    download_url: primaryAsset?.browser_download_url || null,
    api_asset_url: primaryAsset?.url || null,
    checksum_url: checksumAsset?.browser_download_url || null,
    checksum_api_url: checksumAsset?.url || null,
    detail: hasUpdate
      ? primaryAsset
        ? `发现新版本 v${latestVersion}，支持自动校验并热替换升级。`
        : `发现新版本 v${latestVersion}，但当前 Release 未附带 Windows .exe 安装包，请前往 Release 页面查看。`
      : `当前 v${currentVersion} 已是最新版本。`,
  };
}

async function downloadAndApplyUpdate(onProgress, onBeforeExit) {
  if (updateInProgress) {
    throw new Error('已有更新任务正在进行中，请勿重复点击。');
  }
  updateInProgress = true;

  const emitProgress = (payload) => {
    try {
      onProgress?.(payload);
    } catch {
      // Ignore closed renderer
    }
  };

  let partPath = '';
  try {
    emitProgress({
      stage: 'checking',
      downloaded_bytes: 0,
      total_bytes: 0,
      percent: 2,
      message: '正在获取最新版本元数据...',
    });

    const raw = readRawSettings();
    const token = raw.github_token;
    const check = await checkAppUpdate();

    if (!check.has_update) {
      throw new Error(`当前 v${check.current_version} 已是最新版本，无需升级。`);
    }
    if (!check.download_url || !check.asset_name) {
      throw new Error('最新 Release 未包含可下载的 Windows 便携版 .exe 文件。');
    }

    const { portableExeFile, updatesDir } = getPortablePaths();
    fs.mkdirSync(updatesDir, { recursive: true });

    const safeAssetName = path.basename(check.asset_name);
    const stagedExePath = path.join(updatesDir, safeAssetName);
    partPath = `${stagedExePath}.part`;

    if (fs.existsSync(partPath)) {
      fs.unlinkSync(partPath);
    }

    const useApiAsset = Boolean(token && check.api_asset_url);
    const downloadEndpoint = useApiAsset ? check.api_asset_url : check.download_url;
    const downloadHeaders = useApiAsset
      ? buildGithubHeaders(token, 'application/octet-stream')
      : { 'User-Agent': `MoJian-Markdown/${getCurrentVersion()}` };

    emitProgress({
      stage: 'downloading',
      downloaded_bytes: 0,
      total_bytes: check.asset_size || 0,
      percent: 5,
      message: `正在下载 ${safeAssetName}...`,
    });

    const resp = await fetchWithRetry(
      downloadEndpoint,
      { method: 'GET', headers: downloadHeaders, redirect: 'follow' },
      '下载新版安装包失败',
      300000
    );

    if (!resp.ok || !resp.body) {
      throw new Error(`下载安装包失败，HTTP 状态码 ${resp.status}`);
    }

    const totalBytes =
      Number(resp.headers.get('content-length')) || check.asset_size || 0;
    const hasher = crypto.createHash('sha256');
    const writeStream = fs.createWriteStream(partPath);
    const reader = resp.body.getReader();

    let downloadedBytes = 0;
    let lastEmitAt = 0;
    let headerChunk = null;

    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        const buf = Buffer.from(value);
        if (!headerChunk) {
          headerChunk = buf.subarray(0, 2);
        }
        hasher.update(buf);
        downloadedBytes += buf.length;

        if (!writeStream.write(buf)) {
          await new Promise((resolve, reject) => {
            writeStream.once('drain', resolve);
            writeStream.once('error', reject);
          });
        }

        const now = Date.now();
        if (now - lastEmitAt >= 150) {
          lastEmitAt = now;
          const pct = totalBytes > 0 ? Math.min(89, Math.round((downloadedBytes / totalBytes) * 85) + 5) : 35;
          emitProgress({
            stage: 'downloading',
            downloaded_bytes: downloadedBytes,
            total_bytes: totalBytes,
            percent: pct,
            message: `正在下载 ${safeAssetName} (${(downloadedBytes / 1048576).toFixed(1)} MB${
              totalBytes > 0 ? ` / ${(totalBytes / 1048576).toFixed(1)} MB` : ''
            })`,
          });
        }
      }

      await new Promise((resolve, reject) => {
        writeStream.end((err) => (err ? reject(err) : resolve()));
      });
    } catch (err) {
      writeStream.destroy();
      throw err;
    }

    emitProgress({
      stage: 'verifying',
      downloaded_bytes: downloadedBytes,
      total_bytes: totalBytes || downloadedBytes,
      percent: 92,
      message: '正在执行体积、PE 文件头与 SHA-256 三重完整性校验...',
    });

    // Gate 1: Minimum size check
    if (downloadedBytes < MIN_INSTALLER_BYTES) {
      throw new Error(
        `安装包体积异常（仅 ${downloadedBytes} 字节，低于安全阈值 ${MIN_INSTALLER_BYTES} 字节），已中止更新。`
      );
    }

    // Gate 2: PE magic header "MZ"
    if (!verifyPeMagicHeader(headerChunk)) {
      throw new Error('安装包文件头校验失败（非有效 Windows PE 可执行文件），已中止更新。');
    }

    // Gate 3: SHA-256 verification against SHA256SUMS.txt
    const actualSha256 = hasher.digest('hex').toLowerCase();
    if (check.checksum_url || check.checksum_api_url) {
      const useApiChecksum = Boolean(token && check.checksum_api_url);
      const checksumEndpoint = useApiChecksum ? check.checksum_api_url : check.checksum_url;
      const checksumHeaders = useApiChecksum
        ? buildGithubHeaders(token, 'application/octet-stream')
        : { 'User-Agent': `MoJian-Markdown/${getCurrentVersion()}` };

      const sumResp = await fetchWithRetry(
        checksumEndpoint,
        { method: 'GET', headers: checksumHeaders, redirect: 'follow' },
        '拉取 SHA256SUMS.txt 校验文件失败',
        20000
      );
      if (!sumResp.ok) {
        throw new Error(`拉取 SHA256SUMS.txt 失败，HTTP 状态码 ${sumResp.status}`);
      }
      const sumText = await sumResp.text();
      const expectedSha256 = parseSha256ForAsset(sumText, safeAssetName);
      if (!expectedSha256) {
        throw new Error(`SHA256SUMS.txt 中未找到 ${safeAssetName} 对应的校验指纹，已中止更新。`);
      }
      if (expectedSha256 !== actualSha256) {
        throw new Error(
          `SHA-256 指纹不匹配（期望 ${expectedSha256.slice(0, 12)}...，实际 ${actualSha256.slice(0, 12)}...），已删除损坏文件。`
        );
      }
    }

    // Promote verified .part to staged exe
    if (fs.existsSync(stagedExePath)) {
      fs.unlinkSync(stagedExePath);
    }
    fs.renameSync(partPath, stagedExePath);
    partPath = '';

    // Dev-mode protection
    if (isDevProtectedEnvironment(portableExeFile)) {
      emitProgress({
        stage: 'done',
        downloaded_bytes: downloadedBytes,
        total_bytes: totalBytes || downloadedBytes,
        percent: 100,
        message: '开发态保护：安装包已通过三重校验并暂存，跳过主程序替换。',
      });
      return {
        will_restart: false,
        staged_path: stagedExePath,
        message: `开发态保护：已校验并暂存至 ${stagedExePath}，未覆盖开发运行环境。`,
      };
    }

    if (process.platform !== 'win32') {
      return {
        will_restart: false,
        staged_path: stagedExePath,
        message: `已校验并保存至 ${stagedExePath}，请手动替换运行。`,
      };
    }

    emitProgress({
      stage: 'applying',
      downloaded_bytes: downloadedBytes,
      total_bytes: totalBytes || downloadedBytes,
      percent: 98,
      message: '校验通过，正在准备安装更新并自动重启...',
    });

    const isNsisInstaller = /setup|installer/i.test(safeAssetName) || !portableExeFile;
    const targetExe = portableExeFile || process.execPath;
    const workDir = path.dirname(targetExe);
    const scriptPath = path.join(updatesDir, 'apply-update.ps1');
    const scriptBuffer = isNsisInstaller
      ? buildWindowsNsisUpdateScript({
          pid: process.pid,
          installerExe: stagedExePath,
          targetExe,
          workDir,
        })
      : buildWindowsSwapScript({
          pid: process.pid,
          targetExe,
          stagedExe: stagedExePath,
          workDir,
        });
    fs.writeFileSync(scriptPath, scriptBuffer);

    const sysRoot = process.env.SystemRoot || 'C:\\Windows';
    const cmdExe = path.join(sysRoot, 'System32', 'cmd.exe');
    const psExe = path.join(sysRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
    const launcherArgs = buildWindowsPsLauncherArgs(psExe, scriptPath);

    const child = spawn(cmdExe, launcherArgs, {
      detached: true,
      stdio: 'ignore',
      windowsHide: true,
      windowsVerbatimArguments: true,
    });
    child.unref();

    emitProgress({
      stage: 'applying',
      downloaded_bytes: downloadedBytes,
      total_bytes: totalBytes || downloadedBytes,
      percent: 100,
      message: '即将退出并重启至新版本...',
    });

    setTimeout(() => {
      try {
        onBeforeExit?.();
      } catch {
        // Ignore cleanup errors during shutdown
      }
      app.exit(0);
    }, 300);

    return {
      will_restart: true,
      staged_path: stagedExePath,
      message: '更新包已校验完毕，正在重启并应用新版本...',
    };
  } catch (err) {
    if (partPath && fs.existsSync(partPath)) {
      try {
        fs.unlinkSync(partPath);
      } catch {
        // Ignore cleanup failure
      }
    }
    throw err;
  } finally {
    updateInProgress = false;
  }
}

async function openExternalUrl(rawUrl) {
  if (!isAllowedExternalUrl(rawUrl)) {
    throw new Error('安全策略拦截：仅允许打开 https://github.com/ 链接。');
  }
  await shell.openExternal(rawUrl);
  return true;
}

module.exports = {
  getUpdaterSettings,
  saveUpdaterSettings,
  checkAppUpdate,
  downloadAndApplyUpdate,
  openExternalUrl,
};
