import type { MarkdownDoc, WorkspacePreferences } from '../types/editor';
import type { CustomPluginManifest } from '../plugins/pluginApi';
import { DEFAULT_CUSTOM_THEME } from '../utils/themes';
import { DEFAULT_SHORTCUTS } from '../utils/shortcuts';
import { SEED_DOCUMENTS } from '../utils/seedDocs';

export const DOCS_STORAGE_KEY = 'mojian_markdown_docs_v1';
export const PREFS_STORAGE_KEY = 'mojian_markdown_prefs_v1';
export const ACTIVE_DOC_KEY = 'mojian_markdown_active_doc_v1';
export const PLUGINS_ENABLED_KEY = 'mojian_enabled_plugins_v2';
export const PLUGINS_CUSTOM_KEY = 'mojian_custom_plugins_v2';

export const DEFAULT_PREFS: WorkspacePreferences = {
  themeId: 'minimal-light',
  colorMode: 'light',
  customTheme: DEFAULT_CUSTOM_THEME,
  fontSize: 15,
  lineHeight: 1.75,
  editorFont: 'sans',
  previewWidth: 860,
  shortcuts: { ...DEFAULT_SHORTCUTS },
};

export function loadLocalDocs(): MarkdownDoc[] {
  try {
    const raw = localStorage.getItem(DOCS_STORAGE_KEY);
    if (!raw) return SEED_DOCUMENTS;
    const parsed = JSON.parse(raw) as MarkdownDoc[];
    if (Array.isArray(parsed) && parsed.length > 0) return parsed;
  } catch {
    // Fallback to seed documents
  }
  return SEED_DOCUMENTS;
}

export function loadLocalPrefs(): WorkspacePreferences {
  try {
    const raw = localStorage.getItem(PREFS_STORAGE_KEY);
    if (!raw) return DEFAULT_PREFS;
    const parsed = JSON.parse(raw) as Partial<WorkspacePreferences>;
    return {
      ...DEFAULT_PREFS,
      ...parsed,
      customTheme: { ...DEFAULT_CUSTOM_THEME, ...(parsed.customTheme || {}) },
      shortcuts: { ...DEFAULT_SHORTCUTS, ...(parsed.shortcuts || {}) },
    };
  } catch {
    return DEFAULT_PREFS;
  }
}

export function loadCustomManifests(): CustomPluginManifest[] {
  try {
    const raw = localStorage.getItem(PLUGINS_CUSTOM_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as CustomPluginManifest[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function loadEnabledPluginIds(): string[] {
  try {
    const raw = localStorage.getItem(PLUGINS_ENABLED_KEY);
    if (!raw) return loadCustomManifests().map((m) => m.id);
    const parsed = JSON.parse(raw) as string[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

const IDB_NAME = 'mojian_local_store_v1';
const IDB_VERSION = 2;
const STORE_NAME = 'workspace';
const BLOBS_STORE_NAME = 'blobs';
const DOCS_RECORD_KEY = 'documents';

function openLocalStoreDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') {
    return Promise.resolve(null);
  }
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(IDB_NAME, IDB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME);
        }
        if (!db.objectStoreNames.contains(BLOBS_STORE_NAME)) {
          db.createObjectStore(BLOBS_STORE_NAME);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

/**
 * Load all locally persisted documents from IndexedDB (supports hundreds of MB of offline embedded images).
 */
export async function loadDocsFromIndexedDb(): Promise<MarkdownDoc[] | null> {
  const db = await openLocalStoreDb();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const req = store.get(DOCS_RECORD_KEY);
      req.onsuccess = () => {
        const val = req.result;
        resolve(Array.isArray(val) && val.length > 0 ? (val as MarkdownDoc[]) : null);
      };
      req.onerror = () => resolve(null);
      tx.oncomplete = () => db.close();
      tx.onerror = () => db.close();
    } catch {
      db.close();
      resolve(null);
    }
  });
}

/**
 * Persist all documents atomically into IndexedDB (primary offline store for large Markdown + Base64 image docs).
 */
export async function saveDocsToIndexedDb(docs: MarkdownDoc[]): Promise<boolean> {
  const db = await openLocalStoreDb();
  if (!db) return false;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      store.put(docs, DOCS_RECORD_KEY);
      tx.oncomplete = () => {
        db.close();
        resolve(true);
      };
      tx.onerror = () => {
        db.close();
        resolve(false);
      };
      tx.onabort = () => {
        db.close();
        resolve(false);
      };
    } catch {
      db.close();
      resolve(false);
    }
  });
}

/**
 * Merge fast-boot localStorage docs with IndexedDB hydrated docs, keeping whichever copy is newer per ID
 * (and preserving any large documents that only fit in IndexedDB).
 */
export function mergeHydratedDocs(
  currentDocs: MarkdownDoc[],
  idbDocs: MarkdownDoc[],
  deletedIds?: Set<string>
): MarkdownDoc[] {
  const map = new Map<string, MarkdownDoc>();
  for (const d of currentDocs) {
    if (!deletedIds?.has(d.id)) {
      map.set(d.id, d);
    }
  }
  for (const d of idbDocs) {
    if (deletedIds?.has(d.id)) continue;
    const existing = map.get(d.id);
    if (!existing || d.updatedAt > existing.updatedAt) {
      map.set(d.id, d);
    }
  }
  const merged = Array.from(map.values()).sort((a, b) => {
    if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
    return b.updatedAt - a.updatedAt;
  });
  return merged.length > 0 ? merged : currentDocs;
}

/**
 * Local IndexedDB cache for decrypted self-hosted image blobs (`zenmark-blob://<id>` -> data URL)
 * so repeated sync pulls never re-download immutable images.
 */
export async function loadCachedBlobDataUrl(blobId: string): Promise<string | null> {
  const db = await openLocalStoreDb();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(BLOBS_STORE_NAME, 'readonly');
      const store = tx.objectStore(BLOBS_STORE_NAME);
      const req = store.get(blobId);
      req.onsuccess = () => {
        resolve(typeof req.result === 'string' ? req.result : null);
      };
      req.onerror = () => resolve(null);
      tx.oncomplete = () => db.close();
      tx.onerror = () => db.close();
    } catch {
      db.close();
      resolve(null);
    }
  });
}

export async function saveCachedBlobDataUrl(blobId: string, dataUrl: string): Promise<boolean> {
  const db = await openLocalStoreDb();
  if (!db) return false;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(BLOBS_STORE_NAME, 'readwrite');
      const store = tx.objectStore(BLOBS_STORE_NAME);
      store.put(dataUrl, blobId);
      tx.oncomplete = () => {
        db.close();
        resolve(true);
      };
      tx.onerror = () => {
        db.close();
        resolve(false);
      };
      tx.onabort = () => {
        db.close();
        resolve(false);
      };
    } catch {
      db.close();
      resolve(false);
    }
  });
}
