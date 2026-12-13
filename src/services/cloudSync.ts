import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from './firebase';
import type { MarkdownDoc, ShortcutActionId, ShortcutMap, WorkspacePreferences } from '../types/editor';
import { DEFAULT_SHORTCUTS } from '../utils/shortcuts';

const ID_REGEX = /^[a-zA-Z0-9_-]+$/;
const HEX_COLOR_REGEX = /^#[0-9a-fA-F]{6}$/;

/** Safe character & UTF-8 byte bounds keeping CJK/Base64 documents strictly below Firestore's 1 MiB limit */
export const MAX_CLOUD_CONTENT_CHARS = 300_000;
export const MAX_CLOUD_CONTENT_BYTES = 850_000;

const ALLOWED_SHORTCUT_KEYS = new Set<string>(Object.keys(DEFAULT_SHORTCUTS));

export function sanitizeCloudId(raw: string, maxLen = 64): string {
  const clean = String(raw || '').replace(/[^a-zA-Z0-9_-]/g, '-').slice(0, maxLen);
  return clean && ID_REGEX.test(clean) ? clean : `doc-${Date.now()}`;
}

export function sanitizeHexColor(raw: unknown, fallback: string): string {
  const val = typeof raw === 'string' ? raw.trim() : '';
  return HEX_COLOR_REGEX.test(val) ? val : fallback;
}

export function sanitizeShortcutsForCloud(raw: unknown): ShortcutMap {
  const result: Record<string, string> = { ...DEFAULT_SHORTCUTS };
  if (raw && typeof raw === 'object') {
    for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
      if (ALLOWED_SHORTCUT_KEYS.has(k) && typeof v === 'string' && v.trim().length > 0) {
        result[k] = v.trim().slice(0, 32);
      }
    }
  }
  return result as Record<ShortcutActionId, string>;
}

export function validateCloudContentSize(content: string): { ok: true } | { ok: false; reason: string } {
  const safe = typeof content === 'string' ? content : '';
  if (safe.length > MAX_CLOUD_CONTENT_CHARS) {
    return {
      ok: false,
      reason: `文档正文（含内嵌图片）共 ${safe.length.toLocaleString()} 字符，超出云端单文档 ${MAX_CLOUD_CONTENT_CHARS.toLocaleString()} 字符上限；已完整保留本地数据`,
    };
  }
  const utf8Bytes = new TextEncoder().encode(safe).byteLength;
  if (utf8Bytes > MAX_CLOUD_CONTENT_BYTES) {
    return {
      ok: false,
      reason: `文档体积（${(utf8Bytes / 1024).toFixed(0)} KB）超出云端单文档同步上限；已完整保留本地数据`,
    };
  }
  return { ok: true };
}

function sanitizeTags(tags: string[]): string[] {
  if (!Array.isArray(tags)) return [];
  return tags
    .filter((t): t is string => typeof t === 'string')
    .map((t) => t.trim().slice(0, 32))
    .filter((t) => t.length > 0)
    .slice(0, 10);
}

function clamp(n: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, n));
}

function toMillis(val: unknown, fallback: number): number {
  if (val instanceof Timestamp) return val.toMillis();
  if (typeof val === 'number' && Number.isFinite(val)) return val;
  return fallback;
}

export function subscribeUserDocuments(
  uid: string,
  onDocs: (docs: MarkdownDoc[], meta: { fromCache: boolean; hasPendingWrites: boolean }) => void,
  onError: (err: Error) => void
): () => void {
  const path = `users/${uid}/documents`;
  const q = query(
    collection(db, 'users', uid, 'documents'),
    where('ownerId', '==', uid),
    limit(200)
  );

  return onSnapshot(
    q,
    (snapshot) => {
      const items: MarkdownDoc[] = snapshot.docs.map((snap) => {
        const d = snap.data();
        const now = Date.now();
        return {
          id: snap.id,
          title: typeof d.title === 'string' ? d.title : '未命名文档',
          content: typeof d.content === 'string' ? d.content : '',
          folder: typeof d.folder === 'string' ? d.folder : '默认目录',
          pinned: Boolean(d.pinned),
          tags: Array.isArray(d.tags) ? d.tags.filter((t): t is string => typeof t === 'string') : [],
          createdAt: toMillis(d.createdAt, now),
          updatedAt: toMillis(d.updatedAt, now),
        };
      });
      items.sort((a, b) => {
        if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
        return b.updatedAt - a.updatedAt;
      });
      onDocs(items, {
        fromCache: snapshot.metadata.fromCache,
        hasPendingWrites: snapshot.metadata.hasPendingWrites,
      });
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, path);
      } catch (wrapped) {
        onError(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
      }
    }
  );
}

export async function saveDocumentToCloud(uid: string, docItem: MarkdownDoc): Promise<void> {
  const sizeCheck = validateCloudContentSize(docItem.content);
  if (!sizeCheck.ok) {
    throw new Error(sizeCheck.reason);
  }

  const safeId = sanitizeCloudId(docItem.id, 64);
  const path = `users/${uid}/documents/${safeId}`;
  const ref = doc(db, 'users', uid, 'documents', safeId);

  const safeTitle = (docItem.title.trim() || '未命名文档').slice(0, 160);
  const safeFolder = (docItem.folder.trim() || '默认目录').slice(0, 48);
  const safeTags = sanitizeTags(docItem.tags);

  try {
    // Attempt updateDoc first (fast path, avoids extra getDoc round-trip & TOCTOU race);
    // fall back to setDoc only when document does not exist yet.
    try {
      await updateDoc(ref, {
        title: safeTitle,
        content: docItem.content,
        folder: safeFolder,
        pinned: Boolean(docItem.pinned),
        tags: safeTags,
        updatedAt: serverTimestamp(),
      });
    } catch (updateErr) {
      const code =
        typeof updateErr === 'object' && updateErr !== null && 'code' in updateErr
          ? String((updateErr as { code?: unknown }).code)
          : '';
      if (code === 'not-found') {
        await setDoc(ref, {
          id: safeId,
          ownerId: uid,
          title: safeTitle,
          content: docItem.content,
          folder: safeFolder,
          pinned: Boolean(docItem.pinned),
          tags: safeTags,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      } else {
        throw updateErr;
      }
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function deleteDocumentFromCloud(uid: string, docId: string): Promise<void> {
  const safeId = sanitizeCloudId(docId, 64);
  const path = `users/${uid}/documents/${safeId}`;
  try {
    await deleteDoc(doc(db, 'users', uid, 'documents', safeId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function loadPreferencesFromCloud(uid: string): Promise<WorkspacePreferences | null> {
  const path = `users/${uid}/preferences/workspace`;
  try {
    const snap = await getDoc(doc(db, 'users', uid, 'preferences', 'workspace'));
    if (!snap.exists()) return null;
    const d = snap.data();
    return {
      themeId: typeof d.themeId === 'string' ? d.themeId : 'minimal-light',
      colorMode: d.colorMode === 'dark' ? 'dark' : 'light',
      customTheme: {
        bg: sanitizeHexColor(d.customTheme?.bg, '#FFFFFF'),
        surface: sanitizeHexColor(d.customTheme?.surface, '#F7F8FA'),
        text: sanitizeHexColor(d.customTheme?.text, '#111827'),
        accent: sanitizeHexColor(d.customTheme?.accent, '#2563EB'),
      },
      fontSize: typeof d.fontSize === 'number' ? clamp(d.fontSize, 12, 24) : 15,
      lineHeight: typeof d.lineHeight === 'number' ? clamp(d.lineHeight, 1.2, 2.2) : 1.7,
      editorFont: d.editorFont === 'sans' || d.editorFont === 'serif' ? d.editorFont : 'mono',
      previewWidth: typeof d.previewWidth === 'number' ? clamp(d.previewWidth, 600, 1200) : 820,
      shortcuts: sanitizeShortcutsForCloud(d.shortcuts),
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
}

export async function savePreferencesToCloud(
  uid: string,
  prefs: WorkspacePreferences
): Promise<void> {
  const path = `users/${uid}/preferences/workspace`;
  const ref = doc(db, 'users', uid, 'preferences', 'workspace');

  const safeThemeId = sanitizeCloudId(prefs.themeId || 'minimal-light', 32);
  const payload = {
    themeId: safeThemeId,
    colorMode: prefs.colorMode === 'dark' ? 'dark' : 'light',
    customTheme: {
      bg: sanitizeHexColor(prefs.customTheme?.bg, '#FFFFFF'),
      surface: sanitizeHexColor(prefs.customTheme?.surface, '#F7F8FA'),
      text: sanitizeHexColor(prefs.customTheme?.text, '#111827'),
      accent: sanitizeHexColor(prefs.customTheme?.accent, '#2563EB'),
    },
    fontSize: clamp(Number(prefs.fontSize) || 15, 12, 24),
    lineHeight: clamp(Number(prefs.lineHeight) || 1.7, 1.2, 2.2),
    editorFont: prefs.editorFont === 'sans' || prefs.editorFont === 'serif' ? prefs.editorFont : 'mono',
    previewWidth: clamp(Number(prefs.previewWidth) || 820, 600, 1200),
    shortcuts: sanitizeShortcutsForCloud(prefs.shortcuts),
  };

  try {
    try {
      await updateDoc(ref, {
        ...payload,
        updatedAt: serverTimestamp(),
      });
    } catch (updateErr) {
      const code =
        typeof updateErr === 'object' && updateErr !== null && 'code' in updateErr
          ? String((updateErr as { code?: unknown }).code)
          : '';
      if (code === 'not-found') {
        await setDoc(ref, {
          ownerId: uid,
          ...payload,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      } else {
        throw updateErr;
      }
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}
