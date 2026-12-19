import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import {
  DEFAULT_GITHUB_REPO,
  DEFAULT_RELAYHUB_ALLOWED_HOST,
  DEFAULT_RELAYHUB_APP_SLUG,
  DEFAULT_RELAYHUB_BASE_URL,
  DEFAULT_UPDATE_PROVIDER,
  formatErrorChain,
  isAllowedExternalUrl,
  isAllowedRelayHubUrl,
  isNewerVersion,
  parseRelayHubUpdateResponse,
  parseSemver,
  parseSha256ForAsset,
  selectReleaseAssets,
  validateRepoSlug,
} from './updaterLogic';

const require = createRequire(import.meta.url);
const electronCore = require('../../electron/updaterCore.cjs') as {
  DEFAULT_UPDATE_PROVIDER: string;
  DEFAULT_RELAYHUB_BASE_URL: string;
  DEFAULT_RELAYHUB_APP_SLUG: string;
  DEFAULT_GITHUB_REPO: string;
  isAllowedRelayHubUrl: (rawUrl: string, allowedHost?: string) => boolean;
  parseRelayHubUpdateResponse: (data: Record<string, unknown>, meta: Record<string, unknown>) => Record<string, unknown>;
  UTF8_BOM: Buffer;
  validateRepoSlug: (raw: string) => string;
  parseSemver: (raw: string) => { major: number; minor: number; patch: number; prerelease: string | null } | null;
  isNewerVersion: (cur: string, cand: string) => boolean;
  selectReleaseAssets: (
    assets: Array<{ name: string }>,
    platform: string,
    options?: { isPortable?: boolean }
  ) => {
    primaryAsset: { name: string } | null;
    checksumAsset: { name: string } | null;
  };
  parseSha256ForAsset: (content: string, assetName: string) => string | null;
  verifyPeMagicHeader: (buf: Buffer) => boolean;
  isAllowedExternalUrl: (rawUrl: string) => boolean;
  isAllowedGithubDownloadUrl: (rawUrl: string) => boolean;
  isUncPath: (rawPath: string) => boolean;
  sanitizeFilename: (rawName: string, fallback?: string) => string;
  formatErrorChain: (err: unknown) => string;
  buildWindowsPsLauncherArgs: (psExe: string) => string[];
  buildWindowsSwapScript: (opts: {
    pid: number;
    targetExe: string;
    stagedExe: string;
    workDir: string;
    expectedSha256?: string;
  }) => Buffer;
  buildWindowsNsisUpdateScript: (opts: {
    pid: number;
    installerExe: string;
    targetExe: string;
    workDir: string;
    expectedSha256?: string;
  }) => Buffer;
  extractMarkdownFileArgs: (argv: string[], isPackaged: boolean) => string[];
  sanitizeSettingsForRenderer: (
    settings: { repo: string; github_token: string },
    meta: { currentVersion: string; platform: string; canSelfUpdate: boolean }
  ) => Record<string, unknown>;
};

test('SemVer parsing and upgrade comparison prevents downgrades and handles prereleases', () => {
  assert.deepEqual(parseSemver('v1.2.3'), { major: 1, minor: 2, patch: 3, prerelease: null });
  assert.deepEqual(parseSemver('V2.0.1-beta.2+build9'), {
    major: 2,
    minor: 0,
    patch: 1,
    prerelease: 'beta.2',
  });
  assert.equal(parseSemver('not-a-version'), null);

  for (const fn of [isNewerVersion, electronCore.isNewerVersion]) {
    assert.equal(fn('1.0.0', 'v1.0.1'), true);
    assert.equal(fn('1.0.0', '1.1.0'), true);
    assert.equal(fn('1.9.9', '2.0.0'), true);
    assert.equal(fn('1.2.0-rc.1', '1.2.0'), true);
    assert.equal(fn('1.2.0-beta.1', '1.2.0-beta.2'), true);

    assert.equal(fn('1.0.0', 'v1.0.0'), false);
    assert.equal(fn('1.2.0', '1.1.9'), false);
    assert.equal(fn('1.2.0', '1.2.0-rc.1'), false);
    assert.equal(fn('1.0.0', 'invalid'), false);
  }
});

test('validateRepoSlug accepts valid owner/repo and rejects injection payloads', () => {
  assert.equal(DEFAULT_GITHUB_REPO, 'NGLS-ls/ZenMark');
  assert.equal(electronCore.DEFAULT_GITHUB_REPO, 'NGLS-ls/ZenMark');

  for (const validate of [validateRepoSlug, electronCore.validateRepoSlug]) {
    assert.equal(validate('  NGLS-ls/ZenMark  '), 'NGLS-ls/ZenMark');
    assert.equal(validate('owner_1.0/repo-2.x'), 'owner_1.0/repo-2.x');

    assert.throws(() => validate('https://github.com/NGLS-ls/ZenMark'));
    assert.throws(() => validate('../evil/ZenMark'));
    assert.throws(() => validate('NGLS-ls/..'));
    assert.throws(() => validate('NGLS-ls/ZenMark/extra'));
    assert.throws(() => validate('NGLS-ls/Zen Mark'));
    assert.throws(() => validate('only-one-part'));
    assert.throws(() => validate(''));
  }
});

test('parseSha256ForAsset supports UTF-8 BOM, CRLF, binary * prefix, and case-insensitive matching', () => {
  const hashWin = 'A'.repeat(64);
  const hashApk = '0123456789abcdef'.repeat(4);
  const content = `\uFEFF${hashWin}  *MoJian-Markdown-Portable-1.2.0.exe\r\n${hashApk}  release-apk/MoJian-Markdown-Android-Release.apk\r\n# comment\r\nshort  broken.exe\r\n`;

  for (const parse of [parseSha256ForAsset, electronCore.parseSha256ForAsset]) {
    assert.equal(parse(content, 'mojian-markdown-portable-1.2.0.exe'), hashWin.toLowerCase());
    assert.equal(parse(content, 'MoJian-Markdown-Android-Release.apk'), hashApk);
    assert.equal(parse(content, 'broken.exe'), null);
    assert.equal(parse(content, 'missing.exe'), null);
  }
});

test('selectReleaseAssets matches NSIS setup installer, portable fallback, Android APK, and SHA256SUMS', () => {
  const assets = [
    { name: 'MoJian-Markdown-Android-1.2.0-Release.apk', size: 12_000_000 },
    { name: 'MoJian-Markdown-Setup-1.2.0.exe', size: 88_000_000 },
    { name: 'SHA256SUMS.txt', size: 256 },
  ];

  const win = selectReleaseAssets(assets, 'windows');
  assert.equal(win.primaryAsset?.name, 'MoJian-Markdown-Setup-1.2.0.exe');
  assert.equal(win.checksumAsset?.name, 'SHA256SUMS.txt');

  const portableOnly = selectReleaseAssets(
    [{ name: 'MoJian-Markdown-Portable-1.2.0.exe', size: 88_000_000 }],
    'windows'
  );
  assert.equal(portableOnly.primaryAsset?.name, 'MoJian-Markdown-Portable-1.2.0.exe');

  const android = selectReleaseAssets(assets, 'android');
  assert.equal(android.primaryAsset?.name, 'MoJian-Markdown-Android-1.2.0-Release.apk');
  assert.equal(android.checksumAsset?.name, 'SHA256SUMS.txt');

  const winCore = electronCore.selectReleaseAssets(assets, 'windows');
  assert.equal(winCore.primaryAsset?.name, 'MoJian-Markdown-Setup-1.2.0.exe');
  assert.equal(winCore.checksumAsset?.name, 'SHA256SUMS.txt');
});

test('isAllowedExternalUrl strictly permits only pinned RelayHub host or https://github.com/ URLs', () => {
  for (const check of [isAllowedExternalUrl, electronCore.isAllowedExternalUrl]) {
    assert.equal(check('https://sz.nglsls.site/ae/dashbord'), true);
    assert.equal(check('https://github.com/NGLS-ls/ZenMark/releases/tag/v1.0.0'), true);
    assert.equal(check('http://sz.nglsls.site/ae/dashbord'), false);
    assert.equal(check('https://user:pass@sz.nglsls.site/ae/dashbord'), false);
    assert.equal(check('https://sz.nglsls.site.evil.com/ae/dashbord'), false);
    assert.equal(check('http://github.com/NGLS-ls/ZenMark'), false);
    assert.equal(check('https://evil.com/github.com/NGLS-ls/ZenMark'), false);
    assert.equal(check('https://github.com.evil.com/x'), false);
    assert.equal(check('javascript:alert(1)'), false);
    assert.equal(check('file:///C:/Windows/System32/calc.exe'), false);
  }
});

test('RelayHub defaults, HTTPS allowlist, and explicit status enum mapping match contract', () => {
  assert.equal(DEFAULT_UPDATE_PROVIDER, 'relayhub');
  assert.equal(electronCore.DEFAULT_UPDATE_PROVIDER, 'relayhub');
  assert.equal(DEFAULT_RELAYHUB_BASE_URL, 'https://sz.nglsls.site/ae/dashbord');
  assert.equal(electronCore.DEFAULT_RELAYHUB_BASE_URL, 'https://sz.nglsls.site/ae/dashbord');
  assert.equal(DEFAULT_RELAYHUB_APP_SLUG, 'zenmark');
  assert.equal(electronCore.DEFAULT_RELAYHUB_APP_SLUG, 'zenmark');

  for (const check of [isAllowedRelayHubUrl, electronCore.isAllowedRelayHubUrl]) {
    assert.equal(check(`https://${DEFAULT_RELAYHUB_ALLOWED_HOST}/ae/dashbord/api/v1/updates/zenmark/latest`), true);
    assert.equal(check(`http://${DEFAULT_RELAYHUB_ALLOWED_HOST}/ae/dashbord/dl/a.exe`), false);
    assert.equal(check(`https://u:p@${DEFAULT_RELAYHUB_ALLOWED_HOST}/ae/dashbord/dl/a.exe`), false);
    assert.equal(check('https://github.com/NGLS-ls/ZenMark'), false);
  }

  const sha = 'c'.repeat(64);
  const availPayload = {
    status: 'update_available',
    latest_version: '2.0.0',
    title: 'ZenMark v2.0.0',
    release_notes: 'RelayHub notes',
    sha256sums_url: `${DEFAULT_RELAYHUB_BASE_URL}/api/v1/updates/zenmark/2.0.0/SHA256SUMS.txt`,
    matched_asset: {
      filename: 'MoJian-Markdown-Setup-2.0.0.exe',
      size_bytes: 50_000_000,
      sha256: sha,
      download_url: `${DEFAULT_RELAYHUB_BASE_URL}/dl/apps/zenmark/2.0.0/MoJian-Markdown-Setup-2.0.0.exe`,
    },
  };

  const webParsed = parseRelayHubUpdateResponse(availPayload, { currentVersion: '1.0.0', platform: 'windows' });
  assert.equal(webParsed.provider, 'relayhub');
  assert.equal(webParsed.status, 'update_available');
  assert.equal(webParsed.has_update, true);
  assert.equal(webParsed.expected_sha256, sha);

  const elecParsed = electronCore.parseRelayHubUpdateResponse(availPayload, { currentVersion: '1.0.0', platform: 'windows', canSelfUpdate: true });
  assert.equal(elecParsed.provider, 'relayhub');
  assert.equal(elecParsed.status, 'update_available');
  assert.equal(elecParsed.has_update, true);
  assert.equal(elecParsed.expected_sha256, sha);

  for (const st of ['auth_required', 'no_release', 'error']) {
    const r1 = parseRelayHubUpdateResponse({ status: st, error: 'msg' }, { currentVersion: '1.0.0', platform: 'windows' });
    const r2 = electronCore.parseRelayHubUpdateResponse({ status: st, error: 'msg' }, { currentVersion: '1.0.0', platform: 'windows' });
    assert.equal(r1.status, st);
    assert.equal(r1.has_update, false);
    assert.equal(r2.status, st);
    assert.equal(r2.has_update, false);
  }
});

test('buildWindowsSwapScript emits UTF-8 BOM, escapes single quotes and Chinese paths, and includes atomic Move-Item + TOCTOU hash + .bak rollback', () => {
  const sampleHash = 'a'.repeat(64);
  const scriptBuf = electronCore.buildWindowsSwapScript({
    pid: 4242,
    targetExe: "D:\\O'Brien\\我的软件\\墨简\\MoJian-Markdown-Portable-1.0.0.exe",
    stagedExe: "D:\\O'Brien\\我的软件\\墨简\\MoJian-Markdown.data\\updates\\MoJian-Markdown-Portable-1.1.0.exe",
    workDir: "D:\\O'Brien\\我的软件\\墨简",
    expectedSha256: sampleHash,
  });

  // Must start with UTF-8 BOM [0xEF, 0xBB, 0xBF]
  assert.deepEqual(scriptBuf.subarray(0, 3), Buffer.from([0xef, 0xbb, 0xbf]));

  const text = scriptBuf.subarray(3).toString('utf8');
  assert.match(text, /\$OldPid = 4242/);
  assert.match(text, /D:\\O''Brien\\我的软件\\墨简\\MoJian-Markdown-Portable-1\.0\.0\.exe/);
  assert.match(text, /\.bak'/);
  assert.match(text, /Get-FileHash -LiteralPath \$StagedExe -Algorithm SHA256/);
  assert.match(text, /Move-Item -LiteralPath \$TargetExe -Destination \$BackupExe -Force/);
  assert.match(text, /Move-Item -LiteralPath \$BackupExe -Destination \$TargetExe -Force/);
  assert.match(text, /Start-Process -FilePath \$TargetExe -WorkingDirectory \$WorkDir/);
});

test('buildWindowsNsisUpdateScript and extractMarkdownFileArgs handle NSIS silent upgrade, EncodedCommand launcher, and .md file associations', () => {
  const sampleHash = 'b'.repeat(64);
  const nsisBuf = electronCore.buildWindowsNsisUpdateScript({
    pid: 8888,
    installerExe: "C:\\Users\\O'Brien\\AppData\\Local\\MoJian\\updates\\MoJian-Markdown-Setup-1.2.0.exe",
    targetExe: "C:\\Users\\O'Brien\\AppData\\Local\\Programs\\MoJian-Markdown\\MoJian-Markdown.exe",
    workDir: "C:\\Users\\O'Brien\\AppData\\Local\\Programs\\MoJian-Markdown",
    expectedSha256: sampleHash,
  });
  assert.deepEqual(nsisBuf.subarray(0, 3), Buffer.from([0xef, 0xbb, 0xbf]));
  const nsisText = nsisBuf.subarray(3).toString('utf8');
  assert.match(nsisText, /\$OldPid = 8888/);
  assert.match(nsisText, /Get-FileHash -LiteralPath \$InstallerExe -Algorithm SHA256/);
  assert.match(nsisText, /ArgumentList '\/S' -Wait -PassThru/);
  assert.match(nsisText, /\$TargetProcName = 'MoJian-Markdown'/);
  assert.match(nsisText, /apply-update\.log/);
  assert.match(nsisText, /O''Brien/);

  const launcherArgs = electronCore.buildWindowsPsLauncherArgs(
    'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe'
  );
  assert.equal(launcherArgs[0], '/d');
  assert.equal(launcherArgs[1], '/s');
  assert.equal(launcherArgs[2], '/c');
  assert.match(
    launcherArgs[3],
    /^"start "" \/min "C:\\Windows\\System32\\WindowsPowerShell\\v1\.0\\powershell\.exe" -NoProfile -NonInteractive -ExecutionPolicy Bypass -WindowStyle Hidden -EncodedCommand [A-Za-z0-9+/=]+"$/
  );

  // Portable runtime prefers portable exe when both exist
  const bothAssets = [
    { name: 'MoJian-Markdown-Setup-1.2.0.exe' },
    { name: 'MoJian-Markdown-Portable-1.2.0.exe' },
  ];
  assert.equal(
    electronCore.selectReleaseAssets(bothAssets, 'windows', { isPortable: true }).primaryAsset?.name,
    'MoJian-Markdown-Portable-1.2.0.exe'
  );
  assert.equal(
    electronCore.selectReleaseAssets(bothAssets, 'windows', { isPortable: false }).primaryAsset?.name,
    'MoJian-Markdown-Setup-1.2.0.exe'
  );

  // Download allowlist, UNC rejection, and filename sanitization
  assert.equal(electronCore.isAllowedGithubDownloadUrl('https://objects.githubusercontent.com/a/b.exe'), true);
  assert.equal(electronCore.isAllowedGithubDownloadUrl('https://evil.com/b.exe'), false);
  assert.equal(electronCore.isUncPath('\\\\evil-server\\share\\file.md'), true);
  assert.equal(electronCore.isUncPath('D:\\notes\\a.md'), false);
  assert.equal(electronCore.sanitizeFilename('../../evil:file*.md'), 'evil_file_.md');

  const extracted = electronCore.extractMarkdownFileArgs(
    [
      'C:\\Program Files\\MoJian\\MoJian-Markdown.exe',
      '--allow-file-access',
      '"D:\\我的笔记\\小重点.md"',
      'D:\\docs\\readme.markdown',
      'file:///C:/Users/Test/Notes/%E5%8F%8C%E5%87%BB%E6%B5%8B%E8%AF%95.md',
      'D:\\docs\\ignore.png',
    ],
    true
  );
  assert.deepEqual(extracted, [
    'D:\\我的笔记\\小重点.md',
    'D:\\docs\\readme.markdown',
    'C:/Users/Test/Notes/双击测试.md',
  ]);
});

test('verifyPeMagicHeader, formatErrorChain, and sanitizeSettingsForRenderer enforce security invariants', () => {
  assert.equal(electronCore.verifyPeMagicHeader(Buffer.from([0x4d, 0x5a, 0x90, 0x00])), true);
  assert.equal(electronCore.verifyPeMagicHeader(Buffer.from('<!DOCTYPE html>')), false);
  assert.equal(electronCore.verifyPeMagicHeader(Buffer.from([0x4d])), false);

  const rootErr = new Error('TLS handshake failed');
  const wrapped = new Error('fetch failed', { cause: rootErr });
  assert.equal(formatErrorChain(wrapped), 'fetch failed -> TLS handshake failed');
  assert.equal(electronCore.formatErrorChain(wrapped), 'fetch failed -> TLS handshake failed');

  const safe = electronCore.sanitizeSettingsForRenderer(
    { repo: 'NGLS-ls/ZenMark', github_token: 'ghp_super_secret_token_12345' },
    { currentVersion: '1.0.0', platform: 'windows', canSelfUpdate: true }
  );
  assert.equal(safe.has_token, true);
  assert.equal('github_token' in safe, false);
  assert.equal(JSON.stringify(safe).includes('ghp_super_secret'), false);
});
