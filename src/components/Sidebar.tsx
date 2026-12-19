import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  Copy,
  Download,
  FilePlus2,
  FileText,
  FolderInput,
  FolderOpen,
  FolderPlus,
  ListTree,
  Pencil,
  Pin,
  Printer,
  Search,
  Trash2,
  Upload,
} from 'lucide-react';
import type { DocStats, HeadingItem, MarkdownDoc } from '../types/editor';
import { computeDocStats } from '../utils/docOutline';
import { formatRelativeTime } from '../utils/formatUtils';
import { ContextMenu, type ContextMenuEntry } from './ContextMenu';

interface SidebarProps {
  docs: MarkdownDoc[];
  activeDocId: string;
  headings: HeadingItem[];
  onSelectDoc: (id: string) => void;
  onCreateDoc: (folder?: string) => void;
  onDuplicateDoc: (id: string) => void;
  onDeleteDoc: (id: string) => void;
  onTogglePin: (id: string) => void;
  onRenameDoc?: (id: string, nextTitle: string) => void;
  onMoveDocToFolder?: (id: string, nextFolder: string) => void;
  onExportDocMd?: (id: string) => void;
  onExportDocHtml?: (id: string) => void;
  onPrintDocPdf?: (id: string) => void;
  onRevealInExplorer?: (filePath: string) => void;
  onImportFile: () => void;
  onJumpToHeading: (heading: HeadingItem) => void;
}

export const Sidebar: React.FC<SidebarProps> = React.memo(({
  docs,
  activeDocId,
  headings,
  onSelectDoc,
  onCreateDoc,
  onDuplicateDoc,
  onDeleteDoc,
  onTogglePin,
  onRenameDoc,
  onMoveDocToFolder,
  onExportDocMd,
  onExportDocHtml,
  onPrintDocPdf,
  onRevealInExplorer,
  onImportFile,
  onJumpToHeading,
}) => {
  const [tab, setTab] = useState<'docs' | 'outline'>('docs');
  const [queryText, setQueryText] = useState('');
  const [selectedFolder, setSelectedFolder] = useState<string>('全部');
  const [renamingDocId, setRenamingDocId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState('');
  const [deleteConfirmDoc, setDeleteConfirmDoc] = useState<MarkdownDoc | null>(null);
  const [newFolderDoc, setNewFolderDoc] = useState<MarkdownDoc | null>(null);
  const [newFolderName, setNewFolderName] = useState('');
  const [ctxMenu, setCtxMenu] = useState<{
    open: boolean;
    x: number;
    y: number;
    items: ContextMenuEntry[];
  }>({ open: false, x: 0, y: 0, items: [] });

  const statsCacheRef = useRef<Map<string, { content: string; stats: DocStats }>>(new Map());
  const docListRef = useRef<HTMLDivElement | null>(null);

  const docStatsMap = useMemo(() => {
    const prevCache = statsCacheRef.current;
    const nextCache = new Map<string, { content: string; stats: DocStats }>();
    const map = new Map<string, DocStats>();
    for (const doc of docs) {
      const cached = prevCache.get(doc.id);
      if (cached && cached.content === doc.content) {
        nextCache.set(doc.id, cached);
        map.set(doc.id, cached.stats);
      } else {
        const computed = computeDocStats(doc.content);
        nextCache.set(doc.id, { content: doc.content, stats: computed });
        map.set(doc.id, computed);
      }
    }
    statsCacheRef.current = nextCache;
    return map;
  }, [docs]);

  const folders = useMemo(() => {
    const set = new Set<string>(['全部']);
    docs.forEach((d) => set.add(d.folder || '默认目录'));
    return Array.from(set);
  }, [docs]);

  const targetFolders = useMemo(() => {
    const set = new Set<string>(['默认目录']);
    docs.forEach((d) => set.add(d.folder || '默认目录'));
    return Array.from(set);
  }, [docs]);

  const startRename = (doc: MarkdownDoc) => {
    setRenamingDocId(doc.id);
    setRenameDraft(doc.title || '未命名文档');
  };

  const commitRename = () => {
    if (!renamingDocId) return;
    const trimmed = renameDraft.trim();
    if (trimmed) {
      onRenameDoc?.(renamingDocId, trimmed);
    }
    setRenamingDocId(null);
  };

  const openDocContextMenu = (e: React.MouseEvent, doc: MarkdownDoc) => {
    e.preventDefault();
    e.stopPropagation();

    const currentFolder = doc.folder || '默认目录';
    const folderSubItems: ContextMenuEntry[] = targetFolders.map((folderName) => ({
      type: 'action',
      id: `move-${folderName}`,
      label: folderName,
      icon: folderName === currentFolder ? <Check className="w-3.5 h-3.5" /> : undefined,
      onClick: () => onMoveDocToFolder?.(doc.id, folderName),
    }));
    folderSubItems.push(
      { type: 'separator', id: 'sep-new-folder' },
      {
        type: 'action',
        id: 'move-new-folder',
        label: '新建目录...',
        icon: <FolderPlus className="w-3.5 h-3.5" />,
        onClick: () => {
          setNewFolderDoc(doc);
          setNewFolderName('');
        },
      }
    );

    const exportSubItems: ContextMenuEntry[] = [
      {
        type: 'action',
        id: 'doc-export-md',
        label: '导出 Markdown (.md)',
        icon: <FileText className="w-3.5 h-3.5" />,
        onClick: () => onExportDocMd?.(doc.id),
      },
      {
        type: 'action',
        id: 'doc-export-html',
        label: '导出独立网页 (.html)',
        icon: <Download className="w-3.5 h-3.5" />,
        onClick: () => onExportDocHtml?.(doc.id),
      },
      {
        type: 'action',
        id: 'doc-export-pdf',
        label: '打印 / 另存为 PDF',
        icon: <Printer className="w-3.5 h-3.5" />,
        onClick: () => onPrintDocPdf?.(doc.id),
      },
    ];

    const menuItems: ContextMenuEntry[] = [
      { type: 'header', id: 'hdr-doc', label: `文档操作 · ${doc.title || '未命名文档'}` },
      {
        type: 'action',
        id: 'doc-rename',
        label: '重命名文档',
        shortcut: 'F2',
        icon: <Pencil className="w-3.5 h-3.5" />,
        onClick: () => startRename(doc),
      },
      {
        type: 'action',
        id: 'doc-pin',
        label: doc.pinned ? '取消置顶' : '置顶文档',
        icon: <Pin className="w-3.5 h-3.5" />,
        onClick: () => onTogglePin(doc.id),
      },
      {
        type: 'action',
        id: 'doc-move',
        label: '移动至目录',
        icon: <FolderInput className="w-3.5 h-3.5" />,
        children: folderSubItems,
      },
      {
        type: 'action',
        id: 'doc-duplicate',
        label: '创建副本',
        icon: <Copy className="w-3.5 h-3.5" />,
        onClick: () => onDuplicateDoc(doc.id),
      },
      { type: 'separator', id: 'sep-doc-1' },
      {
        type: 'action',
        id: 'doc-export',
        label: '导出此文档',
        icon: <Download className="w-3.5 h-3.5" />,
        children: exportSubItems,
      },
    ];

    if (doc.filePath && onRevealInExplorer) {
      menuItems.push({
        type: 'action',
        id: 'doc-reveal',
        label: '在资源管理器中显示',
        badge: '本地',
        icon: <FolderOpen className="w-3.5 h-3.5" />,
        onClick: () => onRevealInExplorer(doc.filePath!),
      });
    }

    menuItems.push(
      { type: 'separator', id: 'sep-doc-2' },
      {
        type: 'action',
        id: 'doc-delete',
        label: '删除文档',
        danger: true,
        disabled: docs.length <= 1,
        icon: <Trash2 className="w-3.5 h-3.5" />,
        onClick: () => setDeleteConfirmDoc(doc),
      }
    );

    setCtxMenu({ open: true, x: e.clientX, y: e.clientY, items: menuItems });
  };

  const openSidebarEmptyContextMenu = (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setCtxMenu({
      open: true,
      x: e.clientX,
      y: e.clientY,
      items: [
        { type: 'header', id: 'hdr-sidebar', label: '文档工作区' },
        {
          type: 'action',
          id: 'sb-new-doc',
          label: '新建文档',
          shortcut: 'Ctrl+N',
          icon: <FilePlus2 className="w-3.5 h-3.5" />,
          onClick: () => onCreateDoc(selectedFolder === '全部' ? '默认目录' : selectedFolder),
        },
        {
          type: 'action',
          id: 'sb-import',
          label: '导入本地 Markdown 文件...',
          icon: <Upload className="w-3.5 h-3.5" />,
          onClick: onImportFile,
        },
      ],
    });
  };

  const effectiveFolder = folders.includes(selectedFolder) ? selectedFolder : '全部';

  const filteredDocs = useMemo(() => {
    const q = queryText.trim().toLowerCase();
    return docs.filter((doc) => {
      if (effectiveFolder !== '全部' && (doc.folder || '默认目录') !== effectiveFolder) {
        return false;
      }
      if (!q) return true;
      return (
        doc.title.toLowerCase().includes(q) ||
        doc.content.toLowerCase().includes(q) ||
        doc.folder.toLowerCase().includes(q)
      );
    });
  }, [docs, queryText, effectiveFolder]);

  useEffect(() => {
    if (!activeDocId || tab !== 'docs') return;
    const activeDoc = docs.find((d) => d.id === activeDocId);
    if (
      activeDoc &&
      selectedFolder !== '全部' &&
      (activeDoc.folder || '默认目录') !== selectedFolder
    ) {
      setSelectedFolder('全部');
    }
    const raf = window.requestAnimationFrame(() => {
      const container = docListRef.current;
      if (!container) return;
      const itemEl = Array.from(container.querySelectorAll<HTMLElement>('[data-doc-id]')).find(
        (el) => el.getAttribute('data-doc-id') === activeDocId
      );
      itemEl?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    });
    return () => window.cancelAnimationFrame(raf);
  }, [activeDocId, docs, tab, selectedFolder]);

  useEffect(() => {
    if (!deleteConfirmDoc) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        setDeleteConfirmDoc(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [deleteConfirmDoc]);

  return (
    <aside
      aria-label="文档与大纲侧边栏"
      className="flex flex-col h-full w-full select-none"
      style={{
        backgroundColor: 'var(--md-surface)',
        borderRight: '1px solid var(--md-border)',
        color: 'var(--md-text)',
      }}
    >
      {/* Top tab switch & actions */}
      <div
        className="flex items-center justify-between gap-2 px-3 py-2.5 shrink-0"
        style={{ borderBottom: '1px solid var(--md-border)' }}
      >
        <div
          className="inline-flex items-center p-0.5 rounded-lg"
          style={{ backgroundColor: 'var(--md-surface-alt)' }}
          role="tablist"
          aria-label="侧栏视图"
        >
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'docs'}
            onClick={() => setTab('docs')}
            className="flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            style={{
              backgroundColor: tab === 'docs' ? 'var(--md-bg)' : 'transparent',
              color: tab === 'docs' ? 'var(--md-text)' : 'var(--md-muted)',
            }}
          >
            <FolderOpen className="w-3.5 h-3.5" />
            文档
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'outline'}
            onClick={() => setTab('outline')}
            className="flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            style={{
              backgroundColor: tab === 'outline' ? 'var(--md-bg)' : 'transparent',
              color: tab === 'outline' ? 'var(--md-text)' : 'var(--md-muted)',
            }}
          >
            <ListTree className="w-3.5 h-3.5" />
            大纲
          </button>
        </div>

        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={onImportFile}
            aria-label="导入 Markdown 文件"
            title="导入本地 .md 文件"
            className="p-2 rounded-lg transition-colors cursor-pointer hover:opacity-80"
            style={{ color: 'var(--md-muted)' }}
          >
            <Upload className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={() => onCreateDoc(selectedFolder === '全部' ? '默认目录' : selectedFolder)}
            aria-label="新建文档"
            title="新建文档"
            className="p-2 rounded-lg transition-colors cursor-pointer hover:opacity-80"
            style={{ color: 'var(--md-accent)' }}
          >
            <FilePlus2 className="w-4 h-4" />
          </button>
        </div>
      </div>

      {tab === 'docs' ? (
        <>
          {/* Search & Folder filter */}
          <div className="px-3 pt-3 pb-2 space-y-2.5 shrink-0">
            <div className="relative">
              <Search
                className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none"
                style={{ color: 'var(--md-muted)' }}
              />
              <input
                type="search"
                value={queryText}
                onChange={(e) => setQueryText(e.target.value)}
                placeholder="搜索文档标题或正文..."
                aria-label="搜索文档"
                className="w-full pl-8 pr-3 py-1.5 text-xs rounded-lg outline-none transition-colors"
                style={{
                  backgroundColor: 'var(--md-bg)',
                  border: '1px solid var(--md-border)',
                  color: 'var(--md-text)',
                }}
              />
            </div>

            {folders.length > 1 && (
              <div className="flex items-center gap-1 overflow-x-auto pb-0.5" role="group" aria-label="按目录筛选">
                {folders.map((folder) => {
                  const active = selectedFolder === folder;
                  return (
                    <button
                      key={folder}
                      type="button"
                      onClick={() => setSelectedFolder(folder)}
                      className="px-2 py-1 text-[11px] font-medium rounded-md whitespace-nowrap shrink-0 transition-colors cursor-pointer"
                      style={{
                        backgroundColor: active ? 'var(--md-bg)' : 'transparent',
                        color: active ? 'var(--md-text)' : 'var(--md-muted)',
                        border: active ? '1px solid var(--md-border)' : '1px solid transparent',
                      }}
                    >
                      {folder}
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {/* Document list */}
          <div
            ref={docListRef}
            data-testid="sidebar-doc-list"
            onContextMenu={openSidebarEmptyContextMenu}
            className="flex-1 overflow-y-auto px-2 pb-4 space-y-0.5"
          >
            {filteredDocs.length === 0 ? (
              <div className="px-3 py-8 text-center space-y-3">
                <p className="text-xs" style={{ color: 'var(--md-muted)' }}>
                  {queryText ? '没有找到匹配的文档' : '当前目录暂无文档'}
                </p>
                <button
                  type="button"
                  onClick={() => {
                    setQueryText('');
                    onCreateDoc(selectedFolder === '全部' ? '默认目录' : selectedFolder);
                  }}
                  className="px-3 py-1.5 text-xs font-medium rounded-lg cursor-pointer"
                  style={{
                    backgroundColor: 'var(--md-accent)',
                    color: '#FFFFFF',
                  }}
                >
                  新建一篇文档
                </button>
              </div>
            ) : (
              filteredDocs.map((doc) => {
                const isActive = doc.id === activeDocId;
                const isRenaming = renamingDocId === doc.id;
                const stats = docStatsMap.get(doc.id) ?? computeDocStats(doc.content);
                return (
                  <div
                    key={doc.id}
                    data-doc-id={doc.id}
                    onContextMenu={(e) => openDocContextMenu(e, doc)}
                    className="group relative rounded-lg transition-colors"
                    style={{
                      backgroundColor: isActive ? 'var(--md-bg)' : 'transparent',
                      border: isActive ? '1px solid var(--md-border)' : '1px solid transparent',
                    }}
                  >
                    {isRenaming ? (
                      <div className="px-3 py-2 space-y-1">
                        <input
                          type="text"
                          autoFocus
                          value={renameDraft}
                          onChange={(e) => setRenameDraft(e.target.value)}
                          onBlur={commitRename}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              e.preventDefault();
                              commitRename();
                            } else if (e.key === 'Escape') {
                              e.preventDefault();
                              setRenamingDocId(null);
                            }
                          }}
                          aria-label="重命名文档标题"
                          className="w-full px-2 py-1 text-sm font-medium rounded-md outline-none"
                          style={{
                            backgroundColor: 'var(--md-surface)',
                            border: '1px solid var(--md-accent)',
                            color: 'var(--md-text)',
                          }}
                        />
                        <div className="text-[11px]" style={{ color: 'var(--md-muted)' }}>
                          按 Enter 保存，Esc 取消
                        </div>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => {
                          onSelectDoc(doc.id);
                        }}
                        onKeyDown={(e) => {
                          if (e.key === 'F2') {
                            e.preventDefault();
                            startRename(doc);
                          }
                        }}
                        className="w-full text-left px-3 py-2.5 pr-16 cursor-pointer focus-visible:outline-none"
                      >
                        <div className="flex items-center gap-1.5">
                          {doc.pinned && (
                            <Pin
                              className="w-3 h-3 shrink-0"
                              style={{ color: 'var(--md-accent)' }}
                              aria-hidden="true"
                            />
                          )}
                          <span className="text-sm font-medium truncate block">
                            {doc.title || '未命名文档'}
                          </span>
                        </div>
                        <div
                          className="mt-1 flex items-center gap-1.5 text-[11px] tabular-nums truncate"
                          style={{ color: 'var(--md-muted)' }}
                        >
                          <span>{doc.folder || '默认目录'}</span>
                          <span aria-hidden="true">·</span>
                          <span>{stats.words} 字</span>
                          <span aria-hidden="true">·</span>
                          <span>{formatRelativeTime(doc.updatedAt)}</span>
                        </div>
                      </button>
                    )}

                    {/* Row quick actions */}
                    {!isRenaming && (
                      <div className="absolute right-1.5 top-1/2 -translate-y-1/2 flex items-center gap-0.5 opacity-80 sm:opacity-0 sm:group-hover:opacity-100 sm:focus-within:opacity-100 transition-opacity">
                        <button
                          type="button"
                          onClick={() => onTogglePin(doc.id)}
                          aria-label={`${doc.pinned ? '取消置顶' : '置顶'}「${doc.title}」`}
                          title={doc.pinned ? '取消置顶' : '置顶文档'}
                          className="p-1.5 rounded hover:opacity-75 cursor-pointer"
                          style={{ color: doc.pinned ? 'var(--md-accent)' : 'var(--md-muted)' }}
                        >
                          <Pin className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => onDuplicateDoc(doc.id)}
                          aria-label={`复制「${doc.title}」`}
                          title="复制文档"
                          className="p-1.5 rounded hover:opacity-75 cursor-pointer"
                          style={{ color: 'var(--md-muted)' }}
                        >
                          <Copy className="w-3.5 h-3.5" />
                        </button>
                        {docs.length > 1 && (
                          <button
                            type="button"
                            onClick={() => setDeleteConfirmDoc(doc)}
                            aria-label={`删除「${doc.title}」`}
                            title="删除文档"
                            className="p-1.5 rounded hover:text-red-500 cursor-pointer"
                            style={{ color: 'var(--md-muted)' }}
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </div>
        </>
      ) : (
        /* Document Outline (TOC) */
        <div className="flex-1 overflow-y-auto px-2 py-3 space-y-0.5">
          {headings.length === 0 ? (
            <div className="px-4 py-8 text-center text-xs" style={{ color: 'var(--md-muted)' }}>
              当前文档尚未包含标题（使用 # 创建目录大纲）
            </div>
          ) : (
            headings.map((h) => (
              <button
                key={`${h.id}-${h.line}`}
                type="button"
                onClick={() => {
                  onJumpToHeading(h);
                }}
                className="w-full text-left py-1.5 pr-3 rounded-md text-xs truncate transition-colors cursor-pointer hover:opacity-80"
                style={{
                  paddingLeft: `${(h.level - 1) * 12 + 12}px`,
                  color: h.level <= 2 ? 'var(--md-text)' : 'var(--md-muted)',
                  fontWeight: h.level === 1 ? 600 : 400,
                }}
                title={`跳转至第 ${h.line} 行：${h.text}`}
              >
                {h.text}
              </button>
            ))
          )}
        </div>
      )}

      <ContextMenu
        open={ctxMenu.open}
        x={ctxMenu.x}
        y={ctxMenu.y}
        items={ctxMenu.items}
        ariaLabel="文档列表快捷菜单"
        onClose={() => setCtxMenu((prev) => ({ ...prev, open: false }))}
      />

      {/* Lightweight Delete Confirmation Dialog (Q8) */}
      {deleteConfirmDoc && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="确认删除文档"
          className="fixed inset-0 z-[120] flex items-center justify-center p-4 bg-black/45"
          onClick={() => setDeleteConfirmDoc(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-sm rounded-2xl p-5 shadow-2xl space-y-4"
            style={{
              backgroundColor: 'var(--md-bg)',
              border: '1px solid var(--md-border)',
              color: 'var(--md-text)',
            }}
          >
            <div className="space-y-1.5">
              <h3 className="text-sm font-semibold">确认删除文档？</h3>
              <p className="text-xs leading-relaxed" style={{ color: 'var(--md-muted)' }}>
                即将删除「{deleteConfirmDoc.title || '未命名文档'}」。文档删除后无法通过 Ctrl+Z 撤销。
              </p>
            </div>
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setDeleteConfirmDoc(null)}
                className="px-3.5 py-1.5 rounded-lg text-xs font-medium cursor-pointer"
                style={{
                  backgroundColor: 'var(--md-surface)',
                  border: '1px solid var(--md-border)',
                  color: 'var(--md-text)',
                }}
              >
                取消
              </button>
              <button
                type="button"
                onClick={() => {
                  const id = deleteConfirmDoc.id;
                  setDeleteConfirmDoc(null);
                  onDeleteDoc(id);
                }}
                className="px-3.5 py-1.5 rounded-lg text-xs font-medium text-white bg-red-600 hover:bg-red-700 cursor-pointer"
              >
                确认删除
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Lightweight New Folder Dialog */}
      {newFolderDoc && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="新建目录并移动文档"
          className="fixed inset-0 z-[120] flex items-center justify-center p-4 bg-black/45"
          onClick={() => setNewFolderDoc(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-sm rounded-2xl p-5 shadow-2xl space-y-4"
            style={{
              backgroundColor: 'var(--md-bg)',
              border: '1px solid var(--md-border)',
              color: 'var(--md-text)',
            }}
          >
            <div className="space-y-1">
              <h3 className="text-sm font-semibold">新建目录并移动</h3>
              <p className="text-xs" style={{ color: 'var(--md-muted)' }}>
                为「{newFolderDoc.title || '未命名文档'}」指定新目录名称：
              </p>
            </div>
            <input
              type="text"
              autoFocus
              value={newFolderName}
              onChange={(e) => setNewFolderName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && newFolderName.trim()) {
                  onMoveDocToFolder?.(newFolderDoc.id, newFolderName.trim());
                  setNewFolderDoc(null);
                } else if (e.key === 'Escape') {
                  setNewFolderDoc(null);
                }
              }}
              placeholder="例如：架构设计、会议纪要..."
              className="w-full px-3 py-2 text-xs rounded-lg outline-none"
              style={{
                backgroundColor: 'var(--md-surface)',
                border: '1px solid var(--md-border)',
                color: 'var(--md-text)',
              }}
            />
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setNewFolderDoc(null)}
                className="px-3.5 py-1.5 rounded-lg text-xs font-medium cursor-pointer"
                style={{
                  backgroundColor: 'var(--md-surface)',
                  border: '1px solid var(--md-border)',
                  color: 'var(--md-text)',
                }}
              >
                取消
              </button>
              <button
                type="button"
                disabled={!newFolderName.trim()}
                onClick={() => {
                  const trimmed = newFolderName.trim();
                  if (!trimmed) return;
                  onMoveDocToFolder?.(newFolderDoc.id, trimmed);
                  setNewFolderDoc(null);
                }}
                className="px-3.5 py-1.5 rounded-lg text-xs font-medium text-white cursor-pointer disabled:opacity-40"
                style={{ backgroundColor: 'var(--md-accent)' }}
              >
                确定移动
              </button>
            </div>
          </div>
        </div>
      )}
    </aside>
  );
});
