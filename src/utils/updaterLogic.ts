import type { UpdaterPlatform } from '../types/updater';

export const DEFAULT_GITHUB_REPO = 'NGLS-ls/ZenMark';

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
    return parsed.protocol === 'https:' && parsed.hostname.toLowerCase() === 'github.com';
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
