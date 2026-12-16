import type { ShortcutActionId, ShortcutMap } from '../types/editor';

export interface ShortcutMeta {
  id: ShortcutActionId;
  label: string;
  category: '文档与视图' | '格式编辑' | '插入与导出';
}

export const SHORTCUT_METADATA: ShortcutMeta[] = [
  { id: 'saveSync', label: '立即保存 / 云端同步', category: '文档与视图' },
  { id: 'newDoc', label: '新建文档', category: '文档与视图' },
  { id: 'togglePreview', label: '切换编辑 / 分屏 / 预览', category: '文档与视图' },
  { id: 'toggleDarkMode', label: '切换深色 / 浅色模式', category: '文档与视图' },
  { id: 'toggleFocusMode', label: '切换专注写作模式', category: '文档与视图' },
  { id: 'findReplace', label: '查找与替换', category: '文档与视图' },
  { id: 'bold', label: '加粗文本', category: '格式编辑' },
  { id: 'italic', label: '斜体文本', category: '格式编辑' },
  { id: 'inlineCode', label: '行内代码', category: '格式编辑' },
  { id: 'codeBlock', label: '插入代码块', category: '插入与导出' },
  { id: 'insertLink', label: '插入超链接', category: '插入与导出' },
  { id: 'insertDiagram', label: '打开图表构建器', category: '插入与导出' },
  { id: 'exportMarkdown', label: '导出 .md 文件', category: '插入与导出' },
];

export const DEFAULT_SHORTCUTS: ShortcutMap = {
  saveSync: 'Ctrl+S',
  newDoc: 'Alt+N',
  bold: 'Ctrl+B',
  italic: 'Ctrl+I',
  inlineCode: 'Ctrl+E',
  codeBlock: 'Ctrl+Shift+K',
  insertLink: 'Ctrl+K',
  insertDiagram: 'Ctrl+Shift+D',
  togglePreview: 'Ctrl+Shift+P',
  toggleDarkMode: 'Ctrl+Shift+L',
  toggleFocusMode: 'Ctrl+Shift+Z',
  findReplace: 'Ctrl+F',
  exportMarkdown: 'Ctrl+Shift+E',
};

const MODIFIER_KEYS = new Set(['Control', 'Meta', 'Shift', 'Alt']);

export function normalizeKeyName(key: string): string {
  if (key === ' ') return 'Space';
  if (key.length === 1) return key.toUpperCase();
  if (key === 'Escape') return 'Esc';
  return key;
}

export function formatKeyboardEvent(event: {
  key: string;
  ctrlKey: boolean;
  metaKey: boolean;
  shiftKey: boolean;
  altKey: boolean;
}): string | null {
  if (MODIFIER_KEYS.has(event.key)) return null;
  const parts: string[] = [];
  if (event.ctrlKey || event.metaKey) parts.push('Ctrl');
  if (event.altKey) parts.push('Alt');
  if (event.shiftKey) parts.push('Shift');
  const mainKey = normalizeKeyName(event.key);
  if (parts.length === 0 && (mainKey.length === 1 || mainKey === 'Space')) {
    return null; // Require at least one modifier for printable keys & Space
  }
  if (parts.length === 1 && parts[0] === 'Shift' && mainKey.length === 1) {
    return null; // Do not hijack Shift+<letter> normal typing
  }
  parts.push(mainKey);
  return parts.join('+');
}

export function normalizeShortcutString(combo?: string | null): string {
  if (typeof combo !== 'string' || !combo.trim()) return '';
  // Preserve literal '+' key (e.g. "Ctrl++") before splitting on '+'
  const sentinel = combo.trim().replace(/\+\s*\+$/, '+__PLUS__');
  const raw = sentinel
    .split('+')
    .map((p) => (p.trim() === '__PLUS__' ? '+' : p.trim()))
    .filter(Boolean);
  const hasCtrl = raw.some((p) => p.toLowerCase() === 'ctrl' || p.toLowerCase() === 'cmd' || p.toLowerCase() === 'meta');
  const hasAlt = raw.some((p) => p.toLowerCase() === 'alt' || p.toLowerCase() === 'option');
  const hasShift = raw.some((p) => p.toLowerCase() === 'shift');
  const key = raw.find(
    (p) => !['ctrl', 'cmd', 'meta', 'alt', 'option', 'shift'].includes(p.toLowerCase())
  );
  if (!key) return '';
  const ordered: string[] = [];
  if (hasCtrl) ordered.push('Ctrl');
  if (hasAlt) ordered.push('Alt');
  if (hasShift) ordered.push('Shift');
  ordered.push(normalizeKeyName(key));
  return ordered.join('+');
}

export function matchShortcutAction(
  event: { key: string; ctrlKey: boolean; metaKey: boolean; shiftKey: boolean; altKey: boolean },
  shortcuts: ShortcutMap
): ShortcutActionId | null {
  const pressed = formatKeyboardEvent(event);
  if (!pressed) return null;

  for (const actionId of Object.keys(shortcuts) as ShortcutActionId[]) {
    if (normalizeShortcutString(shortcuts[actionId]) === pressed) {
      return actionId;
    }
  }
  return null;
}

export function findShortcutConflict(
  shortcuts: ShortcutMap,
  targetAction: ShortcutActionId,
  candidateCombo: string
): ShortcutActionId | null {
  const normalized = normalizeShortcutString(candidateCombo);
  if (!normalized) return null;
  for (const actionId of Object.keys(shortcuts) as ShortcutActionId[]) {
    if (actionId !== targetAction && normalizeShortcutString(shortcuts[actionId]) === normalized) {
      return actionId;
    }
  }
  return null;
}

export type MarkdownEditCommand =
  | 'h1'
  | 'h2'
  | 'h3'
  | 'bold'
  | 'italic'
  | 'strikethrough'
  | 'inlineCode'
  | 'codeBlock'
  | 'quote'
  | 'ul'
  | 'ol'
  | 'checklist'
  | 'link'
  | 'image'
  | 'hr'
  | 'mathInline'
  | 'mathBlock'
  | 'table'
  | 'totp';

export interface TextEditResult {
  value: string;
  selectionStart: number;
  selectionEnd: number;
}

export function applyMarkdownCommand(
  content: string,
  selectionStart: number,
  selectionEnd: number,
  command: MarkdownEditCommand,
  payload?: string
): TextEditResult {
  const start = Math.max(0, Math.min(selectionStart, content.length));
  const end = Math.max(start, Math.min(selectionEnd, content.length));
  const selected = content.slice(start, end);
  const before = content.slice(0, start);
  const after = content.slice(end);

  const wrap = (prefix: string, suffix: string, fallback: string): TextEditResult => {
    const body = selected || fallback;
    const next = `${before}${prefix}${body}${suffix}${after}`;
    const nextStart = start + prefix.length;
    return { value: next, selectionStart: nextStart, selectionEnd: nextStart + body.length };
  };

  const prefixLine = (prefix: string, fallback: string): TextEditResult => {
    const needsNewline = before.length > 0 && !before.endsWith('\n');
    const lead = needsNewline ? '\n' : '';
    const body = selected || fallback;
    const lines = body
      .split('\n')
      .map((line) => `${prefix}${line}`)
      .join('\n');
    const next = `${before}${lead}${lines}${after}`;
    const pos = start + lead.length + prefix.length;
    return { value: next, selectionStart: pos, selectionEnd: start + lead.length + lines.length };
  };

  switch (command) {
    case 'h1':
      return prefixLine('# ', '一级标题');
    case 'h2':
      return prefixLine('## ', '二级标题');
    case 'h3':
      return prefixLine('### ', '三级标题');
    case 'bold':
      return wrap('**', '**', '加粗文本');
    case 'italic':
      return wrap('*', '*', '斜体文本');
    case 'strikethrough':
      return wrap('~~', '~~', '删除线文本');
    case 'inlineCode':
      return wrap('`', '`', 'code');
    case 'codeBlock': {
      const lang = payload || 'typescript';
      const body = selected || '// 在此编写代码\nconsole.log("Hello MoJian");';
      const lead = before.length > 0 && !before.endsWith('\n') ? '\n\n' : '';
      const snippet = `${lead}\`\`\`${lang}\n${body}\n\`\`\`\n`;
      const next = `${before}${snippet}${after}`;
      const bodyStart = start + lead.length + 3 + lang.length + 1;
      return { value: next, selectionStart: bodyStart, selectionEnd: bodyStart + body.length };
    }
    case 'quote':
      return prefixLine('> ', '引用内容');
    case 'ul':
      return prefixLine('- ', '列表项');
    case 'ol':
      return prefixLine('1. ', '有序列表项');
    case 'checklist':
      return prefixLine('- [ ] ', '待办事项');
    case 'link': {
      const label = selected || '链接文本';
      const snippet = `[${label}](https://example.com)`;
      const next = `${before}${snippet}${after}`;
      const urlStart = start + label.length + 3;
      return { value: next, selectionStart: urlStart, selectionEnd: urlStart + 'https://example.com'.length };
    }
    case 'image': {
      const alt = selected || '图片描述';
      const snippet = `![${alt}](https://example.com/image.png)`;
      const next = `${before}${snippet}${after}`;
      const urlStart = start + alt.length + 4;
      return { value: next, selectionStart: urlStart, selectionEnd: urlStart + 'https://example.com/image.png'.length };
    }
    case 'hr': {
      const lead = before.length > 0 && !before.endsWith('\n') ? '\n\n' : '\n';
      const snippet = `${lead}---\n\n`;
      const next = `${before}${snippet}${after}`;
      const cursor = start + snippet.length;
      return { value: next, selectionStart: cursor, selectionEnd: cursor };
    }
    case 'mathInline':
      return wrap('$', '$', 'E = mc^2');
    case 'mathBlock': {
      const body = selected || '\\int_{0}^{\\infty} e^{-x^2}\\,dx = \\frac{\\sqrt{\\pi}}{2}';
      const lead = before.length > 0 && !before.endsWith('\n') ? '\n\n' : '';
      const snippet = `${lead}$$\n${body}\n$$\n`;
      const next = `${before}${snippet}${after}`;
      const bodyStart = start + lead.length + 3;
      return { value: next, selectionStart: bodyStart, selectionEnd: bodyStart + body.length };
    }
    case 'table': {
      const lead = before.length > 0 && !before.endsWith('\n') ? '\n\n' : '';
      const tableText =
        payload ||
        '| 列 1 | 列 2 | 列 3 |\n| :--- | :---: | ---: |\n| 内容 A | 内容 B | 100 |\n| 内容 C | 内容 D | 200 |\n';
      const snippet = `${lead}${tableText}\n`;
      const next = `${before}${snippet}${after}`;
      const cursor = start + snippet.length;
      return { value: next, selectionStart: cursor, selectionEnd: cursor };
    }
    case 'totp': {
      const secret = selected || payload || 'JBSWY3DPEHPK3PXP';
      return wrap('{{totp:', '}}', secret);
    }
  }
}

export function buildMarkdownTable(rows: number, cols: number): string {
  const safeRows = Math.max(1, Math.min(rows, 12));
  const safeCols = Math.max(1, Math.min(cols, 10));
  const header = `| ${Array.from({ length: safeCols }, (_, i) => `标题 ${i + 1}`).join(' | ')} |`;
  const divider = `| ${Array.from({ length: safeCols }, () => ':---:').join(' | ')} |`;
  const body = Array.from(
    { length: safeRows },
    (_, r) => `| ${Array.from({ length: safeCols }, (_, c) => `单元格 ${r + 1}-${c + 1}`).join(' | ')} |`
  ).join('\n');
  return `${header}\n${divider}\n${body}`;
}
