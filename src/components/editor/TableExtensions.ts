import { Table } from '@tiptap/extension-table';
import TableCell from '@tiptap/extension-table-cell';
import TableHeader from '@tiptap/extension-table-header';
import { goToNextCell, isInTable } from '@tiptap/pm/tables';

function parseColwidthAttr(element: HTMLElement): number[] | null {
  const raw = element.getAttribute('colwidth') || element.getAttribute('data-colwidth');
  if (raw) {
    const parsed = raw
      .split(',')
      .map((w) => parseInt(w.trim(), 10))
      .filter((n) => Number.isFinite(n) && n > 0);
    if (parsed.length > 0) return parsed;
  }
  const row = element.parentElement;
  const table = element.closest('table');
  if (row && table) {
    const cellIndex = Array.from(row.children).indexOf(element);
    const colEl = table.querySelectorAll('colgroup > col')[cellIndex];
    const widthAttr = colEl?.getAttribute('width');
    if (widthAttr) {
      const n = parseInt(widthAttr, 10);
      if (Number.isFinite(n) && n > 0) return [n];
    }
  }
  return null;
}

/**
 * Reuse TipTap 3.35's native `align` attribute (no duplicate textAlign field)
 * and extend `colwidth.parseHTML` to accept both standard `colwidth` and legacy `data-colwidth`.
 */
export const CustomTableHeader = TableHeader.extend({
  addAttributes() {
    const parentAttrs = this.parent?.() ?? {};
    return {
      ...parentAttrs,
      colwidth: {
        ...(parentAttrs.colwidth ?? {}),
        default: null,
        parseHTML: (element: HTMLElement) => parseColwidthAttr(element),
      },
    };
  },
});

export const CustomTableCell = TableCell.extend({
  addAttributes() {
    const parentAttrs = this.parent?.() ?? {};
    return {
      ...parentAttrs,
      colwidth: {
        ...(parentAttrs.colwidth ?? {}),
        default: null,
        parseHTML: (element: HTMLElement) => parseColwidthAttr(element),
      },
    };
  },
});

/**
 * Enhanced TipTap Table extension:
 * - Resizable columns (`resizable: true`, `cellMinWidth: 64`)
 * - Keyboard flow:
 *   - `Tab`: jump to next cell; when already at the very last cell, auto-append a new row & focus its first cell
 *   - `Shift-Tab`: jump to previous cell
 *   - `Shift-Enter`: insert in-cell line break (`hardBreak` -> `<br>`)
 */
export const CustomTable = Table.extend({
  addKeyboardShortcuts() {
    return {
      ...this.parent?.(),
      Tab: () => {
        if (!isInTable(this.editor.state)) return false;
        if (goToNextCell(1)(this.editor.state, this.editor.view.dispatch)) {
          return true;
        }
        // Already at the last cell: auto-add a new row and move cursor to the first cell of the new row
        if (this.editor.commands.addRowAfter()) {
          goToNextCell(1)(this.editor.state, this.editor.view.dispatch);
          return true;
        }
        return false;
      },
      'Shift-Tab': () => {
        if (!isInTable(this.editor.state)) return false;
        return goToNextCell(-1)(this.editor.state, this.editor.view.dispatch);
      },
      'Shift-Enter': () => {
        if (!isInTable(this.editor.state)) return false;
        return this.editor.commands.setHardBreak();
      },
    };
  },
}).configure({
  resizable: true,
  cellMinWidth: 64,
  handleWidth: 6,
  lastColumnResizable: true,
});
