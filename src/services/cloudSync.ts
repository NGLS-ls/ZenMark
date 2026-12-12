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
import type { MarkdownDoc, WorkspacePreferences } from '../types/editor';

const ID_REGEX = /^[a-zA-Z0-9_-]+$/;

function sanitizeId(raw: string, maxLen = 64): string {
  const clean = raw.replace(/[^a-zA-Z0-9_-]/g, '-').slice(0, maxLen);
  return clean && ID_REGEX.test(clean) ? clean : `doc-${Date.now()}`;
}

function sanitizeTags(tags: string[]): string[] {
  return tags
    .map((t) => t.trim().slice(0, 32))
    .filter((t) => t.length > 0)
    .slice(0, 10);
}

function clamp(n: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, n));
}

function toMillis(val: unknown, fallback: number): number {
  if (val instanceof Timestamp) return val.toMillis();
  if (typeof val === 'number') return val;
  return fallback;
}

export function subscribeUserDocuments(
  uid: string,
  onDocs: (docs: MarkdownDoc[]) => void,
  onError: (err: Error) => void
): () => void {
  const path = `users/${uid}/documents`;
  const q = query(
    collection(db, 'users', uid, 'documents'),
    where('ownerId', '==', uid),
    limit(100)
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
      onDocs(items);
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
  const safeId = sanitizeId(docItem.id, 64);
  const path = `users/${uid}/documents/${safeId}`;
  const ref = doc(db, 'users', uid, 'documents', safeId);

  const safeTitle = (docItem.title.trim() || '未命名文档').slice(0, 160);
  const safeContent = docItem.content.slice(0, 500000);
  const safeFolder = (docItem.folder.trim() || '默认目录').slice(0, 48);
  const safeTags = sanitizeTags(docItem.tags);

  try {
    const existing = await getDoc(ref);
    if (!existing.exists()) {
      await setDoc(ref, {
        id: safeId,
        ownerId: uid,
        title: safeTitle,
        content: safeContent,
        folder: safeFolder,
        pinned: Boolean(docItem.pinned),
        tags: safeTags,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(ref, {
        title: safeTitle,
        content: safeContent,
        folder: safeFolder,
        pinned: Boolean(docItem.pinned),
        tags: safeTags,
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function deleteDocumentFromCloud(uid: string, docId: string): Promise<void> {
  const safeId = sanitizeId(docId, 64);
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
        bg: d.customTheme?.bg || '#FFFFFF',
        surface: d.customTheme?.surface || '#F7F8FA',
        text: d.customTheme?.text || '#111827',
        accent: d.customTheme?.accent || '#2563EB',
      },
      fontSize: typeof d.fontSize === 'number' ? clamp(d.fontSize, 12, 24) : 15,
      lineHeight: typeof d.lineHeight === 'number' ? clamp(d.lineHeight, 1.2, 2.2) : 1.7,
      editorFont: d.editorFont === 'sans' || d.editorFont === 'serif' ? d.editorFont : 'mono',
      previewWidth: typeof d.previewWidth === 'number' ? clamp(d.previewWidth, 600, 1200) : 820,
      shortcuts: d.shortcuts && typeof d.shortcuts === 'object' ? d.shortcuts : undefined,
    } as WorkspacePreferences;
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

  const safeThemeId = sanitizeId(prefs.themeId || 'minimal-light', 32);
  const payload = {
    themeId: safeThemeId,
    colorMode: prefs.colorMode === 'dark' ? 'dark' : 'light',
    customTheme: {
      bg: (prefs.customTheme.bg || '#FFFFFF').slice(0, 16),
      surface: (prefs.customTheme.surface || '#F7F8FA').slice(0, 16),
      text: (prefs.customTheme.text || '#111827').slice(0, 16),
      accent: (prefs.customTheme.accent || '#2563EB').slice(0, 16),
    },
    fontSize: clamp(Number(prefs.fontSize) || 15, 12, 24),
    lineHeight: clamp(Number(prefs.lineHeight) || 1.7, 1.2, 2.2),
    editorFont: prefs.editorFont === 'sans' || prefs.editorFont === 'serif' ? prefs.editorFont : 'mono',
    previewWidth: clamp(Number(prefs.previewWidth) || 820, 600, 1200),
    shortcuts: prefs.shortcuts,
  };

  try {
    const existing = await getDoc(ref);
    if (!existing.exists()) {
      await setDoc(ref, {
        ownerId: uid,
        ...payload,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(ref, {
        ...payload,
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}
