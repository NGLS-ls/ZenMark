import type { MarkdownDoc, WorkspacePreferences } from '../types/editor';
import type { OpenedLocalMarkdownFile } from '../types/updater';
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
 * Canonicalize a local disk path across Windows (`\\?\`, mixed slashes, case) and POSIX
 * so repeated opens of the exact same file always resolve to a single unique key.
 */
export function normalizeLocalFilePath(fp?: string): string {
  if (!fp || typeof fp !== 'string') return '';
  const stripped = fp
    .trim()
    .replace(/^\\\\\?\\/, '')
    .replace(/^\/\/\?\//, '')
    .replace(/\\/g, '/')
    .replace(/\/{2,}/g, '/')
    .replace(/\/+$/, '');
  return stripped.toLowerCase();
}

function normalizedDocTitleKey(title?: string): string {
  return String(title || '')
    .trim()
    .toLowerCase();
}

/**
 * Deduplicate local-file entries so the same disk file never appears multiple times in the list:
 * 1. Entries sharing the same normalized `filePath` collapse into the newest/pinned canonical entry.
 * 2. Cloud-synced orphan copies in `本地文件` that lost `filePath` collapse into the matching
 *    `filePath`-bound entry of the same title (preserving edits if newer).
 */
export function dedupeLocalDocs(docs: MarkdownDoc[]): {
  docs: MarkdownDoc[];
  removedIds: string[];
} {
  const removedIds: string[] = [];
  const byPath = new Map<string, MarkdownDoc>();
  const noPathDocs: MarkdownDoc[] = [];

  for (const d of docs) {
    const key = normalizeLocalFilePath(d.filePath);
    if (!key) {
      noPathDocs.push(d);
      continue;
    }
    const existing = byPath.get(key);
    if (!existing) {
      byPath.set(key, d);
    } else {
      const incomingWins =
        d.updatedAt > existing.updatedAt ||
        (d.updatedAt === existing.updatedAt && d.pinned && !existing.pinned);
      const winner = incomingWins ? d : existing;
      const loser = incomingWins ? existing : d;
      byPath.set(key, {
        ...winner,
        pinned: winner.pinned || loser.pinned,
        tags: winner.tags?.length ? winner.tags : loser.tags || [],
        filePath: winner.filePath || loser.filePath,
      });
      removedIds.push(loser.id);
    }
  }

  // Index canonical `本地文件` titles that already have a bound `filePath`
  const localTitleToPathKey = new Map<string, string>();
  for (const [pathKey, doc] of byPath.entries()) {
    const tKey = normalizedDocTitleKey(doc.title);
    if (tKey && !localTitleToPathKey.has(tKey)) {
      localTitleToPathKey.set(tKey, pathKey);
    }
  }

  const keptNoPath: MarkdownDoc[] = [];
  for (const d of noPathDocs) {
    if (d.folder === '本地文件') {
      const tKey = normalizedDocTitleKey(d.title);
      const matchingPathKey = tKey ? localTitleToPathKey.get(tKey) : undefined;
      if (matchingPathKey) {
        const canonical = byPath.get(matchingPathKey)!;
        const merged: MarkdownDoc =
          d.updatedAt > canonical.updatedAt
            ? {
                ...d,
                id: canonical.id,
                filePath: canonical.filePath,
                pinned: canonical.pinned || d.pinned,
                tags: d.tags?.length ? d.tags : canonical.tags || [],
              }
            : {
                ...canonical,
                pinned: canonical.pinned || d.pinned,
              };
        byPath.set(matchingPathKey, merged);
        removedIds.push(d.id);
        continue;
      }
    }
    keptNoPath.push(d);
  }

  const result = [...byPath.values(), ...keptNoPath].sort((a, b) => {
    if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
    return b.updatedAt - a.updatedAt;
  });

  return { docs: result, removedIds };
}

/**
 * Upsert one or more locally opened Markdown files into the workspace doc list,
 * guaranteeing a single unique entry per disk file and collapsing any legacy duplicates.
 */
export function upsertLocalMarkdownFiles(
  existingDocs: MarkdownDoc[],
  payloads: OpenedLocalMarkdownFile[],
  nowBase: number = Date.now()
): {
  docs: MarkdownDoc[];
  activeDocId: string;
  lastTitle: string;
  removedDuplicateIds: string[];
  touchedDocs: MarkdownDoc[];
} {
  let workingDocs = [...existingDocs];
  let lastOpenedId = '';
  let lastTitle = '未命名文档';
  const removedDuplicateIds: string[] = [];
  const touchedDocs: MarkdownDoc[] = [];

  payloads.forEach((payload, index) => {
    const now = nowBase + index;
    const title = (payload.name || '未命名文档').trim() || '未命名文档';
    const incomingPathKey = normalizeLocalFilePath(payload.filePath);
    const incomingTitleKey = normalizedDocTitleKey(title);

    const exactMatches = incomingPathKey
      ? workingDocs.filter((d) => normalizeLocalFilePath(d.filePath) === incomingPathKey)
      : [];

    // Also locate any orphaned cloud-synced copies in `本地文件` that lost `filePath`
    const orphanTitleMatches = incomingTitleKey
      ? workingDocs.filter(
          (d) =>
            !normalizeLocalFilePath(d.filePath) &&
            d.folder === '本地文件' &&
            normalizedDocTitleKey(d.title) === incomingTitleKey
        )
      : [];

    const allMatches = [...exactMatches, ...orphanTitleMatches];

    if (allMatches.length > 0) {
      // Prefer an entry that already has `filePath`, then the most recently updated
      const sortedMatches = [...allMatches].sort((a, b) => {
        const aHasPath = normalizeLocalFilePath(a.filePath) ? 1 : 0;
        const bHasPath = normalizeLocalFilePath(b.filePath) ? 1 : 0;
        if (aHasPath !== bHasPath) return bHasPath - aHasPath;
        return b.updatedAt - a.updatedAt;
      });
      const primary = sortedMatches[0];
      const duplicateIds = new Set(sortedMatches.slice(1).map((d) => d.id));
      duplicateIds.forEach((id) => removedDuplicateIds.push(id));

      const anyPinned = sortedMatches.some((d) => d.pinned);
      const updated: MarkdownDoc = {
        ...primary,
        title,
        content: payload.content,
        filePath: payload.filePath,
        folder: primary.folder || '本地文件',
        pinned: anyPinned,
        updatedAt: now,
      };

      workingDocs = [
        updated,
        ...workingDocs.filter((d) => d.id !== primary.id && !duplicateIds.has(d.id)),
      ];
      lastOpenedId = updated.id;
      touchedDocs.push(updated);
    } else {
      const created: MarkdownDoc = {
        id: `doc-${now.toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
        title,
        folder: '本地文件',
        pinned: false,
        tags: [],
        createdAt: now,
        updatedAt: now,
        content: payload.content,
        filePath: payload.filePath,
      };
      workingDocs = [created, ...workingDocs];
      lastOpenedId = created.id;
      touchedDocs.push(created);
    }
    lastTitle = title;
  });

  workingDocs.sort((a, b) => {
    if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
    return b.updatedAt - a.updatedAt;
  });

  return {
    docs: workingDocs,
    activeDocId: lastOpenedId,
    lastTitle,
    removedDuplicateIds,
    touchedDocs,
  };
}

/**
 * Merge fast-boot localStorage docs with IndexedDB hydrated docs, keeping whichever copy is newer per ID,
 * preserving local `filePath` bindings, and deduplicating duplicate local-file entries.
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
    if (!existing) {
      map.set(d.id, d);
    } else if (d.updatedAt > existing.updatedAt) {
      map.set(d.id, { ...d, filePath: d.filePath || existing.filePath });
    } else if (!existing.filePath && d.filePath) {
      map.set(d.id, { ...existing, filePath: d.filePath });
    }
  }
  const { docs: merged } = dedupeLocalDocs(Array.from(map.values()));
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
