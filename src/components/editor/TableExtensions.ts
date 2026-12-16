import { Table } from '@tiptap/extension-table';
import TableCell from '@tiptap/extension-table-cell';
import TableHeader from '@tiptap/extension-table-header';
import { goToNextCell, isInTable } from '@tiptap/pm/tables';

function parseTextAlignAttr(element: HTMLElement): 'left' | 'center' | 'right' | null {
  const raw = (element.style?.textAlign || element.getAttribute('align') || '').trim().toLowerCase();
  if (raw === 'left' || raw === 'center' || raw === 'right') return raw;
  return null;
}

export const CustomTableHeader = TableHeader.extend({
  addAttributes() {
    return {
      ...this.parent?.(),
      textAlign: {
        default: null,
        parseHTML: (element) => parseTextAlignAttr(element),
        renderHTML: (attributes) => {
          if (!attributes.textAlign) return {};
          return { style: `text-align: ${attributes.textAlign}` };
        },
      },
    };
  },
});

export const CustomTableCell = TableCell.extend({
  addAttributes() {
    return {
      ...this.parent?.(),
      textAlign: {
        default: null,
        parseHTML: (element) => parseTextAlignAttr(element),
        renderHTML: (attributes) => {
          if (!attributes.textAlign) return {};
          return { style: `text-align: ${attributes.textAlign}` };
        },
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
