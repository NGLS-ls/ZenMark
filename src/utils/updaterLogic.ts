import type { UpdateCheckResult, UpdaterPlatform, UpdaterProvider } from '../types/updater';

export const DEFAULT_UPDATE_PROVIDER: UpdaterProvider = 'relayhub';
export const DEFAULT_RELAYHUB_BASE_URL = 'https://sz.nglsls.site/ae/dashbord';
export const DEFAULT_RELAYHUB_APP_SLUG = 'zenmark';
export const DEFAULT_RELAYHUB_CHANNEL = 'stable';
export const DEFAULT_RELAYHUB_ALLOWED_HOST = 'sz.nglsls.site';
export const DEFAULT_GITHUB_REPO = 'NGLS-ls/ZenMark';

export interface RelayHubAssetLite {
  filename?: string;
  size_bytes?: number;
  sha256?: string;
  platform?: string;
  arch?: string;
  install_mode?: string;
  download_url?: string;
}

export interface RelayHubUpdateResponseLite {
  status?: string;
  has_update?: boolean;
  latest_version?: string;
  tag_name?: string;
  title?: string;
  release_notes?: string;
  published_at?: string;
  sha256sums_url?: string;
  matched_asset?: RelayHubAssetLite | null;
  assets?: RelayHubAssetLite[];
  error?: string;
}

export function isAllowedRelayHubUrl(
  rawUrl: string,
  allowedHost: string = DEFAULT_RELAYHUB_ALLOWED_HOST
): boolean {
  try {
    const parsed = new URL(String(rawUrl || '').trim());
    if (parsed.protocol !== 'https:') return false;
    if (parsed.username || parsed.password) return false;
    return parsed.hostname.toLowerCase() === allowedHost.toLowerCase();
  } catch {
    return false;
  }
}

export function selectRelayHubAsset<T extends RelayHubAssetLite>(
  data: { matched_asset?: T | null; assets?: T[] } | null | undefined,
  platform: UpdaterPlatform = 'windows'
): T | null {
  if (data?.matched_asset?.filename && data.matched_asset.download_url) {
    return data.matched_asset;
  }
  const list = Array.isArray(data?.assets) ? data!.assets! : [];
  const lower = (a: T) => String(a?.filename || '').toLowerCase();
  if (platform === 'android') {
    return list.find((a) => lower(a).endsWith('.apk') && !lower(a).includes('unsigned')) || null;
  }
  const exes = list.filter((a) => lower(a).endsWith('.exe'));
  return (
    exes.find((a) => lower(a).includes('setup') || lower(a).includes('installer')) ||
    exes.find((a) => lower(a).includes('portable')) ||
    exes[0] ||
    null
  );
}

export function parseRelayHubUpdateResponse(
  data: RelayHubUpdateResponseLite,
  meta: {
    currentVersion: string;
    platform: UpdaterPlatform;
    baseUrl?: string;
    repo?: string;
    hasToken?: boolean;
  }
): UpdateCheckResult {
  const portalUrl = (meta.baseUrl || DEFAULT_RELAYHUB_BASE_URL).replace(/\/+$/, '');
  const serverStatus = String(data?.status || 'error').trim().toLowerCase();
  const base: UpdateCheckResult = {
    current_version: meta.currentVersion,
    latest_version: null,
    tag_name: null,
    has_update: false,
    auth_required: false,
    provider: 'relayhub',
    has_token: Boolean(meta.hasToken),
    repo: meta.repo || DEFAULT_GITHUB_REPO,
    platform: meta.platform,
    can_self_update: false,
    release_title: null,
    release_notes: null,
    release_url: portalUrl,
    published_at: null,
    asset_name: null,
    asset_size: null,
    download_url: null,
    checksum_url: null,
    expected_sha256: null,
    detail: '',
  };

  if (serverStatus === 'auth_required') {
    return {
      ...base,
      status: 'auth_required',
      auth_required: true,
      detail: data?.error || '更新源需要鉴权访问（401/403）。',
    };
  }
  if (serverStatus === 'no_release') {
    return {
      ...base,
      status: 'no_release',
      detail: '当前频道暂无已发布的正式版本。',
    };
  }
  if (serverStatus === 'error') {
    return {
      ...base,
      status: 'error',
      detail: data?.error || '检查更新失败。',
    };
  }

  const latestVersion = String(data?.latest_version || '').trim().replace(/^[vV]/, '');
  const tagName = String(data?.tag_name || (latestVersion ? `v${latestVersion}` : '')).trim();
  const hasUpdate =
    Boolean(latestVersion) &&
    serverStatus !== 'up_to_date' &&
    isNewerVersion(meta.currentVersion, latestVersion);

  if (!hasUpdate) {
    return {
      ...base,
      status: latestVersion ? 'up_to_date' : 'error',
      latest_version: latestVersion || null,
      tag_name: tagName || null,
      published_at: data?.published_at || null,
      detail: latestVersion
        ? `当前 v${meta.currentVersion} 已是最新版本。`
        : '更新服务未返回有效版本号。',
    };
  }

  const asset = selectRelayHubAsset(data, meta.platform);
  const sha = String(asset?.sha256 || '').trim().toLowerCase();
  return {
    ...base,
    status: 'update_available',
    has_update: true,
    latest_version: latestVersion,
    tag_name: tagName || `v${latestVersion}`,
    release_title: data?.title || `v${latestVersion}`,
    release_notes: data?.release_notes || null,
    published_at: data?.published_at || null,
    asset_name: asset?.filename || null,
    asset_size: typeof asset?.size_bytes === 'number' ? asset.size_bytes : null,
    download_url: asset?.download_url || null,
    checksum_url: data?.sha256sums_url || null,
    expected_sha256: /^[a-f0-9]{64}$/.test(sha) ? sha : null,
    detail: asset
      ? meta.platform === 'android'
        ? `发现新版本 v${latestVersion}，可立即下载新版 APK 安装覆盖升级。`
        : `发现新版本 v${latestVersion}，可立即下载新版安装包。`
      : `发现新版本 v${latestVersion}，暂未匹配到对应平台安装包。`,
  };
}

export interface ParsedSemver {
  major: number;
  minor: number;
  patch: number;
  prerelease: string | null;
}

export interface GithubReleaseAssetLite {
  name?: string;
  size?: number;
  browser_download_url?: string;
  url?: string;
}

export function validateRepoSlug(raw: string): string {
  const trimmed = String(raw || '').trim();
  const parts = trimmed.split('/');
  if (parts.length !== 2) {
    throw new Error('仓库格式无效，必须为 owner/repo（例如 NGLS-ls/ZenMark）');
  }
  const [owner, repo] = parts;
  const segmentRe = /^[A-Za-z0-9._-]+$/;
  for (const seg of [owner, repo]) {
    if (
      !seg ||
      !segmentRe.test(seg) ||
      seg === '.' ||
      seg === '..' ||
      seg.includes('..') ||
      seg.startsWith('.') ||
      seg.endsWith('.')
    ) {
      throw new Error('仓库标识包含非法字符，仅允许字母、数字、点、横杠与下划线');
    }
  }
  return `${owner}/${repo}`;
}

export function parseSemver(raw: string): ParsedSemver | null {
  if (typeof raw !== 'string') return null;
  let cleaned = raw.trim().replace(/^[vV]/, '');
  if (!cleaned) return null;

  const plusIdx = cleaned.indexOf('+');
  if (plusIdx !== -1) {
    cleaned = cleaned.slice(0, plusIdx);
  }

  let prerelease: string | null = null;
  const dashIdx = cleaned.indexOf('-');
  if (dashIdx !== -1) {
    prerelease = cleaned.slice(dashIdx + 1) || null;
    cleaned = cleaned.slice(0, dashIdx);
  }

  const nums = cleaned.split('.');
  if (nums.length < 2 || nums.length > 3) return null;
  const parsed = nums.map((part) => (/^\d+$/.test(part) ? Number(part) : NaN));
  if (parsed.some((n) => !Number.isSafeInteger(n) || n < 0)) return null;

  return {
    major: parsed[0],
    minor: parsed[1],
    patch: parsed[2] ?? 0,
    prerelease,
  };
}

function comparePrerelease(a: string, b: string): number {
  const aParts = a.split('.');
  const bParts = b.split('.');
  const len = Math.max(aParts.length, bParts.length);
  for (let i = 0; i < len; i++) {
    if (i >= aParts.length) return -1;
    if (i >= bParts.length) return 1;
    const ap = aParts[i];
    const bp = bParts[i];
    if (ap === bp) continue;
    const aNum = /^\d+$/.test(ap);
    const bNum = /^\d+$/.test(bp);
    if (aNum && bNum) {
      const diff = Number(ap) - Number(bp);
      if (diff !== 0) return diff > 0 ? 1 : -1;
    } else if (aNum && !bNum) {
      return -1;
    } else if (!aNum && bNum) {
      return 1;
    } else {
      return ap > bp ? 1 : -1;
    }
  }
  return 0;
}

export function isNewerVersion(currentRaw: string, candidateRaw: string): boolean {
  const cur = parseSemver(currentRaw);
  const cand = parseSemver(candidateRaw);
  if (!cur || !cand) return false;

  if (cand.major !== cur.major) return cand.major > cur.major;
  if (cand.minor !== cur.minor) return cand.minor > cur.minor;
  if (cand.patch !== cur.patch) return cand.patch > cur.patch;

  if (cur.prerelease && !cand.prerelease) return true;
  if (!cur.prerelease && cand.prerelease) return false;
  if (cur.prerelease && cand.prerelease) {
    return comparePrerelease(cand.prerelease, cur.prerelease) > 0;
  }
  return false;
}

export function selectReleaseAssets<T extends GithubReleaseAssetLite>(
  assets: T[] | undefined | null,
  platform: UpdaterPlatform = 'windows'
): { primaryAsset: T | null; checksumAsset: T | null } {
  const list = Array.isArray(assets) ? assets : [];
  const lower = (a: T) => String(a?.name || '').toLowerCase();

  let primaryAsset: T | null = null;
  if (platform === 'android') {
    const apks = list.filter((a) => lower(a).endsWith('.apk'));
    primaryAsset =
      apks.find(
        (a) =>
          lower(a).includes('release') &&
          (lower(a).includes('mojian') || lower(a).includes('zenmark'))
      ) ||
      apks.find((a) => lower(a).includes('mojian') || lower(a).includes('zenmark')) ||
      apks[0] ||
      null;
  } else {
    const exes = list.filter((a) => lower(a).endsWith('.exe'));
    primaryAsset =
      exes.find(
        (a) =>
          (lower(a).includes('mojian') || lower(a).includes('zenmark')) &&
          (lower(a).includes('setup') || lower(a).includes('installer'))
      ) ||
      exes.find(
        (a) =>
          (lower(a).includes('mojian') || lower(a).includes('zenmark')) &&
          lower(a).includes('portable')
      ) ||
      exes.find((a) => lower(a).includes('mojian') || lower(a).includes('zenmark')) ||
      exes[0] ||
      null;
  }

  const checksumAsset =
    list.find((a) => lower(a) === 'sha256sums.txt') ||
    list.find(
      (a) =>
        lower(a) === (platform === 'android' ? 'sha256sums-android.txt' : 'sha256sums-win.txt')
    ) ||
    list.find((a) => lower(a).includes('sha256') && lower(a).endsWith('.txt')) ||
    null;

  return { primaryAsset, checksumAsset };
}

function getBasename(filePath: string): string {
  const normalized = filePath.replace(/\\/g, '/');
  const idx = normalized.lastIndexOf('/');
  return idx === -1 ? normalized : normalized.slice(idx + 1);
}

export function parseSha256ForAsset(content: string, assetName: string): string | null {
  if (typeof content !== 'string' || !assetName) return null;
  const targetBase = getBasename(assetName).toLowerCase();
  const normalized = content.replace(/^\uFEFF/, '');
  const lines = normalized.split(/\r?\n/);

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const match = line.match(/^([a-fA-F0-9]{64})\s+\*?(.+)$/);
    if (!match) continue;
    const hash = match[1].toLowerCase();
    const filePart = match[2].trim().replace(/^\.\//, '').replace(/^\.\\/, '');
    const fileBase = getBasename(filePart).toLowerCase();
    if (fileBase === targetBase) {
      return hash;
    }
  }
  return null;
}

export function isAllowedExternalUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(String(rawUrl || '').trim());
    if (parsed.protocol !== 'https:') return false;
    if (parsed.username || parsed.password) return false;
    const host = parsed.hostname.toLowerCase();
    return host === DEFAULT_RELAYHUB_ALLOWED_HOST || host === 'github.com';
  } catch {
    return false;
  }
}

export function formatErrorChain(err: unknown): string {
  if (!err) return '未知错误';
  if (typeof err === 'string') return err;
  const parts: string[] = [];
  const seen = new Set<unknown>();
  let current: unknown = err;

  while (current && !seen.has(current)) {
    seen.add(current);
    const record = current as { message?: string; cause?: unknown; errors?: unknown[] };
    const msg = typeof current === 'string' ? current : record.message || String(current);
    if (msg && parts[parts.length - 1] !== msg) {
      parts.push(msg);
    }
    if (Array.isArray(record.errors) && record.errors.length > 0) {
      const sub = record.errors
        .map((e) => (e && typeof e === 'object' && 'message' in e ? String((e as { message?: unknown }).message) : String(e)))
        .filter(Boolean)
        .join('; ');
      if (sub && parts[parts.length - 1] !== sub) {
        parts.push(sub);
      }
    }
    current = record.cause;
  }

  return parts.length > 0 ? parts.join(' -> ') : '未知错误';
}

export function detectClientPlatform(): UpdaterPlatform {
  if (typeof window !== 'undefined' && window.mojianDesktop?.isElectron) {
    return 'windows';
  }
  if (typeof navigator !== 'undefined') {
    const ua = navigator.userAgent.toLowerCase();
    if (ua.includes('android')) return 'android';
  }
  return 'web';
}
