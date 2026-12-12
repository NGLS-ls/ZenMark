import React, { useMemo, useState } from 'react';
import {
  FilePlus2,
  FolderOpen,
  ListTree,
  Pin,
  Search,
  Trash2,
  Upload,
  Copy,
  X,
} from 'lucide-react';
import type { HeadingItem, MarkdownDoc } from '../types/editor';
import { computeDocStats } from '../utils/markdownEngine';

interface SidebarProps {
  docs: MarkdownDoc[];
  activeDocId: string;
  headings: HeadingItem[];
  onSelectDoc: (id: string) => void;
  onCreateDoc: (folder?: string) => void;
  onDuplicateDoc: (id: string) => void;
  onDeleteDoc: (id: string) => void;
  onTogglePin: (id: string) => void;
  onImportFile: () => void;
  onJumpToHeading: (heading: HeadingItem) => void;
  onCloseMobile?: () => void;
}

function formatRelativeTime(ts: number): string {
  const diffMin = Math.floor((Date.now() - ts) / 60_000);
  if (diffMin < 1) return '刚刚';
  if (diffMin < 60) return `${diffMin} 分钟前`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr} 小时前`;
  const d = new Date(ts);
  return `${d.getMonth() + 1}/${d.getDate()}`;
}

export const Sidebar: React.FC<SidebarProps> = ({
  docs,
  activeDocId,
  headings,
  onSelectDoc,
  onCreateDoc,
  onDuplicateDoc,
  onDeleteDoc,
  onTogglePin,
  onImportFile,
  onJumpToHeading,
  onCloseMobile,
}) => {
  const [tab, setTab] = useState<'docs' | 'outline'>('docs');
  const [queryText, setQueryText] = useState('');
  const [selectedFolder, setSelectedFolder] = useState<string>('全部');

  const folders = useMemo(() => {
    const set = new Set<string>(['全部']);
    docs.forEach((d) => set.add(d.folder || '默认目录'));
    return Array.from(set);
  }, [docs]);

  const filteredDocs = useMemo(() => {
    const q = queryText.trim().toLowerCase();
    return docs.filter((doc) => {
      if (selectedFolder !== '全部' && (doc.folder || '默认目录') !== selectedFolder) {
        return false;
      }
      if (!q) return true;
      return (
        doc.title.toLowerCase().includes(q) ||
        doc.content.toLowerCase().includes(q) ||
        doc.folder.toLowerCase().includes(q)
      );
    });
  }, [docs, queryText, selectedFolder]);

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
          {onCloseMobile && (
            <button
              type="button"
              onClick={onCloseMobile}
              aria-label="关闭文档抽屉"
              className="p-2 rounded-lg md:hidden cursor-pointer"
              style={{ color: 'var(--md-muted)' }}
            >
              <X className="w-4 h-4" />
            </button>
          )}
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
          <div className="flex-1 overflow-y-auto px-2 pb-4 space-y-0.5">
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
                const stats = computeDocStats(doc.content);
                return (
                  <div
                    key={doc.id}
                    className="group relative rounded-lg transition-colors"
                    style={{
                      backgroundColor: isActive ? 'var(--md-bg)' : 'transparent',
                      border: isActive ? '1px solid var(--md-border)' : '1px solid transparent',
                    }}
                  >
                    <button
                      type="button"
                      onClick={() => {
                        onSelectDoc(doc.id);
                        onCloseMobile?.();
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

                    {/* Row quick actions */}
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
                          onClick={() => onDeleteDoc(doc.id)}
                          aria-label={`删除「${doc.title}」`}
                          title="删除文档"
                          className="p-1.5 rounded hover:text-red-500 cursor-pointer"
                          style={{ color: 'var(--md-muted)' }}
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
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
                  onCloseMobile?.();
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
    </aside>
  );
};
