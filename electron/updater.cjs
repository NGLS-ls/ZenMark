const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { spawn } = require('child_process');
const { app, net, shell, safeStorage } = require('electron');
const {
  DEFAULT_UPDATE_PROVIDER,
  DEFAULT_RELAYHUB_BASE_URL,
  DEFAULT_RELAYHUB_APP_SLUG,
  DEFAULT_RELAYHUB_CHANNEL,
  DEFAULT_GITHUB_REPO,
  MIN_INSTALLER_BYTES,
  MAX_INSTALLER_BYTES,
  normalizeUpdateProvider,
  validateRelayHubSlug,
  normalizeRelayHubChannel,
  validateRepoSlug,
  isNewerVersion,
  selectReleaseAssets,
  parseRelayHubUpdateResponse,
  parseSha256ForAsset,
  verifyPeMagicHeader,
  isAllowedRelayHubUrl,
  isAllowedExternalUrl,
  isAllowedGithubDownloadUrl,
  formatErrorChain,
  buildWindowsPsLauncherArgs,
  buildWindowsSwapScript,
  buildWindowsNsisUpdateScript,
  sanitizeSettingsForRenderer,
} = require('./updaterCore.cjs');

let updateInProgress = false;
const STREAM_CHUNK_TIMEOUT_MS = 30_000;

function getCurrentPlatform() {
  return process.platform === 'win32' ? 'windows' : process.platform;
}

function cleanupStaleBackups() {
  try {
    const portableExe = process.env.PORTABLE_EXECUTABLE_FILE || '';
    if (portableExe) {
      const bakPath = `${portableExe}.bak`;
      if (fs.existsSync(bakPath)) {
        fs.unlinkSync(bakPath);
      }
    }
  } catch {
    // Ignore cleanup errors on startup
  }
}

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
  const envProvider = process.env.ZENMARK_UPDATE_PROVIDER
    ? normalizeUpdateProvider(process.env.ZENMARK_UPDATE_PROVIDER)
    : null;
  const defaults = {
    provider: envProvider || DEFAULT_UPDATE_PROVIDER,
    relayhub_base_url: DEFAULT_RELAYHUB_BASE_URL,
    relayhub_app_slug: DEFAULT_RELAYHUB_APP_SLUG,
    relayhub_channel: DEFAULT_RELAYHUB_CHANNEL,
    repo: DEFAULT_GITHUB_REPO,
    github_token: '',
  };
  try {
    if (!fs.existsSync(settingsPath)) {
      return defaults;
    }
    const parsed = JSON.parse(fs.readFileSync(settingsPath, 'utf8'));
    const provider = envProvider || normalizeUpdateProvider(parsed?.provider);
    const relayhub_base_url =
      parsed && typeof parsed.relayhub_base_url === 'string' && isAllowedRelayHubUrl(parsed.relayhub_base_url)
        ? parsed.relayhub_base_url.trim().replace(/\/+$/, '')
        : DEFAULT_RELAYHUB_BASE_URL;
    let relayhub_app_slug = DEFAULT_RELAYHUB_APP_SLUG;
    if (parsed && typeof parsed.relayhub_app_slug === 'string' && parsed.relayhub_app_slug.trim()) {
      try {
        relayhub_app_slug = validateRelayHubSlug(parsed.relayhub_app_slug);
      } catch {
        relayhub_app_slug = DEFAULT_RELAYHUB_APP_SLUG;
      }
    }
    const relayhub_channel = normalizeRelayHubChannel(parsed?.relayhub_channel);

    let repo = DEFAULT_GITHUB_REPO;
    if (parsed && typeof parsed.repo === 'string' && parsed.repo.trim()) {
      try {
        repo = validateRepoSlug(parsed.repo);
      } catch {
        repo = DEFAULT_GITHUB_REPO;
      }
    }
    let github_token = '';
    if (
      parsed &&
      typeof parsed.github_token_enc === 'string' &&
      parsed.github_token_enc.trim() &&
      safeStorage?.isEncryptionAvailable?.()
    ) {
      try {
        github_token = safeStorage
          .decryptString(Buffer.from(parsed.github_token_enc, 'base64'))
          .trim();
      } catch {
        github_token = '';
      }
    } else if (parsed && typeof parsed.github_token === 'string') {
      github_token = parsed.github_token.trim();
    }
    return { provider, relayhub_base_url, relayhub_app_slug, relayhub_channel, repo, github_token };
  } catch {
    return defaults;
  }
}

function writeRawSettings(nextSettings) {
  const { dataDir, settingsPath } = getPortablePaths();
  fs.mkdirSync(dataDir, { recursive: true });
  const toPersist = {
    provider: normalizeUpdateProvider(nextSettings.provider),
    relayhub_base_url: nextSettings.relayhub_base_url || DEFAULT_RELAYHUB_BASE_URL,
    relayhub_app_slug: nextSettings.relayhub_app_slug || DEFAULT_RELAYHUB_APP_SLUG,
    relayhub_channel: normalizeRelayHubChannel(nextSettings.relayhub_channel),
    repo: nextSettings.repo,
  };
  const token = typeof nextSettings.github_token === 'string' ? nextSettings.github_token.trim() : '';
  if (token) {
    if (safeStorage?.isEncryptionAvailable?.()) {
      toPersist.github_token_enc = safeStorage.encryptString(token).toString('base64');
    } else {
      toPersist.github_token = token;
    }
  }
  const tmpPath = `${settingsPath}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(toPersist, null, 2), { encoding: 'utf8', mode: 0o600 });
  fs.renameSync(tmpPath, settingsPath);
}

function getUpdaterSettings() {
  const raw = readRawSettings();
  return sanitizeSettingsForRenderer(raw, {
    currentVersion: getCurrentVersion(),
    platform: getCurrentPlatform(),
    canSelfUpdate: process.platform === 'win32',
  });
}

function saveUpdaterSettings(payload) {
  const current = readRawSettings();
  const provider = payload?.provider
    ? normalizeUpdateProvider(payload.provider)
    : current.provider;
  const relayhub_base_url =
    typeof payload?.relayhub_base_url === 'string' && payload.relayhub_base_url.trim()
      ? (() => {
          const clean = payload.relayhub_base_url.trim().replace(/\/+$/, '');
          if (!isAllowedRelayHubUrl(clean)) {
            throw new Error('RelayHub 地址必须为受信任域名下的 HTTPS URL。');
          }
          return clean;
        })()
      : current.relayhub_base_url;
  const relayhub_app_slug =
    typeof payload?.relayhub_app_slug === 'string' && payload.relayhub_app_slug.trim()
      ? validateRelayHubSlug(payload.relayhub_app_slug)
      : current.relayhub_app_slug;
  const relayhub_channel = payload?.relayhub_channel
    ? normalizeRelayHubChannel(payload.relayhub_channel)
    : current.relayhub_channel;
  const repo = validateRepoSlug(payload?.repo || current.repo || DEFAULT_GITHUB_REPO);
  let github_token = current.github_token;

  if (payload?.clear_token) {
    github_token = '';
  } else if (typeof payload?.github_token === 'string' && payload.github_token.trim()) {
    github_token = payload.github_token.trim();
  }

  writeRawSettings({ provider, relayhub_base_url, relayhub_app_slug, relayhub_channel, repo, github_token });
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

async function checkAppUpdateRelayHub(raw) {
  const currentVersion = getCurrentVersion();
  const currentPlatform = getCurrentPlatform();
  const { portableExeFile } = getPortablePaths();
  const baseUrl = String(raw.relayhub_base_url || DEFAULT_RELAYHUB_BASE_URL).trim().replace(/\/+$/, '');
  const slug = raw.relayhub_app_slug || DEFAULT_RELAYHUB_APP_SLUG;
  const channel = raw.relayhub_channel || DEFAULT_RELAYHUB_CHANNEL;
  const installMode = portableExeFile ? 'portable' : 'installer';
  const endpoint =
    `${baseUrl}/api/v1/updates/${encodeURIComponent(slug)}/latest` +
    `?current_version=${encodeURIComponent(currentVersion)}&channel=${encodeURIComponent(channel)}` +
    `&platform=windows&arch=amd64&install_mode=${installMode}`;

  if (!isAllowedRelayHubUrl(endpoint)) {
    throw new Error('安全策略拦截：RelayHub 更新地址不在受信任域名白名单内。');
  }

  const resp = await fetchWithRetry(
    endpoint,
    {
      method: 'GET',
      headers: {
        Accept: 'application/json',
        'User-Agent': `MoJian-Markdown/${currentVersion}`,
      },
    },
    '查询 RelayHub 最新版本失败'
  );

  if (resp.status === 401 || resp.status === 403) {
    return parseRelayHubUpdateResponse(
      { status: 'auth_required', error: `更新源需要鉴权访问（HTTP ${resp.status}）。` },
      {
        currentVersion,
        platform: currentPlatform,
        canSelfUpdate: process.platform === 'win32',
        baseUrl,
        repo: raw.repo,
        hasToken: Boolean(raw.github_token),
        isPortable: Boolean(portableExeFile),
      }
    );
  }
  if (resp.status === 404) {
    return parseRelayHubUpdateResponse(
      { status: 'no_release' },
      {
        currentVersion,
        platform: currentPlatform,
        canSelfUpdate: process.platform === 'win32',
        baseUrl,
        repo: raw.repo,
        hasToken: Boolean(raw.github_token),
        isPortable: Boolean(portableExeFile),
      }
    );
  }
  if (!resp.ok) {
    throw new Error(`RelayHub 更新服务返回异常状态（HTTP ${resp.status}）。`);
  }

  const data = await resp.json();
  return parseRelayHubUpdateResponse(data, {
    currentVersion,
    platform: currentPlatform,
    canSelfUpdate: process.platform === 'win32',
    baseUrl,
    repo: raw.repo,
    hasToken: Boolean(raw.github_token),
    isPortable: Boolean(portableExeFile),
  });
}

async function checkAppUpdate() {
  const raw = readRawSettings();
  if (raw.provider === 'github') {
    return checkAppUpdateGithub(raw);
  }
  return checkAppUpdateRelayHub(raw);
}

// Preserved GitHub Releases update checker (hidden from frontend UI by default).
async function checkAppUpdateGithub(raw) {
  const repo = validateRepoSlug(raw.repo);
  const token = raw.github_token;
  const hasToken = Boolean(token);
  const currentVersion = getCurrentVersion();
  const currentPlatform = getCurrentPlatform();
  const { portableExeFile } = getPortablePaths();

  const { status, release, emptyPublicRepo, headers } = await fetchLatestRelease(repo, token);

  if (!release) {
    if (status === 401) {
      return {
        current_version: currentVersion,
        latest_version: null,
        tag_name: null,
        has_update: false,
        auth_required: true,
        provider: 'github',
        status: 'auth_required',
        has_token: hasToken,
        repo,
        platform: currentPlatform,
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
        status: isRateLimit ? 'rate_limited' : 'auth_required',
        has_token: hasToken,
        repo,
        platform: currentPlatform,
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
      status: !hasToken && !emptyPublicRepo ? 'auth_required' : 'error',
      has_token: hasToken,
      repo,
      platform: currentPlatform,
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
  const { primaryAsset, checksumAsset } = selectReleaseAssets(release.assets, 'windows', {
    isPortable: Boolean(portableExeFile),
  });

  return {
    current_version: currentVersion,
    latest_version: latestVersion || null,
    tag_name: tagName || null,
    has_update: hasUpdate,
    auth_required: false,
    provider: 'github',
    status: hasUpdate ? 'update_available' : 'up_to_date',
    has_token: hasToken,
    repo,
    platform: currentPlatform,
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
        ? `发现新版本 v${latestVersion}，支持自动校验并自动安装升级。`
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
  let willRestart = false;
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
      throw new Error('最新 Release 未包含可下载的 Windows 安装包文件。');
    }
    if (!check.checksum_url && !check.checksum_api_url) {
      throw new Error('安全策略拦截：当前 Release 缺少 SHA256SUMS.txt 校验文件，已中止自动更新。');
    }

    const { portableExeFile, updatesDir } = getPortablePaths();
    const safeAssetName = path.basename(check.asset_name);
    const isPortableRuntime = Boolean(portableExeFile);
    const assetIsNsis = /setup|installer/i.test(safeAssetName);
    const assetIsPortable = /portable/i.test(safeAssetName);

    if (isPortableRuntime && assetIsNsis && !assetIsPortable) {
      throw new Error('当前为便携版运行环境，但最新版本仅提供安装版程序，请前往 Release 页面手动下载安装。');
    }
    if (!isPortableRuntime && assetIsPortable && !assetIsNsis) {
      throw new Error('当前为安装版运行环境，但最新版本仅提供便携版程序，请前往 Release 页面手动下载。');
    }

    fs.mkdirSync(updatesDir, { recursive: true });
    const stagedExePath = path.join(updatesDir, safeAssetName);
    partPath = `${stagedExePath}.part`;

    if (fs.existsSync(partPath)) {
      fs.unlinkSync(partPath);
    }

    const isGithub = check.provider === 'github';
    const useApiAsset = Boolean(isGithub && token && check.api_asset_url);
    const downloadEndpoint = useApiAsset ? check.api_asset_url : check.download_url;
    if (isGithub) {
      if (!isAllowedGithubDownloadUrl(downloadEndpoint)) {
        throw new Error('安全策略拦截：安装包下载地址不在受信任的 GitHub 域名白名单内。');
      }
    } else if (!isAllowedRelayHubUrl(downloadEndpoint)) {
      throw new Error('安全策略拦截：安装包下载地址不在受信任的 RelayHub 域名白名单内。');
    }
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
    if (totalBytes > MAX_INSTALLER_BYTES) {
      throw new Error('安装包声明体积超过安全上限（500 MB），已中止更新。');
    }

    const hasher = crypto.createHash('sha256');
    const writeStream = fs.createWriteStream(partPath);
    let streamError = null;
    writeStream.on('error', (err) => {
      streamError = err;
    });
    const reader = resp.body.getReader();

    let downloadedBytes = 0;
    let lastEmitAt = 0;
    const headerBytes = [];

    const readNextChunkWithTimeout = async () => {
      let timer;
      try {
        return await Promise.race([
          reader.read(),
          new Promise((_, reject) => {
            timer = setTimeout(
              () => reject(new Error(`下载流空闲超时 (${STREAM_CHUNK_TIMEOUT_MS}ms)`)),
              STREAM_CHUNK_TIMEOUT_MS
            );
          }),
        ]);
      } finally {
        clearTimeout(timer);
      }
    };

    try {
      while (true) {
        if (streamError) throw streamError;
        const { done, value } = await readNextChunkWithTimeout();
        if (done) break;
        const buf = Buffer.from(value);
        if (headerBytes.length < 2) {
          for (let i = 0; i < buf.length && headerBytes.length < 2; i++) {
            headerBytes.push(buf[i]);
          }
        }
        hasher.update(buf);
        downloadedBytes += buf.length;
        if (downloadedBytes > MAX_INSTALLER_BYTES) {
          throw new Error('下载文件体积超过安全上限（500 MB），已中止更新。');
        }

        if (!writeStream.write(buf)) {
          await new Promise((resolve, reject) => {
            const onDrain = () => {
              writeStream.removeListener('error', onErr);
              resolve();
            };
            const onErr = (err) => {
              writeStream.removeListener('drain', onDrain);
              reject(err);
            };
            writeStream.once('drain', onDrain);
            writeStream.once('error', onErr);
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

      if (streamError) throw streamError;
      await new Promise((resolve, reject) => {
        writeStream.end((err) => (err ? reject(err) : resolve()));
      });
    } catch (err) {
      try {
        await reader.cancel();
      } catch {
        // Ignore reader cancel errors
      }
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
    if (!verifyPeMagicHeader(Buffer.from(headerBytes))) {
      throw new Error('安装包文件头校验失败（非有效 Windows PE 可执行文件），已中止更新。');
    }

    // Gate 3: Mandatory SHA-256 verification against SHA256SUMS.txt
    const actualSha256 = hasher.digest('hex').toLowerCase();
    const useApiChecksum = Boolean(isGithub && token && check.checksum_api_url);
    const checksumEndpoint = useApiChecksum ? check.checksum_api_url : check.checksum_url;
    if (isGithub) {
      if (!isAllowedGithubDownloadUrl(checksumEndpoint)) {
        throw new Error('安全策略拦截：校验文件下载地址不在受信任的 GitHub 域名白名单内。');
      }
    } else if (!isAllowedRelayHubUrl(checksumEndpoint)) {
      throw new Error('安全策略拦截：校验文件下载地址不在受信任的 RelayHub 域名白名单内。');
    }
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
    if (check.expected_sha256 && check.expected_sha256 !== expectedSha256) {
      throw new Error('发布元数据与 SHA256SUMS.txt 校验指纹不一致，已中止更新。');
    }
    if (expectedSha256 !== actualSha256) {
      throw new Error(
        `SHA-256 指纹不匹配（期望 ${expectedSha256.slice(0, 12)}...，实际 ${actualSha256.slice(0, 12)}...），已删除损坏文件。`
      );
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

    const isNsisInstaller = !isPortableRuntime;
    const targetExe = portableExeFile || process.execPath;
    const workDir = path.dirname(targetExe);
    const scriptPath = path.join(updatesDir, 'apply-update.ps1');
    const scriptBuffer = isNsisInstaller
      ? buildWindowsNsisUpdateScript({
          pid: process.pid,
          installerExe: stagedExePath,
          targetExe,
          workDir,
          expectedSha256: actualSha256,
        })
      : buildWindowsSwapScript({
          pid: process.pid,
          targetExe,
          stagedExe: stagedExePath,
          workDir,
          expectedSha256: actualSha256,
        });
    fs.writeFileSync(scriptPath, scriptBuffer);

    const sysRoot = process.env.SystemRoot || 'C:\\Windows';
    const cmdExe = path.join(sysRoot, 'System32', 'cmd.exe');
    const psExe = path.join(sysRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
    const launcherArgs = buildWindowsPsLauncherArgs(psExe);

    const child = spawn(cmdExe, launcherArgs, {
      detached: true,
      stdio: 'ignore',
      windowsHide: true,
      windowsVerbatimArguments: true,
      env: { ...process.env, ZENMARK_UPDATE_SCRIPT: scriptPath },
    });
    child.unref();

    emitProgress({
      stage: 'applying',
      downloaded_bytes: downloadedBytes,
      total_bytes: totalBytes || downloadedBytes,
      percent: 100,
      message: '即将退出并重启至新版本...',
    });

    willRestart = true;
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
    if (!willRestart) {
      updateInProgress = false;
    }
  }
}

async function openExternalUrl(rawUrl) {
  if (!isAllowedExternalUrl(rawUrl)) {
    throw new Error('安全策略拦截：仅允许打开受信任的 RelayHub 或 GitHub HTTPS 链接。');
  }
  const canonical = new URL(String(rawUrl).trim()).toString();
  await shell.openExternal(canonical);
  return true;
}

module.exports = {
  getUpdaterSettings,
  saveUpdaterSettings,
  checkAppUpdate,
  downloadAndApplyUpdate,
  openExternalUrl,
  cleanupStaleBackups,
};
