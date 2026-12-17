/**
 * Zero-Plaintext End-to-End Encryption (E2EE) & Keyed-HMAC Image Blob Deduplication
 *
 * Security model:
 * - User passphrase NEVER leaves the device.
 * - PBKDF2-SHA256 (310,000 iterations) derives 512 bits of key material:
 *     - Bytes [0..32):  AES-256-GCM encryption key (`encKey`)
 *     - Bytes [32..64): HMAC-SHA256 blob-dedup key (`macKey`)
 * - Every JSON document / preference / blob uses a fresh 96-bit random IV.
 * - Embedded Base64 images (> 8 KB) are offloaded to encrypted binary blobs identified by
 *   `HMAC-SHA256(macKey, rawImageBytes)` so identical images deduplicate across the user's
 *   devices while remaining completely opaque to the VPS.
 */

export interface E2EEEnvelope {
  v: 1;
  iv: string;
  ct: string;
}

export interface VaultKeys {
  encKey: CryptoKey;
  macKey: CryptoKey;
}

export interface ExtractedBlobsResult {
  contentWithRefs: string;
  blobs: Map<string, Uint8Array>;
  blobRefs: string[];
}

const PBKDF2_ITERATIONS = 310_000;
const VERIFIER_MAGIC = 'ZENMARK_E2EE_V1';
export const DEFAULT_BLOB_OFFLOAD_MIN_BYTES = 8 * 1024; // 8 KB

const DATA_IMAGE_REGEX = /data:(image\/(?:png|jpe?g|gif|webp|avif));base64,([A-Za-z0-9+/=]+)/gi;
const BLOB_REF_REGEX = /zenmark-blob:\/\/([a-f0-9]{64})/g;

function getSubtle(): SubtleCrypto {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) {
    throw new Error('当前运行环境不支持 Web Crypto API，无法启用端到端加密同步');
  }
  return subtle;
}

export function bytesToBase64(bytes: Uint8Array): string {
  const CHUNK = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += CHUNK) {
    const slice = bytes.subarray(i, Math.min(i + CHUNK, bytes.length));
    binary += String.fromCharCode.apply(null, Array.from(slice));
  }
  return btoa(binary);
}

export function base64ToBytes(b64: string): Uint8Array {
  const binary = atob(b64);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

export function bytesToHex(bytes: Uint8Array): string {
  let hex = '';
  for (let i = 0; i < bytes.length; i++) {
    hex += bytes[i].toString(16).padStart(2, '0');
  }
  return hex;
}

export function generateSaltB64(): string {
  const salt = new Uint8Array(16);
  globalThis.crypto.getRandomValues(salt);
  return bytesToBase64(salt);
}

export async function deriveVaultKeys(passphrase: string, saltB64: string): Promise<VaultKeys> {
  const trimmed = passphrase;
  if (!trimmed || trimmed.length < 4) {
    throw new Error('端到端加密口令至少需要 4 个字符');
  }
  const subtle = getSubtle();
  const encoder = new TextEncoder();
  const baseKey = await subtle.importKey(
    'raw',
    encoder.encode(trimmed),
    { name: 'PBKDF2' },
    false,
    ['deriveBits']
  );

  const saltBytes = base64ToBytes(saltB64);
  const derivedBuf = await subtle.deriveBits(
    {
      name: 'PBKDF2',
      hash: 'SHA-256',
      salt: saltBytes as BufferSource,
      iterations: PBKDF2_ITERATIONS,
    },
    baseKey,
    512
  );

  const derivedBytes = new Uint8Array(derivedBuf);
  const encRaw = derivedBytes.slice(0, 32);
  const macRaw = derivedBytes.slice(32, 64);

  const [encKey, macKey] = await Promise.all([
    subtle.importKey('raw', encRaw, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']),
    subtle.importKey('raw', macRaw, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']),
  ]);

  return { encKey, macKey };
}

export async function encryptJson<T>(encKey: CryptoKey, payload: T): Promise<E2EEEnvelope> {
  const subtle = getSubtle();
  const iv = new Uint8Array(12);
  globalThis.crypto.getRandomValues(iv);
  const plaintext = new TextEncoder().encode(JSON.stringify(payload));
  const cipherBuf = await subtle.encrypt({ name: 'AES-GCM', iv }, encKey, plaintext);
  return {
    v: 1,
    iv: bytesToBase64(iv),
    ct: bytesToBase64(new Uint8Array(cipherBuf)),
  };
}

export async function decryptJson<T>(encKey: CryptoKey, envelope: E2EEEnvelope): Promise<T> {
  if (!envelope || envelope.v !== 1 || !envelope.iv || !envelope.ct) {
    throw new Error('无效的 E2EE 密文信封');
  }
  const subtle = getSubtle();
  const iv = base64ToBytes(envelope.iv);
  const ct = base64ToBytes(envelope.ct);
  const plainBuf = await subtle.decrypt(
    { name: 'AES-GCM', iv: iv as BufferSource },
    encKey,
    ct as BufferSource
  );
  const text = new TextDecoder().decode(plainBuf);
  return JSON.parse(text) as T;
}

export async function createVerifier(encKey: CryptoKey): Promise<string> {
  const env = await encryptJson(encKey, { magic: VERIFIER_MAGIC, ts: Date.now() });
  return JSON.stringify(env);
}

export async function verifyPassphrase(encKey: CryptoKey, verifierJson: string): Promise<boolean> {
  try {
    const parsed = JSON.parse(verifierJson) as E2EEEnvelope;
    const dec = await decryptJson<{ magic?: string }>(encKey, parsed);
    return dec?.magic === VERIFIER_MAGIC;
  } catch {
    return false;
  }
}

export async function computeBlobId(macKey: CryptoKey, rawBytes: Uint8Array): Promise<string> {
  const subtle = getSubtle();
  const sig = await subtle.sign('HMAC', macKey, rawBytes as BufferSource);
  return bytesToHex(new Uint8Array(sig));
}

export async function encryptBlobWithId(
  encKey: CryptoKey,
  macKey: CryptoKey,
  mime: string,
  rawBytes: Uint8Array
): Promise<{ id: string; encrypted: Uint8Array }> {
  const subtle = getSubtle();
  const id = await computeBlobId(macKey, rawBytes);
  const mimeBytes = new TextEncoder().encode(mime.slice(0, 120));
  const packed = new Uint8Array(1 + mimeBytes.length + rawBytes.length);
  packed[0] = mimeBytes.length;
  packed.set(mimeBytes, 1);
  packed.set(rawBytes, 1 + mimeBytes.length);

  const iv = new Uint8Array(12);
  globalThis.crypto.getRandomValues(iv);
  const cipherBuf = await subtle.encrypt({ name: 'AES-GCM', iv }, encKey, packed);
  const cipherBytes = new Uint8Array(cipherBuf);

  const encrypted = new Uint8Array(12 + cipherBytes.length);
  encrypted.set(iv, 0);
  encrypted.set(cipherBytes, 12);
  return { id, encrypted };
}

export async function decryptBlobPayload(
  encKey: CryptoKey,
  encrypted: Uint8Array
): Promise<{ mime: string; rawBytes: Uint8Array; dataUrl: string }> {
  if (encrypted.length < 29) {
    throw new Error('图片密文长度异常');
  }
  const subtle = getSubtle();
  const iv = encrypted.slice(0, 12);
  const cipher = encrypted.slice(12);
  const plainBuf = await subtle.decrypt({ name: 'AES-GCM', iv }, encKey, cipher);
  const packed = new Uint8Array(plainBuf);
  if (packed.length < 2) {
    throw new Error('图片解密载荷损坏');
  }
  const mimeLen = packed[0];
  if (1 + mimeLen > packed.length) {
    throw new Error('图片 MIME 头损坏');
  }
  const mime = new TextDecoder().decode(packed.slice(1, 1 + mimeLen)) || 'image/png';
  const rawBytes = packed.slice(1 + mimeLen);
  const dataUrl = `data:${mime};base64,${bytesToBase64(rawBytes)}`;
  return { mime, rawBytes, dataUrl };
}

/**
 * Extracts large embedded Base64 images from Markdown into encrypted deduplicated blobs
 * (`zenmark-blob://<64hex>`), while preserving any existing `zenmark-blob://` references.
 */
export async function extractBlobsFromMarkdown(
  content: string,
  encKey: CryptoKey,
  macKey: CryptoKey,
  minBytes: number = DEFAULT_BLOB_OFFLOAD_MIN_BYTES
): Promise<ExtractedBlobsResult> {
  const blobs = new Map<string, Uint8Array>();
  const refSet = new Set<string>();

  // Preserve any existing blob references
  for (const m of content.matchAll(BLOB_REF_REGEX)) {
    if (m[1]) refSet.add(m[1].toLowerCase());
  }

  const matches = Array.from(content.matchAll(DATA_IMAGE_REGEX));
  if (matches.length === 0) {
    return { contentWithRefs: content, blobs, blobRefs: Array.from(refSet) };
  }

  // Deduplicate replacement computations per exact data URI
  const replacementMap = new Map<string, string>();
  for (const m of matches) {
    const fullUri = m[0];
    if (replacementMap.has(fullUri)) continue;
    const mime = m[1].toLowerCase();
    const b64 = m[2];
    const approxBytes = Math.floor((b64.length * 3) / 4);
    if (approxBytes < minBytes) continue;
    try {
      const rawBytes = base64ToBytes(b64);
      if (rawBytes.length < minBytes) continue;
      const { id, encrypted } = await encryptBlobWithId(encKey, macKey, mime, rawBytes);
      refSet.add(id);
      if (!blobs.has(id)) {
        blobs.set(id, encrypted);
      }
      replacementMap.set(fullUri, `zenmark-blob://${id}`);
    } catch {
      // Keep inline data URL if decoding fails
    }
  }

  if (replacementMap.size === 0) {
    return { contentWithRefs: content, blobs, blobRefs: Array.from(refSet) };
  }

  const contentWithRefs = content.replace(DATA_IMAGE_REGEX, (full) => replacementMap.get(full) || full);
  return { contentWithRefs, blobs, blobRefs: Array.from(refSet) };
}

/**
 * Restores `zenmark-blob://<64hex>` references back to inline `data:image/...;base64,...`
 * using a caller-provided loader (IndexedDB cache + authenticated encrypted blob fetch).
 */
export async function hydrateBlobsInMarkdown(
  content: string,
  loadBlobDataUrl: (blobId: string) => Promise<string | null>
): Promise<string> {
  const matches = Array.from(content.matchAll(BLOB_REF_REGEX));
  if (matches.length === 0) return content;

  const uniqueIds = Array.from(new Set(matches.map((m) => m[1].toLowerCase())));
  const resolved = new Map<string, string>();

  await Promise.all(
    uniqueIds.map(async (id) => {
      try {
        const dataUrl = await loadBlobDataUrl(id);
        if (dataUrl) {
          resolved.set(id, dataUrl);
        }
      } catch {
        // Leave ref intact if offline/unavailable
      }
    })
  );

  if (resolved.size === 0) return content;
  return content.replace(BLOB_REF_REGEX, (full, id: string) => resolved.get(id.toLowerCase()) || full);
}
