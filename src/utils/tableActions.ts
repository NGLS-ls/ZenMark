import type { Editor } from '@tiptap/react';
import {
  CellSelection,
  TableMap,
  findTable,
  isInTable,
  moveTableColumn,
  moveTableRow,
  selectedRect,
} from '@tiptap/pm/tables';
import type { Node as ProseMirrorNode } from '@tiptap/pm/model';

export type TableAlign = 'left' | 'center' | 'right';

export interface ActiveTableInfo {
  inTable: boolean;
  align: TableAlign | null;
  canMerge: boolean;
  canSplit: boolean;
  rowIndex: number;
  colIndex: number;
  rowCount: number;
  colCount: number;
  canMoveRowUp: boolean;
  canMoveRowDown: boolean;
  canMoveColLeft: boolean;
  canMoveColRight: boolean;
  tablePos: number | null;
}

export const EMPTY_TABLE_INFO: ActiveTableInfo = {
  inTable: false,
  align: null,
  canMerge: false,
  canSplit: false,
  rowIndex: -1,
  colIndex: -1,
  rowCount: 0,
  colCount: 0,
  canMoveRowUp: false,
  canMoveRowDown: false,
  canMoveColLeft: false,
  canMoveColRight: false,
  tablePos: null,
};

function normalizeAlign(raw: unknown): TableAlign | null {
  const s = String(raw || '').trim().toLowerCase();
  if (s === 'left' || s === 'center' || s === 'right') return s;
  return null;
}

/**
 * Inspect the currently focused table in TipTap/ProseMirror and compute toolbar & contextual capabilities.
 */
export function getActiveTableInfo(editor: Editor | null): ActiveTableInfo {
  if (!editor || editor.isDestroyed) return EMPTY_TABLE_INFO;
  const { state } = editor;
  if (!isInTable(state)) return EMPTY_TABLE_INFO;

  try {
    const rect = selectedRect(state);
    const map = rect.map;
    const tablePos = rect.tableStart - 1;

    // Determine active column alignment from header cell (row 0) or current cell (unified on TipTap native `align`)
    let align: TableAlign | null = null;
    const headerOffset = map.map[rect.left];
    if (headerOffset !== undefined) {
      const headerCell = rect.table.nodeAt(headerOffset);
      align = normalizeAlign(headerCell?.attrs?.align ?? headerCell?.attrs?.textAlign);
    }
    if (!align) {
      const activeOffset = map.map[rect.top * map.width + rect.left];
      if (activeOffset !== undefined) {
        const activeCell = rect.table.nodeAt(activeOffset);
        align = normalizeAlign(activeCell?.attrs?.align ?? activeCell?.attrs?.textAlign);
      }
    }

    const rowSpan = rect.bottom - rect.top;
    const colSpan = rect.right - rect.left;
    const singleRow = rowSpan === 1;
    const singleCol = colSpan === 1;

    return {
      inTable: true,
      align,
      canMerge: editor.can().mergeCells(),
      canSplit: editor.can().splitCell(),
      rowIndex: rect.top,
      colIndex: rect.left,
      rowCount: map.height,
      colCount: map.width,
      // Keep header row (index 0) anchored; body rows (1..N-1) move freely
      canMoveRowUp: singleRow && rect.top > 1,
      canMoveRowDown: singleRow && rect.top >= 1 && rect.top < map.height - 1,
      canMoveColLeft: singleCol && rect.left > 0,
      canMoveColRight: singleCol && rect.left < map.width - 1,
      tablePos,
    };
  } catch {
    return EMPTY_TABLE_INFO;
  }
}

/**
 * Insert a brand-new table whose columns default to `center` alignment (consensus decision).
 */
export function insertDefaultCenteredTable(editor: Editor, rows = 3, cols = 3): boolean {
  const safeRows = Math.max(2, Math.min(20, Math.round(rows)));
  const safeCols = Math.max(1, Math.min(12, Math.round(cols)));
  const ok = editor
    .chain()
    .focus()
    .insertTable({ rows: safeRows, cols: safeCols, withHeaderRow: true })
    .run();
  if (!ok) return false;

  const { state } = editor;
  const found = findTable(state.selection.$from);
  if (!found) return true;

  const map = TableMap.get(found.node);
  const tr = state.tr;
  const visited = new Set<number>();
  for (let i = 0; i < map.map.length; i++) {
    const cellOffset = map.map[i];
    if (visited.has(cellOffset)) continue;
    visited.add(cellOffset);
    const cell = found.node.nodeAt(cellOffset);
    if (!cell) continue;
    tr.setNodeMarkup(found.start + cellOffset, undefined, {
      ...cell.attrs,
      align: 'center',
    });
  }
  editor.view.dispatch(tr);
  return true;
}

/**
 * Apply column-level horizontal alignment (`left` / `center` / `right`) to all cells in a column range.
 */
export function setColumnRangeAlignment(
  editor: Editor,
  tablePos: number,
  leftCol: number,
  rightColExclusive: number,
  align: TableAlign
): boolean {
  const { state } = editor;
  const tableNode = state.doc.nodeAt(tablePos);
  if (!tableNode || tableNode.type.name !== 'table') return false;

  const tableStart = tablePos + 1;
  const map = TableMap.get(tableNode);
  const visited = new Set<number>();
  const tr = state.tr;

  const startC = Math.max(0, leftCol);
  const endC = Math.min(map.width, rightColExclusive);

  for (let r = 0; r < map.height; r++) {
    for (let c = startC; c < endC; c++) {
      const cellOffset = map.map[r * map.width + c];
      if (cellOffset === undefined || visited.has(cellOffset)) continue;
      visited.add(cellOffset);
      const cell = tableNode.nodeAt(cellOffset);
      if (!cell) continue;
      tr.setNodeMarkup(tableStart + cellOffset, undefined, {
        ...cell.attrs,
        align,
      });
    }
  }

  if (tr.docChanged) {
    editor.view.dispatch(tr);
  }
  return true;
}

export function setActiveColumnAlignment(editor: Editor, align: TableAlign): boolean {
  const { state } = editor;
  if (!isInTable(state)) return false;
  try {
    const rect = selectedRect(state);
    return setColumnRangeAlignment(editor, rect.tableStart - 1, rect.left, rect.right, align);
  } catch {
    return false;
  }
}

export function setColumnAlignmentByIndex(
  editor: Editor,
  tablePos: number,
  colIndex: number,
  align: TableAlign
): boolean {
  return setColumnRangeAlignment(editor, tablePos, colIndex, colIndex + 1, align);
}

/**
 * Select an entire row or column inside the specified table using ProseMirror CellSelection.
 */
export function selectTableRowByIndex(editor: Editor, tablePos: number, rowIndex: number): boolean {
  const { state } = editor;
  const tableNode = state.doc.nodeAt(tablePos);
  if (!tableNode || tableNode.type.name !== 'table') return false;

  const map = TableMap.get(tableNode);
  if (rowIndex < 0 || rowIndex >= map.height) return false;
  const tableStart = tablePos + 1;

  const firstOffset = map.map[rowIndex * map.width];
  const lastOffset = map.map[rowIndex * map.width + (map.width - 1)];
  if (firstOffset === undefined || lastOffset === undefined) return false;

  try {
    const $anchor = state.doc.resolve(tableStart + firstOffset);
    const $head = state.doc.resolve(tableStart + lastOffset);
    const sel = CellSelection.rowSelection($anchor, $head);
    editor.view.dispatch(state.tr.setSelection(sel));
    editor.commands.focus();
    return true;
  } catch {
    return false;
  }
}

export function selectTableColumnByIndex(editor: Editor, tablePos: number, colIndex: number): boolean {
  const { state } = editor;
  const tableNode = state.doc.nodeAt(tablePos);
  if (!tableNode || tableNode.type.name !== 'table') return false;

  const map = TableMap.get(tableNode);
  if (colIndex < 0 || colIndex >= map.width) return false;
  const tableStart = tablePos + 1;

  const firstOffset = map.map[colIndex];
  const lastOffset = map.map[(map.height - 1) * map.width + colIndex];
  if (firstOffset === undefined || lastOffset === undefined) return false;

  try {
    const $anchor = state.doc.resolve(tableStart + firstOffset);
    const $head = state.doc.resolve(tableStart + lastOffset);
    const sel = CellSelection.colSelection($anchor, $head);
    editor.view.dispatch(state.tr.setSelection(sel));
    editor.commands.focus();
    return true;
  } catch {
    return false;
  }
}

function focusCellAt(editor: Editor, tablePos: number, rowIndex: number, colIndex: number): boolean {
  const { state } = editor;
  const tableNode = state.doc.nodeAt(tablePos);
  if (!tableNode || tableNode.type.name !== 'table') return false;
  const map = TableMap.get(tableNode);
  const safeR = Math.max(0, Math.min(map.height - 1, rowIndex));
  const safeC = Math.max(0, Math.min(map.width - 1, colIndex));
  const cellOffset = map.map[safeR * map.width + safeC];
  if (cellOffset === undefined) return false;
  const targetPos = tablePos + 1 + cellOffset + 1;
  editor.chain().focus().setTextSelection(targetPos).run();
  return true;
}

/**
 * Move a body row (`fromRow >= 1`) to `toRow >= 1` using ProseMirror's native `moveTableRow`.
 * Keeps header row (index 0) anchored so GFM table structure stays intact.
 */
export function moveTableRowByIndex(
  editor: Editor,
  tablePos: number,
  fromRow: number,
  toRow: number
): boolean {
  if (fromRow === toRow || fromRow < 1 || toRow < 1) return false;
  const { state } = editor;
  const tableNode = state.doc.nodeAt(tablePos);
  if (!tableNode || tableNode.type.name !== 'table') return false;
  const map = TableMap.get(tableNode);
  if (fromRow >= map.height || toRow >= map.height) return false;

  return moveTableRow({ from: fromRow, to: toRow, pos: tablePos + 1, select: true })(
    editor.state,
    editor.view.dispatch
  );
}

/**
 * Move a column (`fromCol`) to `toCol` using ProseMirror's native `moveTableColumn`.
 */
export function moveTableColumnByIndex(
  editor: Editor,
  tablePos: number,
  fromCol: number,
  toCol: number
): boolean {
  if (fromCol === toCol || fromCol < 0 || toCol < 0) return false;
  const { state } = editor;
  const tableNode = state.doc.nodeAt(tablePos);
  if (!tableNode || tableNode.type.name !== 'table') return false;
  const map = TableMap.get(tableNode);
  if (fromCol >= map.width || toCol >= map.width) return false;

  return moveTableColumn({ from: fromCol, to: toCol, pos: tablePos + 1, select: true })(
    editor.state,
    editor.view.dispatch
  );
}

export function moveActiveRow(editor: Editor, delta: -1 | 1): boolean {
  const info = getActiveTableInfo(editor);
  if (!info.inTable || info.tablePos === null) return false;
  const target = info.rowIndex + delta;
  return moveTableRowByIndex(editor, info.tablePos, info.rowIndex, target);
}

export function moveActiveColumn(editor: Editor, delta: -1 | 1): boolean {
  const info = getActiveTableInfo(editor);
  if (!info.inTable || info.tablePos === null) return false;
  const target = info.colIndex + delta;
  return moveTableColumnByIndex(editor, info.tablePos, info.colIndex, target);
}

/**
 * Clear text content inside all currently selected cells without removing the table structure.
 */
export function clearSelectedTableCells(editor: Editor): boolean {
  const { state } = editor;
  if (!isInTable(state)) return false;
  try {
    const rect = selectedRect(state);
    const map = rect.map;
    const tableStart = rect.tableStart;
    const paragraphType = state.schema.nodes.paragraph;
    if (!paragraphType) return false;

    // Collect unique cell positions in reverse order so replacing content never shifts earlier offsets
    const cellPositions: Array<{ pos: number; node: ProseMirrorNode }> = [];
    const visited = new Set<number>();
    for (let r = rect.top; r < rect.bottom; r++) {
      for (let c = rect.left; c < rect.right; c++) {
        const offset = map.map[r * map.width + c];
        if (offset === undefined || visited.has(offset)) continue;
        visited.add(offset);
        const node = rect.table.nodeAt(offset);
        if (node) {
          cellPositions.push({ pos: tableStart + offset, node });
        }
      }
    }

    cellPositions.sort((a, b) => b.pos - a.pos);
    const tr = state.tr;
    for (const item of cellPositions) {
      const emptyCell = item.node.type.create(item.node.attrs, paragraphType.create());
      tr.replaceWith(item.pos, item.pos + item.node.nodeSize, emptyCell);
    }
    if (tr.docChanged) {
      editor.view.dispatch(tr);
    }
    return true;
  } catch {
    return false;
  }
}

/**
 * Duplicate a row directly below `rowIndex` (when duplicating row 0 header, copies cells as body `tableCell`).
 */
export function duplicateTableRowByIndex(editor: Editor, tablePos: number, rowIndex: number): boolean {
  const { state } = editor;
  const tableNode = state.doc.nodeAt(tablePos);
  if (!tableNode || tableNode.type.name !== 'table') return false;
  if (rowIndex < 0 || rowIndex >= tableNode.childCount) return false;

  const sourceRow = tableNode.child(rowIndex);
  // Check for rowspan > 1 inside source row; avoid broken grid geometry
  let hasRowSpan = false;
  sourceRow.forEach((cell) => {
    if (Number(cell.attrs?.rowspan || 1) > 1) hasRowSpan = true;
  });
  if (hasRowSpan) return false;

  const cellType = state.schema.nodes.tableCell;
  const clonedCells: ProseMirrorNode[] = [];
  sourceRow.forEach((cell) => {
    if (rowIndex === 0 && cellType && cell.type.name === 'tableHeader') {
      clonedCells.push(cellType.create({ ...cell.attrs }, cell.content));
    } else {
      clonedCells.push(cell.copy(cell.content));
    }
  });
  const clonedRow = sourceRow.type.create(sourceRow.attrs, clonedCells);

  // Compute position right after sourceRow
  let insertPos = tablePos + 1;
  for (let i = 0; i <= rowIndex; i++) {
    insertPos += tableNode.child(i).nodeSize;
  }
  const tr = state.tr.insert(insertPos, clonedRow);
  editor.view.dispatch(tr);
  return true;
}

/**
 * Duplicate column `colIndex` to its right (supports unmerged columns cleanly).
 */
export function duplicateTableColumnByIndex(
  editor: Editor,
  tablePos: number,
  colIndex: number
): boolean {
  const { state } = editor;
  const tableNode = state.doc.nodeAt(tablePos);
  if (!tableNode || tableNode.type.name !== 'table') return false;
  const map = TableMap.get(tableNode);
  if (colIndex < 0 || colIndex >= map.width) return false;

  // Reject duplicating a column that cuts through a merged colspan
  for (let r = 0; r < map.height; r++) {
    const offset = map.map[r * map.width + colIndex];
    const cell = tableNode.nodeAt(offset);
    if (!cell || Number(cell.attrs?.colspan || 1) > 1) return false;
  }

  // Insert cloned cells row-by-row in reverse order so offsets remain valid
  const insertions: Array<{ pos: number; node: ProseMirrorNode }> = [];
  const tableStart = tablePos + 1;
  const visited = new Set<number>();
  for (let r = 0; r < map.height; r++) {
    const offset = map.map[r * map.width + colIndex];
    if (visited.has(offset)) continue;
    visited.add(offset);
    const cell = tableNode.nodeAt(offset);
    if (!cell) continue;
    insertions.push({
      pos: tableStart + offset + cell.nodeSize,
      node: cell.copy(cell.content),
    });
  }

  insertions.sort((a, b) => b.pos - a.pos);
  const tr = state.tr;
  for (const ins of insertions) {
    tr.insert(ins.pos, ins.node);
  }
  if (tr.docChanged) {
    editor.view.dispatch(tr);
  }
  return true;
}

/**
 * Truly equalize all column widths across the table to uniform pixel widths fitting the container
 * without triggering unexpected horizontal overflow (falls back to clearing colwidth if unmounted).
 */
export function equalizeTableColumnWidths(editor: Editor, explicitTablePos?: number | null): boolean {
  const { state } = editor;
  let tablePos = explicitTablePos ?? null;
  if (tablePos === null) {
    const found = findTable(state.selection.$from);
    if (!found) return false;
    tablePos = found.pos;
  }

  const tableNode = state.doc.nodeAt(tablePos);
  if (!tableNode || tableNode.type.name !== 'table') return false;

  const tableStart = tablePos + 1;
  const map = TableMap.get(tableNode);
  if (map.width <= 0) return false;

  // Compute equal target pixel width based on the table wrapper's inner available width
  let equalColWidth: number | null = null;
  try {
    const domNode = editor.view.nodeDOM(tablePos) as HTMLElement | null;
    const wrapper = domNode?.classList?.contains('tableWrapper')
      ? domNode
      : (domNode?.closest?.('.tableWrapper') as HTMLElement | null);
    if (wrapper) {
      const style = window.getComputedStyle(wrapper);
      const padL = parseFloat(style.paddingLeft || '0') || 0;
      const padR = parseFloat(style.paddingRight || '0') || 0;
      const innerWidth = Math.max(0, wrapper.clientWidth - padL - padR - 2);
      if (innerWidth > 0) {
        equalColWidth = Math.max(64, Math.floor(innerWidth / map.width));
      }
    } else if (domNode) {
      const rectWidth = domNode.getBoundingClientRect().width;
      if (rectWidth > 0) {
        equalColWidth = Math.max(64, Math.floor(rectWidth / map.width));
      }
    }
  } catch {
    equalColWidth = null;
  }

  const visited = new Set<number>();
  const tr = state.tr;

  for (let i = 0; i < map.map.length; i++) {
    const offset = map.map[i];
    if (visited.has(offset)) continue;
    visited.add(offset);
    const cell = tableNode.nodeAt(offset);
    if (!cell) continue;
    const colspan = Math.max(1, Number(cell.attrs?.colspan || 1));
    const nextColwidth =
      equalColWidth !== null ? Array.from({ length: colspan }, () => equalColWidth) : null;
    tr.setNodeMarkup(tableStart + offset, undefined, {
      ...cell.attrs,
      colwidth: nextColwidth,
    });
  }

  if (tr.docChanged) {
    editor.view.dispatch(tr);
  }
  return true;
}

/**
 * Auto-fit a specific column's width based on the rendered text content inside `tableEl`
 * (triggered when double-clicking a column vertical resize divider).
 */
export function autoFitTableColumnWidth(
  editor: Editor,
  tablePos: number,
  colIndex: number,
  tableEl: HTMLTableElement
): boolean {
  const { state } = editor;
  const tableNode = state.doc.nodeAt(tablePos);
  if (!tableNode || tableNode.type.name !== 'table') return false;

  const map = TableMap.get(tableNode);
  if (colIndex < 0 || colIndex >= map.width) return false;

  // Measure widest non-merged cell text in the target column using an offscreen canvas/span metric
  const rows = Array.from(tableEl.rows);
  let maxNeeded = 88;
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  const computed = window.getComputedStyle(tableEl);
  if (ctx) {
    ctx.font = `${computed.fontWeight || '400'} ${computed.fontSize || '15px'} ${computed.fontFamily || 'sans-serif'}`;
  }

  for (const row of rows) {
    let visualCol = 0;
    for (const cellEl of Array.from(row.cells)) {
      const span = cellEl.colSpan || 1;
      if (visualCol === colIndex && span === 1) {
        const text = (cellEl.innerText || cellEl.textContent || '').trim();
        const longestLine = text.split(/\r?\n/).reduce((best, line) => (line.length > best.length ? line : best), '');
        if (ctx && longestLine) {
          const measured = Math.ceil(ctx.measureText(longestLine).width) + 34;
          if (measured > maxNeeded) maxNeeded = measured;
        } else {
          const approx = Math.ceil(longestLine.length * 11) + 34;
          if (approx > maxNeeded) maxNeeded = approx;
        }
        break;
      }
      visualCol += span;
    }
  }

  const targetWidth = Math.max(76, Math.min(480, Math.round(maxNeeded)));

  // Snapshot current visual widths for sibling columns so table-layout: fixed stays stable
  const colWidths: number[] = [];
  const firstRow = rows[0];
  if (firstRow) {
    for (const cellEl of Array.from(firstRow.cells)) {
      const span = cellEl.colSpan || 1;
      const w = Math.max(72, Math.round(cellEl.getBoundingClientRect().width / span));
      for (let k = 0; k < span; k++) colWidths.push(w);
    }
  }
  while (colWidths.length < map.width) colWidths.push(120);
  colWidths[colIndex] = targetWidth;

  const tableStart = tablePos + 1;
  const visited = new Set<number>();
  const tr = state.tr;

  for (let r = 0; r < map.height; r++) {
    for (let c = 0; c < map.width; c++) {
      const offset = map.map[r * map.width + c];
      if (visited.has(offset)) continue;
      visited.add(offset);
      const cell = tableNode.nodeAt(offset);
      if (!cell) continue;
      const colspan = Math.max(1, Number(cell.attrs?.colspan || 1));
      const slice = colWidths.slice(c, c + colspan);
      tr.setNodeMarkup(tableStart + offset, undefined, {
        ...cell.attrs,
        colwidth: slice,
      });
    }
  }

  if (tr.docChanged) {
    editor.view.dispatch(tr);
  }
  return true;
}

/**
 * Append a new row at the bottom of the specified table (inheriting column alignments).
 */
export function appendRowAtEndOfTable(editor: Editor, tablePos: number): boolean {
  const { state } = editor;
  const tableNode = state.doc.nodeAt(tablePos);
  if (!tableNode || tableNode.type.name !== 'table') return false;
  const map = TableMap.get(tableNode);
  if (!focusCellAt(editor, tablePos, map.height - 1, 0)) return false;
  return editor.chain().focus().addRowAfter().run();
}

/**
 * Append a new column at the right edge of the specified table (default center alignment).
 */
export function appendColAtEndOfTable(editor: Editor, tablePos: number): boolean {
  const { state } = editor;
  const tableNode = state.doc.nodeAt(tablePos);
  if (!tableNode || tableNode.type.name !== 'table') return false;
  const map = TableMap.get(tableNode);
  if (!focusCellAt(editor, tablePos, 0, map.width - 1)) return false;
  const ok = editor.chain().focus().addColumnAfter().run();
  if (ok) {
    // New column defaults to center alignment
    setColumnAlignmentByIndex(editor, tablePos, map.width, 'center');
  }
  return ok;
}

export function insertRowAt(
  editor: Editor,
  tablePos: number,
  rowIndex: number,
  position: 'before' | 'after'
): boolean {
  if (!focusCellAt(editor, tablePos, rowIndex, 0)) return false;
  return position === 'before'
    ? editor.chain().focus().addRowBefore().run()
    : editor.chain().focus().addRowAfter().run();
}

export function deleteRowAt(editor: Editor, tablePos: number, rowIndex: number): boolean {
  if (!focusCellAt(editor, tablePos, rowIndex, 0)) return false;
  return editor.chain().focus().deleteRow().run();
}

export function insertColAt(
  editor: Editor,
  tablePos: number,
  colIndex: number,
  position: 'before' | 'after'
): boolean {
  if (!focusCellAt(editor, tablePos, 0, colIndex)) return false;
  const ok =
    position === 'before'
      ? editor.chain().focus().addColumnBefore().run()
      : editor.chain().focus().addColumnAfter().run();
  if (ok) {
    const insertedCol = position === 'before' ? colIndex : colIndex + 1;
    setColumnAlignmentByIndex(editor, tablePos, insertedCol, 'center');
  }
  return ok;
}

export function deleteColAt(editor: Editor, tablePos: number, colIndex: number): boolean {
  if (!focusCellAt(editor, tablePos, 0, colIndex)) return false;
  return editor.chain().focus().deleteColumn().run();
}
