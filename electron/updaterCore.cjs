const path = require('path');

const DEFAULT_UPDATE_PROVIDER = 'relayhub';
const DEFAULT_RELAYHUB_BASE_URL = 'https://sz.nglsls.site/ae/dashbord';
const DEFAULT_RELAYHUB_APP_SLUG = 'zenmark';
const DEFAULT_RELAYHUB_CHANNEL = 'stable';
const DEFAULT_RELAYHUB_ALLOWED_HOST = 'sz.nglsls.site';
const DEFAULT_GITHUB_REPO = 'NGLS-ls/ZenMark';
const MIN_INSTALLER_BYTES = 1_000_000;
const MAX_INSTALLER_BYTES = 500 * 1024 * 1024;
const UTF8_BOM = Buffer.from([0xef, 0xbb, 0xbf]);

function isUncPath(rawPath) {
  return typeof rawPath === 'string' && /^(\\\\|\/\/)/.test(rawPath.trim());
}

function sanitizeFilename(rawName, fallback = 'document') {
  const base = path.basename(String(rawName || '').trim());
  const cleaned = base.replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').replace(/^\.+$/, '');
  return cleaned || fallback;
}

/**
 * Strictly validate GitHub `owner/repo` slug to prevent URL/path injection.
 */
function validateRepoSlug(raw) {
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

/**
 * Parse a SemVer string (supporting optional `v`/`V` prefix, `-prerelease`, `+build`).
 */
function parseSemver(raw) {
  if (typeof raw !== 'string') return null;
  let cleaned = raw.trim().replace(/^[vV]/, '');
  if (!cleaned) return null;

  const plusIdx = cleaned.indexOf('+');
  if (plusIdx !== -1) {
    cleaned = cleaned.slice(0, plusIdx);
  }

  let prerelease = null;
  const dashIdx = cleaned.indexOf('-');
  if (dashIdx !== -1) {
    prerelease = cleaned.slice(dashIdx + 1) || null;
    cleaned = cleaned.slice(0, dashIdx);
  }

  const nums = cleaned.split('.');
  if (nums.length < 2 || nums.length > 3) return null;
  const parsed = nums.map((part) => {
    if (!/^\d+$/.test(part)) return NaN;
    return Number(part);
  });
  if (parsed.some((n) => !Number.isSafeInteger(n) || n < 0)) return null;

  return {
    major: parsed[0],
    minor: parsed[1],
    patch: parsed[2] ?? 0,
    prerelease,
  };
}

function comparePrerelease(a, b) {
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

/**
 * Returns true strictly when `candidateRaw` is newer than `currentRaw`.
 * Equal versions, downgrades, and stable -> prerelease transitions return false.
 */
function isNewerVersion(currentRaw, candidateRaw) {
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

/**
 * Select primary installer asset and SHA256SUMS asset from GitHub Release assets.
 */
function selectReleaseAssets(assets, platform = 'windows', options = {}) {
  const list = Array.isArray(assets) ? assets : [];
  const lower = (a) => String(a?.name || '').toLowerCase();
  const isPortable = Boolean(options?.isPortable);

  let primaryAsset = null;
  if (platform === 'android') {
    const apks = list.filter((a) => lower(a).endsWith('.apk'));
    primaryAsset =
      apks.find((a) => lower(a).includes('release') && (lower(a).includes('mojian') || lower(a).includes('zenmark'))) ||
      apks.find((a) => lower(a).includes('mojian') || lower(a).includes('zenmark')) ||
      apks[0] ||
      null;
  } else {
    const exes = list.filter((a) => lower(a).endsWith('.exe'));
    const findSetup = () =>
      exes.find(
        (a) =>
          (lower(a).includes('mojian') || lower(a).includes('zenmark')) &&
          (lower(a).includes('setup') || lower(a).includes('installer'))
      );
    const findPortable = () =>
      exes.find(
        (a) =>
          (lower(a).includes('mojian') || lower(a).includes('zenmark')) &&
          lower(a).includes('portable')
      );
    primaryAsset =
      (isPortable ? findPortable() || findSetup() : findSetup() || findPortable()) ||
      exes.find((a) => lower(a).includes('mojian') || lower(a).includes('zenmark')) ||
      exes[0] ||
      null;
  }

  const checksumAsset =
    list.find((a) => lower(a) === 'sha256sums.txt') ||
    list.find((a) => lower(a) === (platform === 'android' ? 'sha256sums-android.txt' : 'sha256sums-win.txt')) ||
    list.find((a) => lower(a).includes('sha256') && lower(a).endsWith('.txt')) ||
    null;

  return { primaryAsset, checksumAsset };
}

/**
 * Parse SHA256SUMS.txt (compatible with UTF-8 BOM, CRLF/LF, optional `*` binary prefix).
 */
function parseSha256ForAsset(content, assetName) {
  if (typeof content !== 'string' || !assetName) return null;
  const targetBase = path.win32.basename(assetName).toLowerCase();
  const normalized = content.replace(/^\uFEFF/, '');
  const lines = normalized.split(/\r?\n/);

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const match = line.match(/^([a-fA-F0-9]{64})\s+\*?(.+)$/);
    if (!match) continue;
    const hash = match[1].toLowerCase();
    const filePart = match[2].trim().replace(/^\.\//, '').replace(/^\.\\/, '');
    const fileBase = path.win32.basename(filePart.replace(/\//g, '\\')).toLowerCase();
    if (fileBase === targetBase) {
      return hash;
    }
  }
  return null;
}

/**
 * Verify Windows PE executable magic bytes ("MZ").
 */
function verifyPeMagicHeader(buf) {
  return Buffer.isBuffer(buf) && buf.length >= 2 && buf[0] === 0x4d && buf[1] === 0x5a;
}

function normalizeUpdateProvider(raw) {
  return String(raw || '').trim().toLowerCase() === 'github' ? 'github' : 'relayhub';
}

function validateRelayHubSlug(raw) {
  const slug = String(raw || '').trim().toLowerCase();
  if (!slug || !/^[a-z0-9][a-z0-9_-]*$/.test(slug)) {
    throw new Error('RelayHub 应用标识无效，仅允许小写字母、数字、- 和 _');
  }
  return slug;
}

function normalizeRelayHubChannel(raw) {
  const ch = String(raw || '').trim().toLowerCase();
  return ch === 'beta' || ch === 'nightly' ? ch : DEFAULT_RELAYHUB_CHANNEL;
}

/**
 * Strict HTTPS host allowlist for RelayHub URLs (rejects userinfo and host spoofing).
 */
function isAllowedRelayHubUrl(rawUrl, allowedHost = DEFAULT_RELAYHUB_ALLOWED_HOST) {
  try {
    const parsed = new URL(String(rawUrl || '').trim());
    if (parsed.protocol !== 'https:') return false;
    if (parsed.username || parsed.password) return false;
    return parsed.hostname.toLowerCase() === String(allowedHost || DEFAULT_RELAYHUB_ALLOWED_HOST).toLowerCase();
  } catch {
    return false;
  }
}

/**
 * Select best asset from a RelayHub update check response.
 */
function selectRelayHubAsset(data, platform = 'windows', options = {}) {
  const matched = data && data.matched_asset;
  if (matched && matched.filename && matched.download_url) {
    return matched;
  }
  const list = Array.isArray(data?.assets) ? data.assets : [];
  const lower = (a) => String(a?.filename || '').toLowerCase();
  if (platform === 'android') {
    const apks = list.filter((a) => lower(a).endsWith('.apk') && !lower(a).includes('unsigned'));
    return apks[0] || null;
  }
  const exes = list.filter((a) => lower(a).endsWith('.exe'));
  const isPortable = Boolean(options?.isPortable);
  const setup = exes.find((a) => lower(a).includes('setup') || lower(a).includes('installer'));
  const portable = exes.find((a) => lower(a).includes('portable'));
  return (isPortable ? portable || setup : setup || portable) || exes[0] || null;
}

/**
 * Map a RelayHub `/api/v1/updates/{app}/latest` JSON payload into UpdateCheckResult.
 */
function parseRelayHubUpdateResponse(
  data,
  { currentVersion, platform = 'windows', canSelfUpdate = false, baseUrl = DEFAULT_RELAYHUB_BASE_URL, repo = DEFAULT_GITHUB_REPO, hasToken = false, isPortable = false }
) {
  const portalUrl = String(baseUrl || DEFAULT_RELAYHUB_BASE_URL).trim().replace(/\/+$/, '');
  const serverStatus = String(data?.status || 'error').trim().toLowerCase();
  const base = {
    current_version: currentVersion,
    latest_version: null,
    tag_name: null,
    has_update: false,
    auth_required: false,
    provider: 'relayhub',
    has_token: Boolean(hasToken),
    repo,
    platform,
    can_self_update: Boolean(canSelfUpdate),
    release_title: null,
    release_notes: null,
    release_url: portalUrl,
    published_at: null,
    asset_name: null,
    asset_size: null,
    download_url: null,
    api_asset_url: null,
    checksum_url: null,
    checksum_api_url: null,
    expected_sha256: null,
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
    isNewerVersion(currentVersion, latestVersion);

  if (!hasUpdate) {
    return {
      ...base,
      status: latestVersion ? 'up_to_date' : 'error',
      latest_version: latestVersion || null,
      tag_name: tagName || null,
      published_at: data?.published_at || null,
      detail: latestVersion
        ? `当前 v${currentVersion} 已是最新版本。`
        : '更新服务未返回有效版本号。',
    };
  }

  const asset = selectRelayHubAsset(data, platform, { isPortable });
  const assetSha = String(asset?.sha256 || '').trim().toLowerCase();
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
    expected_sha256: /^[a-f0-9]{64}$/.test(assetSha) ? assetSha : null,
    detail: asset
      ? canSelfUpdate
        ? `发现新版本 v${latestVersion}，支持 SHA-256 校验并自动安装升级。`
        : `发现新版本 v${latestVersion}，可立即下载新版安装包覆盖升级。`
      : `发现新版本 v${latestVersion}，但当前更新源暂未匹配到对应平台安装包。`,
  };
}

/**
 * Strict external URL allowlist for updater: permits pinned RelayHub host or `https://github.com/`.
 */
function isAllowedExternalUrl(rawUrl) {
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

/**
 * Strict allowlist for updater asset / checksum downloads (GitHub API & Release CDN only).
 */
function isAllowedGithubDownloadUrl(rawUrl) {
  try {
    const parsed = new URL(String(rawUrl || '').trim());
    if (parsed.protocol !== 'https:') return false;
    const host = parsed.hostname.toLowerCase();
    return (
      host === 'github.com' ||
      host === 'api.github.com' ||
      host === 'objects.githubusercontent.com' ||
      host === 'release-assets.githubusercontent.com' ||
      host.endsWith('.githubusercontent.com')
    );
  } catch {
    return false;
  }
}

/**
 * Canonicalize a safe user-authored document URL (http:, https:, mailto:), returning null if disallowed.
 */
function canonicalizeSafeDocumentLink(rawUrl) {
  try {
    const trimmed = String(rawUrl || '').trim();
    if (!trimmed) return null;
    const normalized = /^www\./i.test(trimmed) ? `https://${trimmed}` : trimmed;
    const parsed = new URL(normalized);
    if (
      parsed.protocol === 'https:' ||
      parsed.protocol === 'http:' ||
      parsed.protocol === 'mailto:'
    ) {
      return parsed.toString();
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * Safe URL validator for user-authored Markdown links opened in the default browser.
 * Strictly permits http:, https:, and mailto: while blocking file:, javascript:, cmd:, etc.
 */
function isSafeDocumentLink(rawUrl) {
  return canonicalizeSafeDocumentLink(rawUrl) !== null;
}

/**
 * Format full nested error cause chain without swallowing underlying network errors.
 */
function formatErrorChain(err) {
  if (!err) return '未知错误';
  if (typeof err === 'string') return err;
  const parts = [];
  const seen = new Set();
  let current = err;

  while (current && !seen.has(current)) {
    seen.add(current);
    const msg =
      typeof current === 'string'
        ? current
        : current.message || String(current);
    if (msg && parts[parts.length - 1] !== msg) {
      parts.push(msg);
    }
    if (Array.isArray(current.errors) && current.errors.length > 0) {
      const sub = current.errors
        .map((e) => (e && e.message ? e.message : String(e)))
        .filter(Boolean)
        .join('; ');
      if (sub && parts[parts.length - 1] !== sub) {
        parts.push(sub);
      }
    }
    current = current.cause;
  }

  return parts.length > 0 ? parts.join(' -> ') : '未知错误';
}

function escapePsSingleQuoted(value) {
  return String(value || '').replace(/'/g, "''");
}

/**
 * Build cmd.exe verbatim arguments to spawn PowerShell 5.1 cleanly detached from Node/Electron
 * without interpolating any user/filesystem path into the cmd.exe command line (eliminates
 * cmd.exe metacharacter injection via `%VAR%`, `&`, `|`, `^`).
 * The caller MUST pass `ZENMARK_UPDATE_SCRIPT: scriptPath` in child `env`.
 */
function buildWindowsPsLauncherArgs(psExe) {
  const defaultPs = 'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe';
  const rawPs = String(psExe || '').trim();
  const safePs = /^[A-Za-z]:\\[^"&|^<>%!]+powershell\.exe$/i.test(rawPs) ? rawPs : defaultPs;
  const psCommand = "$s = $env:ZENMARK_UPDATE_SCRIPT; if ($s -and (Test-Path -LiteralPath $s)) { & $s }";
  const encodedCommand = Buffer.from(psCommand, 'utf16le').toString('base64');
  const inner = `start "" /min "${safePs}" -NoProfile -NonInteractive -ExecutionPolicy Bypass -WindowStyle Hidden -EncodedCommand ${encodedCommand}`;
  return ['/d', '/s', '/c', `"${inner}"`];
}

/**
 * Build Windows PowerShell 5.1 UTF-8 BOM atomic `.bak` hot-swap & auto-rollback script.
 */
function buildWindowsSwapScript({ pid, targetExe, stagedExe, workDir, expectedSha256 }) {
  const safePid = Number.isInteger(pid) && pid > 0 ? pid : 0;
  const escapedTarget = escapePsSingleQuoted(targetExe);
  const escapedStaged = escapePsSingleQuoted(stagedExe);
  const escapedBackup = escapePsSingleQuoted(`${targetExe}.bak`);
  const escapedWorkDir = escapePsSingleQuoted(workDir);
  const procName = escapePsSingleQuoted(path.win32.basename(targetExe, path.win32.extname(targetExe)));
  const safeHash =
    typeof expectedSha256 === 'string' && /^[a-fA-F0-9]{64}$/.test(expectedSha256)
      ? expectedSha256.toLowerCase()
      : '';

  const scriptBody = [
    "$ErrorActionPreference = 'Stop'",
    `$OldPid = ${safePid}`,
    `$TargetExe = '${escapedTarget}'`,
    `$TargetProcName = '${procName}'`,
    `$StagedExe = '${escapedStaged}'`,
    `$BackupExe = '${escapedBackup}'`,
    `$WorkDir = '${escapedWorkDir}'`,
    `$ExpectedSha256 = '${safeHash}'`,
    "$LogFile = Join-Path (Split-Path -Parent $PSCommandPath) 'apply-update.log'",
    'function Write-Log([string]$msg) {',
    '    try { Add-Content -LiteralPath $LogFile -Value ("[" + (Get-Date -Format "yyyy-MM-dd HH:mm:ss") + "] " + $msg) -Encoding UTF8 } catch {}',
    '}',
    'Write-Log "Portable swap started. OldPid=$OldPid Target=$TargetExe"',
    '',
    'for ($i = 0; $i -lt 40; $i++) {',
    '    if ($OldPid -le 0 -or -not (Get-Process -Id $OldPid -ErrorAction SilentlyContinue)) { break }',
    '    Start-Sleep -Milliseconds 500',
    '}',
    'for ($i = 0; $i -lt 10; $i++) {',
    '    $alive = @(Get-Process -Name $TargetProcName -ErrorAction SilentlyContinue | Where-Object { $_.Path -eq $TargetExe })',
    '    if ($alive.Count -eq 0) { break }',
    '    if ($i -ge 6) { $alive | ForEach-Object { try { Stop-Process -Id $_.Id -Force -ErrorAction SilentlyContinue } catch {} } }',
    '    Start-Sleep -Milliseconds 500',
    '}',
    'Start-Sleep -Milliseconds 600',
    '',
    'if ($ExpectedSha256 -ne \'\') {',
    '    $actualHash = (Get-FileHash -LiteralPath $StagedExe -Algorithm SHA256).Hash.ToLowerInvariant()',
    '    if ($actualHash -ne $ExpectedSha256) {',
    '        Write-Log "TOCTOU SHA-256 mismatch before swap. Aborting."',
    '        exit 2',
    '    }',
    '}',
    '',
    'if (Test-Path -LiteralPath $BackupExe) {',
    '    try { Remove-Item -LiteralPath $BackupExe -Force -ErrorAction SilentlyContinue } catch {}',
    '}',
    'if (Test-Path -LiteralPath $TargetExe) {',
    '    Move-Item -LiteralPath $TargetExe -Destination $BackupExe -Force',
    '}',
    '',
    '$replaced = $false',
    'for ($attempt = 0; $attempt -lt 20; $attempt++) {',
    '    try {',
    '        Move-Item -LiteralPath $StagedExe -Destination $TargetExe -Force',
    '        $replaced = $true',
    '        break',
    '    } catch {',
    '        Start-Sleep -Milliseconds 500',
    '    }',
    '}',
    '',
    'if (-not $replaced) {',
    '    Write-Log "Overwrite failed, rolling back .bak"',
    '    if (Test-Path -LiteralPath $BackupExe) {',
    '        try { Move-Item -LiteralPath $BackupExe -Destination $TargetExe -Force } catch {}',
    '    }',
    '    if (Test-Path -LiteralPath $TargetExe) {',
    '        try { Start-Process -FilePath $TargetExe -WorkingDirectory $WorkDir } catch {}',
    '    }',
    '    exit 1',
    '}',
    '',
    'try { if (Test-Path -LiteralPath $BackupExe) { Remove-Item -LiteralPath $BackupExe -Force -ErrorAction SilentlyContinue } } catch {}',
    'Write-Log "Launching updated app"',
    'Start-Process -FilePath $TargetExe -WorkingDirectory $WorkDir',
    'try { Remove-Item -LiteralPath $PSCommandPath -Force -ErrorAction SilentlyContinue } catch {}',
    '',
  ].join('\r\n');

  return Buffer.concat([UTF8_BOM, Buffer.from(scriptBody, 'utf8')]);
}

/**
 * Build Windows PowerShell 5.1 UTF-8 BOM script for NSIS silent in-place upgrade & relaunch.
 */
function buildWindowsNsisUpdateScript({ pid, installerExe, targetExe, workDir, expectedSha256 }) {
  const safePid = Number.isInteger(pid) && pid > 0 ? pid : 0;
  const escapedInstaller = escapePsSingleQuoted(installerExe);
  const escapedTarget = escapePsSingleQuoted(targetExe);
  const escapedWorkDir = escapePsSingleQuoted(workDir);
  const procName = escapePsSingleQuoted(path.win32.basename(targetExe, path.win32.extname(targetExe)));
  const safeHash =
    typeof expectedSha256 === 'string' && /^[a-fA-F0-9]{64}$/.test(expectedSha256)
      ? expectedSha256.toLowerCase()
      : '';

  const scriptBody = [
    "$ErrorActionPreference = 'Stop'",
    `$OldPid = ${safePid}`,
    `$InstallerExe = '${escapedInstaller}'`,
    `$TargetExe = '${escapedTarget}'`,
    `$TargetProcName = '${procName}'`,
    `$WorkDir = '${escapedWorkDir}'`,
    `$ExpectedSha256 = '${safeHash}'`,
    "$LogFile = Join-Path (Split-Path -Parent $PSCommandPath) 'apply-update.log'",
    'function Write-Log([string]$msg) {',
    '    try { Add-Content -LiteralPath $LogFile -Value ("[" + (Get-Date -Format "yyyy-MM-dd HH:mm:ss") + "] " + $msg) -Encoding UTF8 } catch {}',
    '}',
    'Write-Log "NSIS upgrade started. OldPid=$OldPid Installer=$InstallerExe Target=$TargetExe"',
    '',
    '# 1. Wait for main process exit',
    'for ($i = 0; $i -lt 40; $i++) {',
    '    if ($OldPid -le 0 -or -not (Get-Process -Id $OldPid -ErrorAction SilentlyContinue)) { break }',
    '    Start-Sleep -Milliseconds 500',
    '}',
    '',
    '# 2. Wait for all Electron helper/GPU/renderer child processes in TargetExe to exit',
    'for ($i = 0; $i -lt 16; $i++) {',
    '    $alive = @(Get-Process -Name $TargetProcName -ErrorAction SilentlyContinue | Where-Object { $_.Path -eq $TargetExe })',
    '    if ($alive.Count -eq 0) { break }',
    '    if ($i -ge 8) {',
    '        Write-Log "Force stopping lingering Electron helper processes: $($alive.Count)"',
    '        $alive | ForEach-Object { try { Stop-Process -Id $_.Id -Force -ErrorAction SilentlyContinue } catch {} }',
    '    }',
    '    Start-Sleep -Milliseconds 500',
    '}',
    'Start-Sleep -Milliseconds 800',
    '',
    '# 2.5 Re-verify SHA-256 right before execution to close TOCTOU window',
    'if ($ExpectedSha256 -ne \'\') {',
    '    $actualHash = (Get-FileHash -LiteralPath $InstallerExe -Algorithm SHA256).Hash.ToLowerInvariant()',
    '    if ($actualHash -ne $ExpectedSha256) {',
    '        Write-Log "TOCTOU SHA-256 mismatch before NSIS launch. Aborting."',
    '        exit 2',
    '    }',
    '}',
    '',
    '# 3. Run NSIS silent in-place upgrade with retry (absorbs transient AV/file lock)',
    '$exitCode = -1',
    'for ($attempt = 1; $attempt -le 3; $attempt++) {',
    '    Write-Log "Running NSIS installer attempt $attempt"',
    '    try {',
    '        $proc = Start-Process -FilePath $InstallerExe -ArgumentList \'/S\' -Wait -PassThru',
    '        $exitCode = if ($null -ne $proc) { $proc.ExitCode } else { -1 }',
    '        Write-Log "NSIS attempt $attempt finished with exitCode=$exitCode"',
    '        if ($exitCode -eq 0) { break }',
    '    } catch {',
    '        Write-Log "NSIS attempt $attempt threw: $($_.Exception.Message)"',
    '    }',
    '    Start-Sleep -Milliseconds 1500',
    '}',
    '',
    'if ($exitCode -ne 0) {',
    '    Write-Log "NSIS upgrade aborted with exitCode=$exitCode"',
    '    exit $exitCode',
    '}',
    '',
    'for ($attempt = 0; $attempt -lt 10; $attempt++) {',
    '    try {',
    '        if (Test-Path -LiteralPath $InstallerExe) {',
    '            Remove-Item -LiteralPath $InstallerExe -Force -ErrorAction Stop',
    '        }',
    '        break',
    '    } catch {',
    '        Start-Sleep -Milliseconds 300',
    '    }',
    '}',
    '',
    'if (Test-Path -LiteralPath $TargetExe) {',
    '    Write-Log "Relaunching updated app: $TargetExe"',
    '    Start-Process -FilePath $TargetExe -WorkingDirectory $WorkDir',
    '} else {',
    '    Write-Log "TargetExe not found after install: $TargetExe"',
    '}',
    'try { Remove-Item -LiteralPath $PSCommandPath -Force -ErrorAction SilentlyContinue } catch {}',
    '',
  ].join('\r\n');

  return Buffer.concat([UTF8_BOM, Buffer.from(scriptBody, 'utf8')]);
}

/**
 * Extract Markdown file paths passed via Windows Explorer Open-With / double-click argv.
 */
function extractMarkdownFileArgs(argv, isPackaged) {
  const startIdx = isPackaged ? 1 : 2;
  const list = Array.isArray(argv) ? argv.slice(startIdx) : [];
  const results = [];
  for (const rawArg of list) {
    if (typeof rawArg !== 'string') continue;
    let cleaned = rawArg.trim().replace(/^["'](.*)["']$/, '$1');
    if (!cleaned || cleaned.startsWith('-') || cleaned === '.') continue;
    if (/^file:\/\//i.test(cleaned)) {
      try {
        const parsed = new URL(cleaned);
        let decodedPath = decodeURIComponent(parsed.pathname || '');
        // Convert /C:/path -> C:/path on Windows
        if (/^\/[a-zA-Z]:\//.test(decodedPath)) {
          decodedPath = decodedPath.slice(1);
        }
        cleaned = decodedPath;
      } catch {
        continue;
      }
    }
    if (/\.(md|markdown|mdown|mkd|txt)$/i.test(cleaned)) {
      results.push(cleaned);
    }
  }
  return results;
}

/**
 * Never expose raw GitHub tokens to the renderer process.
 */
function sanitizeSettingsForRenderer(settings, { currentVersion, platform, canSelfUpdate }) {
  return {
    current_version: String(currentVersion || '1.0.0'),
    provider: normalizeUpdateProvider(settings?.provider),
    relayhub_base_url: String(settings?.relayhub_base_url || DEFAULT_RELAYHUB_BASE_URL),
    relayhub_app_slug: String(settings?.relayhub_app_slug || DEFAULT_RELAYHUB_APP_SLUG),
    relayhub_channel: normalizeRelayHubChannel(settings?.relayhub_channel),
    repo: String(settings?.repo || DEFAULT_GITHUB_REPO),
    has_token: Boolean(settings?.github_token && String(settings.github_token).trim().length > 0),
    platform: platform || 'windows',
    can_self_update: Boolean(canSelfUpdate),
  };
}

module.exports = {
  DEFAULT_UPDATE_PROVIDER,
  DEFAULT_RELAYHUB_BASE_URL,
  DEFAULT_RELAYHUB_APP_SLUG,
  DEFAULT_RELAYHUB_CHANNEL,
  DEFAULT_RELAYHUB_ALLOWED_HOST,
  DEFAULT_GITHUB_REPO,
  MIN_INSTALLER_BYTES,
  MAX_INSTALLER_BYTES,
  UTF8_BOM,
  isUncPath,
  sanitizeFilename,
  normalizeUpdateProvider,
  validateRelayHubSlug,
  normalizeRelayHubChannel,
  validateRepoSlug,
  parseSemver,
  isNewerVersion,
  selectReleaseAssets,
  selectRelayHubAsset,
  parseRelayHubUpdateResponse,
  parseSha256ForAsset,
  verifyPeMagicHeader,
  isAllowedRelayHubUrl,
  isAllowedExternalUrl,
  isAllowedGithubDownloadUrl,
  canonicalizeSafeDocumentLink,
  isSafeDocumentLink,
  formatErrorChain,
  escapePsSingleQuoted,
  buildWindowsPsLauncherArgs,
  buildWindowsSwapScript,
  buildWindowsNsisUpdateScript,
  extractMarkdownFileArgs,
  sanitizeSettingsForRenderer,
};
