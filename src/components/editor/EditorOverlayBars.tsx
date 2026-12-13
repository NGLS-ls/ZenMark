import React from 'react';
import {
  Columns3,
  Copy,
  ExternalLink,
  Link2,
  Pencil,
  Plus,
  Rows3,
  Trash2,
  Unlink,
  X,
} from 'lucide-react';

export interface SlashMenuItem {
  id: string;
  title: string;
  description: string;
  keywords: string[];
  category: string;
  icon: React.ReactNode;
  run: () => void;
}

interface LinkActionBarProps {
  href: string;
  fromMark: boolean;
  onOpen: () => void;
  onCopy: () => void;
  onEdit: () => void;
  onUnset: () => void;
  onClose: () => void;
}

export const LinkActionBar: React.FC<LinkActionBarProps> = ({
  href,
  fromMark,
  onOpen,
  onCopy,
  onEdit,
  onUnset,
  onClose,
}) => (
  <div
    role="toolbar"
    aria-label="链接快捷操作栏"
    className="flex items-center gap-1.5 px-3 sm:px-4 py-1.5 text-xs overflow-x-auto shrink-0 no-print"
    style={{
      backgroundColor: 'var(--md-surface)',
      borderBottom: '1px solid var(--md-border)',
    }}
  >
    <Link2 className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--md-accent)' }} />
    <span
      className="truncate max-w-[160px] sm:max-w-[340px] font-mono text-[11px]"
      style={{ color: 'var(--md-muted)' }}
      title={href}
    >
      {href}
    </span>
    <button
      type="button"
      onClick={onOpen}
      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-white font-medium cursor-pointer whitespace-nowrap shrink-0"
      style={{ backgroundColor: 'var(--md-accent)' }}
    >
      <ExternalLink className="w-3.5 h-3.5" />
      <span>打开链接</span>
      <span className="hidden md:inline opacity-80 text-[10px]">(Ctrl+点击)</span>
    </button>
    <button
      type="button"
      onClick={onCopy}
      className="inline-flex items-center gap-1 px-2 py-1 rounded-md cursor-pointer whitespace-nowrap shrink-0"
      style={{ backgroundColor: 'var(--md-bg)', border: '1px solid var(--md-border)' }}
    >
      <Copy className="w-3.5 h-3.5" />
      <span>复制</span>
    </button>
    <button
      type="button"
      onClick={onEdit}
      className="inline-flex items-center gap-1 px-2 py-1 rounded-md cursor-pointer whitespace-nowrap shrink-0"
      style={{ backgroundColor: 'var(--md-bg)', border: '1px solid var(--md-border)' }}
    >
      <Pencil className="w-3.5 h-3.5" />
      <span>编辑</span>
    </button>
    {fromMark && (
      <button
        type="button"
        onClick={onUnset}
        className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-red-600 dark:text-red-400 cursor-pointer whitespace-nowrap shrink-0"
        style={{ backgroundColor: 'var(--md-bg)', border: '1px solid var(--md-border)' }}
      >
        <Unlink className="w-3.5 h-3.5" />
        <span>取消链接</span>
      </button>
    )}
    <button
      type="button"
      onClick={onClose}
      aria-label="关闭链接操作栏"
      className="ml-auto p-1 rounded-md cursor-pointer shrink-0 opacity-70 hover:opacity-100"
      style={{ color: 'var(--md-muted)' }}
    >
      <X className="w-3.5 h-3.5" />
    </button>
  </div>
);

interface TableActionBarProps {
  onAddRowAfter: () => void;
  onAddColumnAfter: () => void;
  onDeleteRow: () => void;
  onDeleteColumn: () => void;
  onDeleteTable: () => void;
}

export const TableActionBar: React.FC<TableActionBarProps> = ({
  onAddRowAfter,
  onAddColumnAfter,
  onDeleteRow,
  onDeleteColumn,
  onDeleteTable,
}) => (
  <div
    role="toolbar"
    aria-label="表格快捷编辑栏"
    className="flex items-center gap-1.5 px-4 py-1.5 text-xs overflow-x-auto shrink-0 no-print"
    style={{
      backgroundColor: 'var(--md-surface)',
      borderBottom: '1px solid var(--md-border)',
    }}
  >
    <span className="font-medium mr-1 whitespace-nowrap" style={{ color: 'var(--md-muted)' }}>
      表格操作：
    </span>
    <button
      type="button"
      onClick={onAddRowAfter}
      className="inline-flex items-center gap-1 px-2 py-1 rounded-md cursor-pointer whitespace-nowrap"
      style={{ backgroundColor: 'var(--md-bg)', border: '1px solid var(--md-border)' }}
    >
      <Rows3 className="w-3.5 h-3.5" />
      下方插行
    </button>
    <button
      type="button"
      onClick={onAddColumnAfter}
      className="inline-flex items-center gap-1 px-2 py-1 rounded-md cursor-pointer whitespace-nowrap"
      style={{ backgroundColor: 'var(--md-bg)', border: '1px solid var(--md-border)' }}
    >
      <Columns3 className="w-3.5 h-3.5" />
      右侧插列
    </button>
    <button
      type="button"
      onClick={onDeleteRow}
      className="px-2 py-1 rounded-md cursor-pointer whitespace-nowrap"
      style={{ backgroundColor: 'var(--md-bg)', border: '1px solid var(--md-border)' }}
    >
      删除当前行
    </button>
    <button
      type="button"
      onClick={onDeleteColumn}
      className="px-2 py-1 rounded-md cursor-pointer whitespace-nowrap"
      style={{ backgroundColor: 'var(--md-bg)', border: '1px solid var(--md-border)' }}
    >
      删除当前列
    </button>
    <button
      type="button"
      onClick={onDeleteTable}
      className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-red-600 dark:text-red-400 cursor-pointer whitespace-nowrap ml-auto"
      style={{ backgroundColor: 'var(--md-bg)', border: '1px solid var(--md-border)' }}
    >
      <Trash2 className="w-3.5 h-3.5" />
      删除表格
    </button>
  </div>
);

interface SlashCommandModalProps {
  open: boolean;
  query: string;
  activeIndex: number;
  items: SlashMenuItem[];
  onChangeQuery: (next: string) => void;
  onChangeActiveIndex: (next: number) => void;
  onSelect: (item: SlashMenuItem) => void;
  onClose: (refocusEditor?: boolean) => void;
}

export const SlashCommandModal: React.FC<SlashCommandModalProps> = ({
  open,
  query,
  activeIndex,
  items,
  onChangeQuery,
  onChangeActiveIndex,
  onSelect,
  onClose,
}) => {
  if (!open) return null;
  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="斜杠命令与插件菜单"
      className="fixed inset-0 z-50 flex items-start justify-center pt-20 px-4 bg-black/25"
      onClick={() => onClose(false)}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-md rounded-2xl shadow-2xl overflow-hidden"
        style={{
          backgroundColor: 'var(--md-bg)',
          border: '1px solid var(--md-border)',
          color: 'var(--md-text)',
        }}
      >
        <div
          className="px-3.5 py-2.5 flex items-center gap-2"
          style={{ borderBottom: '1px solid var(--md-border)' }}
        >
          <Plus className="w-4 h-4 shrink-0" style={{ color: 'var(--md-accent)' }} />
          <input
            type="text"
            autoFocus
            value={query}
            onChange={(e) => {
              onChangeQuery(e.target.value);
              onChangeActiveIndex(0);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                onClose(true);
              } else if (e.key === 'ArrowDown') {
                e.preventDefault();
                onChangeActiveIndex(Math.min(items.length - 1, activeIndex + 1));
              } else if (e.key === 'ArrowUp') {
                e.preventDefault();
                onChangeActiveIndex(Math.max(0, activeIndex - 1));
              } else if (e.key === 'Enter' && items[activeIndex]) {
                e.preventDefault();
                onSelect(items[activeIndex]);
              }
            }}
            placeholder="搜索 Markdown 模块或插件命令（如 表格、图表、目录、会议）..."
            aria-label="筛选命令"
            className="flex-1 bg-transparent text-xs outline-none"
          />
        </div>

        <div className="max-h-72 overflow-y-auto p-1.5 space-y-0.5">
          {items.length === 0 ? (
            <div className="py-6 text-center text-xs" style={{ color: 'var(--md-muted)' }}>
              没有匹配的命令或插件指令
            </div>
          ) : (
            items.map((item, idx) => {
              const active = idx === activeIndex;
              return (
                <button
                  key={item.id}
                  type="button"
                  onMouseEnter={() => onChangeActiveIndex(idx)}
                  onClick={() => onSelect(item)}
                  className="w-full flex items-center gap-3 px-3 py-2 rounded-xl text-left transition-colors cursor-pointer"
                  style={{
                    backgroundColor: active ? 'var(--md-surface)' : 'transparent',
                  }}
                >
                  <span
                    className="w-7 h-7 rounded-lg flex items-center justify-center shrink-0"
                    style={{
                      backgroundColor: 'var(--md-surface-alt)',
                      color: item.category === '插件扩展' ? 'var(--md-accent)' : 'var(--md-text)',
                    }}
                  >
                    {item.icon}
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="text-xs font-medium truncate">{item.title}</div>
                    <div className="text-[11px] truncate" style={{ color: 'var(--md-muted)' }}>
                      {item.category} · {item.description}
                    </div>
                  </div>
                </button>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
};
