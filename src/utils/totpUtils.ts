/**
 * Pure offline RFC 4648 Base32 + RFC 6238 TOTP (2FA Authenticator) engine.
 * Works identically in Electron, Capacitor Android WebView, browsers (including HTTP dev), and Node.js tests
 * with zero network calls and zero external dependencies.
 */

export interface TotpSpec {
  secret: string;
  label: string;
  digits: number;
  period: number;
  valid: boolean;
  error?: string;
}

export interface TotpSnapshot {
  code: string;
  formattedCode: string;
  remainingSeconds: number;
  period: number;
  progress: number; // 0..1 remaining ratio
}

const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const BASE32_LOOKUP = new Map<string, number>(
  Array.from(BASE32_ALPHABET).map((ch, idx) => [ch, idx])
);

/**
 * Normalize a user-supplied Base32 secret (strip whitespace, hyphens, trailing '=' padding, uppercase).
 */
export function normalizeBase32Secret(raw: string): string {
  return String(raw || '')
    .trim()
    .replace(/[\s-]+/g, '')
    .replace(/=+$/g, '')
    .toUpperCase();
}

/**
 * Decode an RFC 4648 Base32 string into raw bytes. Returns null if invalid.
 */
export function decodeBase32(raw: string): Uint8Array | null {
  const cleaned = normalizeBase32Secret(raw);
  if (!cleaned) return null;

  let bits = 0;
  let value = 0;
  const bytes: number[] = [];

  for (let i = 0; i < cleaned.length; i++) {
    const idx = BASE32_LOOKUP.get(cleaned[i]);
    if (idx === undefined) return null;
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      bits -= 8;
      bytes.push((value >>> bits) & 0xff);
    }
  }

  // Require at least 8 bytes (64 bits / 13 Base32 chars) so obvious typos fail validation
  if (bytes.length < 8) return null;
  return new Uint8Array(bytes);
}

/**
 * Validate a Base32 TOTP secret string.
 */
export function validateTotpSecret(raw: string): { valid: boolean; normalized: string; error?: string } {
  const normalized = normalizeBase32Secret(raw);
  if (!normalized) {
    return { valid: false, normalized: '', error: '密钥不能为空' };
  }
  for (let i = 0; i < normalized.length; i++) {
    if (!BASE32_LOOKUP.has(normalized[i])) {
      return {
        valid: false,
        normalized,
        error: `包含非法 Base32 字符「${normalized[i]}」（仅允许 A-Z 与 2-7）`,
      };
    }
  }
  const bytes = decodeBase32(normalized);
  if (!bytes) {
    return { valid: false, normalized, error: '密钥长度过短（至少需 13 位 Base32 字符）' };
  }
  return { valid: true, normalized };
}

/**
 * Parse a standard `otpauth://totp/...` URI into a TotpSpec.
 */
export function parseOtpAuthUri(raw: string): TotpSpec | null {
  const trimmed = String(raw || '').trim();
  if (!/^otpauth:\/\/totp\//i.test(trimmed)) return null;
  try {
    const parsed = new URL(trimmed);
    const rawSecret = parsed.searchParams.get('secret') || '';
    const issuerParam = (parsed.searchParams.get('issuer') || '').trim();
    const rawPath = decodeURIComponent(parsed.pathname.replace(/^\/+/, '')).trim();
    const label = issuerParam && !rawPath.toLowerCase().includes(issuerParam.toLowerCase())
      ? `${issuerParam}${rawPath ? ` (${rawPath})` : ''}`
      : rawPath || issuerParam;

    const digitsRaw = Number(parsed.searchParams.get('digits') || '6');
    const digits = digitsRaw === 8 ? 8 : 6;
    const periodRaw = Number(parsed.searchParams.get('period') || '30');
    const period = Number.isFinite(periodRaw) && periodRaw >= 10 && periodRaw <= 300
      ? Math.round(periodRaw)
      : 30;

    const check = validateTotpSecret(rawSecret);
    return {
      secret: check.normalized || rawSecret.trim(),
      label: label.replace(/[|{}]/g, '').slice(0, 48),
      digits,
      period,
      valid: check.valid,
      error: check.error,
    };
  } catch {
    return {
      secret: '',
      label: '',
      digits: 6,
      period: 30,
      valid: false,
      error: 'otpauth:// 链接格式无法解析',
    };
  }
}

/**
 * Parse `{{totp:SECRET}}`, `{{totp:SECRET|Label}}`, `{{totp:SECRET|Label|digits=8|period=60}}`,
 * `otpauth://totp/...`, or a bare Base32 secret string.
 */
export function parseTotpDeclaration(raw: string): TotpSpec {
  const trimmed = String(raw || '').trim();
  if (/^otpauth:\/\/totp\//i.test(trimmed)) {
    return (
      parseOtpAuthUri(trimmed) || {
        secret: '',
        label: '',
        digits: 6,
        period: 30,
        valid: false,
        error: '无效的 otpauth:// 链接',
      }
    );
  }

  let body = trimmed;
  const wrappedMatch = trimmed.match(/^\{\{\s*totp\s*:\s*([\s\S]+?)\s*\}\}$/i);
  if (wrappedMatch) {
    body = wrappedMatch[1].trim();
  }

  if (/^otpauth:\/\/totp\//i.test(body)) {
    return (
      parseOtpAuthUri(body) || {
        secret: '',
        label: '',
        digits: 6,
        period: 30,
        valid: false,
        error: '无效的 otpauth:// 链接',
      }
    );
  }

  const parts = body.split('|').map((p) => p.trim());
  const rawSecret = parts[0] || '';
  let label = '';
  let digits = 6;
  let period = 30;

  for (let i = 1; i < parts.length; i++) {
    const part = parts[i];
    if (!part) continue;
    const dm = part.match(/^digits=(\d+)$/i);
    if (dm) {
      digits = Number(dm[1]) === 8 ? 8 : 6;
      continue;
    }
    const pm = part.match(/^period=(\d+)$/i);
    if (pm) {
      const pVal = Number(pm[1]);
      if (Number.isFinite(pVal) && pVal >= 10 && pVal <= 300) {
        period = Math.round(pVal);
      }
      continue;
    }
    if (!label) {
      label = part.replace(/[|{}]/g, '').slice(0, 48);
    }
  }

  const check = validateTotpSecret(rawSecret);
  return {
    secret: check.valid ? check.normalized : rawSecret.trim(),
    label,
    digits,
    period,
    valid: check.valid,
    error: check.error,
  };
}

/**
 * Serialize a TOTP declaration cleanly back into inline Markdown syntax `{{totp:SECRET|Label}}`.
 */
export function formatTotpMarkdown(input: {
  secret: string;
  label?: string;
  digits?: number;
  period?: number;
}): string {
  const cleanSecret = normalizeBase32Secret(input.secret) || String(input.secret || '').trim();
  const cleanLabel = String(input.label || '')
    .trim()
    .replace(/[|{}]/g, '')
    .slice(0, 48);
  const digits = input.digits === 8 ? 8 : 6;
  const period =
    typeof input.period === 'number' && Number.isFinite(input.period) && input.period >= 10 && input.period <= 300
      ? Math.round(input.period)
      : 30;

  const segments = [cleanSecret];
  if (cleanLabel) segments.push(cleanLabel);
  if (digits !== 6) segments.push(`digits=${digits}`);
  if (period !== 30) segments.push(`period=${period}`);
  return `{{totp:${segments.join('|')}}}`;
}

// ==================== Pure TypeScript SHA-1 & HMAC-SHA1 (RFC 3174 / RFC 2104) ====================

function rotl32(val: number, bits: number): number {
  return ((val << bits) | (val >>> (32 - bits))) >>> 0;
}

function sha1(message: Uint8Array): Uint8Array {
  const msgLen = message.length;
  const bitLenHi = Math.floor(msgLen / 0x20000000);
  const bitLenLo = (msgLen << 3) >>> 0;

  const paddedLen = (((msgLen + 9 + 63) >> 6) << 6);
  const padded = new Uint8Array(paddedLen);
  padded.set(message);
  padded[msgLen] = 0x80;

  const view = new DataView(padded.buffer);
  view.setUint32(paddedLen - 8, bitLenHi, false);
  view.setUint32(paddedLen - 4, bitLenLo, false);

  let h0 = 0x67452301;
  let h1 = 0xefcdab89;
  let h2 = 0x98badcfe;
  let h3 = 0x10325476;
  let h4 = 0xc3d2e1f0;

  const w = new Uint32Array(80);

  for (let offset = 0; offset < paddedLen; offset += 64) {
    for (let i = 0; i < 16; i++) {
      w[i] = view.getUint32(offset + i * 4, false);
    }
    for (let i = 16; i < 80; i++) {
      w[i] = rotl32(w[i - 3] ^ w[i - 8] ^ w[i - 14] ^ w[i - 16], 1);
    }

    let a = h0;
    let b = h1;
    let c = h2;
    let d = h3;
    let e = h4;

    for (let i = 0; i < 80; i++) {
      let f: number;
      let k: number;
      if (i < 20) {
        f = ((b & c) | (~b & d)) >>> 0;
        k = 0x5a827999;
      } else if (i < 40) {
        f = (b ^ c ^ d) >>> 0;
        k = 0x6ed9eba1;
      } else if (i < 60) {
        f = ((b & c) | (b & d) | (c & d)) >>> 0;
        k = 0x8f1bbcdc;
      } else {
        f = (b ^ c ^ d) >>> 0;
        k = 0xca62c1d6;
      }
      const temp = (rotl32(a, 5) + f + e + k + w[i]) >>> 0;
      e = d;
      d = c;
      c = rotl32(b, 30);
      b = a;
      a = temp;
    }

    h0 = (h0 + a) >>> 0;
    h1 = (h1 + b) >>> 0;
    h2 = (h2 + c) >>> 0;
    h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0;
  }

  const out = new Uint8Array(20);
  const outView = new DataView(out.buffer);
  outView.setUint32(0, h0, false);
  outView.setUint32(4, h1, false);
  outView.setUint32(8, h2, false);
  outView.setUint32(12, h3, false);
  outView.setUint32(16, h4, false);
  return out;
}

function hmacSha1(key: Uint8Array, data: Uint8Array): Uint8Array {
  const blockSize = 64;
  let normalizedKey = key;
  if (normalizedKey.length > blockSize) {
    normalizedKey = sha1(normalizedKey);
  }
  const keyBlock = new Uint8Array(blockSize);
  keyBlock.set(normalizedKey);

  const oKeyPad = new Uint8Array(blockSize + 20);
  const iKeyPad = new Uint8Array(blockSize + data.length);

  for (let i = 0; i < blockSize; i++) {
    oKeyPad[i] = keyBlock[i] ^ 0x5c;
    iKeyPad[i] = keyBlock[i] ^ 0x36;
  }
  iKeyPad.set(data, blockSize);
  const innerHash = sha1(iKeyPad);
  oKeyPad.set(innerHash, blockSize);
  return sha1(oKeyPad);
}

export function formatTotpCode(code: string): string {
  if (code.length === 6) return `${code.slice(0, 3)} ${code.slice(3)}`;
  if (code.length === 8) return `${code.slice(0, 4)} ${code.slice(4)}`;
  return code;
}

/**
 * Synchronously compute an RFC 6238 TOTP code & countdown snapshot from a Base32 secret.
 * Returns null if the secret is invalid.
 */
export function generateTotpSync(
  rawSecret: string,
  options?: { digits?: number; period?: number; timestampMs?: number }
): TotpSnapshot | null {
  const keyBytes = decodeBase32(rawSecret);
  if (!keyBytes) return null;

  const digits = options?.digits === 8 ? 8 : 6;
  const period =
    options?.period && Number.isFinite(options.period) && options.period >= 10 && options.period <= 300
      ? Math.round(options.period)
      : 30;
  const nowMs = typeof options?.timestampMs === 'number' ? options.timestampMs : Date.now();
  const epochSec = Math.floor(nowMs / 1000);
  const counter = Math.floor(epochSec / period);

  // 8-byte big-endian counter
  const counterBuf = new Uint8Array(8);
  const counterView = new DataView(counterBuf.buffer);
  const hi = Math.floor(counter / 0x100000000);
  const lo = counter >>> 0;
  counterView.setUint32(0, hi, false);
  counterView.setUint32(4, lo, false);

  const digest = hmacSha1(keyBytes, counterBuf);
  const offset = digest[digest.length - 1] & 0x0f;
  const binary =
    ((digest[offset] & 0x7f) << 24) |
    ((digest[offset + 1] & 0xff) << 16) |
    ((digest[offset + 2] & 0xff) << 8) |
    (digest[offset + 3] & 0xff);

  const mod = digits === 8 ? 100000000 : 1000000;
  const code = String(binary % mod).padStart(digits, '0');

  const elapsedMsInWindow = ((nowMs % (period * 1000)) + period * 1000) % (period * 1000);
  const remainingMs = period * 1000 - elapsedMsInWindow;
  const remainingSeconds = Math.max(1, Math.ceil(remainingMs / 1000));
  const progress = Math.max(0, Math.min(1, remainingMs / (period * 1000)));

  return {
    code,
    formattedCode: formatTotpCode(code),
    remainingSeconds,
    period,
    progress,
  };
}
