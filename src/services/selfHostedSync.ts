import type { MarkdownDoc, WorkspacePreferences } from '../types/editor';
import { DEFAULT_SHORTCUTS } from '../utils/shortcuts';
import { DEFAULT_CUSTOM_THEME } from '../utils/themes';
import {
  base64ToBytes,
  bytesToBase64,
  createVerifier,
  decryptBlobPayload,
  decryptJson,
  deriveVaultKeys,
  encryptJson,
  extractBlobsFromMarkdown,
  generateSaltB64,
  hydrateBlobsInMarkdown,
  verifyPassphrase,
  type E2EEEnvelope,
  type VaultKeys,
} from './e2eeCrypto';
import { loadCachedBlobDataUrl, saveCachedBlobDataUrl } from './localDocStore';

export type SyncProviderChoice = 'selfhosted' | 'firebase';

export const SYNC_PROVIDER_STORAGE_KEY = 'mojian_sync_provider_v1';
export const SELF_HOSTED_CREDS_FALLBACK_KEY = 'mojian_selfhosted_creds_v1';
export const SELF_HOSTED_META_STORAGE_KEY = 'mojian_selfhosted_sync_meta_v1';
export const DEFAULT_SELF_HOSTED_URL = 'https://tw1.nglsls.site';

export interface SelfHostedCredentials {
  serverUrl: string;
  username: string;
  refreshToken: string;
  passphrase: string;
  kdfSalt: string;
}

export interface SelfHostedStorageStats {
  used_bytes: number;
  db_bytes: number;
  blob_bytes: number;
  quota_bytes: number;
  doc_count: number;
  tombstone_count: number;
  blob_count: number;
  global_rev: number;
}

export interface SelfHostedSyncMeta {
  lastPulledRev: number;
  docRevs: Record<string, number>;
}

export interface SelfHostedLoginParams {
  serverUrl: string;
  username: string;
  password: string;
  passphrase: string;
}

export interface PairingCodePayload {
  serverUrl: string;
  username: string;
  passphrase?: string;
}

interface EncryptedDocPayload {
  title: string;
  folder: string;
  pinned: boolean;
  tags: string[];
  content: string;
  createdAt: number;
  updatedAt: number;
}

interface ServerVaultMeta {
  kdf_salt: string;
  e2ee_verifier: string;
  global_rev: number;
}

interface ServerCipherDoc {
  id: string;
  rev: number;
  updated_at: number;
  deleted_at?: number | null;
  size_bytes: number;
  ciphertext?: E2EEEnvelope;
  blob_refs?: string[];
}

interface ServerPullResponse {
  global_rev: number;
  documents: ServerCipherDoc[];
  preferences?: {
    rev: number;
    updated_at: number;
    ciphertext?: E2EEEnvelope;
  } | null;
}

export interface PullDeltaResult {
  globalRev: number;
  updatedDocs: Array<{ doc: MarkdownDoc; rev: number }>;
  deletedDocIds: string[];
  preferences: WorkspacePreferences | null;
}

export type PushDocResult =
  | { conflict: false; rev: number }
  | { conflict: true; rev: number; serverDoc: MarkdownDoc | null };

export function normalizeServerUrl(raw: string): string {
  const trimmed = String(raw || '').trim().replace(/\/+$/, '');
  if (!trimmed) {
    throw new Error('请输入同步服务器地址');
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error('服务器地址格式无效，请输入完整的 https:// 域名');
  }
  const isLocalDev =
    parsed.protocol === 'http:' &&
    (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1');
  if (parsed.protocol !== 'https:' && !isLocalDev) {
    throw new Error('出于传输安全，远程同步服务器必须使用 HTTPS（https://）');
  }
  return `${parsed.origin}${parsed.pathname}`.replace(/\/+$/, '');
}

export function loadPreferredSyncProvider(): SyncProviderChoice {
  try {
    const raw = localStorage.getItem(SYNC_PROVIDER_STORAGE_KEY);
    if (raw === 'firebase' || raw === 'selfhosted') return raw;
  } catch {
    // ignore
  }
  return 'selfhosted';
}

export function savePreferredSyncProvider(provider: SyncProviderChoice): void {
  try {
    localStorage.setItem(SYNC_PROVIDER_STORAGE_KEY, provider);
  } catch {
    // ignore
  }
}

export function loadSelfHostedSyncMeta(): SelfHostedSyncMeta {
  try {
    const raw = localStorage.getItem(SELF_HOSTED_META_STORAGE_KEY);
    if (!raw) return { lastPulledRev: 0, docRevs: {} };
    const parsed = JSON.parse(raw) as Partial<SelfHostedSyncMeta>;
    return {
      lastPulledRev: typeof parsed.lastPulledRev === 'number' ? parsed.lastPulledRev : 0,
      docRevs: parsed.docRevs && typeof parsed.docRevs === 'object' ? parsed.docRevs : {},
    };
  } catch {
    return { lastPulledRev: 0, docRevs: {} };
  }
}

export function saveSelfHostedSyncMeta(meta: SelfHostedSyncMeta): void {
  try {
    localStorage.setItem(SELF_HOSTED_META_STORAGE_KEY, JSON.stringify(meta));
  } catch {
    // ignore
  }
}

export function clearSelfHostedSyncMeta(): void {
  try {
    localStorage.removeItem(SELF_HOSTED_META_STORAGE_KEY);
  } catch {
    // ignore
  }
}

export async function loadSelfHostedCredentials(): Promise<SelfHostedCredentials | null> {
  try {
    const bridge = typeof window !== 'undefined' ? window.mojianDesktop?.sync : undefined;
    if (bridge) {
      const data = await bridge.getCredentials();
      if (
        data &&
        typeof data.serverUrl === 'string' &&
        typeof data.username === 'string' &&
        typeof data.refreshToken === 'string' &&
        typeof data.passphrase === 'string' &&
        typeof data.kdfSalt === 'string'
      ) {
        return data as unknown as SelfHostedCredentials;
      }
      return null;
    }
    const raw = localStorage.getItem(SELF_HOSTED_CREDS_FALLBACK_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<SelfHostedCredentials>;
    if (
      parsed.serverUrl &&
      parsed.username &&
      parsed.refreshToken &&
      parsed.passphrase &&
      parsed.kdfSalt
    ) {
      return parsed as SelfHostedCredentials;
    }
    return null;
  } catch {
    return null;
  }
}

export async function saveSelfHostedCredentials(creds: SelfHostedCredentials): Promise<void> {
  const bridge = typeof window !== 'undefined' ? window.mojianDesktop?.sync : undefined;
  if (bridge) {
    await bridge.saveCredentials(creds as unknown as Record<string, unknown>);
    return;
  }
  try {
    localStorage.setItem(SELF_HOSTED_CREDS_FALLBACK_KEY, JSON.stringify(creds));
  } catch {
    // ignore
  }
}

export async function clearSelfHostedCredentials(): Promise<void> {
  const bridge = typeof window !== 'undefined' ? window.mojianDesktop?.sync : undefined;
  if (bridge) {
    await bridge.clearCredentials();
  }
  try {
    localStorage.removeItem(SELF_HOSTED_CREDS_FALLBACK_KEY);
  } catch {
    // ignore
  }
}

export function encodePairingCode(payload: PairingCodePayload): string {
  const clean: PairingCodePayload = {
    serverUrl: normalizeServerUrl(payload.serverUrl),
    username: payload.username.trim(),
    ...(payload.passphrase ? { passphrase: payload.passphrase } : {}),
  };
  const bytes = new TextEncoder().encode(JSON.stringify(clean));
  const b64url = bytesToBase64(bytes).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  return `zenmark-sync://${b64url}`;
}

export function decodePairingCode(raw: string): PairingCodePayload {
  const trimmed = String(raw || '').trim();
  if (!trimmed.startsWith('zenmark-sync://')) {
    throw new Error('配对码格式无效，需以 zenmark-sync:// 开头');
  }
  let b64 = trimmed.slice('zenmark-sync://'.length).replace(/-/g, '+').replace(/_/g, '/');
  while (b64.length % 4 !== 0) b64 += '=';
  let parsed: Partial<PairingCodePayload>;
  try {
    const json = new TextDecoder().decode(base64ToBytes(b64));
    parsed = JSON.parse(json) as Partial<PairingCodePayload>;
  } catch {
    throw new Error('配对码解析失败，请确认完整复制');
  }
  if (!parsed.serverUrl || !parsed.username) {
    throw new Error('配对码缺少服务器地址或用户名');
  }
  return {
    serverUrl: normalizeServerUrl(parsed.serverUrl),
    username: String(parsed.username).trim(),
    passphrase: typeof parsed.passphrase === 'string' ? parsed.passphrase : undefined,
  };
}

export function formatStorageBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

function sanitizeRemotePreferences(raw: Partial<WorkspacePreferences>): WorkspacePreferences {
  return {
    themeId: typeof raw.themeId === 'string' ? raw.themeId : 'minimal-light',
    colorMode: raw.colorMode === 'dark' ? 'dark' : 'light',
    customTheme: {
      ...DEFAULT_CUSTOM_THEME,
      ...(raw.customTheme && typeof raw.customTheme === 'object' ? raw.customTheme : {}),
    },
    fontSize: typeof raw.fontSize === 'number' ? Math.max(12, Math.min(24, raw.fontSize)) : 15,
    lineHeight:
      typeof raw.lineHeight === 'number' ? Math.max(1.2, Math.min(2.2, raw.lineHeight)) : 1.75,
    editorFont: raw.editorFont === 'sans' || raw.editorFont === 'serif' ? raw.editorFont : 'mono',
    previewWidth:
      typeof raw.previewWidth === 'number'
        ? Math.max(600, Math.min(1200, raw.previewWidth))
        : 860,
    shortcuts: {
      ...DEFAULT_SHORTCUTS,
      ...(raw.shortcuts && typeof raw.shortcuts === 'object' ? raw.shortcuts : {}),
    },
  };
}

async function readErrorMessage(resp: Response, fallback: string): Promise<string> {
  try {
    const data = (await resp.json()) as { error?: string };
    if (data?.error) return data.error;
  } catch {
    // ignore
  }
  return `${fallback} (HTTP ${resp.status})`;
}

export class SelfHostedSyncClient {
  private serverUrl = '';
  private username = '';
  private accessToken = '';
  private accessExpiresAt = 0;
  private refreshToken = '';
  private passphrase = '';
  private kdfSalt = '';
  private keys: VaultKeys | null = null;
  private refreshPromise: Promise<void> | null = null;

  get isConnected(): boolean {
    return Boolean(this.serverUrl && this.refreshToken && this.keys);
  }

  get sessionInfo(): { serverUrl: string; username: string; passphrase: string } | null {
    if (!this.isConnected) return null;
    return {
      serverUrl: this.serverUrl,
      username: this.username,
      passphrase: this.passphrase,
    };
  }

  async login(params: SelfHostedLoginParams): Promise<{
    serverUrl: string;
    username: string;
    globalRev: number;
  }> {
    const serverUrl = normalizeServerUrl(params.serverUrl);
    const username = params.username.trim();
    if (!username || !params.password) {
      throw new Error('请输入用户名与登录密码');
    }
    if (!params.passphrase || params.passphrase.length < 4) {
      throw new Error('请输入至少 4 位的端到端加密口令（该口令仅存本地，服务端零明文）');
    }

    const resp = await fetch(`${serverUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, password: params.password }),
    });
    if (!resp.ok) {
      throw new Error(await readErrorMessage(resp, '登录自建同步服务器失败'));
    }

    const data = (await resp.json()) as {
      access_token: string;
      expires_at: number;
      refresh_token: string;
      username: string;
      vault?: ServerVaultMeta;
    };

    let vault = data.vault;
    let keys: VaultKeys;

    if (!vault?.kdf_salt || !vault?.e2ee_verifier) {
      // First-time vault initialization on VPS
      const salt = generateSaltB64();
      keys = await deriveVaultKeys(params.passphrase, salt);
      const verifier = await createVerifier(keys.encKey);

      const initResp = await fetch(`${serverUrl}/api/vault/meta`, {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${data.access_token}`,
        },
        body: JSON.stringify({ kdf_salt: salt, e2ee_verifier: verifier }),
      });

      if (initResp.status === 409) {
        vault = (await initResp.json()) as ServerVaultMeta;
        keys = await deriveVaultKeys(params.passphrase, vault.kdf_salt);
        const ok = await verifyPassphrase(keys.encKey, vault.e2ee_verifier);
        if (!ok) {
          throw new Error('端到端加密口令不正确！服务端仅存储密文，请输入初始化时使用的口令。');
        }
      } else if (!initResp.ok) {
        throw new Error(await readErrorMessage(initResp, '初始化零明文密库失败'));
      } else {
        vault = (await initResp.json()) as ServerVaultMeta;
      }
    } else {
      keys = await deriveVaultKeys(params.passphrase, vault.kdf_salt);
      const ok = await verifyPassphrase(keys.encKey, vault.e2ee_verifier);
      if (!ok) {
        throw new Error('端到端加密口令不正确！请核对口令后重试（服务端无法找回口令）。');
      }
    }

    this.serverUrl = serverUrl;
    this.username = data.username || username;
    this.accessToken = data.access_token;
    this.accessExpiresAt = data.expires_at;
    this.refreshToken = data.refresh_token;
    this.passphrase = params.passphrase;
    this.kdfSalt = vault.kdf_salt;
    this.keys = keys;

    await saveSelfHostedCredentials({
      serverUrl: this.serverUrl,
      username: this.username,
      refreshToken: this.refreshToken,
      passphrase: this.passphrase,
      kdfSalt: this.kdfSalt,
    });

    return {
      serverUrl: this.serverUrl,
      username: this.username,
      globalRev: vault.global_rev || 0,
    };
  }

  async restore(creds: SelfHostedCredentials): Promise<{ serverUrl: string; username: string }> {
    const serverUrl = normalizeServerUrl(creds.serverUrl);
    const keys = await deriveVaultKeys(creds.passphrase, creds.kdfSalt);

    this.serverUrl = serverUrl;
    this.username = creds.username;
    this.refreshToken = creds.refreshToken;
    this.passphrase = creds.passphrase;
    this.kdfSalt = creds.kdfSalt;
    this.keys = keys;
    this.accessToken = '';
    this.accessExpiresAt = 0;

    await this.refreshAccessToken();
    return { serverUrl: this.serverUrl, username: this.username };
  }

  async logout(): Promise<void> {
    const url = this.serverUrl;
    const token = this.refreshToken;
    this.serverUrl = '';
    this.username = '';
    this.accessToken = '';
    this.accessExpiresAt = 0;
    this.refreshToken = '';
    this.passphrase = '';
    this.kdfSalt = '';
    this.keys = null;

    await clearSelfHostedCredentials();
    clearSelfHostedSyncMeta();

    if (url && token) {
      await fetch(`${url}/api/auth/logout`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ refresh_token: token }),
      }).catch(() => undefined);
    }
  }

  private async ensureAccessToken(): Promise<string> {
    if (!this.isConnected) {
      throw new Error('尚未连接自建同步服务器');
    }
    const nowSec = Math.floor(Date.now() / 1000);
    if (this.accessToken && this.accessExpiresAt > nowSec + 60) {
      return this.accessToken;
    }
    await this.refreshAccessToken();
    return this.accessToken;
  }

  async refreshAccessToken(): Promise<void> {
    if (this.refreshPromise) {
      return this.refreshPromise;
    }
    this.refreshPromise = (async () => {
      const resp = await fetch(`${this.serverUrl}/api/auth/refresh`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ refresh_token: this.refreshToken }),
      });
      if (!resp.ok) {
        throw new Error(await readErrorMessage(resp, '自建同步登录会话已过期，请重新登录'));
      }
      const data = (await resp.json()) as {
        access_token: string;
        expires_at: number;
        refresh_token: string;
        username?: string;
      };
      this.accessToken = data.access_token;
      this.accessExpiresAt = data.expires_at;
      this.refreshToken = data.refresh_token;
      if (data.username) this.username = data.username;

      await saveSelfHostedCredentials({
        serverUrl: this.serverUrl,
        username: this.username,
        refreshToken: this.refreshToken,
        passphrase: this.passphrase,
        kdfSalt: this.kdfSalt,
      });
    })();

    try {
      await this.refreshPromise;
    } finally {
      this.refreshPromise = null;
    }
  }

  private async authFetch(path: string, init: RequestInit = {}, retryOn401 = true): Promise<Response> {
    const token = await this.ensureAccessToken();
    const headers = new Headers(init.headers);
    headers.set('Authorization', `Bearer ${token}`);
    const resp = await fetch(`${this.serverUrl}${path}`, { ...init, headers });
    if (resp.status === 401 && retryOn401) {
      await this.refreshAccessToken();
      return this.authFetch(path, init, false);
    }
    return resp;
  }

  private async fetchAndDecryptBlob(blobId: string): Promise<string | null> {
    const cached = await loadCachedBlobDataUrl(blobId);
    if (cached) return cached;
    if (!this.keys) return null;

    const resp = await this.authFetch(`/api/blobs/${blobId}`, { method: 'GET' });
    if (!resp.ok) return null;
    const encrypted = new Uint8Array(await resp.arrayBuffer());
    const { dataUrl } = await decryptBlobPayload(this.keys.encKey, encrypted);
    void saveCachedBlobDataUrl(blobId, dataUrl);
    return dataUrl;
  }

  private async decryptServerDoc(item: ServerCipherDoc): Promise<MarkdownDoc | null> {
    if (!this.keys || !item.ciphertext || item.deleted_at) return null;
    const plain = await decryptJson<EncryptedDocPayload>(this.keys.encKey, item.ciphertext);
    const hydratedContent = await hydrateBlobsInMarkdown(plain.content || '', (blobId) =>
      this.fetchAndDecryptBlob(blobId)
    );
    return {
      id: item.id,
      title: typeof plain.title === 'string' ? plain.title : '未命名文档',
      folder: typeof plain.folder === 'string' ? plain.folder : '默认目录',
      pinned: Boolean(plain.pinned),
      tags: Array.isArray(plain.tags) ? plain.tags.filter((t): t is string => typeof t === 'string') : [],
      content: hydratedContent,
      createdAt: typeof plain.createdAt === 'number' ? plain.createdAt : item.updated_at,
      updatedAt: typeof plain.updatedAt === 'number' ? plain.updatedAt : item.updated_at,
    };
  }

  async pullDelta(sinceRev: number): Promise<PullDeltaResult> {
    if (!this.keys) throw new Error('加密密钥未就绪');
    const resp = await this.authFetch(`/api/sync/pull?since_rev=${Math.max(0, Math.floor(sinceRev))}`);
    if (!resp.ok) {
      throw new Error(await readErrorMessage(resp, '拉取云端增量变更失败'));
    }
    const data = (await resp.json()) as ServerPullResponse;

    const updatedDocs: Array<{ doc: MarkdownDoc; rev: number }> = [];
    const deletedDocIds: string[] = [];

    for (const item of data.documents || []) {
      if (item.deleted_at != null) {
        deletedDocIds.push(item.id);
        continue;
      }
      if (!item.ciphertext) continue;
      try {
        const doc = await this.decryptServerDoc(item);
        if (doc) {
          updatedDocs.push({ doc, rev: item.rev });
        }
      } catch (err) {
        console.warn('[SelfHostedSync] failed to decrypt doc', item.id, err);
      }
    }

    let preferences: WorkspacePreferences | null = null;
    if (data.preferences?.ciphertext) {
      try {
        const rawPrefs = await decryptJson<Partial<WorkspacePreferences>>(
          this.keys.encKey,
          data.preferences.ciphertext
        );
        preferences = sanitizeRemotePreferences(rawPrefs);
      } catch {
        preferences = null;
      }
    }

    return {
      globalRev: data.global_rev || sinceRev,
      updatedDocs,
      deletedDocIds,
      preferences,
    };
  }

  async pushDoc(doc: MarkdownDoc, baseRev?: number): Promise<PushDocResult> {
    if (!this.keys) throw new Error('加密密钥未就绪');

    // 1. Offload & deduplicate large embedded Base64 images as encrypted blobs
    const { contentWithRefs, blobs, blobRefs } = await extractBlobsFromMarkdown(
      doc.content || '',
      this.keys.encKey,
      this.keys.macKey
    );

    for (const [blobId, encryptedBytes] of blobs.entries()) {
      const headResp = await this.authFetch(`/api/blobs/${blobId}`, { method: 'HEAD' });
      if (headResp.status === 404) {
        const putResp = await this.authFetch(`/api/blobs/${blobId}`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/octet-stream' },
          body: encryptedBytes as BodyInit,
        });
        if (!putResp.ok) {
          throw new Error(await readErrorMessage(putResp, '上传加密图片失败'));
        }
      } else if (!headResp.ok) {
        throw new Error(await readErrorMessage(headResp, '检查图片去重状态失败'));
      }
    }

    // 2. Encrypt entire document metadata + content locally (zero plaintext on VPS)
    const payload: EncryptedDocPayload = {
      title: doc.title || '未命名文档',
      folder: doc.folder || '默认目录',
      pinned: Boolean(doc.pinned),
      tags: Array.isArray(doc.tags) ? doc.tags : [],
      content: contentWithRefs,
      createdAt: doc.createdAt,
      updatedAt: doc.updatedAt,
    };
    const ciphertext = await encryptJson(this.keys.encKey, payload);

    const reqBody: { base_rev?: number; ciphertext: E2EEEnvelope; blob_refs: string[] } = {
      ciphertext,
      blob_refs: blobRefs,
    };
    if (typeof baseRev === 'number' && baseRev > 0) {
      reqBody.base_rev = baseRev;
    }

    const resp = await this.authFetch(`/api/docs/${encodeURIComponent(doc.id)}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(reqBody),
    });

    if (resp.status === 409) {
      const conflictData = (await resp.json()) as { server?: ServerCipherDoc };
      const serverItem = conflictData.server;
      let serverDoc: MarkdownDoc | null = null;
      if (serverItem && !serverItem.deleted_at) {
        serverDoc = await this.decryptServerDoc(serverItem);
      }
      return {
        conflict: true,
        rev: serverItem?.rev || baseRev || 0,
        serverDoc,
      };
    }

    if (!resp.ok) {
      throw new Error(await readErrorMessage(resp, '上传加密文档失败'));
    }

    const saved = (await resp.json()) as { rev: number };
    return { conflict: false, rev: saved.rev };
  }

  async deleteDoc(docId: string): Promise<number> {
    const resp = await this.authFetch(`/api/docs/${encodeURIComponent(docId)}`, {
      method: 'DELETE',
    });
    if (!resp.ok) {
      throw new Error(await readErrorMessage(resp, '同步删除文档失败'));
    }
    const data = (await resp.json()) as { rev?: number };
    return data.rev || 0;
  }

  async pushPreferences(prefs: WorkspacePreferences): Promise<number> {
    if (!this.keys) throw new Error('加密密钥未就绪');
    const ciphertext = await encryptJson(this.keys.encKey, prefs);
    const resp = await this.authFetch('/api/preferences', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ciphertext }),
    });
    if (!resp.ok) {
      throw new Error(await readErrorMessage(resp, '上传加密偏好设置失败'));
    }
    const data = (await resp.json()) as { rev?: number };
    return data.rev || 0;
  }

  async getStorageStats(): Promise<SelfHostedStorageStats> {
    const resp = await this.authFetch('/api/storage/stats', { method: 'GET' });
    if (!resp.ok) {
      throw new Error(await readErrorMessage(resp, '获取服务器存储配额失败'));
    }
    return (await resp.json()) as SelfHostedStorageStats;
  }

  connectWebSocket(
    onRemoteChange: (rev: number) => void,
    onStatusChange?: (connected: boolean) => void
  ): () => void {
    let closed = false;
    let ws: WebSocket | null = null;
    let retryMs = 2000;
    let reconnectTimer: number | null = null;

    const connect = async () => {
      if (closed || !this.isConnected) return;
      try {
        const token = await this.ensureAccessToken();
        if (closed) return;
        const wsBase = this.serverUrl.replace(/^http:/i, 'ws:').replace(/^https:/i, 'wss:');
        const socket = new WebSocket(`${wsBase}/api/sync/ws?token=${encodeURIComponent(token)}`);
        ws = socket;

        socket.onopen = () => {
          retryMs = 2000;
          onStatusChange?.(true);
        };

        socket.onmessage = (event) => {
          try {
            const msg = JSON.parse(String(event.data)) as { type?: string; rev?: number };
            if (msg.type === 'changed' && typeof msg.rev === 'number') {
              onRemoteChange(msg.rev);
            }
          } catch {
            // ignore malformed ws frames
          }
        };

        socket.onclose = () => {
          onStatusChange?.(false);
          if (!closed) {
            reconnectTimer = window.setTimeout(() => {
              void connect();
            }, retryMs);
            retryMs = Math.min(retryMs * 2, 30_000);
          }
        };

        socket.onerror = () => {
          socket.close();
        };
      } catch {
        onStatusChange?.(false);
        if (!closed) {
          reconnectTimer = window.setTimeout(() => {
            void connect();
          }, retryMs);
          retryMs = Math.min(retryMs * 2, 30_000);
        }
      }
    };

    void connect();

    return () => {
      closed = true;
      if (reconnectTimer) window.clearTimeout(reconnectTimer);
      onStatusChange?.(false);
      if (ws) {
        try {
          ws.close();
        } catch {
          // ignore
        }
      }
    };
  }
}
