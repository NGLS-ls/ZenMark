import type {
  ApplyUpdateResult,
  SaveUpdaterSettingsPayload,
  UpdateCheckResult,
  UpdateProgressPayload,
  UpdaterSettingsView,
} from '../types/updater';
import {
  DEFAULT_GITHUB_REPO,
  DEFAULT_RELAYHUB_APP_SLUG,
  DEFAULT_RELAYHUB_BASE_URL,
  DEFAULT_RELAYHUB_CHANNEL,
  DEFAULT_UPDATE_PROVIDER,
  detectClientPlatform,
  formatErrorChain,
  isAllowedExternalUrl,
  isAllowedRelayHubUrl,
  isNewerVersion,
  parseRelayHubUpdateResponse,
  selectReleaseAssets,
  validateRepoSlug,
  type RelayHubUpdateResponseLite,
} from '../utils/updaterLogic';

function isAllowedGithubApiAssetUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    return (
      parsed.protocol === 'https:' &&
      parsed.hostname === 'api.github.com' &&
      /^\/repos\/[^/]+\/[^/]+\/releases\/assets\/\d+$/i.test(parsed.pathname)
    );
  } catch {
    return false;
  }
}

declare const __APP_VERSION__: string | undefined;
declare const __DEFAULT_GITHUB_REPO__: string | undefined;

const WEB_PROVIDER_KEY = 'mojian_updater_provider_v1';
const WEB_REPO_KEY = 'mojian_updater_repo_v1';
const WEB_TOKEN_KEY = 'mojian_updater_token_v1';

interface GithubReleaseResponse {
  tag_name?: string;
  name?: string;
  body?: string;
  html_url?: string;
  published_at?: string;
  draft?: boolean;
  assets?: Array<{
    name?: string;
    size?: number;
    browser_download_url?: string;
    url?: string;
  }>;
}

function getBuildVersion(): string {
  try {
    if (typeof __APP_VERSION__ === 'string' && __APP_VERSION__.trim()) {
      return __APP_VERSION__.trim();
    }
  } catch {
    // Fallback when running outside Vite define
  }
  return '1.0.0';
}

function getDefaultRepo(): string {
  try {
    if (typeof __DEFAULT_GITHUB_REPO__ === 'string' && __DEFAULT_GITHUB_REPO__.trim()) {
      return __DEFAULT_GITHUB_REPO__.trim();
    }
  } catch {
    // Fallback
  }
  return DEFAULT_GITHUB_REPO;
}

function getElectronUpdater() {
  if (typeof window !== 'undefined' && window.mojianDesktop?.updater) {
    return window.mojianDesktop.updater;
  }
  return null;
}

function readWebUpdaterConfig(): { provider: 'relayhub' | 'github'; repo: string; token: string } {
  let provider: 'relayhub' | 'github' = DEFAULT_UPDATE_PROVIDER;
  let repo = getDefaultRepo();
  let token = '';
  try {
    const savedProvider = localStorage.getItem(WEB_PROVIDER_KEY);
    if (savedProvider === 'github') {
      provider = 'github';
    }
  } catch {
    provider = DEFAULT_UPDATE_PROVIDER;
  }
  try {
    const savedRepo = localStorage.getItem(WEB_REPO_KEY);
    if (savedRepo) {
      repo = validateRepoSlug(savedRepo);
    }
  } catch {
    repo = getDefaultRepo();
  }
  try {
    token = (sessionStorage.getItem(WEB_TOKEN_KEY) || localStorage.getItem(WEB_TOKEN_KEY) || '').trim();
  } catch {
    token = '';
  }
  return { provider, repo, token };
}

async function fetchWithRetry(url: string, init: RequestInit, label: string): Promise<Response> {
  const backoffs = [500, 1200];
  for (let attempt = 0; attempt <= backoffs.length; attempt++) {
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(new Error('请求超时')), 20000);
    try {
      const resp = await fetch(url, { ...init, signal: controller.signal });
      window.clearTimeout(timer);
      return resp;
    } catch (err) {
      window.clearTimeout(timer);
      if (attempt < backoffs.length) {
        await new Promise((resolve) => window.setTimeout(resolve, backoffs[attempt]));
      } else {
        throw new Error(`${label}: ${formatErrorChain(err)}`);
      }
    }
  }
  throw new Error(`${label}: 请求失败`);
}

export async function getUpdaterSettings(): Promise<UpdaterSettingsView> {
  const desktop = getElectronUpdater();
  if (desktop) {
    return desktop.getSettings();
  }
  const { provider, repo, token } = readWebUpdaterConfig();
  return {
    current_version: getBuildVersion(),
    provider,
    relayhub_base_url: DEFAULT_RELAYHUB_BASE_URL,
    relayhub_app_slug: DEFAULT_RELAYHUB_APP_SLUG,
    relayhub_channel: DEFAULT_RELAYHUB_CHANNEL,
    repo,
    has_token: Boolean(token),
    platform: detectClientPlatform(),
    can_self_update: false,
  };
}

export async function saveUpdaterSettings(
  payload: SaveUpdaterSettingsPayload
): Promise<UpdaterSettingsView> {
  const desktop = getElectronUpdater();
  if (desktop) {
    return desktop.saveSettings(payload);
  }
  const repo = validateRepoSlug(payload.repo || getDefaultRepo());
  try {
    if (payload.provider) {
      localStorage.setItem(WEB_PROVIDER_KEY, payload.provider === 'github' ? 'github' : 'relayhub');
    }
    localStorage.setItem(WEB_REPO_KEY, repo);
    if (payload.clear_token) {
      localStorage.removeItem(WEB_TOKEN_KEY);
      sessionStorage.removeItem(WEB_TOKEN_KEY);
    } else if (payload.github_token && payload.github_token.trim()) {
      // Keep PAT scoped to sessionStorage on Web/Android instead of persisting indefinitely in localStorage
      sessionStorage.setItem(WEB_TOKEN_KEY, payload.github_token.trim());
      localStorage.removeItem(WEB_TOKEN_KEY);
    }
  } catch {
    throw new Error('浏览器存储受限，无法保存更新仓库配置');
  }
  return getUpdaterSettings();
}

export async function checkAppUpdate(): Promise<UpdateCheckResult> {
  const desktop = getElectronUpdater();
  if (desktop) {
    return desktop.checkUpdate();
  }

  const { provider, repo, token } = readWebUpdaterConfig();
  if (provider === 'github') {
    return checkAppUpdateGithub(repo, token);
  }
  return checkAppUpdateRelayHub(repo, token);
}

async function checkAppUpdateRelayHub(repo: string, token: string): Promise<UpdateCheckResult> {
  const currentVersion = getBuildVersion();
  const platform = detectClientPlatform();
  const queryPlatform = platform === 'android' ? 'android' : 'windows';
  const installMode = platform === 'android' ? 'apk' : 'installer';
  const baseUrl = DEFAULT_RELAYHUB_BASE_URL.replace(/\/+$/, '');
  const endpoint =
    `${baseUrl}/api/v1/updates/${encodeURIComponent(DEFAULT_RELAYHUB_APP_SLUG)}/latest` +
    `?current_version=${encodeURIComponent(currentVersion)}&channel=${encodeURIComponent(DEFAULT_RELAYHUB_CHANNEL)}` +
    `&platform=${queryPlatform}&install_mode=${installMode}`;

  if (!isAllowedRelayHubUrl(endpoint)) {
    throw new Error('安全策略拦截：RelayHub 更新地址不在受信任域名白名单内。');
  }

  const resp = await fetchWithRetry(
    endpoint,
    { method: 'GET', headers: { Accept: 'application/json' } },
    '查询 RelayHub 更新失败'
  );

  if (resp.status === 401 || resp.status === 403) {
    return parseRelayHubUpdateResponse(
      { status: 'auth_required', error: `更新源需要鉴权访问（HTTP ${resp.status}）。` },
      { currentVersion, platform, baseUrl, repo, hasToken: Boolean(token) }
    );
  }
  if (resp.status === 404) {
    return parseRelayHubUpdateResponse(
      { status: 'no_release' },
      { currentVersion, platform, baseUrl, repo, hasToken: Boolean(token) }
    );
  }
  if (!resp.ok) {
    throw new Error(`RelayHub 更新服务返回异常状态（HTTP ${resp.status}）。`);
  }
  const data = (await resp.json()) as RelayHubUpdateResponseLite;
  return parseRelayHubUpdateResponse(data, { currentVersion, platform, baseUrl, repo, hasToken: Boolean(token) });
}

// Preserved GitHub Releases backend check (hidden from frontend UI by default).
async function checkAppUpdateGithub(repo: string, token: string): Promise<UpdateCheckResult> {
  const hasToken = Boolean(token);
  const currentVersion = getBuildVersion();
  const platform = detectClientPlatform();
  const headers: Record<string, string> = {
    Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28',
  };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }

  let release: GithubReleaseResponse | null = null;
  let status = 0;
  let emptyPublicRepo = false;
  let rateLimited = false;

  const latestResp = await fetchWithRetry(
    `https://api.github.com/repos/${repo}/releases/latest`,
    { method: 'GET', headers },
    '查询 GitHub Releases 失败'
  );
  status = latestResp.status;
  rateLimited = latestResp.headers.get('x-ratelimit-remaining') === '0';

  if (latestResp.ok) {
    release = (await latestResp.json()) as GithubReleaseResponse;
  } else if (latestResp.status === 404) {
    const listResp = await fetchWithRetry(
      `https://api.github.com/repos/${repo}/releases?per_page=5`,
      { method: 'GET', headers },
      '回退查询 GitHub Releases 列表失败'
    );
    status = listResp.status;
    rateLimited = listResp.headers.get('x-ratelimit-remaining') === '0';
    if (listResp.ok) {
      const releases = (await listResp.json()) as GithubReleaseResponse[];
      const firstPublished = Array.isArray(releases) ? releases.find((r) => r && !r.draft) : null;
      if (firstPublished) {
        release = firstPublished;
      } else {
        emptyPublicRepo = true;
      }
    }
  }

  if (!release) {
    if (status === 401) {
      return {
        current_version: currentVersion,
        latest_version: null,
        tag_name: null,
        has_update: false,
        auth_required: true,
        status: 'auth_required',
        has_token: hasToken,
        repo,
        platform,
        can_self_update: false,
        release_title: null,
        release_notes: null,
        release_url: `https://github.com/${repo}/releases`,
        published_at: null,
        asset_name: null,
        asset_size: null,
        download_url: null,
        checksum_url: null,
        detail: 'GitHub Token 无效或已过期，请重新填写。',
      };
    }

    if (status === 403) {
      return {
        current_version: currentVersion,
        latest_version: null,
        tag_name: null,
        has_update: false,
        auth_required: !rateLimited,
        status: rateLimited ? 'rate_limited' : 'auth_required',
        has_token: hasToken,
        repo,
        platform,
        can_self_update: false,
        release_title: null,
        release_notes: null,
        release_url: `https://github.com/${repo}/releases`,
        published_at: null,
        asset_name: null,
        asset_size: null,
        download_url: null,
        checksum_url: null,
        detail: rateLimited
          ? 'GitHub API 匿名请求频率已达上限，请稍后再试或配置 GitHub Token。'
          : '访问仓库 Release 被拒绝，请检查权限或配置 GitHub Token。',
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
      platform,
      can_self_update: false,
      release_title: null,
      release_notes: null,
      release_url: `https://github.com/${repo}/releases`,
      published_at: null,
      asset_name: null,
      asset_size: null,
      download_url: null,
      checksum_url: null,
      detail: emptyPublicRepo
        ? '当前仓库尚未发布任何 GitHub Release 版本。'
        : hasToken
          ? '未找到可用的 Release 版本，请确认仓库地址与发版状态。'
          : '未找到公开 Release；若为私有仓库，请展开下方设置配置 GitHub Token。',
    };
  }

  const tagName = String(release.tag_name || '').trim();
  const latestVersion = tagName.replace(/^[vV]/, '');
  const hasUpdate = isNewerVersion(currentVersion, tagName);
  const targetPlatform = platform === 'android' ? 'android' : 'windows';
  const { primaryAsset, checksumAsset } = selectReleaseAssets(release.assets, targetPlatform);

  return {
    current_version: currentVersion,
    latest_version: latestVersion || null,
    tag_name: tagName || null,
    has_update: hasUpdate,
    auth_required: false,
    status: hasUpdate ? 'update_available' : 'up_to_date',
    has_token: hasToken,
    repo,
    platform,
    can_self_update: false,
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
        ? platform === 'android'
          ? `发现新版本 v${latestVersion}，可立即下载新版 APK 安装覆盖升级。`
          : `发现新版本 v${latestVersion}，可点击下载 Windows 安装包或前往 Release 页。`
        : `发现新版本 v${latestVersion}，请前往 Release 页面下载对应平台安装包。`
      : `当前 v${currentVersion} 已是最新版本。`,
  };
}

export async function downloadAndApplyUpdate(
  fallbackDownloadUrl?: string | null,
  options?: {
    apiAssetUrl?: string | null;
    assetName?: string | null;
  }
): Promise<ApplyUpdateResult> {
  const desktop = getElectronUpdater();
  if (desktop) {
    return desktop.downloadAndApply();
  }

  const { token } = readWebUpdaterConfig();
  const apiAssetUrl = options?.apiAssetUrl?.trim() || '';

  // For private GitHub repositories on Web/Android, browser_download_url returns 404 without session cookies;
  // fetch via GitHub API asset endpoint with Bearer Token and trigger a local Blob download.
  if (token && apiAssetUrl && isAllowedGithubApiAssetUrl(apiAssetUrl)) {
    const resp = await fetchWithRetry(
      apiAssetUrl,
      {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: 'application/octet-stream',
          'X-GitHub-Api-Version': '2022-11-28',
        },
      },
      '下载私有仓库更新安装包失败'
    );
    if (!resp.ok) {
      throw new Error(`私有仓库资产下载失败（HTTP ${resp.status}），请检查 GitHub Token 权限。`);
    }
    const blob = await resp.blob();
    const blobUrl = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = blobUrl;
    a.download = (options?.assetName || 'MoJian-Update-Package').replace(/[<>:"/\\|?*]/g, '_');
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(blobUrl), 15000);
    return {
      will_restart: false,
      message: '已通过鉴权通道下载新版安装包，下载完成后请打开安装覆盖升级。',
    };
  }

  if (!fallbackDownloadUrl || !isAllowedExternalUrl(fallbackDownloadUrl)) {
    throw new Error('安全策略拦截：仅允许从受信任的 RelayHub 或 GitHub HTTPS 地址下载安装包。');
  }
  window.open(fallbackDownloadUrl, '_blank', 'noopener,noreferrer');
  return {
    will_restart: false,
    message: '已触发新版安装包下载，下载完成后请打开安装覆盖升级。',
  };
}

export async function openExternalReleaseUrl(url: string): Promise<boolean> {
  if (!isAllowedExternalUrl(url)) {
    throw new Error('安全策略拦截：仅允许打开受信任的 RelayHub 或 GitHub HTTPS 链接。');
  }
  const desktop = getElectronUpdater();
  if (desktop) {
    return desktop.openExternalUrl(url);
  }
  window.open(url, '_blank', 'noopener,noreferrer');
  return true;
}

export function subscribeUpdateProgress(
  callback: (payload: UpdateProgressPayload) => void
): () => void {
  const desktop = getElectronUpdater();
  if (desktop) {
    return desktop.onProgress(callback);
  }
  return () => {};
}
