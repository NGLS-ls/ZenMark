/**
 * Pure offline RFC 4648 Base32 + RFC 6238 TOTP (2FA Authenticator) engine.
 * Supports HMAC-SHA1, HMAC-SHA256, and HMAC-SHA512 with zero external dependencies
 * and zero network calls across Electron, Capacitor Android WebView, browsers, and Node.js.
 */

export type TotpAlgorithm = 'SHA1' | 'SHA256' | 'SHA512';

export interface TotpSpec {
  secret: string;
  label: string;
  digits: number;
  period: number;
  algorithm: TotpAlgorithm;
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
 * Strip control characters, newlines, tabs, pipes, backslashes, and braces from TOTP labels
 * so a label can never break single-line Markdown `{{totp:...}}` syntax or export redaction.
 */
export function sanitizeTotpLabel(raw: string): string {
  return String(raw || '')
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/[\u0000-\u001F\u007F]/g, '')
    .replace(/[|{}\\]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 48);
}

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

export function normalizeTotpAlgorithm(raw?: string | null): TotpAlgorithm | null {
  const cleaned = String(raw || 'SHA1')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '');
  if (!cleaned || cleaned === 'SHA1') return 'SHA1';
  if (cleaned === 'SHA256') return 'SHA256';
  if (cleaned === 'SHA512') return 'SHA512';
  return null;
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
 * Parse a standard `otpauth://totp/...` URI into a TotpSpec with strict parameter validation.
 */
export function parseOtpAuthUri(raw: string): TotpSpec | null {
  const trimmed = String(raw || '').trim();
  if (!/^otpauth:\/\/totp\//i.test(trimmed)) return null;
  try {
    const parsed = new URL(trimmed);
    const rawSecret = parsed.searchParams.get('secret') || '';
    const issuerParam = sanitizeTotpLabel(parsed.searchParams.get('issuer') || '');
    const rawPath = sanitizeTotpLabel(decodeURIComponent(parsed.pathname.replace(/^\/+/, '')));
    const combinedLabel =
      issuerParam && !rawPath.toLowerCase().includes(issuerParam.toLowerCase())
        ? `${issuerParam}${rawPath ? ` (${rawPath})` : ''}`
        : rawPath || issuerParam;
    const label = sanitizeTotpLabel(combinedLabel);

    const rawAlg = parsed.searchParams.get('algorithm');
    const algorithm = normalizeTotpAlgorithm(rawAlg);
    if (!algorithm) {
      return {
        secret: normalizeBase32Secret(rawSecret) || rawSecret.trim(),
        label,
        digits: 6,
        period: 30,
        algorithm: 'SHA1',
        valid: false,
        error: `不支持的哈希算法「${rawAlg}」（仅支持 SHA1 / SHA256 / SHA512）`,
      };
    }

    const rawDigits = parsed.searchParams.get('digits');
    let digits = 6;
    if (rawDigits !== null && rawDigits.trim() !== '') {
      const parsedDigits = Number(rawDigits);
      if (parsedDigits !== 6 && parsedDigits !== 8) {
        return {
          secret: normalizeBase32Secret(rawSecret) || rawSecret.trim(),
          label,
          digits: 6,
          period: 30,
          algorithm,
          valid: false,
          error: `仅支持 6 位或 8 位验证码（当前：${rawDigits}）`,
        };
      }
      digits = parsedDigits;
    }

    const rawPeriod = parsed.searchParams.get('period');
    let period = 30;
    if (rawPeriod !== null && rawPeriod.trim() !== '') {
      const parsedPeriod = Number(rawPeriod);
      if (!Number.isInteger(parsedPeriod) || parsedPeriod < 10 || parsedPeriod > 300) {
        return {
          secret: normalizeBase32Secret(rawSecret) || rawSecret.trim(),
          label,
          digits,
          period: 30,
          algorithm,
          valid: false,
          error: `刷新周期需为 10–300 秒之间的整数（当前：${rawPeriod}）`,
        };
      }
      period = parsedPeriod;
    }

    const check = validateTotpSecret(rawSecret);
    return {
      secret: check.valid ? check.normalized : rawSecret.trim(),
      label,
      digits,
      period,
      algorithm,
      valid: check.valid,
      error: check.error,
    };
  } catch {
    return {
      secret: '',
      label: '',
      digits: 6,
      period: 30,
      algorithm: 'SHA1',
      valid: false,
      error: 'otpauth:// 链接格式无法解析',
    };
  }
}

/**
 * Parse `{{totp:SECRET}}`, `{{totp:SECRET|Label}}`, `{{totp:SECRET\|Label\|digits=8\|period=60\|alg=SHA256}}`,
 * `otpauth://totp/...`, or a bare Base32 secret string.
 * Supports both raw `|` and GFM-table-escaped `\|` separators cleanly.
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
        algorithm: 'SHA1',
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
        algorithm: 'SHA1',
        valid: false,
        error: '无效的 otpauth:// 链接',
      }
    );
  }

  // Support both unescaped `|` and GFM-table-escaped `\|` parameter separators
  const parts = body.split(/\\?\|/).map((p) => p.trim());
  const rawSecret = parts[0] || '';
  let label = '';
  let digits = 6;
  let period = 30;
  let algorithm: TotpAlgorithm = 'SHA1';
  let paramError: string | undefined;

  for (let i = 1; i < parts.length; i++) {
    const part = parts[i];
    if (!part) continue;
    const dm = part.match(/^digits=(.+)$/i);
    if (dm) {
      const val = Number(dm[1]);
      if (val === 6 || val === 8) {
        digits = val;
      } else {
        paramError = `仅支持 6 位或 8 位验证码（当前：${dm[1]}）`;
      }
      continue;
    }
    const pm = part.match(/^period=(.+)$/i);
    if (pm) {
      const pVal = Number(pm[1]);
      if (Number.isInteger(pVal) && pVal >= 10 && pVal <= 300) {
        period = pVal;
      } else {
        paramError = `刷新周期需为 10–300 秒之间的整数（当前：${pm[1]}）`;
      }
      continue;
    }
    const am = part.match(/^(?:alg|algorithm)=(.+)$/i);
    if (am) {
      const normalizedAlg = normalizeTotpAlgorithm(am[1]);
      if (normalizedAlg) {
        algorithm = normalizedAlg;
      } else {
        paramError = `不支持的哈希算法「${am[1]}」（仅支持 SHA1 / SHA256 / SHA512）`;
      }
      continue;
    }
    if (!label) {
      label = sanitizeTotpLabel(part);
    }
  }

  const check = validateTotpSecret(rawSecret);
  if (paramError) {
    return {
      secret: check.valid ? check.normalized : rawSecret.trim(),
      label,
      digits,
      period,
      algorithm,
      valid: false,
      error: paramError,
    };
  }

  return {
    secret: check.valid ? check.normalized : rawSecret.trim(),
    label,
    digits,
    period,
    algorithm,
    valid: check.valid,
    error: check.error,
  };
}

/**
 * Serialize a TOTP declaration cleanly back into single-line inline Markdown syntax `{{totp:SECRET|Label}}`.
 */
export function formatTotpMarkdown(input: {
  secret: string;
  label?: string;
  digits?: number;
  period?: number;
  algorithm?: string;
}): string {
  const cleanSecret =
    normalizeBase32Secret(input.secret) ||
    String(input.secret || '')
      .replace(/[\r\n\t|{}\\]/g, '')
      .trim();
  const cleanLabel = sanitizeTotpLabel(input.label || '');
  const digits = input.digits === 8 ? 8 : 6;
  const period =
    typeof input.period === 'number' && Number.isInteger(input.period) && input.period >= 10 && input.period <= 300
      ? input.period
      : 30;
  const algorithm = normalizeTotpAlgorithm(input.algorithm) || 'SHA1';

  const segments = [cleanSecret];
  if (cleanLabel) segments.push(cleanLabel);
  if (digits !== 6) segments.push(`digits=${digits}`);
  if (period !== 30) segments.push(`period=${period}`);
  if (algorithm !== 'SHA1') segments.push(`alg=${algorithm}`);
  return `{{totp:${segments.join('|')}}}`;
}

// ==================== Pure TypeScript SHA-1 / SHA-256 / SHA-512 & HMAC ====================

function rotl32(val: number, bits: number): number {
  return ((val << bits) | (val >>> (32 - bits))) >>> 0;
}

function rotr32(val: number, bits: number): number {
  return ((val >>> bits) | (val << (32 - bits))) >>> 0;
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

const SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

function sha256(message: Uint8Array): Uint8Array {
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

  let h0 = 0x6a09e667;
  let h1 = 0xbb67ae85;
  let h2 = 0x3c6ef372;
  let h3 = 0xa54ff53a;
  let h4 = 0x510e527f;
  let h5 = 0x9b05688c;
  let h6 = 0x1f83d9ab;
  let h7 = 0x5be0cd19;

  const w = new Uint32Array(64);

  for (let offset = 0; offset < paddedLen; offset += 64) {
    for (let i = 0; i < 16; i++) {
      w[i] = view.getUint32(offset + i * 4, false);
    }
    for (let i = 16; i < 64; i++) {
      const s0 = (rotr32(w[i - 15], 7) ^ rotr32(w[i - 15], 18) ^ (w[i - 15] >>> 3)) >>> 0;
      const s1 = (rotr32(w[i - 2], 17) ^ rotr32(w[i - 2], 19) ^ (w[i - 2] >>> 10)) >>> 0;
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }

    let a = h0;
    let b = h1;
    let c = h2;
    let d = h3;
    let e = h4;
    let f = h5;
    let g = h6;
    let h = h7;

    for (let i = 0; i < 64; i++) {
      const S1 = (rotr32(e, 6) ^ rotr32(e, 11) ^ rotr32(e, 25)) >>> 0;
      const ch = ((e & f) ^ (~e & g)) >>> 0;
      const temp1 = (h + S1 + ch + SHA256_K[i] + w[i]) >>> 0;
      const S0 = (rotr32(a, 2) ^ rotr32(a, 13) ^ rotr32(a, 22)) >>> 0;
      const maj = ((a & b) ^ (a & c) ^ (b & c)) >>> 0;
      const temp2 = (S0 + maj) >>> 0;

      h = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }

    h0 = (h0 + a) >>> 0;
    h1 = (h1 + b) >>> 0;
    h2 = (h2 + c) >>> 0;
    h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0;
    h5 = (h5 + f) >>> 0;
    h6 = (h6 + g) >>> 0;
    h7 = (h7 + h) >>> 0;
  }

  const out = new Uint8Array(32);
  const outView = new DataView(out.buffer);
  outView.setUint32(0, h0, false);
  outView.setUint32(4, h1, false);
  outView.setUint32(8, h2, false);
  outView.setUint32(12, h3, false);
  outView.setUint32(16, h4, false);
  outView.setUint32(20, h5, false);
  outView.setUint32(24, h6, false);
  outView.setUint32(28, h7, false);
  return out;
}

const MASK64 = 0xffffffffffffffffn;
const SHA512_K = [
  0x428a2f98d728ae22n, 0x7137449123ef65cdn, 0xb5c0fbcfec4d3b2fn, 0xe9b5dba58189dbbcn,
  0x3956c25bf348b538n, 0x59f111f1b605d019n, 0x923f82a4af194f9bn, 0xab1c5ed5da6d8118n,
  0xd807aa98a3030242n, 0x12835b0145706fben, 0x243185be4ee4b28cn, 0x550c7dc3d5ffb4e2n,
  0x72be5d74f27b896fn, 0x80deb1fe3b1696b1n, 0x9bdc06a725c71235n, 0xc19bf174cf692694n,
  0xe49b69c19ef14ad2n, 0xefbe4786384f25e3n, 0x0fc19dc68b8cd5b5n, 0x240ca1cc77ac9c65n,
  0x2de92c6f592b0275n, 0x4a7484aa6ea6e483n, 0x5cb0a9dcbd41fbd4n, 0x76f988da831153b5n,
  0x983e5152ee66dfabn, 0xa831c66d2db43210n, 0xb00327c898fb213fn, 0xbf597fc7beef0ee4n,
  0xc6e00bf33da88fc2n, 0xd5a79147930aa725n, 0x06ca6351e003826fn, 0x142929670a0e6e70n,
  0x27b70a8546d22ffcn, 0x2e1b21385c26c926n, 0x4d2c6dfc5ac42aedn, 0x53380d139d95b3dfn,
  0x650a73548baf63den, 0x766a0abb3c77b2a8n, 0x81c2c92e47edaee6n, 0x92722c851482353bn,
  0xa2bfe8a14cf10364n, 0xa81a664bbc423001n, 0xc24b8b70d0f89791n, 0xc76c51a30654be30n,
  0xd192e819d6ef5218n, 0xd69906245565a910n, 0xf40e35855771202an, 0x106aa07032bbd1b8n,
  0x19a4c116b8d2d0c8n, 0x1e376c085141ab53n, 0x2748774cdf8eeb99n, 0x34b0bcb5e19b48a8n,
  0x391c0cb3c5c95a63n, 0x4ed8aa4ae3418acbn, 0x5b9cca4f7763e373n, 0x682e6ff3d6b2b8a3n,
  0x748f82ee5defb2fcn, 0x78a5636f43172f60n, 0x84c87814a1f0ab72n, 0x8cc702081a6439ecn,
  0x90befffa23631e28n, 0xa4506cebde82bde9n, 0xbef9a3f7b2c67915n, 0xc67178f2e372532bn,
  0xca273eceea26619cn, 0xd186b8c721c0c207n, 0xeada7dd6cde0eb1en, 0xf57d4f7fee6ed178n,
  0x06f067aa72176fban, 0x0a637dc5a2c898a6n, 0x113f9804bef90daen, 0x1b710b35131c471bn,
  0x28db77f523047d84n, 0x32caab7b40c72493n, 0x3c9ebe0a15c9bebcn, 0x431d67c49c100d4cn,
  0x4cc5d4becb3e42b6n, 0x597f299cfc657e2an, 0x5fcb6fab3ad6faecn, 0x6c44198c4a475817n,
];

function rotr64(x: bigint, n: bigint): bigint {
  return ((x >> n) | ((x << (64n - n)) & MASK64)) & MASK64;
}

function sha512(message: Uint8Array): Uint8Array {
  const msgLen = message.length;
  const paddedLen = Math.ceil((msgLen + 17) / 128) * 128;
  const padded = new Uint8Array(paddedLen);
  padded.set(message);
  padded[msgLen] = 0x80;

  const view = new DataView(padded.buffer);
  const bitLen = BigInt(msgLen) * 8n;
  view.setBigUint64(paddedLen - 16, bitLen >> 64n, false);
  view.setBigUint64(paddedLen - 8, bitLen & MASK64, false);

  let h0 = 0x6a09e667f3bcc908n;
  let h1 = 0xbb67ae8584caa73bn;
  let h2 = 0x3c6ef372fe94f82bn;
  let h3 = 0xa54ff53a5f1d36f1n;
  let h4 = 0x510e527fade682d1n;
  let h5 = 0x9b05688c2b3e6c1fn;
  let h6 = 0x1f83d9abfb41bd6bn;
  let h7 = 0x5be0cd19137e2179n;

  const w = new Array<bigint>(80).fill(0n);

  for (let offset = 0; offset < paddedLen; offset += 128) {
    for (let i = 0; i < 16; i++) {
      w[i] = view.getBigUint64(offset + i * 8, false);
    }
    for (let i = 16; i < 80; i++) {
      const s0 = rotr64(w[i - 15], 1n) ^ rotr64(w[i - 15], 8n) ^ (w[i - 15] >> 7n);
      const s1 = rotr64(w[i - 2], 19n) ^ rotr64(w[i - 2], 61n) ^ (w[i - 2] >> 6n);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) & MASK64;
    }

    let a = h0;
    let b = h1;
    let c = h2;
    let d = h3;
    let e = h4;
    let f = h5;
    let g = h6;
    let h = h7;

    for (let i = 0; i < 80; i++) {
      const S1 = rotr64(e, 14n) ^ rotr64(e, 18n) ^ rotr64(e, 41n);
      const ch = (e & f) ^ ((~e & MASK64) & g);
      const temp1 = (h + S1 + ch + SHA512_K[i] + w[i]) & MASK64;
      const S0 = rotr64(a, 28n) ^ rotr64(a, 34n) ^ rotr64(a, 39n);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) & MASK64;

      h = g;
      g = f;
      f = e;
      e = (d + temp1) & MASK64;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) & MASK64;
    }

    h0 = (h0 + a) & MASK64;
    h1 = (h1 + b) & MASK64;
    h2 = (h2 + c) & MASK64;
    h3 = (h3 + d) & MASK64;
    h4 = (h4 + e) & MASK64;
    h5 = (h5 + f) & MASK64;
    h6 = (h6 + g) & MASK64;
    h7 = (h7 + h) & MASK64;
  }

  const out = new Uint8Array(64);
  const outView = new DataView(out.buffer);
  outView.setBigUint64(0, h0, false);
  outView.setBigUint64(8, h1, false);
  outView.setBigUint64(16, h2, false);
  outView.setBigUint64(24, h3, false);
  outView.setBigUint64(32, h4, false);
  outView.setBigUint64(40, h5, false);
  outView.setBigUint64(48, h6, false);
  outView.setBigUint64(56, h7, false);
  return out;
}

function hmac(
  algorithm: TotpAlgorithm,
  key: Uint8Array,
  data: Uint8Array
): Uint8Array {
  const hashFn = algorithm === 'SHA256' ? sha256 : algorithm === 'SHA512' ? sha512 : sha1;
  const blockSize = algorithm === 'SHA512' ? 128 : 64;
  const digestSize = algorithm === 'SHA256' ? 32 : algorithm === 'SHA512' ? 64 : 20;

  let normalizedKey = key;
  if (normalizedKey.length > blockSize) {
    normalizedKey = hashFn(normalizedKey);
  }
  const keyBlock = new Uint8Array(blockSize);
  keyBlock.set(normalizedKey);

  const oKeyPad = new Uint8Array(blockSize + digestSize);
  const iKeyPad = new Uint8Array(blockSize + data.length);

  for (let i = 0; i < blockSize; i++) {
    oKeyPad[i] = keyBlock[i] ^ 0x5c;
    iKeyPad[i] = keyBlock[i] ^ 0x36;
  }
  iKeyPad.set(data, blockSize);
  const innerHash = hashFn(iKeyPad);
  oKeyPad.set(innerHash, blockSize);
  return hashFn(oKeyPad);
}

export function formatTotpCode(code: string): string {
  if (code.length === 6) return `${code.slice(0, 3)} ${code.slice(3)}`;
  if (code.length === 8) return `${code.slice(0, 4)} ${code.slice(4)}`;
  return code;
}

/**
 * Synchronously compute an RFC 6238 TOTP code & countdown snapshot from a Base32 secret.
 * Supports SHA1, SHA256, and SHA512. Returns null if the secret or options are invalid.
 */
export function generateTotpSync(
  rawSecret: string,
  options?: { digits?: number; period?: number; algorithm?: string; timestampMs?: number }
): TotpSnapshot | null {
  const keyBytes = decodeBase32(rawSecret);
  if (!keyBytes) return null;

  const algorithm = normalizeTotpAlgorithm(options?.algorithm);
  if (!algorithm) return null;

  const digits = options?.digits ?? 6;
  if (digits !== 6 && digits !== 8) return null;

  const period = options?.period ?? 30;
  if (!Number.isInteger(period) || period < 10 || period > 300) return null;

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

  const digest = hmac(algorithm, keyBytes, counterBuf);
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
