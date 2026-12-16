import React, { useCallback, useEffect, useRef, useState } from 'react';
import type { Editor } from '@tiptap/react';
import {
  AlignCenter,
  AlignLeft,
  AlignRight,
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  Copy,
  Eraser,
  GripHorizontal,
  GripVertical,
  Plus,
  Trash2,
} from 'lucide-react';
import {
  appendColAtEndOfTable,
  appendRowAtEndOfTable,
  autoFitTableColumnWidth,
  clearSelectedTableCells,
  deleteColAt,
  deleteRowAt,
  duplicateTableColumnByIndex,
  duplicateTableRowByIndex,
  insertColAt,
  insertRowAt,
  moveTableColumnByIndex,
  moveTableRowByIndex,
  selectTableColumnByIndex,
  selectTableRowByIndex,
  setColumnAlignmentByIndex,
} from '../../utils/tableActions';

interface TableHandlesOverlayProps {
  editor: Editor | null;
  scrollContainerRef: React.RefObject<HTMLDivElement | null>;
  onNotify?: (msg: string) => void;
}

interface SegmentRect {
  index: number;
  start: number;
  size: number;
}

interface HoveredTableMetrics {
  tableEl: HTMLTableElement;
  tablePos: number;
  top: number;
  left: number;
  width: number;
  height: number;
  cols: SegmentRect[];
  rows: SegmentRect[];
}

interface HandlePopoverState {
  kind: 'row' | 'col';
  index: number;
  x: number;
  y: number;
}

interface DragReorderState {
  kind: 'row' | 'col';
  fromIndex: number;
  toIndex: number;
  startClient: number;
  moved: boolean;
}

function resolveTablePosFromDom(editor: Editor, tableEl: HTMLTableElement): number | null {
  try {
    const rawPos = editor.view.posAtDOM(tableEl, 0);
    const $pos = editor.state.doc.resolve(Math.max(0, Math.min(rawPos, editor.state.doc.content.size)));
    for (let depth = $pos.depth; depth >= 0; depth--) {
      if ($pos.node(depth).type.name === 'table') {
        return depth === 0 ? 0 : $pos.before(depth);
      }
    }
    const direct = editor.state.doc.nodeAt(rawPos);
    if (direct?.type.name === 'table') return rawPos;
    if (rawPos > 0) {
      const prev = editor.state.doc.nodeAt(rawPos - 1);
      if (prev?.type.name === 'table') return rawPos - 1;
    }
  } catch {
    return null;
  }
  return null;
}

function measureTable(
  editor: Editor,
  container: HTMLDivElement,
  tableEl: HTMLTableElement
): HoveredTableMetrics | null {
  if (!tableEl.isConnected || !container.contains(tableEl)) return null;
  const tablePos = resolveTablePosFromDom(editor, tableEl);
  if (tablePos === null) return null;

  const containerRect = container.getBoundingClientRect();
  const tableRect = tableEl.getBoundingClientRect();
  if (tableRect.width < 10 || tableRect.height < 10) return null;

  const offsetTop = tableRect.top - containerRect.top + container.scrollTop;
  const offsetLeft = tableRect.left - containerRect.left + container.scrollLeft;

  const domRows = Array.from(tableEl.rows);
  const rows: SegmentRect[] = domRows.map((tr, idx) => {
    const r = tr.getBoundingClientRect();
    return {
      index: idx,
      start: r.top - tableRect.top,
      size: r.height,
    };
  });

  // Measure column geometry from the row with the most unmerged cells (fallback to first row)
  const cols: SegmentRect[] = [];
  const bestRow = domRows.reduce<HTMLTableRowElement | null>((best, tr) => {
    if (!best) return tr;
    return tr.cells.length > best.cells.length ? tr : best;
  }, null);

  if (bestRow) {
    let colIdx = 0;
    for (const cell of Array.from(bestRow.cells)) {
      const r = cell.getBoundingClientRect();
      const span = Math.max(1, cell.colSpan || 1);
      const piece = r.width / span;
      for (let k = 0; k < span; k++) {
        cols.push({
          index: colIdx++,
          start: r.left - tableRect.left + k * piece,
          size: piece,
        });
      }
    }
  }

  return {
    tableEl,
    tablePos,
    top: offsetTop,
    left: offsetLeft,
    width: tableRect.width,
    height: tableRect.height,
    cols,
    rows,
  };
}

function segmentsEqual(a: SegmentRect[], b: SegmentRect[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (
      a[i].index !== b[i].index ||
      Math.abs(a[i].start - b[i].start) > 0.5 ||
      Math.abs(a[i].size - b[i].size) > 0.5
    ) {
      return false;
    }
  }
  return true;
}

function metricsEqual(a: HoveredTableMetrics | null, b: HoveredTableMetrics | null): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return (
    a.tableEl === b.tableEl &&
    a.tablePos === b.tablePos &&
    Math.abs(a.top - b.top) <= 0.5 &&
    Math.abs(a.left - b.left) <= 0.5 &&
    Math.abs(a.width - b.width) <= 0.5 &&
    Math.abs(a.height - b.height) <= 0.5 &&
    segmentsEqual(a.cols, b.cols) &&
    segmentsEqual(a.rows, b.rows)
  );
}

export const TableHandlesOverlay: React.FC<TableHandlesOverlayProps> = ({
  editor,
  scrollContainerRef,
  onNotify,
}) => {
  const [metrics, setMetrics] = useState<HoveredTableMetrics | null>(null);
  const [popover, setPopover] = useState<HandlePopoverState | null>(null);
  const [dragState, setDragState] = useState<DragReorderState | null>(null);

  const activeTableElRef = useRef<HTMLTableElement | null>(null);
  const popoverRef = useRef<HTMLDivElement | null>(null);
  const hideTimerRef = useRef<number | null>(null);
  const rafMeasureRef = useRef<number | null>(null);
  const quickUpHandlerRef = useRef<(() => void) | null>(null);
  const dragRef = useRef<DragReorderState | null>(null);
  const metricsRef = useRef<HoveredTableMetrics | null>(null);
  metricsRef.current = metrics;

  const commitMetricsIfChanged = useCallback((next: HoveredTableMetrics | null) => {
    setMetrics((prev) => (metricsEqual(prev, next) ? prev : next));
  }, []);

  const refreshMetrics = useCallback(() => {
    const container = scrollContainerRef.current;
    const tableEl = activeTableElRef.current;
    if (!editor || editor.isDestroyed || !container || !tableEl) {
      commitMetricsIfChanged(null);
      return;
    }
    const next = measureTable(editor, container, tableEl);
    commitMetricsIfChanged(next);
    if (!next) {
      activeTableElRef.current = null;
      setPopover(null);
    }
  }, [editor, scrollContainerRef, commitMetricsIfChanged]);

  const scheduleRafMeasure = useCallback(() => {
    if (rafMeasureRef.current !== null) return;
    rafMeasureRef.current = window.requestAnimationFrame(() => {
      rafMeasureRef.current = null;
      refreshMetrics();
    });
  }, [refreshMetrics]);

  // Ensure any lingering quick-up listener or rAF is cleaned up on unmount
  useEffect(() => {
    return () => {
      if (rafMeasureRef.current !== null) {
        window.cancelAnimationFrame(rafMeasureRef.current);
        rafMeasureRef.current = null;
      }
      if (quickUpHandlerRef.current) {
        window.removeEventListener('pointerup', quickUpHandlerRef.current);
        quickUpHandlerRef.current = null;
      }
    };
  }, []);

  const cancelHideTimer = () => {
    if (hideTimerRef.current) {
      window.clearTimeout(hideTimerRef.current);
      hideTimerRef.current = null;
    }
  };

  const scheduleHide = useCallback(() => {
    cancelHideTimer();
    hideTimerRef.current = window.setTimeout(() => {
      if (dragRef.current || popoverRef.current) return;
      activeTableElRef.current = null;
      setMetrics(null);
    }, 260);
  }, []);

  // Track hovered table + double-click column resize handle for auto-fit
  useEffect(() => {
    const container = scrollContainerRef.current;
    if (!editor || !container) return;

    const onPointerMove = (e: PointerEvent) => {
      if (dragRef.current) return;
      const target = e.target as HTMLElement | null;
      if (target?.closest('[data-table-handle-ui="true"]')) {
        cancelHideTimer();
        return;
      }
      const tableEl = target?.closest('table') as HTMLTableElement | null;
      if (tableEl && container.contains(tableEl)) {
        cancelHideTimer();
        // Skip redundant full-table DOM measurement when pointer moves within the already-measured table
        if (activeTableElRef.current !== tableEl || !metricsRef.current) {
          activeTableElRef.current = tableEl;
          setPopover(null);
          scheduleRafMeasure();
        }
      } else if (activeTableElRef.current && !popover) {
        scheduleHide();
      }
    };

    const onDblClick = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      if (!target?.classList.contains('column-resize-handle')) return;
      const cellEl = target.closest('th, td') as HTMLTableCellElement | null;
      const tableEl = target.closest('table') as HTMLTableElement | null;
      if (!cellEl || !tableEl) return;
      const tablePos = resolveTablePosFromDom(editor, tableEl);
      if (tablePos === null) return;

      const row = cellEl.parentElement as HTMLTableRowElement | null;
      if (!row) return;
      let colIdx = 0;
      for (const c of Array.from(row.cells)) {
        if (c === cellEl) break;
        colIdx += Math.max(1, c.colSpan || 1);
      }
      e.preventDefault();
      e.stopPropagation();
      if (autoFitTableColumnWidth(editor, tablePos, colIdx, tableEl)) {
        onNotify?.('已自适应列宽');
        window.requestAnimationFrame(refreshMetrics);
      }
    };

    container.addEventListener('pointermove', onPointerMove);
    container.addEventListener('dblclick', onDblClick);
    return () => {
      container.removeEventListener('pointermove', onPointerMove);
      container.removeEventListener('dblclick', onDblClick);
      cancelHideTimer();
    };
  }, [editor, scrollContainerRef, popover, scheduleHide, scheduleRafMeasure, refreshMetrics, onNotify]);

  // Keep overlay synced when editor transactions, scroll, or window resize occur (rAF-throttled)
  useEffect(() => {
    if (!editor) return;
    const onChange = () => {
      if (activeTableElRef.current) {
        scheduleRafMeasure();
      }
    };
    editor.on('transaction', onChange);
    window.addEventListener('resize', onChange);
    return () => {
      editor.off('transaction', onChange);
      window.removeEventListener('resize', onChange);
    };
  }, [editor, scheduleRafMeasure]);

  // Dismiss popover on outside pointerdown or Escape
  useEffect(() => {
    if (!popover) return;
    const onPointerDown = (e: PointerEvent) => {
      if (popoverRef.current && !popoverRef.current.contains(e.target as Node)) {
        setPopover(null);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setPopover(null);
    };
    window.addEventListener('pointerdown', onPointerDown, true);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('pointerdown', onPointerDown, true);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [popover]);

  // Global drag-to-reorder listeners for column & row handles
  useEffect(() => {
    if (!dragState || !editor) return;

    const onPointerMove = (e: PointerEvent) => {
      const current = dragRef.current;
      const m = metricsRef.current;
      const container = scrollContainerRef.current;
      if (!current || !m || !container) return;

      const delta = (current.kind === 'col' ? e.clientX : e.clientY) - current.startClient;
      if (!current.moved && Math.abs(delta) < 6) return;

      const containerRect = container.getBoundingClientRect();
      let targetIdx = current.fromIndex;

      if (current.kind === 'col') {
        const relX = e.clientX - containerRect.left + container.scrollLeft - m.left;
        for (const seg of m.cols) {
          if (relX >= seg.start && relX <= seg.start + seg.size) {
            targetIdx = seg.index;
            break;
          }
        }
        if (relX < 0) targetIdx = 0;
        else if (relX > m.width) targetIdx = Math.max(0, m.cols.length - 1);
      } else {
        const relY = e.clientY - containerRect.top + container.scrollTop - m.top;
        // Body rows only (index >= 1); keep header row 0 fixed
        for (const seg of m.rows) {
          if (seg.index < 1) continue;
          if (relY >= seg.start && relY <= seg.start + seg.size) {
            targetIdx = seg.index;
            break;
          }
        }
        if (relY < (m.rows[1]?.start ?? 0)) targetIdx = 1;
        else if (relY > m.height) targetIdx = Math.max(1, m.rows.length - 1);
      }

      const next: DragReorderState = { ...current, moved: true, toIndex: targetIdx };
      dragRef.current = next;
      setDragState(next);
    };

    const onPointerUp = () => {
      const current = dragRef.current;
      const m = metricsRef.current;
      dragRef.current = null;
      setDragState(null);

      if (!current || !m) return;

      if (current.moved && current.fromIndex !== current.toIndex) {
        const ok =
          current.kind === 'col'
            ? moveTableColumnByIndex(editor, m.tablePos, current.fromIndex, current.toIndex)
            : moveTableRowByIndex(editor, m.tablePos, current.fromIndex, current.toIndex);
        if (ok) {
          onNotify?.(current.kind === 'col' ? '已调整列顺序' : '已调整行顺序');
          window.requestAnimationFrame(refreshMetrics);
        } else {
          onNotify?.('当前选区存在跨格合并，暂无法跨边界移动');
        }
      }
    };

    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
    window.addEventListener('pointercancel', onPointerUp);
    return () => {
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      window.removeEventListener('pointercancel', onPointerUp);
    };
  }, [dragState, editor, scrollContainerRef, refreshMetrics, onNotify]);

  if (!editor || !metrics) return null;

  const startHandleDragOrClick = (
    e: React.PointerEvent,
    kind: 'row' | 'col',
    index: number,
    allowDrag: boolean
  ) => {
    e.preventDefault();
    e.stopPropagation();
    cancelHideTimer();

    if (kind === 'col') {
      selectTableColumnByIndex(editor, metrics.tablePos, index);
    } else {
      selectTableRowByIndex(editor, metrics.tablePos, index);
    }

    const startClient = kind === 'col' ? e.clientX : e.clientY;
    const handleRect = (e.currentTarget as HTMLElement).getBoundingClientRect();

    if (allowDrag) {
      const initial: DragReorderState = {
        kind,
        fromIndex: index,
        toIndex: index,
        startClient,
        moved: false,
      };
      dragRef.current = initial;
      setDragState(initial);

      if (quickUpHandlerRef.current) {
        window.removeEventListener('pointerup', quickUpHandlerRef.current);
        quickUpHandlerRef.current = null;
      }
      const onQuickUp = () => {
        window.removeEventListener('pointerup', onQuickUp);
        if (quickUpHandlerRef.current === onQuickUp) {
          quickUpHandlerRef.current = null;
        }
        if (!dragRef.current?.moved) {
          const popX = Math.min(window.innerWidth - 210, Math.max(12, handleRect.left));
          const popY = Math.min(window.innerHeight - 280, Math.max(12, handleRect.bottom + 6));
          setPopover({ kind, index, x: popX, y: popY });
        }
      };
      quickUpHandlerRef.current = onQuickUp;
      window.addEventListener('pointerup', onQuickUp);
    } else {
      const popX = Math.min(window.innerWidth - 210, Math.max(12, handleRect.left));
      const popY = Math.min(window.innerHeight - 240, Math.max(12, handleRect.bottom + 6));
      setPopover({ kind, index, x: popX, y: popY });
    }
  };

  return (
    <div
      data-table-handle-ui="true"
      onPointerEnter={cancelHideTimer}
      onPointerLeave={() => {
        if (!popover && !dragRef.current) scheduleHide();
      }}
      className="hidden md:block pointer-events-none absolute inset-0 z-20 no-print"
    >
      {/* Top Column Handles (click to select + popover, drag horizontally to reorder) */}
      {metrics.cols.map((col) => {
        const isDraggingThis = dragState?.kind === 'col' && dragState.fromIndex === col.index;
        return (
          <button
            key={`col-grip-${col.index}`}
            type="button"
            title="点击选中整列，左右拖拽调整列顺序"
            aria-label={`第 ${col.index + 1} 列操作手柄`}
            onPointerDown={(e) => startHandleDragOrClick(e, 'col', col.index, metrics.cols.length > 1)}
            className="pointer-events-auto absolute flex items-center justify-center rounded-md transition-colors cursor-grab active:cursor-grabbing shadow-xs"
            style={{
              top: `${Math.max(0, metrics.top - 18)}px`,
              left: `${metrics.left + col.start + col.size / 2 - 14}px`,
              width: '28px',
              height: '14px',
              backgroundColor: isDraggingThis ? 'var(--md-accent)' : 'var(--md-surface)',
              color: isDraggingThis ? '#FFFFFF' : 'var(--md-muted)',
              border: '1px solid var(--md-border)',
            }}
          >
            <GripHorizontal className="w-3.5 h-3.5" />
          </button>
        );
      })}

      {/* Left Row Handles (row 0 = header click-select; rows 1..N = click-select + drag vertically to reorder) */}
      {metrics.rows.map((row) => {
        const canDragRow = row.index >= 1 && metrics.rows.length > 2;
        const isDraggingThis = dragState?.kind === 'row' && dragState.fromIndex === row.index;
        return (
          <button
            key={`row-grip-${row.index}`}
            type="button"
            title={row.index === 0 ? '点击选中表头行' : '点击选中整行，上下拖拽调整行顺序'}
            aria-label={`第 ${row.index + 1} 行操作手柄`}
            onPointerDown={(e) => startHandleDragOrClick(e, 'row', row.index, canDragRow)}
            className={`pointer-events-auto absolute flex items-center justify-center rounded-md transition-colors shadow-xs ${
              canDragRow ? 'cursor-grab active:cursor-grabbing' : 'cursor-pointer'
            }`}
            style={{
              top: `${metrics.top + row.start + row.size / 2 - 13}px`,
              left: `${Math.max(2, metrics.left - 18)}px`,
              width: '14px',
              height: '26px',
              backgroundColor: isDraggingThis ? 'var(--md-accent)' : 'var(--md-surface)',
              color: isDraggingThis ? '#FFFFFF' : 'var(--md-muted)',
              border: '1px solid var(--md-border)',
            }}
          >
            <GripVertical className="w-3.5 h-3.5" />
          </button>
        );
      })}

      {/* Live Drag Drop Indicator Line */}
      {dragState?.moved && dragState.kind === 'col' && metrics.cols[dragState.toIndex] && (
        <div
          className="absolute pointer-events-none rounded-full"
          style={{
            top: `${metrics.top - 4}px`,
            left: `${
              metrics.left +
              metrics.cols[dragState.toIndex].start +
              (dragState.toIndex > dragState.fromIndex ? metrics.cols[dragState.toIndex].size : 0) -
              1.5
            }px`,
            width: '3px',
            height: `${metrics.height + 8}px`,
            backgroundColor: 'var(--md-accent)',
          }}
        />
      )}
      {dragState?.moved && dragState.kind === 'row' && metrics.rows[dragState.toIndex] && (
        <div
          className="absolute pointer-events-none rounded-full"
          style={{
            top: `${
              metrics.top +
              metrics.rows[dragState.toIndex].start +
              (dragState.toIndex > dragState.fromIndex ? metrics.rows[dragState.toIndex].size : 0) -
              1.5
            }px`,
            left: `${metrics.left - 4}px`,
            width: `${metrics.width + 8}px`,
            height: '3px',
            backgroundColor: 'var(--md-accent)',
          }}
        />
      )}

      {/* Right Edge Quick "+" Column Append Bar */}
      <button
        type="button"
        title="在右侧新增一列"
        aria-label="在右侧新增一列"
        onClick={(e) => {
          e.preventDefault();
          e.stopPropagation();
          if (appendColAtEndOfTable(editor, metrics.tablePos)) {
            window.requestAnimationFrame(refreshMetrics);
          }
        }}
        className="pointer-events-auto absolute flex items-center justify-center rounded-md opacity-60 hover:opacity-100 transition-opacity cursor-pointer"
        style={{
          top: `${metrics.top}px`,
          left: `${metrics.left + metrics.width + 5}px`,
          width: '18px',
          height: `${metrics.height}px`,
          backgroundColor: 'var(--md-surface)',
          color: 'var(--md-muted)',
          border: '1px dashed var(--md-border)',
        }}
      >
        <Plus className="w-3.5 h-3.5" />
      </button>

      {/* Bottom Edge Quick "+" Row Append Bar */}
      <button
        type="button"
        title="在底部新增一行"
        aria-label="在底部新增一行"
        onClick={(e) => {
          e.preventDefault();
          e.stopPropagation();
          if (appendRowAtEndOfTable(editor, metrics.tablePos)) {
            window.requestAnimationFrame(refreshMetrics);
          }
        }}
        className="pointer-events-auto absolute flex items-center justify-center rounded-md opacity-60 hover:opacity-100 transition-opacity cursor-pointer"
        style={{
          top: `${metrics.top + metrics.height + 5}px`,
          left: `${metrics.left}px`,
          width: `${metrics.width}px`,
          height: '18px',
          backgroundColor: 'var(--md-surface)',
          color: 'var(--md-muted)',
          border: '1px dashed var(--md-border)',
        }}
      >
        <Plus className="w-3.5 h-3.5" />
      </button>

      {/* Quick Popover Menu on Row / Column Handle Click */}
      {popover && (
        <div
          ref={popoverRef}
          data-table-handle-ui="true"
          role="menu"
          aria-label={popover.kind === 'col' ? '列快捷操作菜单' : '行快捷操作菜单'}
          className="pointer-events-auto fixed z-[90] w-48 rounded-xl p-1.5 shadow-2xl text-xs space-y-0.5"
          style={{
            left: `${popover.x}px`,
            top: `${popover.y}px`,
            backgroundColor: 'var(--md-bg)',
            border: '1px solid var(--md-border)',
            color: 'var(--md-text)',
          }}
        >
          {popover.kind === 'col' ? (
            <>
              <div className="px-2 py-1 flex items-center justify-between gap-1">
                <span className="text-[11px]" style={{ color: 'var(--md-muted)' }}>
                  列对齐
                </span>
                <div className="flex items-center gap-0.5">
                  {(
                    [
                      { align: 'left', icon: <AlignLeft className="w-3.5 h-3.5" />, label: '左对齐' },
                      { align: 'center', icon: <AlignCenter className="w-3.5 h-3.5" />, label: '居中对齐' },
                      { align: 'right', icon: <AlignRight className="w-3.5 h-3.5" />, label: '右对齐' },
                    ] as const
                  ).map((item) => (
                    <button
                      key={item.align}
                      type="button"
                      title={item.label}
                      aria-label={item.label}
                      onClick={() => {
                        setColumnAlignmentByIndex(editor, metrics.tablePos, popover.index, item.align);
                        setPopover(null);
                      }}
                      className="p-1.5 rounded-md cursor-pointer hover:opacity-80"
                      style={{ backgroundColor: 'var(--md-surface)' }}
                    >
                      {item.icon}
                    </button>
                  ))}
                </div>
              </div>
              <div className="my-1 h-px" style={{ backgroundColor: 'var(--md-border)' }} />
              <button
                type="button"
                onClick={() => {
                  insertColAt(editor, metrics.tablePos, popover.index, 'before');
                  setPopover(null);
                  window.requestAnimationFrame(refreshMetrics);
                }}
                className="w-full px-2.5 py-1.5 rounded-lg text-left flex items-center gap-2 cursor-pointer hover:opacity-80"
              >
                <Plus className="w-3.5 h-3.5" /> 在左侧插入列
              </button>
              <button
                type="button"
                onClick={() => {
                  insertColAt(editor, metrics.tablePos, popover.index, 'after');
                  setPopover(null);
                  window.requestAnimationFrame(refreshMetrics);
                }}
                className="w-full px-2.5 py-1.5 rounded-lg text-left flex items-center gap-2 cursor-pointer hover:opacity-80"
              >
                <Plus className="w-3.5 h-3.5" /> 在右侧插入列
              </button>
              <button
                type="button"
                onClick={() => {
                  const ok = duplicateTableColumnByIndex(editor, metrics.tablePos, popover.index);
                  if (!ok) onNotify?.('含跨列合并单元格时暂不支持复制整列');
                  setPopover(null);
                  window.requestAnimationFrame(refreshMetrics);
                }}
                className="w-full px-2.5 py-1.5 rounded-lg text-left flex items-center gap-2 cursor-pointer hover:opacity-80"
              >
                <Copy className="w-3.5 h-3.5" /> 复制整列
              </button>
              <button
                type="button"
                disabled={popover.index <= 0}
                onClick={() => {
                  moveTableColumnByIndex(editor, metrics.tablePos, popover.index, popover.index - 1);
                  setPopover(null);
                  window.requestAnimationFrame(refreshMetrics);
                }}
                className="w-full px-2.5 py-1.5 rounded-lg text-left flex items-center gap-2 cursor-pointer disabled:opacity-35 hover:opacity-80"
              >
                <ArrowLeft className="w-3.5 h-3.5" /> 向左移动列
              </button>
              <button
                type="button"
                disabled={popover.index >= metrics.cols.length - 1}
                onClick={() => {
                  moveTableColumnByIndex(editor, metrics.tablePos, popover.index, popover.index + 1);
                  setPopover(null);
                  window.requestAnimationFrame(refreshMetrics);
                }}
                className="w-full px-2.5 py-1.5 rounded-lg text-left flex items-center gap-2 cursor-pointer disabled:opacity-35 hover:opacity-80"
              >
                <ArrowRight className="w-3.5 h-3.5" /> 向右移动列
              </button>
              <button
                type="button"
                onClick={() => {
                  selectTableColumnByIndex(editor, metrics.tablePos, popover.index);
                  clearSelectedTableCells(editor);
                  setPopover(null);
                }}
                className="w-full px-2.5 py-1.5 rounded-lg text-left flex items-center gap-2 cursor-pointer hover:opacity-80"
              >
                <Eraser className="w-3.5 h-3.5" /> 清空列内容
              </button>
              <div className="my-1 h-px" style={{ backgroundColor: 'var(--md-border)' }} />
              <button
                type="button"
                onClick={() => {
                  deleteColAt(editor, metrics.tablePos, popover.index);
                  setPopover(null);
                  window.requestAnimationFrame(refreshMetrics);
                }}
                className="w-full px-2.5 py-1.5 rounded-lg text-left flex items-center gap-2 text-red-600 dark:text-red-400 cursor-pointer hover:opacity-80"
              >
                <Trash2 className="w-3.5 h-3.5" /> 删除当前列
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                disabled={popover.index === 0}
                onClick={() => {
                  insertRowAt(editor, metrics.tablePos, popover.index, 'before');
                  setPopover(null);
                  window.requestAnimationFrame(refreshMetrics);
                }}
                className="w-full px-2.5 py-1.5 rounded-lg text-left flex items-center gap-2 cursor-pointer disabled:opacity-35 hover:opacity-80"
              >
                <Plus className="w-3.5 h-3.5" /> 在上方插入行
              </button>
              <button
                type="button"
                onClick={() => {
                  insertRowAt(editor, metrics.tablePos, popover.index, 'after');
                  setPopover(null);
                  window.requestAnimationFrame(refreshMetrics);
                }}
                className="w-full px-2.5 py-1.5 rounded-lg text-left flex items-center gap-2 cursor-pointer hover:opacity-80"
              >
                <Plus className="w-3.5 h-3.5" /> 在下方插入行
              </button>
              <button
                type="button"
                onClick={() => {
                  const ok = duplicateTableRowByIndex(editor, metrics.tablePos, popover.index);
                  if (!ok) onNotify?.('含跨行合并单元格时暂不支持复制整行');
                  setPopover(null);
                  window.requestAnimationFrame(refreshMetrics);
                }}
                className="w-full px-2.5 py-1.5 rounded-lg text-left flex items-center gap-2 cursor-pointer hover:opacity-80"
              >
                <Copy className="w-3.5 h-3.5" /> 复制整行
              </button>
              <button
                type="button"
                disabled={popover.index <= 1}
                onClick={() => {
                  moveTableRowByIndex(editor, metrics.tablePos, popover.index, popover.index - 1);
                  setPopover(null);
                  window.requestAnimationFrame(refreshMetrics);
                }}
                className="w-full px-2.5 py-1.5 rounded-lg text-left flex items-center gap-2 cursor-pointer disabled:opacity-35 hover:opacity-80"
              >
                <ArrowUp className="w-3.5 h-3.5" /> 上移一行
              </button>
              <button
                type="button"
                disabled={popover.index < 1 || popover.index >= metrics.rows.length - 1}
                onClick={() => {
                  moveTableRowByIndex(editor, metrics.tablePos, popover.index, popover.index + 1);
                  setPopover(null);
                  window.requestAnimationFrame(refreshMetrics);
                }}
                className="w-full px-2.5 py-1.5 rounded-lg text-left flex items-center gap-2 cursor-pointer disabled:opacity-35 hover:opacity-80"
              >
                <ArrowDown className="w-3.5 h-3.5" /> 下移一行
              </button>
              <button
                type="button"
                onClick={() => {
                  selectTableRowByIndex(editor, metrics.tablePos, popover.index);
                  clearSelectedTableCells(editor);
                  setPopover(null);
                }}
                className="w-full px-2.5 py-1.5 rounded-lg text-left flex items-center gap-2 cursor-pointer hover:opacity-80"
              >
                <Eraser className="w-3.5 h-3.5" /> 清空行内容
              </button>
              <div className="my-1 h-px" style={{ backgroundColor: 'var(--md-border)' }} />
              <button
                type="button"
                onClick={() => {
                  deleteRowAt(editor, metrics.tablePos, popover.index);
                  setPopover(null);
                  window.requestAnimationFrame(refreshMetrics);
                }}
                className="w-full px-2.5 py-1.5 rounded-lg text-left flex items-center gap-2 text-red-600 dark:text-red-400 cursor-pointer hover:opacity-80"
              >
                <Trash2 className="w-3.5 h-3.5" /> 删除当前行
              </button>
            </>
          )}
        </div>
      )}
    </div>
  );
};
