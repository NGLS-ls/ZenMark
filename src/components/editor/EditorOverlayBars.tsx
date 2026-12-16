import React from 'react';
import {
  AlignCenter,
  AlignLeft,
  AlignRight,
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  Columns3,
  Copy,
  ExternalLink,
  Link2,
  Pencil,
  Plus,
  Rows3,
  SlidersHorizontal,
  TableCellsMerge,
  TableCellsSplit,
  Trash2,
  Unlink,
  X,
} from 'lucide-react';
import type { ActiveTableInfo, TableAlign } from '../../utils/tableActions';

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
  tableInfo: ActiveTableInfo;
  onSetAlign: (align: TableAlign) => void;
  onMergeCells: () => void;
  onSplitCell: () => void;
  onAddRowBefore: () => void;
  onAddRowAfter: () => void;
  onAddColumnBefore: () => void;
  onAddColumnAfter: () => void;
  onMoveRowUp: () => void;
  onMoveRowDown: () => void;
  onMoveColLeft: () => void;
  onMoveColRight: () => void;
  onEqualizeWidths: () => void;
  onDeleteRow: () => void;
  onDeleteColumn: () => void;
  onDeleteTable: () => void;
}

export const TableActionBar: React.FC<TableActionBarProps> = ({
  tableInfo,
  onSetAlign,
  onMergeCells,
  onSplitCell,
  onAddRowBefore,
  onAddRowAfter,
  onAddColumnBefore,
  onAddColumnAfter,
  onMoveRowUp,
  onMoveRowDown,
  onMoveColLeft,
  onMoveColRight,
  onEqualizeWidths,
  onDeleteRow,
  onDeleteColumn,
  onDeleteTable,
}) => (
  <div
    role="toolbar"
    aria-label="表格快捷编辑栏"
    className="flex items-center gap-1.5 px-3 sm:px-4 py-1.5 text-xs overflow-x-auto shrink-0 no-print"
    style={{
      backgroundColor: 'var(--md-surface)',
      borderBottom: '1px solid var(--md-border)',
    }}
  >
    {/* Column Horizontal Alignment Group */}
    <div
      className="inline-flex items-center rounded-md p-0.5 shrink-0"
      style={{ backgroundColor: 'var(--md-bg)', border: '1px solid var(--md-border)' }}
      role="group"
      aria-label="列文字对齐"
    >
      {(
        [
          { id: 'left', label: '左对齐', icon: <AlignLeft className="w-3.5 h-3.5" /> },
          { id: 'center', label: '居中对齐', icon: <AlignCenter className="w-3.5 h-3.5" /> },
          { id: 'right', label: '右对齐', icon: <AlignRight className="w-3.5 h-3.5" /> },
        ] as const
      ).map((item) => {
        const active = tableInfo.align === item.id;
        return (
          <button
            key={item.id}
            type="button"
            title={item.label}
            aria-label={item.label}
            aria-pressed={active}
            onClick={() => onSetAlign(item.id)}
            className="p-1 rounded cursor-pointer transition-colors"
            style={{
              backgroundColor: active ? 'var(--md-accent)' : 'transparent',
              color: active ? '#FFFFFF' : 'var(--md-text)',
            }}
          >
            {item.icon}
          </button>
        );
      })}
    </div>

    {/* Merge / Split Cells */}
    <button
      type="button"
      disabled={!tableInfo.canMerge}
      onClick={onMergeCells}
      title="合并选中单元格（拖选多个单元格后启用）"
      className="inline-flex items-center gap-1 px-2 py-1 rounded-md cursor-pointer whitespace-nowrap disabled:opacity-35 shrink-0"
      style={{ backgroundColor: 'var(--md-bg)', border: '1px solid var(--md-border)' }}
    >
      <TableCellsMerge className="w-3.5 h-3.5" />
      合并
    </button>
    <button
      type="button"
      disabled={!tableInfo.canSplit}
      onClick={onSplitCell}
      title="拆分当前合并单元格"
      className="inline-flex items-center gap-1 px-2 py-1 rounded-md cursor-pointer whitespace-nowrap disabled:opacity-35 shrink-0"
      style={{ backgroundColor: 'var(--md-bg)', border: '1px solid var(--md-border)' }}
    >
      <TableCellsSplit className="w-3.5 h-3.5" />
      拆分
    </button>

    <span className="h-4 w-px shrink-0" style={{ backgroundColor: 'var(--md-border)' }} aria-hidden="true" />

    {/* Row / Column Insert */}
    <button
      type="button"
      onClick={onAddRowBefore}
      className="inline-flex items-center gap-1 px-2 py-1 rounded-md cursor-pointer whitespace-nowrap shrink-0 md:hidden"
      style={{ backgroundColor: 'var(--md-bg)', border: '1px solid var(--md-border)' }}
    >
      <Rows3 className="w-3.5 h-3.5" />
      上插行
    </button>
    <button
      type="button"
      onClick={onAddRowAfter}
      className="inline-flex items-center gap-1 px-2 py-1 rounded-md cursor-pointer whitespace-nowrap shrink-0"
      style={{ backgroundColor: 'var(--md-bg)', border: '1px solid var(--md-border)' }}
    >
      <Rows3 className="w-3.5 h-3.5" />
      下方插行
    </button>
    <button
      type="button"
      onClick={onAddColumnBefore}
      className="inline-flex items-center gap-1 px-2 py-1 rounded-md cursor-pointer whitespace-nowrap shrink-0 md:hidden"
      style={{ backgroundColor: 'var(--md-bg)', border: '1px solid var(--md-border)' }}
    >
      <Columns3 className="w-3.5 h-3.5" />
      左插列
    </button>
    <button
      type="button"
      onClick={onAddColumnAfter}
      className="inline-flex items-center gap-1 px-2 py-1 rounded-md cursor-pointer whitespace-nowrap shrink-0"
      style={{ backgroundColor: 'var(--md-bg)', border: '1px solid var(--md-border)' }}
    >
      <Columns3 className="w-3.5 h-3.5" />
      右侧插列
    </button>

    {/* Row / Col Reorder Buttons (touch-friendly on mobile + quick clicks on desktop) */}
    <div
      className="inline-flex items-center rounded-md p-0.5 shrink-0"
      style={{ backgroundColor: 'var(--md-bg)', border: '1px solid var(--md-border)' }}
      role="group"
      aria-label="行列移位"
    >
      <button
        type="button"
        disabled={!tableInfo.canMoveRowUp}
        onClick={onMoveRowUp}
        title="当前行上移"
        aria-label="当前行上移"
        className="p-1 rounded cursor-pointer disabled:opacity-30"
      >
        <ArrowUp className="w-3.5 h-3.5" />
      </button>
      <button
        type="button"
        disabled={!tableInfo.canMoveRowDown}
        onClick={onMoveRowDown}
        title="当前行下移"
        aria-label="当前行下移"
        className="p-1 rounded cursor-pointer disabled:opacity-30"
      >
        <ArrowDown className="w-3.5 h-3.5" />
      </button>
      <button
        type="button"
        disabled={!tableInfo.canMoveColLeft}
        onClick={onMoveColLeft}
        title="当前列左移"
        aria-label="当前列左移"
        className="p-1 rounded cursor-pointer disabled:opacity-30"
      >
        <ArrowLeft className="w-3.5 h-3.5" />
      </button>
      <button
        type="button"
        disabled={!tableInfo.canMoveColRight}
        onClick={onMoveColRight}
        title="当前列右移"
        aria-label="当前列右移"
        className="p-1 rounded cursor-pointer disabled:opacity-30"
      >
        <ArrowRight className="w-3.5 h-3.5" />
      </button>
    </div>

    <button
      type="button"
      onClick={onEqualizeWidths}
      title="重置并均分所有列宽（拖拽列竖线可自由调节，双击自适应）"
      className="inline-flex items-center gap-1 px-2 py-1 rounded-md cursor-pointer whitespace-nowrap shrink-0"
      style={{ backgroundColor: 'var(--md-bg)', border: '1px solid var(--md-border)' }}
    >
      <SlidersHorizontal className="w-3.5 h-3.5" />
      均分列宽
    </button>

    <button
      type="button"
      onClick={onDeleteRow}
      className="px-2 py-1 rounded-md cursor-pointer whitespace-nowrap shrink-0"
      style={{ backgroundColor: 'var(--md-bg)', border: '1px solid var(--md-border)' }}
    >
      删行
    </button>
    <button
      type="button"
      onClick={onDeleteColumn}
      className="px-2 py-1 rounded-md cursor-pointer whitespace-nowrap shrink-0"
      style={{ backgroundColor: 'var(--md-bg)', border: '1px solid var(--md-border)' }}
    >
      删列
    </button>
    <button
      type="button"
      onClick={onDeleteTable}
      className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-red-600 dark:text-red-400 cursor-pointer whitespace-nowrap ml-auto shrink-0"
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
