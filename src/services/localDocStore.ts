import type { MarkdownDoc } from '../types/editor';

const IDB_NAME = 'mojian_local_store_v1';
const IDB_VERSION = 1;
const STORE_NAME = 'workspace';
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
