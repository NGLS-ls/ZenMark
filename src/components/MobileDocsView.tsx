import React, { useMemo, useRef, useState } from 'react';
import { motion } from 'motion/react';
import {
  FilePlus2,
  Pin,
  Search,
  Trash2,
  Upload,
} from 'lucide-react';
import type { DocStats, MarkdownDoc } from '../types/editor';
import { computeDocStats } from '../utils/docOutline';
import { formatRelativeTime } from '../utils/formatUtils';

interface MobileDocsViewProps {
  docs: MarkdownDoc[];
  activeDocId: string;
  onSelectDoc: (id: string) => void;
  onCreateDoc: (folder?: string) => void;
  onDeleteDoc: (id: string) => void;
  onTogglePin: (id: string) => void;
  onImportFile: () => void;
}

export const MobileDocsView: React.FC<MobileDocsViewProps> = ({
  docs,
  activeDocId,
  onSelectDoc,
  onCreateDoc,
  onDeleteDoc,
  onTogglePin,
  onImportFile,
}) => {
  const [queryText, setQueryText] = useState('');
  const [selectedFolder, setSelectedFolder] = useState<string>('全部');
  const [deleteConfirmDoc, setDeleteConfirmDoc] = useState<MarkdownDoc | null>(null);

  const statsCacheRef = useRef<Map<string, { content: string; stats: DocStats; snippet: string }>>(
    new Map()
  );

  const docMetaMap = useMemo(() => {
    const prevCache = statsCacheRef.current;
    const nextCache = new Map<string, { content: string; stats: DocStats; snippet: string }>();
    for (const doc of docs) {
      const cached = prevCache.get(doc.id);
      if (cached && cached.content === doc.content) {
        nextCache.set(doc.id, cached);
      } else {
        const stats = computeDocStats(doc.content);
        const snippet = doc.content
          .replace(/^#+\s+/gm, '')
          .replace(/```[\s\S]*?```/g, '[代码块]')
          .replace(/[*_`>#-]/g, '')
          .trim()
          .slice(0, 68);
        nextCache.set(doc.id, { content: doc.content, stats, snippet });
      }
    }
    statsCacheRef.current = nextCache;
    return nextCache;
  }, [docs]);

  const folders = useMemo(() => {
    const set = new Set<string>(['全部']);
    docs.forEach((d) => set.add(d.folder || '默认目录'));
    return Array.from(set);
  }, [docs]);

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

  return (
    <div
      data-testid="mobile-docs-view"
      className="flex-1 min-h-0 flex flex-col overflow-hidden pb-14 relative"
      style={{ backgroundColor: 'var(--md-bg)', color: 'var(--md-text)' }}
    >
      {/* Search + Folder Filter */}
      <div className="px-4 pt-3 pb-2 space-y-2.5 shrink-0">
        <div className="flex items-center gap-2">
          <div className="relative flex-1">
            <Search
              className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
              style={{ color: 'var(--md-muted)' }}
            />
            <input
              type="search"
              value={queryText}
              onChange={(e) => setQueryText(e.target.value)}
              placeholder="搜索文档..."
              aria-label="搜索文档"
              className="w-full h-10 pl-9 pr-3 text-sm rounded-xl outline-none"
              style={{
                backgroundColor: 'var(--md-surface)',
                border: '1px solid var(--md-border)',
                color: 'var(--md-text)',
              }}
            />
          </div>

          <motion.button
            type="button"
            whileTap={{ scale: 0.92 }}
            onClick={onImportFile}
            aria-label="导入 Markdown 文件"
            className="h-10 w-10 flex items-center justify-center rounded-xl shrink-0 cursor-pointer"
            style={{
              backgroundColor: 'var(--md-surface)',
              border: '1px solid var(--md-border)',
              color: 'var(--md-text)',
            }}
          >
            <Upload className="w-4 h-4" />
          </motion.button>
        </div>

        {folders.length > 1 && (
          <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5" role="group" aria-label="按目录筛选">
            {folders.map((folder) => {
              const active = selectedFolder === folder;
              return (
                <motion.button
                  key={folder}
                  type="button"
                  whileTap={{ scale: 0.94 }}
                  onClick={() => setSelectedFolder(folder)}
                  className="px-3 py-1.5 text-xs font-medium rounded-xl whitespace-nowrap shrink-0 cursor-pointer transition-colors"
                  style={{
                    backgroundColor: active ? 'var(--md-accent)' : 'var(--md-surface)',
                    color: active ? '#FFFFFF' : 'var(--md-muted)',
                    border: active ? '1px solid var(--md-accent)' : '1px solid var(--md-border)',
                  }}
                >
                  {folder}
                </motion.button>
              );
            })}
          </div>
        )}
      </div>

      {/* Native Spacious Touch Document Cards */}
      <div className="flex-1 overflow-y-auto px-4 pb-20 space-y-2.5">
        {filteredDocs.length === 0 ? (
          <div className="py-16 text-center space-y-3">
            <p className="text-sm" style={{ color: 'var(--md-muted)' }}>
              {queryText ? '没有找到匹配的文档' : '当前目录暂无文档'}
            </p>
            <motion.button
              type="button"
              whileTap={{ scale: 0.95 }}
              onClick={() => {
                setQueryText('');
                onCreateDoc(selectedFolder === '全部' ? '默认目录' : selectedFolder);
              }}
              className="px-4 py-2 text-xs font-medium rounded-xl text-white cursor-pointer"
              style={{ backgroundColor: 'var(--md-accent)' }}
            >
              新建一篇文档
            </motion.button>
          </div>
        ) : (
          filteredDocs.map((doc) => {
            const isActive = doc.id === activeDocId;
            const meta = docMetaMap.get(doc.id);
            const stats = meta?.stats ?? computeDocStats(doc.content);
            const snippet = meta?.snippet ?? '';

            return (
              <motion.div
                key={doc.id}
                layout
                whileTap={{ scale: 0.985 }}
                className="rounded-2xl overflow-hidden flex items-center"
                style={{
                  backgroundColor: 'var(--md-surface)',
                  border: isActive
                    ? '1.5px solid var(--md-accent)'
                    : '1px solid var(--md-border)',
                }}
              >
                <button
                  type="button"
                  onClick={() => onSelectDoc(doc.id)}
                  className="flex-1 min-w-0 text-left px-4 py-3.5 cursor-pointer"
                >
                  <div className="flex items-center gap-1.5">
                    {doc.pinned && (
                      <Pin
                        className="w-3.5 h-3.5 shrink-0"
                        style={{ color: 'var(--md-accent)' }}
                        aria-hidden="true"
                      />
                    )}
                    <span className="text-sm font-semibold truncate block">
                      {doc.title || '未命名文档'}
                    </span>
                  </div>
                  {snippet && (
                    <p
                      className="text-xs mt-1 line-clamp-1"
                      style={{ color: 'var(--md-muted)' }}
                    >
                      {snippet}
                    </p>
                  )}
                  <div
                    className="mt-1.5 flex items-center gap-1.5 text-[11px] tabular-nums"
                    style={{ color: 'var(--md-muted)' }}
                  >
                    <span>{doc.folder || '默认目录'}</span>
                    <span aria-hidden="true">·</span>
                    <span>{stats.words} 字</span>
                    <span aria-hidden="true">·</span>
                    <span>{formatRelativeTime(doc.updatedAt)}</span>
                  </div>
                </button>

                <div className="flex items-center pr-2 shrink-0">
                  <motion.button
                    type="button"
                    whileTap={{ scale: 0.88 }}
                    onClick={() => onTogglePin(doc.id)}
                    aria-label={`${doc.pinned ? '取消置顶' : '置顶'}「${doc.title}」`}
                    className="min-w-[40px] min-h-[40px] flex items-center justify-center rounded-xl cursor-pointer"
                    style={{ color: doc.pinned ? 'var(--md-accent)' : 'var(--md-muted)' }}
                  >
                    <Pin className="w-4 h-4" />
                  </motion.button>
                  {docs.length > 1 && (
                    <motion.button
                      type="button"
                      whileTap={{ scale: 0.88 }}
                      onClick={() => setDeleteConfirmDoc(doc)}
                      aria-label={`删除「${doc.title}」`}
                      className="min-w-[40px] min-h-[40px] flex items-center justify-center rounded-xl cursor-pointer hover:text-red-500"
                      style={{ color: 'var(--md-muted)' }}
                    >
                      <Trash2 className="w-4 h-4" />
                    </motion.button>
                  )}
                </div>
              </motion.div>
            );
          })
        )}
      </div>

      {/* Native Android Floating Action Button (+ 新建文档) */}
      <motion.button
        type="button"
        whileHover={{ scale: 1.04 }}
        whileTap={{ scale: 0.92 }}
        onClick={() => onCreateDoc(effectiveFolder === '全部' ? '默认目录' : effectiveFolder)}
        aria-label="新建文档"
        className="fixed bottom-18 right-4 z-30 h-13 px-4 rounded-2xl text-white font-medium text-sm shadow-lg flex items-center gap-2 cursor-pointer"
        style={{ backgroundColor: 'var(--md-accent)' }}
      >
        <FilePlus2 className="w-4 h-4" />
        新建
      </motion.button>

      {deleteConfirmDoc && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="确认删除文档"
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/45"
          onClick={() => setDeleteConfirmDoc(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-xs rounded-2xl p-5 shadow-2xl space-y-4"
            style={{
              backgroundColor: 'var(--md-bg)',
              border: '1px solid var(--md-border)',
              color: 'var(--md-text)',
            }}
          >
            <div className="space-y-1.5">
              <h3 className="text-sm font-semibold">确认删除文档？</h3>
              <p className="text-xs leading-relaxed" style={{ color: 'var(--md-muted)' }}>
                即将删除「{deleteConfirmDoc.title || '未命名文档'}」，此操作无法撤销。
              </p>
            </div>
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setDeleteConfirmDoc(null)}
                className="px-3.5 py-2 rounded-xl text-xs font-medium cursor-pointer"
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
                className="px-3.5 py-2 rounded-xl text-xs font-medium text-white bg-red-600 cursor-pointer"
              >
                确认删除
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
