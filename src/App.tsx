import React, {
  Suspense,
  lazy,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { AnimatePresence, MotionConfig, motion } from 'motion/react';
import { onAuthStateChanged, signInWithPopup, signOut, type User } from 'firebase/auth';
import {
  ArrowLeft,
  ArrowUpCircle,
  Cloud,
  CloudOff,
  Download,
  Edit3,
  FileText,
  FolderOpen,
  GitBranch,
  Maximize2,
  Minimize2,
  Moon,
  PanelLeft,
  Printer,
  Puzzle,
  Settings,
  Share2,
  Sun,
  WifiOff,
  X,
} from 'lucide-react';
import type {
  HeadingItem,
  MarkdownDoc,
  SyncState,
  WorkspacePreferences,
} from './types/editor';
import {
  DEFAULT_CUSTOM_THEME,
  applyThemeToDocument,
  getPairedThemeForMode,
  resolveActiveTheme,
} from './utils/themes';
import {
  DEFAULT_SHORTCUTS,
  matchShortcutAction,
  type MarkdownEditCommand,
} from './utils/shortcuts';
import { computeDocStats, extractHeadings } from './utils/docOutline';
import { triggerFileDownload } from './utils/formatUtils';
import { SEED_DOCUMENTS } from './utils/seedDocs';
import {
  loadDocsFromIndexedDb,
  mergeHydratedDocs,
  saveDocsToIndexedDb,
} from './services/localDocStore';
import { auth, googleProvider } from './services/firebase';
import {
  deleteDocumentFromCloud,
  loadPreferencesFromCloud,
  saveDocumentToCloud,
  savePreferencesToCloud,
  subscribeUserDocuments,
} from './services/cloudSync';
import { PluginRegistry, compileCustomManifest } from './plugins/pluginManager';
import type { CustomPluginManifest, PluginCommandContext } from './plugins/pluginApi';
import { useOnlineStatus } from './hooks/usePWAInstall';
import { useAppUpdater } from './hooks/useAppUpdater';
import { useIsMobile } from './hooks/useIsMobile';
import { Sidebar } from './components/Sidebar';
import { FormatToolbar } from './components/FormatToolbar';
import { FindReplaceBar } from './components/FindReplaceBar';
import {
  LiveMarkdownEditor,
  type ActiveFormatState,
  type LiveEditorHandle,
} from './components/LiveMarkdownEditor';
import type { SettingsTab } from './components/SettingsModal';
import type { OpenedLocalMarkdownFile } from './types/updater';
import { MobileDocsView } from './components/MobileDocsView';
import { MobileSettingsView } from './components/MobileSettingsView';

const GraphicalDiagramEditor = lazy(() =>
  import('./components/GraphicalDiagramEditor').then((m) => ({
    default: m.GraphicalDiagramEditor,
  }))
);
const SettingsModal = lazy(() =>
  import('./components/SettingsModal').then((m) => ({
    default: m.SettingsModal,
  }))
);

const DOCS_STORAGE_KEY = 'mojian_markdown_docs_v1';
const PREFS_STORAGE_KEY = 'mojian_markdown_prefs_v1';
const ACTIVE_DOC_KEY = 'mojian_markdown_active_doc_v1';
const PLUGINS_ENABLED_KEY = 'mojian_enabled_plugins_v2';
const PLUGINS_CUSTOM_KEY = 'mojian_custom_plugins_v2';

type MobileView = 'docs' | 'editor' | 'settings';

const DEFAULT_PREFS: WorkspacePreferences = {
  themeId: 'minimal-light',
  colorMode: 'light',
  customTheme: DEFAULT_CUSTOM_THEME,
  fontSize: 15,
  lineHeight: 1.75,
  editorFont: 'sans',
  previewWidth: 860,
  shortcuts: { ...DEFAULT_SHORTCUTS },
};

function loadLocalDocs(): MarkdownDoc[] {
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

function loadLocalPrefs(): WorkspacePreferences {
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

function loadCustomManifests(): CustomPluginManifest[] {
  try {
    const raw = localStorage.getItem(PLUGINS_CUSTOM_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as CustomPluginManifest[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function loadEnabledPluginIds(): string[] {
  try {
    const raw = localStorage.getItem(PLUGINS_ENABLED_KEY);
    if (!raw) return loadCustomManifests().map((m) => m.id);
    const parsed = JSON.parse(raw) as string[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function normalizeLocalPath(fp?: string): string {
  return (fp || '').trim().replace(/\\/g, '/').toLowerCase();
}

function generateDocId(): string {
  try {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
      return `doc-${crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`;
    }
  } catch {
    // Fallback below
  }
  return `doc-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

function docCloudHash(d: MarkdownDoc): string {
  return `${d.title}\n${d.folder}\n${d.pinned}\n${(d.tags || []).join(',')}\n${d.content}`;
}

export default function App() {
  const isMobile = useIsMobile();

  const initialDocsRef = useRef<MarkdownDoc[] | null>(null);
  if (initialDocsRef.current === null) {
    initialDocsRef.current = loadLocalDocs();
  }
  const [docs, setDocs] = useState<MarkdownDoc[]>(() => initialDocsRef.current as MarkdownDoc[]);
  const [activeDocId, setActiveDocId] = useState<string>(() => {
    const saved = localStorage.getItem(ACTIVE_DOC_KEY);
    const initialDocs = initialDocsRef.current as MarkdownDoc[];
    return initialDocs.some((d) => d.id === saved) ? (saved as string) : initialDocs[0].id;
  });
  const [storageWarning, setStorageWarning] = useState<string>('');
  const [prefs, setPrefs] = useState<WorkspacePreferences>(() => loadLocalPrefs());

  // Real User-Installed Plugin Ecosystem State (Zero Mock Data)
  const [customManifests, setCustomManifests] = useState<CustomPluginManifest[]>(() =>
    loadCustomManifests()
  );
  const [enabledPluginIds, setEnabledPluginIds] = useState<string[]>(() =>
    loadEnabledPluginIds()
  );

  // Desktop vs Native Mobile Layout State
  const [sidebarOpen, setSidebarOpen] = useState<boolean>(true);
  const [mobileView, setMobileView] = useState<MobileView>('editor');
  const [mobileExportSheetOpen, setMobileExportSheetOpen] = useState<boolean>(false);
  const [focusMode, setFocusMode] = useState<boolean>(false);
  const [showFindReplace, setShowFindReplace] = useState<boolean>(false);
  const [findInitialQuery, setFindInitialQuery] = useState<string>('');
  const [rawDrawerOpen, setRawDrawerOpen] = useState<boolean>(false);
  const [activeFormat, setActiveFormat] = useState<ActiveFormatState | undefined>(undefined);
  const [toastMsg, setToastMsg] = useState<string>('');

  // Graphical Diagram Modal state
  const [diagramSession, setDiagramSession] = useState<{
    open: boolean;
    initialCode?: string;
    onSaveCallback?: (nextCode: string) => void;
  }>({ open: false });

  // Desktop Settings Modal
  const [settingsOpen, setSettingsOpen] = useState<boolean>(false);
  const [settingsTab, setSettingsTab] = useState<SettingsTab>('theme');

  // Firebase Auth & Cloud Sync state
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState<boolean>(false);
  const [syncState, setSyncState] = useState<SyncState>('local');
  const [syncMessage, setSyncMessage] = useState<string>('本地已保存');

  const isOnline = useOnlineStatus();

  const liveEditorRef = useRef<LiveEditorHandle | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const lastSavedCloudHashRef = useRef<Record<string, string>>({});
  const saveTimersRef = useRef<Map<string, number>>(new Map());
  const deletedDocIdsRef = useRef<Set<string>>(new Set());
  const prefSaveTimerRef = useRef<number | null>(null);
  const pendingFilesConsumedRef = useRef<boolean>(false);

  const activeDoc = useMemo(
    () => docs.find((d) => d.id === activeDocId) || docs[0],
    [docs, activeDocId]
  );

  // Keep synchronous refs so Electron IPC, shortcuts, and debounced saves never read stale state
  const docsRef = useRef<MarkdownDoc[]>(docs);
  docsRef.current = docs;
  const activeDocRef = useRef<MarkdownDoc>(activeDoc);
  activeDocRef.current = activeDoc;
  const activeDocIdRef = useRef<string>(activeDoc?.id || activeDocId);
  activeDocIdRef.current = activeDoc?.id || activeDocId;
  const prefsRef = useRef<WorkspacePreferences>(prefs);
  prefsRef.current = prefs;

  // Build PluginRegistry strictly from real user-installed plugins (zero mock plugins)
  const pluginRegistry = useMemo(() => {
    const compiledCustom = customManifests.flatMap((m) => {
      try {
        return [compileCustomManifest(m)];
      } catch {
        return [];
      }
    });
    return new PluginRegistry(compiledCustom, enabledPluginIds);
  }, [customManifests, enabledPluginIds]);

  const pluginThemes = useMemo(() => pluginRegistry.getContributedThemes(), [pluginRegistry]);
  const pluginSlashCommands = useMemo(() => pluginRegistry.getSlashCommands(), [pluginRegistry]);
  const pluginToolbarActions = useMemo(() => pluginRegistry.getToolbarActions(), [pluginRegistry]);
  const pluginStatusWidgets = useMemo(() => pluginRegistry.getStatusWidgets(), [pluginRegistry]);
  const allPlugins = useMemo(() => pluginRegistry.getAllPlugins(), [pluginRegistry]);

  const headings = useMemo(() => extractHeadings(activeDoc?.content || ''), [activeDoc?.content]);
  const stats = useMemo(() => computeDocStats(activeDoc?.content || ''), [activeDoc?.content]);

  const toastTimerRef = useRef<number | null>(null);
  const showToast = useCallback((msg: string) => {
    setToastMsg(msg);
    if (toastTimerRef.current) {
      window.clearTimeout(toastTimerRef.current);
    }
    toastTimerRef.current = window.setTimeout(() => {
      setToastMsg('');
      toastTimerRef.current = null;
    }, 2400);
  }, []);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    };
  }, []);

  const updater = useAppUpdater(showToast);

  // Resolve active theme purely during render, then apply CSS variables & html.dark in layout effect
  const resolvedTheme = useMemo(
    () => resolveActiveTheme(prefs, pluginThemes),
    [prefs, pluginThemes]
  );

  useLayoutEffect(() => {
    applyThemeToDocument(prefs, pluginThemes);
  }, [prefs, pluginThemes]);

  // Hydrate large offline documents (e.g. docs with many Base64 images) from IndexedDB on boot
  useEffect(() => {
    let cancelled = false;
    void loadDocsFromIndexedDb().then((idbDocs) => {
      if (cancelled || !idbDocs || idbDocs.length === 0) return;
      setDocs((prev) => mergeHydratedDocs(prev, idbDocs, deletedDocIdsRef.current));
    });
    return () => {
      cancelled = true;
    };
  }, []);

  // Debounced dual-tier local persistence: IndexedDB (large capacity, primary) + localStorage (fast boot mirror)
  const flushLocalDocsNow = useCallback(() => {
    const snapshot = docsRef.current;
    const currentActiveId = activeDocIdRef.current;
    let lsOk = false;
    try {
      localStorage.setItem(DOCS_STORAGE_KEY, JSON.stringify(snapshot));
      localStorage.setItem(ACTIVE_DOC_KEY, currentActiveId);
      lsOk = true;
    } catch {
      lsOk = false;
    }

    void saveDocsToIndexedDb(snapshot).then((idbOk) => {
      if (idbOk || lsOk) {
        setStorageWarning((prev) => (prev ? '' : prev));
      } else {
        const warn =
          '本地存储（IndexedDB 与缓存）均写入受限，当前修改可能无法持久化！请立即导出文档备份。';
        setStorageWarning(warn);
        setSyncState('error');
        setSyncMessage('本地存储空间不足，请立即导出备份');
      }
    });
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      flushLocalDocsNow();
    }, 450);
    return () => window.clearTimeout(timer);
  }, [docs, activeDocId, flushLocalDocsNow]);

  useEffect(() => {
    const onUnload = () => flushLocalDocsNow();
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') flushLocalDocsNow();
    };
    window.addEventListener('beforeunload', onUnload);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.removeEventListener('beforeunload', onUnload);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [flushLocalDocsNow]);

  useEffect(() => {
    try {
      localStorage.setItem(PREFS_STORAGE_KEY, JSON.stringify(prefs));
    } catch {
      // Storage quota fallback
    }
  }, [prefs]);

  useEffect(() => {
    try {
      localStorage.setItem(PLUGINS_ENABLED_KEY, JSON.stringify(enabledPluginIds));
      localStorage.setItem(PLUGINS_CUSTOM_KEY, JSON.stringify(customManifests));
    } catch {
      // Storage quota fallback
    }
  }, [enabledPluginIds, customManifests]);

  // Listen to direct in-document diagram edit requests from MermaidNodeView
  useEffect(() => {
    const handler = (event: Event) => {
      const detail = (
        event as CustomEvent<{ code: string; onSave: (nextCode: string) => void }>
      ).detail;
      if (!detail) return;
      setDiagramSession({
        open: true,
        initialCode: detail.code,
        onSaveCallback: detail.onSave,
      });
    };
    window.addEventListener('mojian:edit-diagram', handler);
    return () => window.removeEventListener('mojian:edit-diagram', handler);
  }, []);

  // Firebase Auth listener
  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (firebaseUser) => {
      setUser(firebaseUser);
      setAuthReady(true);
      if (!firebaseUser) {
        setSyncState('local');
        setSyncMessage('本地已保存');
      }
    });
    return unsub;
  }, []);

  // Clear all pending cloud save timers on sign-out or unmount
  const clearAllCloudTimers = useCallback(() => {
    saveTimersRef.current.forEach((timerId) => window.clearTimeout(timerId));
    saveTimersRef.current.clear();
    if (prefSaveTimerRef.current) {
      window.clearTimeout(prefSaveTimerRef.current);
      prefSaveTimerRef.current = null;
    }
  }, []);

  useEffect(() => {
    return () => clearAllCloudTimers();
  }, [clearAllCloudTimers]);

  // Firestore real-time document sync
  const uid = user?.uid;
  useEffect(() => {
    if (!authReady || !uid) {
      clearAllCloudTimers();
      return;
    }
    setSyncState('syncing');
    setSyncMessage('正在连接云端...');

    const unsub = subscribeUserDocuments(
      uid,
      (cloudDocs, meta) => {
        if (cloudDocs.length > 0) {
          const activeCloudIds = new Set<string>();
          cloudDocs.forEach((d) => {
            activeCloudIds.add(d.id);
            lastSavedCloudHashRef.current[d.id] = docCloudHash(d);
          });
          setDocs((prevLocal) => {
            const merged = new Map<string, MarkdownDoc>();
            prevLocal.forEach((d) => {
              // Remove locally deleted tombstones or cloud-deleted synced docs
              if (deletedDocIdsRef.current.has(d.id)) return;
              if (!meta.fromCache && !meta.hasPendingWrites && lastSavedCloudHashRef.current[d.id] && !activeCloudIds.has(d.id)) {
                delete lastSavedCloudHashRef.current[d.id];
                return;
              }
              merged.set(d.id, d);
            });
            cloudDocs.forEach((d) => {
              if (deletedDocIdsRef.current.has(d.id)) return;
              const existing = merged.get(d.id);
              if (!existing || d.updatedAt >= existing.updatedAt) {
                merged.set(d.id, d);
              }
            });
            const nextList = Array.from(merged.values()).sort((a, b) => {
              if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
              return b.updatedAt - a.updatedAt;
            });
            return nextList.length > 0 ? nextList : prevLocal;
          });
        }
        setSyncState('synced');
        setSyncMessage('已与云端实时同步');
      },
      (err) => {
        setSyncState('error');
        setSyncMessage(`同步受限：${err.message.slice(0, 60)}`);
      }
    );

    void loadPreferencesFromCloud(uid)
      .then((cloudPrefs) => {
        if (cloudPrefs) {
          setPrefs((prev) => ({
            ...prev,
            ...cloudPrefs,
            customTheme: { ...prev.customTheme, ...cloudPrefs.customTheme },
            shortcuts: { ...DEFAULT_SHORTCUTS, ...(cloudPrefs.shortcuts || prev.shortcuts) },
          }));
        }
      })
      .catch(() => undefined);

    return () => {
      unsub();
      clearAllCloudTimers();
    };
  }, [authReady, uid, clearAllCloudTimers]);

  // Per-document debounced cloud saves (switching documents never cancels another doc's pending save)
  const scheduleDocCloudSave = useCallback(
    (docItem: MarkdownDoc) => {
      if (!uid || !isOnline) return;
      const hash = docCloudHash(docItem);
      if (lastSavedCloudHashRef.current[docItem.id] === hash) return;

      const existingTimer = saveTimersRef.current.get(docItem.id);
      if (existingTimer) window.clearTimeout(existingTimer);
      setSyncState('syncing');
      setSyncMessage('正在同步...');

      const capturedUid = uid;
      const timerId = window.setTimeout(async () => {
        saveTimersRef.current.delete(docItem.id);
        if (deletedDocIdsRef.current.has(docItem.id)) return;
        try {
          await saveDocumentToCloud(capturedUid, docItem);
          lastSavedCloudHashRef.current[docItem.id] = hash;
          if (saveTimersRef.current.size === 0) {
            setSyncState('synced');
            setSyncMessage('已云端同步');
          }
        } catch (err) {
          setSyncState('error');
          setSyncMessage(
            err instanceof Error ? err.message.slice(0, 64) : '云端同步失败，已保留本地副本'
          );
        }
      }, 1200);
      saveTimersRef.current.set(docItem.id, timerId);
    },
    [uid, isOnline]
  );

  const handleUpdatePrefs = useCallback(
    (updater: (prev: WorkspacePreferences) => WorkspacePreferences) => {
      const next = updater(prefsRef.current);
      prefsRef.current = next;
      setPrefs(next);
      if (uid && isOnline) {
        if (prefSaveTimerRef.current) window.clearTimeout(prefSaveTimerRef.current);
        const capturedUid = uid;
        prefSaveTimerRef.current = window.setTimeout(() => {
          prefSaveTimerRef.current = null;
          void savePreferencesToCloud(capturedUid, next).catch(() => undefined);
        }, 1200);
      }
    },
    [uid, isOnline]
  );

  // Document CRUD (pure state updaters; cloud save scheduled cleanly outside setDocs)
  const updateActiveDoc = useCallback(
    (patch: Partial<MarkdownDoc>) => {
      const targetId = activeDocIdRef.current;
      const now = Date.now();
      const current = docsRef.current.find((d) => d.id === targetId);
      if (!current) return;
      const updated: MarkdownDoc = { ...current, ...patch, updatedAt: now };
      setDocs((prev) => prev.map((d) => (d.id === targetId ? updated : d)));
      scheduleDocCloudSave(updated);
    },
    [scheduleDocCloudSave]
  );

  const handleCreateDoc = useCallback(
    (folder = '默认目录') => {
      const now = Date.now();
      const newDoc: MarkdownDoc = {
        id: generateDocId(),
        title: '未命名文档',
        folder,
        pinned: false,
        tags: [],
        createdAt: now,
        updatedAt: now,
        content: '# 未命名文档\n\n开始记录你的想法，输入 `/` 可快速插入排版块与命令...\n',
      };
      setDocs((prev) => [newDoc, ...prev]);
      setActiveDocId(newDoc.id);
      setMobileView('editor');
      scheduleDocCloudSave(newDoc);
      showToast('已新建文档');
      window.setTimeout(() => liveEditorRef.current?.focus(), 160);
    },
    [scheduleDocCloudSave, showToast]
  );

  const handleDuplicateDoc = useCallback(
    (id: string) => {
      const source = docsRef.current.find((d) => d.id === id);
      if (!source) return;
      const now = Date.now();
      const copy: MarkdownDoc = {
        ...source,
        id: generateDocId(),
        title: `${source.title} (副本)`,
        pinned: false,
        createdAt: now,
        updatedAt: now,
      };
      setDocs((prev) => [copy, ...prev]);
      setActiveDocId(copy.id);
      scheduleDocCloudSave(copy);
      showToast('已复制文档');
    },
    [scheduleDocCloudSave, showToast]
  );

  const handleDeleteDoc = useCallback(
    (id: string) => {
      const currentDocs = docsRef.current;
      if (currentDocs.length <= 1) return;
      const pendingTimer = saveTimersRef.current.get(id);
      if (pendingTimer) {
        window.clearTimeout(pendingTimer);
        saveTimersRef.current.delete(id);
      }
      deletedDocIdsRef.current.add(id);
      delete lastSavedCloudHashRef.current[id];

      const nextDocs = currentDocs.filter((d) => d.id !== id);
      setDocs(nextDocs);
      if (activeDocIdRef.current === id) {
        setActiveDocId(nextDocs[0].id);
      }
      if (uid && isOnline) {
        void deleteDocumentFromCloud(uid, id).catch(() => undefined);
      }
      showToast('文档已删除');
    },
    [uid, isOnline, showToast]
  );

  const handleTogglePin = useCallback(
    (id: string) => {
      const target = docsRef.current.find((d) => d.id === id);
      if (!target) return;
      const updated: MarkdownDoc = { ...target, pinned: !target.pinned, updatedAt: Date.now() };
      setDocs((prev) =>
        prev
          .map((d) => (d.id === id ? updated : d))
          .sort((a, b) => {
            if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
            return b.updatedAt - a.updatedAt;
          })
      );
      scheduleDocCloudSave(updated);
    },
    [scheduleDocCloudSave]
  );

  const handleRenameDoc = useCallback(
    (id: string, nextTitle: string) => {
      const cleaned = nextTitle.trim();
      if (!cleaned) return;
      const target = docsRef.current.find((d) => d.id === id);
      if (!target) return;
      const updated: MarkdownDoc = { ...target, title: cleaned, updatedAt: Date.now() };
      setDocs((prev) => prev.map((d) => (d.id === id ? updated : d)));
      scheduleDocCloudSave(updated);
      showToast(`已重命名为「${cleaned}」`);
    },
    [scheduleDocCloudSave, showToast]
  );

  const handleMoveDocToFolder = useCallback(
    (id: string, nextFolder: string) => {
      const cleaned = nextFolder.trim();
      if (!cleaned) return;
      const target = docsRef.current.find((d) => d.id === id);
      if (!target) return;
      const updated: MarkdownDoc = { ...target, folder: cleaned, updatedAt: Date.now() };
      setDocs((prev) => prev.map((d) => (d.id === id ? updated : d)));
      scheduleDocCloudSave(updated);
      showToast(`已移动至「${cleaned}」`);
    },
    [scheduleDocCloudSave, showToast]
  );

  const handleFindTextFromEditor = useCallback((query: string) => {
    setFindInitialQuery(query);
    setShowFindReplace(true);
  }, []);

  const handleRevealInExplorer = useCallback(
    async (filePath: string) => {
      if (!window.mojianDesktop?.showItemInFolder) return;
      const ok = await window.mojianDesktop.showItemInFolder(filePath);
      if (!ok) {
        showToast('本地文件已移动或不存在');
      }
    },
    [showToast]
  );

  // Plugin Ecosystem Handlers (Zero Mock Data)
  const handleTogglePlugin = useCallback(
    (pluginId: string, enabled: boolean) => {
      setEnabledPluginIds((prev) =>
        enabled ? Array.from(new Set([...prev, pluginId])) : prev.filter((id) => id !== pluginId)
      );
      showToast(enabled ? '插件已启用' : '插件已停用');
    },
    [showToast]
  );

  const handleInstallCustomPlugin = useCallback(
    (jsonText: string): { ok: boolean; error?: string } => {
      try {
        const parsed = JSON.parse(jsonText) as CustomPluginManifest;
        const compiled = compileCustomManifest(parsed);
        setCustomManifests((prev) => [
          ...prev.filter((m) => m.id !== compiled.id),
          { ...parsed, id: compiled.id },
        ]);
        setEnabledPluginIds((prev) => Array.from(new Set([...prev, compiled.id])));
        showToast(`已安装插件「${compiled.name}」`);
        return { ok: true };
      } catch (err) {
        return {
          ok: false,
          error: err instanceof Error ? err.message : 'JSON 解析失败',
        };
      }
    },
    [showToast]
  );

  const handleRemoveCustomPlugin = useCallback(
    (pluginId: string) => {
      setCustomManifests((prev) => prev.filter((m) => m.id !== pluginId));
      setEnabledPluginIds((prev) => prev.filter((id) => id !== pluginId));
      showToast('已卸载插件');
    },
    [showToast]
  );

  const pluginContext = useMemo<PluginCommandContext>(
    () => ({
      getMarkdown: () => activeDocRef.current?.content || '',
      insertMarkdown: (snippet: string) => liveEditorRef.current?.insertMarkdown(snippet),
      replaceMarkdown: (nextMarkdown: string) => updateActiveDoc({ content: nextMarkdown }),
      openDiagramBuilder: () => setDiagramSession({ open: true }),
      notify: showToast,
    }),
    [updateActiveDoc, showToast]
  );

  // Open one or more local Markdown files (from Electron double-click / Open With / native dialog)
  const openLocalMarkdownFiles = useCallback(
    (payloads: OpenedLocalMarkdownFile[]) => {
      const valid = payloads.filter((p) => p && typeof p.content === 'string');
      if (valid.length === 0) return;

      const baseNow = Date.now();
      let workingDocs = [...docsRef.current];
      let lastOpenedId = '';
      let lastTitle = '未命名文档';

      valid.forEach((payload, index) => {
        const now = baseNow + index;
        const title = payload.name || '未命名文档';
        const normalizedIncoming = normalizeLocalPath(payload.filePath);
        const existingIndex = normalizedIncoming
          ? workingDocs.findIndex((d) => normalizeLocalPath(d.filePath) === normalizedIncoming)
          : -1;

        if (existingIndex >= 0) {
          const existing = workingDocs[existingIndex];
          const updated: MarkdownDoc = {
            ...existing,
            title,
            content: payload.content,
            filePath: payload.filePath,
            updatedAt: now,
          };
          workingDocs = [
            updated,
            ...workingDocs.filter((d) => d.id !== existing.id),
          ];
          lastOpenedId = updated.id;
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
        }
        lastTitle = title;
      });

      docsRef.current = workingDocs;
      if (lastOpenedId) {
        activeDocIdRef.current = lastOpenedId;
      }

      setDocs(workingDocs);
      if (lastOpenedId) {
        setActiveDocId(lastOpenedId);
        try {
          localStorage.setItem(DOCS_STORAGE_KEY, JSON.stringify(workingDocs));
          localStorage.setItem(ACTIVE_DOC_KEY, lastOpenedId);
        } catch {
          // Storage quota fallback
        }
      }
      setMobileView('editor');
      showToast(
        valid.length > 1 ? `已打开 ${valid.length} 个本地文件` : `已打开「${lastTitle}」`
      );
    },
    [showToast]
  );

  const openLocalMarkdownPayload = useCallback(
    (payload: OpenedLocalMarkdownFile) => {
      openLocalMarkdownFiles([payload]);
    },
    [openLocalMarkdownFiles]
  );

  // Consume cold-start & warm-start .md files opened via Windows Explorer in Electron (StrictMode safe)
  useEffect(() => {
    const desktop = window.mojianDesktop;
    if (!desktop) return;

    if (!pendingFilesConsumedRef.current) {
      pendingFilesConsumedRef.current = true;
      void desktop.consumePendingFiles?.().then((files) => {
        if (Array.isArray(files) && files.length > 0) {
          openLocalMarkdownFiles(files);
        }
      });
    }

    const unsub = desktop.onFileOpened?.((payload) => {
      openLocalMarkdownPayload(payload);
    });
    return () => {
      unsub?.();
    };
  }, [openLocalMarkdownFiles, openLocalMarkdownPayload]);

  const handleTriggerImport = useCallback(async () => {
    const desktop = window.mojianDesktop;
    if (desktop?.openMarkdownFile) {
      const opened = await desktop.openMarkdownFile();
      if (opened) {
        openLocalMarkdownPayload(opened);
      }
      return;
    }
    fileInputRef.current?.click();
  }, [openLocalMarkdownPayload]);

  // Import & Export
  const handleImportMarkdownFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onerror = () => showToast('读取导入文件失败，请重试');
    reader.onload = () => {
      const text = typeof reader.result === 'string' ? reader.result : '';
      const now = Date.now();
      const title = file.name.replace(/\.(md|markdown|txt)$/i, '') || '导入文档';
      const imported: MarkdownDoc = {
        id: generateDocId(),
        title,
        folder: '导入文档',
        pinned: false,
        tags: [],
        createdAt: now,
        updatedAt: now,
        content: text,
      };
      setDocs((prev) => [imported, ...prev]);
      setActiveDocId(imported.id);
      setMobileView('editor');
      scheduleDocCloudSave(imported);
      showToast(`已导入「${title}」`);
    };
    reader.readAsText(file, 'utf-8');
    e.target.value = '';
  };

  const exportDocAsMd = useCallback(
    async (targetDoc: MarkdownDoc) => {
      const baseName = (targetDoc.title || 'document').replace(/[\\/:*?"<>|]/g, '_');
      const filename = `${baseName}.md`;
      const finalMd = pluginRegistry.runExportTransforms(targetDoc.content);
      if (window.mojianDesktop?.saveMarkdownFile) {
        const res = await window.mojianDesktop.saveMarkdownFile(baseName, finalMd);
        const saved = typeof res === 'boolean' ? res : res?.saved;
        if (saved) {
          showToast(`已导出 ${filename}`);
        }
        return;
      }
      triggerFileDownload(filename, finalMd, 'text/markdown;charset=utf-8');
      setMobileExportSheetOpen(false);
      showToast(`已导出 ${filename}`);
    },
    [pluginRegistry, showToast]
  );

  const exportDocAsHtml = useCallback(
    async (targetDoc: MarkdownDoc) => {
      const filename = `${(targetDoc.title || 'document').replace(/[\\/:*?"<>|]/g, '_')}.html`;
      const finalMd = pluginRegistry.runExportTransforms(targetDoc.content);
      const { renderMarkdownToHtml, buildStandaloneHtmlDocument } = await import(
        './utils/markdownEngine'
      );
      const bodyHtml = renderMarkdownToHtml(finalMd, {
        isDark: resolvedTheme.mode === 'dark',
      });
      const fullHtml = buildStandaloneHtmlDocument(
        targetDoc.title || '墨简文档',
        bodyHtml,
        resolvedTheme.mode === 'dark'
      );
      triggerFileDownload(filename, fullHtml, 'text/html;charset=utf-8');
      setMobileExportSheetOpen(false);
      showToast(`已导出 ${filename}`);
    },
    [pluginRegistry, resolvedTheme.mode, showToast]
  );

  const handleExportMd = useCallback(async () => {
    if (activeDocRef.current) await exportDocAsMd(activeDocRef.current);
  }, [exportDocAsMd]);

  const handleExportHtml = useCallback(async () => {
    if (activeDocRef.current) await exportDocAsHtml(activeDocRef.current);
  }, [exportDocAsHtml]);

  const handlePrintPdf = useCallback(() => {
    setMobileExportSheetOpen(false);
    window.setTimeout(() => window.print(), 120);
  }, []);

  const handleExportDocByIdMd = useCallback(
    (id: string) => {
      const target = docs.find((d) => d.id === id);
      if (target) void exportDocAsMd(target);
    },
    [docs, exportDocAsMd]
  );

  const handleExportDocByIdHtml = useCallback(
    (id: string) => {
      const target = docs.find((d) => d.id === id);
      if (target) void exportDocAsHtml(target);
    },
    [docs, exportDocAsHtml]
  );

  const handlePrintDocByIdPdf = useCallback(
    (id: string) => {
      if (id !== activeDocId) {
        setActiveDocId(id);
        window.setTimeout(() => window.print(), 240);
      } else {
        handlePrintPdf();
      }
    },
    [activeDocId, handlePrintPdf]
  );

  // Auth & manual sync
  const handleSignIn = async () => {
    try {
      await signInWithPopup(auth, googleProvider);
      showToast('已登录 Google 账号，开始同步');
    } catch (err) {
      showToast(err instanceof Error ? `登录未完成：${err.message}` : '登录未完成');
    }
  };

  const handleSignOut = async () => {
    await signOut(auth);
    showToast('已切换回本地模式');
  };

  const handleForceSync = useCallback(async () => {
    const currentActive = activeDocRef.current;
    if (window.mojianDesktop?.saveMarkdownFile && currentActive?.filePath) {
      const res = await window.mojianDesktop.saveMarkdownFile(
        currentActive.title || 'document',
        currentActive.content,
        currentActive.filePath
      );
      const saved = typeof res === 'boolean' ? res : res?.saved;
      if (saved && !uid) {
        showToast('已保存至本地文件');
        return;
      }
    }
    if (!uid) {
      showToast('本地已自动保存；登录后可开启跨端云同步');
      return;
    }
    setSyncState('syncing');
    setSyncMessage('正在推送至云端...');
    try {
      await Promise.all([
        ...docsRef.current.map((d) => saveDocumentToCloud(uid, d)),
        savePreferencesToCloud(uid, prefsRef.current),
      ]);
      setSyncState('synced');
      setSyncMessage('全部文档与设置已同步');
      showToast('云端同步完成');
    } catch (err) {
      setSyncState('error');
      setSyncMessage(err instanceof Error ? err.message.slice(0, 64) : '同步失败，请检查网络连接');
    }
  }, [uid, showToast]);

  const toggleDarkMode = useCallback(() => {
    handleUpdatePrefs((prev) => {
      const nextMode = prev.colorMode === 'dark' ? 'light' : 'dark';
      return {
        ...prev,
        colorMode: nextMode,
        themeId: getPairedThemeForMode(prev.themeId, nextMode),
      };
    });
  }, [handleUpdatePrefs]);

  // Global Custom Keyboard Shortcuts (Desktop)
  useEffect(() => {
    if (isMobile) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (settingsOpen || diagramSession.open) return;
      const action = matchShortcutAction(e, prefs.shortcuts);
      if (!action) return;

      e.preventDefault();
      switch (action) {
        case 'saveSync':
          void handleForceSync();
          break;
        case 'newDoc':
          handleCreateDoc();
          break;
        case 'bold':
          liveEditorRef.current?.runCommand('bold');
          break;
        case 'italic':
          liveEditorRef.current?.runCommand('italic');
          break;
        case 'inlineCode':
          liveEditorRef.current?.runCommand('inlineCode');
          break;
        case 'codeBlock':
          liveEditorRef.current?.runCommand('codeBlock');
          break;
        case 'insertLink':
          liveEditorRef.current?.runCommand('link');
          break;
        case 'insertDiagram':
          setDiagramSession({ open: true });
          break;
        case 'togglePreview':
          setRawDrawerOpen((v) => !v);
          break;
        case 'toggleDarkMode':
          toggleDarkMode();
          break;
        case 'toggleFocusMode':
          setFocusMode((v) => !v);
          break;
        case 'findReplace':
          setShowFindReplace((v) => !v);
          break;
        case 'exportMarkdown':
          void handleExportMd();
          break;
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    isMobile,
    prefs.shortcuts,
    settingsOpen,
    diagramSession.open,
    handleForceSync,
    handleCreateDoc,
    toggleDarkMode,
    handleExportMd,
  ]);

  const handleJumpToHeading = (heading: HeadingItem) => {
    liveEditorRef.current?.jumpToHeading(heading);
  };

  const handleDropFile = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    const file = e.dataTransfer.files?.[0];
    if (!file || !/\.(md|markdown|txt)$/i.test(file.name)) return;
    const reader = new FileReader();
    reader.onload = () => {
      const text = typeof reader.result === 'string' ? reader.result : '';
      const now = Date.now();
      const title = file.name.replace(/\.(md|markdown|txt)$/i, '');
      const imported: MarkdownDoc = {
        id: `doc-${now.toString(36)}`,
        title,
        folder: '导入文档',
        pinned: false,
        tags: [],
        createdAt: now,
        updatedAt: now,
        content: text,
      };
      setDocs((prev) => [imported, ...prev]);
      setActiveDocId(imported.id);
      scheduleDocCloudSave(imported);
      showToast(`已导入「${title}」`);
    };
    reader.readAsText(file, 'utf-8');
  };

  const openSettingsAt = (tab: SettingsTab) => {
    setSettingsTab(tab);
    setSettingsOpen(true);
  };

  const runToolbarCommand = (
    cmd: MarkdownEditCommand,
    payload?: { rows?: number; cols?: number; lang?: string }
  ) => {
    liveEditorRef.current?.runCommand(cmd, payload);
  };

  // Native Android Mobile Bottom Nav Tabs (4 clean tabs — NO separate 插件 tab!)
  const mobileNavTabs: Array<{
    id: 'docs' | 'editor' | 'diagram' | 'settings';
    label: string;
    icon: React.ReactNode;
    active: boolean;
    onClick: () => void;
  }> = [
    {
      id: 'docs',
      label: '文档',
      icon: <FolderOpen className="w-5 h-5" />,
      active: !diagramSession.open && mobileView === 'docs',
      onClick: () => {
        setDiagramSession({ open: false });
        setMobileView('docs');
      },
    },
    {
      id: 'editor',
      label: '写作',
      icon: <Edit3 className="w-5 h-5" />,
      active: !diagramSession.open && mobileView === 'editor',
      onClick: () => {
        setDiagramSession({ open: false });
        setMobileView('editor');
      },
    },
    {
      id: 'diagram',
      label: '图表',
      icon: <GitBranch className="w-5 h-5" />,
      active: diagramSession.open,
      onClick: () => setDiagramSession({ open: true }),
    },
    {
      id: 'settings',
      label: '设置',
      icon: <Settings className="w-5 h-5" />,
      active: !diagramSession.open && mobileView === 'settings',
      onClick: () => {
        setDiagramSession({ open: false });
        setMobileView('settings');
      },
    },
  ];

  return (
    <MotionConfig reducedMotion="user">
      <div
        onDragOver={(e) => e.preventDefault()}
        onDrop={handleDropFile}
        onContextMenu={(e) => {
          if (isMobile) return;
          const tag = (e.target as HTMLElement | null)?.tagName;
          if (tag === 'INPUT' || tag === 'TEXTAREA') return;
          e.preventDefault();
        }}
        className="h-screen w-screen flex flex-col overflow-hidden"
        style={{ backgroundColor: 'var(--md-bg)', color: 'var(--md-text)' }}
      >
        <input
          ref={fileInputRef}
          type="file"
          accept=".md,.markdown,.txt,text/markdown,text/plain"
          onChange={handleImportMarkdownFile}
          className="hidden"
          aria-hidden="true"
        />

        {/* ==================== MOBILE NATIVE SHELL (< 768px) ==================== */}
        {isMobile ? (
          <>
            {/* Streamlined Native Android Top App Bar (48px) */}
            <header
              className="h-12 px-3 flex items-center justify-between gap-2 shrink-0 no-print"
              style={{
                backgroundColor: 'var(--md-surface)',
                borderBottom: '1px solid var(--md-border)',
              }}
            >
              {mobileView === 'editor' ? (
                <>
                  <div className="flex items-center gap-1.5 min-w-0 flex-1">
                    <motion.button
                      type="button"
                      whileTap={{ scale: 0.9 }}
                      onClick={() => setMobileView('docs')}
                      aria-label="返回文档列表"
                      className="min-w-[40px] min-h-[40px] flex items-center justify-center rounded-xl shrink-0 cursor-pointer"
                      style={{ color: 'var(--md-muted)' }}
                    >
                      <ArrowLeft className="w-5 h-5" />
                    </motion.button>
                    <input
                      type="text"
                      value={activeDoc.title}
                      onChange={(e) => updateActiveDoc({ title: e.target.value })}
                      aria-label="当前文档标题"
                      placeholder="文档标题..."
                      className="min-w-0 flex-1 bg-transparent text-sm font-semibold outline-none truncate"
                      style={{ color: 'var(--md-text)' }}
                    />
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    {updater.updateInfo?.has_update && updater.updateInfo.latest_version && (
                      <motion.button
                        type="button"
                        whileTap={{ scale: 0.92 }}
                        onClick={() => setMobileView('settings')}
                        aria-label={`发现新版本 v${updater.updateInfo.latest_version}`}
                        className="px-2 py-1 rounded-lg text-[11px] font-medium flex items-center gap-1 cursor-pointer"
                        style={{
                          backgroundColor: 'var(--md-bg)',
                          border: '1px solid var(--md-accent)',
                          color: 'var(--md-accent)',
                        }}
                      >
                        <ArrowUpCircle className="w-3.5 h-3.5" />
                        <span>更新</span>
                      </motion.button>
                    )}
                    <motion.button
                      type="button"
                      whileTap={{ scale: 0.9 }}
                      onClick={toggleDarkMode}
                      aria-label={resolvedTheme.mode === 'dark' ? '切换为浅色模式' : '切换为深色模式'}
                      className="min-w-[40px] min-h-[40px] flex items-center justify-center rounded-xl cursor-pointer"
                      style={{ color: 'var(--md-text)' }}
                    >
                      {resolvedTheme.mode === 'dark' ? (
                        <Sun className="w-4 h-4" />
                      ) : (
                        <Moon className="w-4 h-4" />
                      )}
                    </motion.button>
                    <motion.button
                      type="button"
                      whileTap={{ scale: 0.9 }}
                      onClick={() => setMobileExportSheetOpen(true)}
                      aria-label="导出文档"
                      className="min-w-[40px] min-h-[40px] flex items-center justify-center rounded-xl cursor-pointer"
                      style={{ color: 'var(--md-accent)' }}
                    >
                      <Share2 className="w-4 h-4" />
                    </motion.button>
                  </div>
                </>
              ) : mobileView === 'docs' ? (
                <>
                  <span className="text-base font-bold tracking-tight pl-1">墨简文档</span>
                  <motion.button
                    type="button"
                    whileTap={{ scale: 0.9 }}
                    onClick={toggleDarkMode}
                    aria-label={resolvedTheme.mode === 'dark' ? '切换为浅色模式' : '切换为深色模式'}
                    className="min-w-[40px] min-h-[40px] flex items-center justify-center rounded-xl cursor-pointer"
                    style={{ color: 'var(--md-text)' }}
                  >
                    {resolvedTheme.mode === 'dark' ? (
                      <Sun className="w-4 h-4" />
                    ) : (
                      <Moon className="w-4 h-4" />
                    )}
                  </motion.button>
                </>
              ) : (
                <>
                  <span className="text-base font-bold tracking-tight pl-1">设置</span>
                  <span className="text-xs" style={{ color: 'var(--md-muted)' }}>
                    {user ? '云同步已开启' : '本地优先'}
                  </span>
                </>
              )}
            </header>

            {/* Smooth Animated Mobile View Switcher */}
            <div className="flex-1 min-h-0 flex flex-col overflow-hidden relative">
              <AnimatePresence mode="wait" initial={false}>
                {mobileView === 'docs' && (
                  <motion.div
                    key="mobile-docs"
                    initial={{ opacity: 0, x: -18 }}
                    animate={{ opacity: 1, x: 0 }}
                    exit={{ opacity: 0, x: -18 }}
                    transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
                    className="flex-1 min-h-0 flex flex-col"
                  >
                    <MobileDocsView
                      docs={docs}
                      activeDocId={activeDoc.id}
                      onSelectDoc={(id) => {
                        setActiveDocId(id);
                        setMobileView('editor');
                      }}
                      onCreateDoc={handleCreateDoc}
                      onDeleteDoc={handleDeleteDoc}
                      onTogglePin={handleTogglePin}
                      onImportFile={() => fileInputRef.current?.click()}
                    />
                  </motion.div>
                )}

                {mobileView === 'editor' && (
                  <motion.main
                    key="mobile-editor"
                    initial={{ opacity: 0, x: 18 }}
                    animate={{ opacity: 1, x: 0 }}
                    exit={{ opacity: 0, x: 18 }}
                    transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
                    className="flex-1 min-h-0 flex flex-col overflow-hidden"
                  >
                    <FormatToolbar
                      activeFormat={activeFormat}
                      onCommand={runToolbarCommand}
                      onOpenDiagramBuilder={() => setDiagramSession({ open: true })}
                      onOpenSlashMenu={() => liveEditorRef.current?.openSlashMenu()}
                      onToggleFindReplace={() => setShowFindReplace((v) => !v)}
                      rawDrawerOpen={rawDrawerOpen}
                      onToggleRawDrawer={() => setRawDrawerOpen((v) => !v)}
                      pluginActions={pluginToolbarActions}
                      pluginContext={pluginContext}
                    />
                    {showFindReplace && (
                      <FindReplaceBar
                        content={activeDoc.content}
                        initialQuery={findInitialQuery}
                        onReplaceAll={(nextContent) => updateActiveDoc({ content: nextContent })}
                        onClose={() => setShowFindReplace(false)}
                      />
                    )}
                    <LiveMarkdownEditor
                      ref={liveEditorRef}
                      docId={activeDoc.id}
                      markdown={activeDoc.content}
                      onChangeMarkdown={(nextMd) => updateActiveDoc({ content: nextMd })}
                      onOpenDiagramBuilder={() => setDiagramSession({ open: true })}
                      onFindText={handleFindTextFromEditor}
                      onNotify={showToast}
                      onActiveFormatChange={setActiveFormat}
                      pluginSlashCommands={pluginSlashCommands}
                      pluginContext={pluginContext}
                    />
                  </motion.main>
                )}

                {mobileView === 'settings' && (
                  <motion.div
                    key="mobile-settings"
                    initial={{ opacity: 0, y: 14 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: 14 }}
                    transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
                    className="flex-1 min-h-0 flex flex-col"
                  >
                    <MobileSettingsView
                      prefs={prefs}
                      user={user}
                      syncState={syncState}
                      syncMessage={syncMessage}
                      allPlugins={allPlugins}
                      enabledPluginIds={enabledPluginIds}
                      customManifests={customManifests}
                      pluginThemes={pluginThemes}
                      updater={updater}
                      onTogglePlugin={handleTogglePlugin}
                      onInstallCustomPlugin={handleInstallCustomPlugin}
                      onRemoveCustomPlugin={handleRemoveCustomPlugin}
                      onUpdatePrefs={handleUpdatePrefs}
                      onToggleDarkMode={toggleDarkMode}
                      onSignIn={handleSignIn}
                      onSignOut={handleSignOut}
                      onForceSync={handleForceSync}
                      onExportMd={() => void handleExportMd()}
                      onExportHtml={() => void handleExportHtml()}
                      onPrintPdf={handlePrintPdf}
                    />
                  </motion.div>
                )}
              </AnimatePresence>
            </div>

            {/* Native Mobile Slide-Up Export Action Sheet */}
            <AnimatePresence>
              {mobileExportSheetOpen && (
                <motion.div
                  role="dialog"
                  aria-modal="true"
                  aria-label="导出当前文档"
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  exit={{ opacity: 0 }}
                  transition={{ duration: 0.16 }}
                  onClick={() => setMobileExportSheetOpen(false)}
                  className="fixed inset-0 z-50 flex items-end bg-black/45 backdrop-blur-xs"
                >
                  <motion.div
                    initial={{ y: '100%' }}
                    animate={{ y: 0 }}
                    exit={{ y: '100%' }}
                    transition={{ type: 'spring', stiffness: 420, damping: 36 }}
                    onClick={(e) => e.stopPropagation()}
                    className="w-full rounded-t-3xl p-4 pb-7 space-y-2 shadow-2xl"
                    style={{
                      backgroundColor: 'var(--md-bg)',
                      borderTop: '1px solid var(--md-border)',
                    }}
                  >
                    <div
                      className="w-10 h-1 rounded-full mx-auto mb-3"
                      style={{ backgroundColor: 'var(--md-border)' }}
                      aria-hidden="true"
                    />
                    <div className="text-sm font-semibold px-2 pb-1">导出当前文档</div>
                    <motion.button
                      type="button"
                      whileTap={{ scale: 0.98 }}
                      onClick={() => void handleExportMd()}
                      className="w-full min-h-[48px] px-3.5 rounded-2xl flex items-center gap-3 text-sm font-medium cursor-pointer"
                      style={{ backgroundColor: 'var(--md-surface)' }}
                    >
                      <FileText className="w-4 h-4" style={{ color: 'var(--md-accent)' }} />
                      导出 Markdown (.md)
                    </motion.button>
                    <motion.button
                      type="button"
                      whileTap={{ scale: 0.98 }}
                      onClick={() => void handleExportHtml()}
                      className="w-full min-h-[48px] px-3.5 rounded-2xl flex items-center gap-3 text-sm font-medium cursor-pointer"
                      style={{ backgroundColor: 'var(--md-surface)' }}
                    >
                      <Download className="w-4 h-4" style={{ color: 'var(--md-accent)' }} />
                      导出离线网页 (.html)
                    </motion.button>
                    <motion.button
                      type="button"
                      whileTap={{ scale: 0.98 }}
                      onClick={handlePrintPdf}
                      className="w-full min-h-[48px] px-3.5 rounded-2xl flex items-center gap-3 text-sm font-medium cursor-pointer"
                      style={{ backgroundColor: 'var(--md-surface)' }}
                    >
                      <Printer className="w-4 h-4" style={{ color: 'var(--md-accent)' }} />
                      打印 / 另存为 PDF
                    </motion.button>
                  </motion.div>
                </motion.div>
              )}
            </AnimatePresence>

            {/* Native 4-Tab Mobile Bottom Bar (with iOS/Android safe-area-inset-bottom) */}
            <nav
              aria-label="移动端底部导航"
              className="fixed bottom-0 left-0 right-0 z-40 min-h-14 px-2 grid grid-cols-4 items-center no-print"
              style={{
                backgroundColor: 'var(--md-surface)',
                borderTop: '1px solid var(--md-border)',
                paddingBottom: 'env(safe-area-inset-bottom, 0px)',
              }}
            >
              {mobileNavTabs.map((tab) => (
                <motion.button
                  key={tab.id}
                  type="button"
                  whileTap={{ scale: 0.9 }}
                  onClick={tab.onClick}
                  aria-current={tab.active ? 'page' : undefined}
                  className="relative h-full min-h-[44px] flex flex-col items-center justify-center gap-0.5 cursor-pointer"
                  style={{ color: tab.active ? 'var(--md-accent)' : 'var(--md-muted)' }}
                >
                  {tab.active && (
                    <motion.span
                      layoutId="mobile-nav-pill"
                      transition={{ type: 'spring', stiffness: 480, damping: 34 }}
                      className="absolute inset-x-3 top-1.5 bottom-1.5 rounded-2xl -z-10"
                      style={{ backgroundColor: 'var(--md-bg)' }}
                      aria-hidden="true"
                    />
                  )}
                  {tab.icon}
                  <span className="text-[11px] font-medium">{tab.label}</span>
                </motion.button>
              ))}
            </nav>
          </>
        ) : (
          /* ==================== DESKTOP WINDOWS SHELL (>= 768px) ==================== */
          <>
            <header
              className="h-[52px] px-4 flex items-center justify-between gap-8 shrink-0 no-print"
              style={{
                backgroundColor: 'var(--md-surface)',
                borderBottom: '1px solid var(--md-border)',
              }}
            >
              <div className="flex items-center gap-2.5 min-w-0 flex-1">
                {!focusMode && (
                  <button
                    type="button"
                    onClick={() => setSidebarOpen((v) => !v)}
                    aria-label="切换文档侧边栏"
                    title="切换文档侧边栏"
                    className="min-w-[36px] min-h-[36px] flex items-center justify-center rounded-lg cursor-pointer hover:opacity-75 shrink-0"
                    style={{ color: 'var(--md-muted)' }}
                  >
                    <PanelLeft className="w-4 h-4" />
                  </button>
                )}

                <span className="text-base font-bold tracking-tight whitespace-nowrap shrink-0">
                  墨简
                </span>

                <span
                  className="h-4 w-px shrink-0"
                  style={{ backgroundColor: 'var(--md-border)' }}
                  aria-hidden="true"
                />

                <input
                  type="text"
                  value={activeDoc.title}
                  onChange={(e) => updateActiveDoc({ title: e.target.value })}
                  aria-label="当前文档标题"
                  placeholder="输入文档标题..."
                  className="min-w-0 flex-1 max-w-md bg-transparent text-sm font-medium outline-none truncate rounded px-1.5 py-1 focus:ring-1"
                  style={{ color: 'var(--md-text)' }}
                />
              </div>

              <div className="flex items-center gap-1.5 shrink-0">
                {updater.updateInfo?.has_update && updater.updateInfo.latest_version && (
                  <button
                    type="button"
                    onClick={() => openSettingsAt('update')}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg whitespace-nowrap shrink-0 cursor-pointer"
                    style={{
                      backgroundColor: 'var(--md-bg)',
                      border: '1px solid var(--md-accent)',
                      color: 'var(--md-accent)',
                    }}
                  >
                    <ArrowUpCircle className="w-3.5 h-3.5" />
                    {updater.updating && updater.progress
                      ? `升级中 ${updater.progress.percent}%`
                      : `升级到 v${updater.updateInfo.latest_version}`}
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => openSettingsAt('plugins')}
                  aria-label="插件管理"
                  title="插件管理"
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg whitespace-nowrap shrink-0 cursor-pointer hover:opacity-80"
                  style={{ color: 'var(--md-text)' }}
                >
                  <Puzzle className="w-3.5 h-3.5" style={{ color: 'var(--md-accent)' }} />
                  插件
                </button>

                <button
                  type="button"
                  onClick={toggleDarkMode}
                  aria-label={resolvedTheme.mode === 'dark' ? '切换为浅色模式' : '切换为深色模式'}
                  title="切换深色 / 浅色模式"
                  className="min-w-[36px] min-h-[36px] flex items-center justify-center rounded-lg cursor-pointer hover:opacity-75"
                  style={{ color: 'var(--md-text)' }}
                >
                  {resolvedTheme.mode === 'dark' ? (
                    <Sun className="w-4 h-4" />
                  ) : (
                    <Moon className="w-4 h-4" />
                  )}
                </button>

                <button
                  type="button"
                  onClick={() => setFocusMode((v) => !v)}
                  aria-label={focusMode ? '退出专注模式' : '进入专注模式'}
                  title="专注写作模式"
                  className="min-w-[36px] min-h-[36px] flex items-center justify-center rounded-lg cursor-pointer hover:opacity-75"
                  style={{ color: focusMode ? 'var(--md-accent)' : 'var(--md-muted)' }}
                >
                  {focusMode ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}
                </button>

                <button
                  type="button"
                  onClick={() => openSettingsAt('sync')}
                  aria-label="云端同步设置"
                  title={user ? `已登录：${user.email || '云端同步中'}` : '开启云端同步'}
                  className="min-w-[36px] min-h-[36px] flex items-center justify-center rounded-lg cursor-pointer hover:opacity-75"
                  style={{ color: user ? 'var(--md-accent)' : 'var(--md-muted)' }}
                >
                  {user ? <Cloud className="w-4 h-4" /> : <CloudOff className="w-4 h-4" />}
                </button>

                <button
                  type="button"
                  onClick={() => openSettingsAt('theme')}
                  aria-label="打开工作区设置与检查更新"
                  title="设置与检查更新"
                  className="relative min-w-[36px] min-h-[36px] flex items-center justify-center rounded-lg cursor-pointer hover:opacity-75"
                  style={{ color: 'var(--md-muted)' }}
                >
                  <Settings className="w-4 h-4" />
                </button>
              </div>
            </header>

            <div className="flex-1 min-h-0 flex overflow-hidden">
              {!focusMode && sidebarOpen && (
                <div className="w-[260px] shrink-0 h-full no-print">
                  <Sidebar
                    docs={docs}
                    activeDocId={activeDoc.id}
                    headings={headings}
                    onSelectDoc={setActiveDocId}
                    onCreateDoc={handleCreateDoc}
                    onDuplicateDoc={handleDuplicateDoc}
                    onDeleteDoc={handleDeleteDoc}
                    onTogglePin={handleTogglePin}
                    onRenameDoc={handleRenameDoc}
                    onMoveDocToFolder={handleMoveDocToFolder}
                    onExportDocMd={handleExportDocByIdMd}
                    onExportDocHtml={handleExportDocByIdHtml}
                    onPrintDocPdf={handlePrintDocByIdPdf}
                    onRevealInExplorer={
                      window.mojianDesktop?.showItemInFolder
                        ? (fp) => void handleRevealInExplorer(fp)
                        : undefined
                    }
                    onImportFile={() => void handleTriggerImport()}
                    onJumpToHeading={handleJumpToHeading}
                  />
                </div>
              )}

              <main className="flex-1 min-w-0 flex flex-col overflow-hidden">
                {!focusMode && (
                  <FormatToolbar
                    activeFormat={activeFormat}
                    onCommand={runToolbarCommand}
                    onOpenDiagramBuilder={() => setDiagramSession({ open: true })}
                    onOpenSlashMenu={() => liveEditorRef.current?.openSlashMenu()}
                    onToggleFindReplace={() => setShowFindReplace((v) => !v)}
                    rawDrawerOpen={rawDrawerOpen}
                    onToggleRawDrawer={() => setRawDrawerOpen((v) => !v)}
                    onExportMd={() => void handleExportMd()}
                    onExportHtml={() => void handleExportHtml()}
                    onPrintPdf={handlePrintPdf}
                    pluginActions={pluginToolbarActions}
                    pluginContext={pluginContext}
                  />
                )}

                {showFindReplace && (
                  <FindReplaceBar
                    content={activeDoc.content}
                    initialQuery={findInitialQuery}
                    onReplaceAll={(next) => updateActiveDoc({ content: next })}
                    onClose={() => {
                      setShowFindReplace(false);
                      setFindInitialQuery('');
                    }}
                  />
                )}

                <div className="flex-1 min-h-0 flex overflow-hidden">
                  <LiveMarkdownEditor
                    ref={liveEditorRef}
                    docId={activeDoc.id}
                    markdown={activeDoc.content}
                    onChangeMarkdown={(nextMd) => updateActiveDoc({ content: nextMd })}
                    onOpenDiagramBuilder={() => setDiagramSession({ open: true })}
                    onFindText={handleFindTextFromEditor}
                    onNotify={showToast}
                    onActiveFormatChange={setActiveFormat}
                    pluginSlashCommands={pluginSlashCommands}
                    pluginContext={pluginContext}
                  />

                  {rawDrawerOpen && (
                    <div
                      aria-label="原始 Markdown 源码抽屉"
                      className="flex flex-col w-[380px] shrink-0 h-full no-print"
                      style={{
                        backgroundColor: 'var(--md-surface)',
                        borderLeft: '1px solid var(--md-border)',
                      }}
                    >
                      <div
                        className="flex items-center justify-between px-3.5 py-2 text-xs shrink-0"
                        style={{ borderBottom: '1px solid var(--md-border)', color: 'var(--md-muted)' }}
                      >
                        <span>原始 Markdown 源码（双向实时同步）</span>
                        <button
                          type="button"
                          onClick={() => setRawDrawerOpen(false)}
                          aria-label="关闭源码抽屉"
                          className="p-1 rounded cursor-pointer hover:opacity-75"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </div>
                      <textarea
                        value={activeDoc.content}
                        onChange={(e) => updateActiveDoc({ content: e.target.value })}
                        spellCheck={false}
                        aria-label="原始 Markdown 文本"
                        className="flex-1 w-full p-4 text-xs font-mono leading-relaxed bg-transparent outline-none resize-none"
                        style={{ color: 'var(--md-text)' }}
                      />
                    </div>
                  )}
                </div>

                <footer
                  className="flex h-7 px-4 items-center justify-between text-[11px] tabular-nums shrink-0 no-print"
                  style={{
                    backgroundColor: 'var(--md-surface)',
                    borderTop: '1px solid var(--md-border)',
                    color: 'var(--md-muted)',
                  }}
                >
                  <div className="flex items-center gap-2 overflow-hidden">
                    <span>{stats.words} 字</span>
                    <span aria-hidden="true">·</span>
                    <span>{stats.characters} 字符</span>
                    <span aria-hidden="true">·</span>
                    <span>约 {stats.readingMinutes} 分钟阅读</span>

                    {pluginStatusWidgets.map((widget) => {
                      const label = widget.renderText(activeDoc.content);
                      return (
                        <React.Fragment key={widget.id}>
                          <span aria-hidden="true">·</span>
                          {widget.onClick ? (
                            <button
                              type="button"
                              onClick={() => widget.onClick?.(pluginContext)}
                              className="hover:underline cursor-pointer whitespace-nowrap"
                              style={{ color: 'var(--md-accent)' }}
                            >
                              {label}
                            </button>
                          ) : (
                            <span className="whitespace-nowrap">{label}</span>
                          )}
                        </React.Fragment>
                      );
                    })}
                  </div>

                  <div className="flex items-center gap-3 shrink-0">
                    {!isOnline && (
                      <span className="inline-flex items-center gap-1 text-amber-600 dark:text-amber-400">
                        <WifiOff className="w-3 h-3" />
                        离线模式
                      </span>
                    )}
                    <button
                      type="button"
                      onClick={() => openSettingsAt('sync')}
                      className="hover:underline cursor-pointer"
                      style={{ color: syncState === 'error' ? '#dc2626' : 'var(--md-muted)' }}
                    >
                      {syncMessage}
                    </button>
                  </div>
                </footer>
              </main>
            </div>
          </>
        )}

        {/* Direct Graphical Diagram Editor (Lazy-loaded for fast cold startup) */}
        {diagramSession.open && (
          <Suspense fallback={null}>
            <GraphicalDiagramEditor
              open={diagramSession.open}
              colorMode={resolvedTheme.mode}
              initialCode={diagramSession.initialCode}
              isEditingExisting={Boolean(diagramSession.onSaveCallback)}
              onClose={() => setDiagramSession({ open: false })}
              onSave={(nextMermaidCode) => {
                if (diagramSession.onSaveCallback) {
                  diagramSession.onSaveCallback(nextMermaidCode);
                  showToast('图表已更新');
                } else {
                  liveEditorRef.current?.insertMermaid(nextMermaidCode);
                  showToast('已插入图形图表');
                }
              }}
            />
          </Suspense>
        )}

        {/* Desktop Settings Modal (Lazy-loaded; hidden on mobile where MobileSettingsView handles settings) */}
        {!isMobile && settingsOpen && (
          <Suspense fallback={null}>
            <SettingsModal
              open={settingsOpen}
              initialTab={settingsTab}
              prefs={prefs}
              user={user}
              syncState={syncState}
              syncMessage={syncMessage}
              allPlugins={allPlugins}
              enabledPluginIds={enabledPluginIds}
              customManifests={customManifests}
              pluginThemes={pluginThemes}
              updater={updater}
              onTogglePlugin={handleTogglePlugin}
              onInstallCustomPlugin={handleInstallCustomPlugin}
              onRemoveCustomPlugin={handleRemoveCustomPlugin}
              onClose={() => setSettingsOpen(false)}
              onUpdatePrefs={handleUpdatePrefs}
              onSignIn={handleSignIn}
              onSignOut={handleSignOut}
              onForceSync={handleForceSync}
            />
          </Suspense>
        )}

        {/* Persistent Storage Quota Overflow Warning */}
        {storageWarning && (
          <div
            role="alert"
            className="fixed top-3 left-1/2 -translate-x-1/2 z-[60] max-w-xl w-[92vw] px-4 py-2.5 rounded-xl shadow-2xl flex items-center gap-3 text-xs bg-red-600 text-white"
          >
            <span className="flex-1 leading-relaxed">{storageWarning}</span>
            <button
              type="button"
              onClick={handleExportMd}
              className="px-2.5 py-1 rounded-md bg-white/20 hover:bg-white/30 font-medium whitespace-nowrap cursor-pointer"
            >
              导出备份
            </button>
            <button
              type="button"
              onClick={() => setStorageWarning('')}
              aria-label="关闭存储告警"
              className="p-1 rounded hover:bg-white/20 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {/* Smooth Animated Toast Feedback */}
        <AnimatePresence>
          {toastMsg && (
            <motion.div
              role="status"
              aria-live="polite"
              initial={{ opacity: 0, y: 12, scale: 0.95 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 8, scale: 0.95 }}
              transition={{ duration: 0.18 }}
              className="fixed bottom-18 md:bottom-10 left-1/2 -translate-x-1/2 md:left-auto md:translate-x-0 md:right-4 z-50 px-4 py-2 rounded-xl text-xs font-medium shadow-lg whitespace-nowrap"
              style={{
                backgroundColor: 'var(--md-text)',
                color: 'var(--md-bg)',
              }}
            >
              {toastMsg}
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </MotionConfig>
  );
}
