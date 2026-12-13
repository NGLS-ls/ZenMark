import MarkdownIt from 'markdown-it';
import type { JSONContent } from '@tiptap/react';
import { createMaskNonce, replaceTokensOutsideTags } from './sanitizeHtml';

function escapeAttr(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function escapeHtml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

/**
 * Shared `==highlight==` inline rule so TipTap's Highlight mark round-trips losslessly.
 */
export function registerHighlightMarkRule(md: InstanceType<typeof MarkdownIt>): void {
  md.inline.ruler.before('emphasis', 'mojian_mark', (state, silent) => {
    const start = state.pos;
    const max = state.posMax;
    if (
      state.src.charCodeAt(start) !== 0x3d || // '='
      start + 1 >= max ||
      state.src.charCodeAt(start + 1) !== 0x3d ||
      (start + 2 < max && state.src.charCodeAt(start + 2) === 0x3d)
    ) {
      return false;
    }
    const closeIdx = state.src.indexOf('==', start + 2);
    if (closeIdx === -1 || closeIdx === start + 2) return false;
    const content = state.src.slice(start + 2, closeIdx);
    if (content.includes('\n')) return false;

    if (!silent) {
      const openTok = state.push('mark_open', 'mark', 1);
      openTok.markup = '==';
      const innerTokens: typeof state.tokens = [];
      state.md.inline.tokenize(
        new state.md.inline.State(content, state.md, state.env, innerTokens)
      );
      state.tokens.push(...innerTokens);
      const closeTok = state.push('mark_close', 'mark', -1);
      closeTok.markup = '==';
    }
    state.pos = closeIdx + 2;
    return true;
  });
}

/**
 * Token-level GFM task list rule producing clean TipTap `<ul data-type="taskList"><li data-type="taskItem" data-checked="...">`
 * structures that preserve arbitrary nesting and mixed bullet/task lists without regex HTML corruption.
 */
function registerTipTapTaskListRule(md: InstanceType<typeof MarkdownIt>): void {
  md.core.ruler.after('inline', 'mojian_tiptap_task_list', (state) => {
    const tokens = state.tokens;
    const listStack: Array<{ openIdx: number; hasTask: boolean }> = [];

    for (let i = 0; i < tokens.length; i++) {
      const tok = tokens[i];
      if (tok.type === 'bullet_list_open') {
        listStack.push({ openIdx: i, hasTask: false });
      } else if (tok.type === 'bullet_list_close') {
        const entry = listStack.pop();
        if (entry?.hasTask) {
          tokens[entry.openIdx].attrSet('data-type', 'taskList');
        }
      } else if (tok.type === 'list_item_open' && listStack.length > 0) {
        // Expect paragraph_open -> inline right after list_item_open
        const pTok = tokens[i + 1];
        const inlineTok = tokens[i + 2];
        if (pTok?.type === 'paragraph_open' && inlineTok?.type === 'inline') {
          const m = inlineTok.content.match(/^\[( |x|X)\]\s+/);
          if (m) {
            const checked = m[1].toLowerCase() === 'x';
            tok.attrSet('data-type', 'taskItem');
            tok.attrSet('data-checked', checked ? 'true' : 'false');
            inlineTok.content = inlineTok.content.slice(m[0].length);
            if (inlineTok.children && inlineTok.children.length > 0) {
              const firstChild = inlineTok.children[0];
              if (firstChild.type === 'text') {
                firstChild.content = firstChild.content.replace(/^\[( |x|X)\]\s+/, '');
              }
            }
            listStack[listStack.length - 1].hasTask = true;
          }
        }
      }
    }
  });
}

const codecParser = new MarkdownIt({
  html: false,
  linkify: true,
  typographer: false,
  breaks: false,
});

registerHighlightMarkRule(codecParser);
registerTipTapTaskListRule(codecParser);

// Render mermaid fences as custom TipTap MermaidBlock HTML, regular fences as clean <pre><code class="language-...">
codecParser.renderer.rules.fence = (tokens, idx) => {
  const token = tokens[idx];
  const info = token.info ? token.info.trim() : '';
  const lang = info.split(/\s+/)[0]?.toLowerCase() || '';
  const code = token.content.replace(/\n$/, '');

  if (lang === 'mermaid') {
    return `<div data-type="mermaid-block" data-code="${escapeAttr(encodeURIComponent(code))}"></div>\n`;
  }

  const langClass = lang ? ` class="language-${escapeAttr(lang)}"` : '';
  return `<pre><code${langClass}>${escapeHtml(code)}</code></pre>\n`;
};

/**
 * Convert standard Markdown text (GFM tables, nested task lists, ==highlights==, code fences,
 * $$ math blocks, mermaid fences) into clean HTML that TipTap's schema parses into rich nodes.
 */
export function markdownToEditorHtml(markdown: string): string {
  if (!markdown || !markdown.trim()) {
    return '<p></p>';
  }

  const nonce = createMaskNonce();
  // Normalize Windows CRLF/CR line endings so code fence & block regexes never break
  const normalizedInput = markdown.replace(/\r\n?/g, '\n');

  // Mask fenced code blocks (supporting 0-3 leading spaces, >= opening fence length, trailing spaces)
  const codeMasks = new Map<string, string>();
  let maskIdx = 0;
  let working = normalizedInput.replace(
    /(^|\n)( {0,3}(`{3,}|~{3,})[^\n]*\n[\s\S]*?\n {0,3}\3+[ \t]*(?=\n|$))/g,
    (_m, lead: string, block: string) => {
      const key = `@@ZM${nonce}C${maskIdx++}@@`;
      codeMasks.set(key, block);
      return `${lead}${key}`;
    }
  );

  // Protect standalone footnote definitions (`[^1]: https://...`) from being swallowed as CommonMark link reference definitions
  working = working.replace(/(^|\n)(\[\^[^\]\s]+\]:)/g, '$1\\$2');

  // Extract $$ ... $$ block math into custom TipTap MathBlock placeholders
  const mathMasks = new Map<string, { html: string; attrFallback: string }>();
  let mathIdx = 0;
  working = working.replace(/\$\$([\s\S]+?)\$\$/g, (raw, expr: string) => {
    const key = `@@ZM${nonce}MB${mathIdx++}@@`;
    mathMasks.set(key, {
      html: `<div data-type="math-block" data-tex="${escapeAttr(encodeURIComponent(expr.trim()))}"></div>`,
      attrFallback: escapeAttr(raw),
    });
    return `\n\n${key}\n\n`;
  });

  // Mask multi-backtick and single-backtick inline code spans
  const inlineCodeMasks = new Map<string, string>();
  let inlineCodeIdx = 0;
  working = working.replace(/(`+)([^\n]*?)\1/g, (m) => {
    const key = `@@ZM${nonce}IC${inlineCodeIdx++}@@`;
    inlineCodeMasks.set(key, m);
    return key;
  });

  const inlineMathMasks = new Map<string, { html: string; attrFallback: string }>();
  let inlineMathIdx = 0;
  // Require closing $ not immediately followed by a digit (avoids currency like "$5~$10")
  working = working.replace(
    /(^|[^\\$])\$([^\s$][^$\n]*?[^\s$]|[^\s$\\])\$(?!\$|\d)/g,
    (_m, prefix: string, expr: string) => {
      if (/^\d+(?:[.,]\d+)?$/.test(expr.trim())) {
        return `${prefix}$${expr}$`;
      }
      const key = `@@ZM${nonce}IM${inlineMathIdx++}@@`;
      inlineMathMasks.set(key, {
        html: `<span data-type="inline-math" data-tex="${escapeAttr(encodeURIComponent(expr.trim()))}"></span>`,
        attrFallback: escapeAttr(`$${expr}$`),
      });
      return `${prefix}${key}`;
    }
  );

  for (const [key, original] of inlineCodeMasks.entries()) {
    working = working.split(key).join(original);
  }

  // Restore code masks before markdown-it rendering
  for (const [key, original] of codeMasks.entries()) {
    working = working.split(key).join(original);
  }

  let html = codecParser.render(working);

  // Restore block math wrapped in <p> first, then safely restore any remaining tokens outside HTML tags
  for (const [key, entry] of mathMasks.entries()) {
    html = html.split(`<p>${key}</p>`).join(entry.html);
  }
  const allTokenMasks = new Map([...mathMasks.entries(), ...inlineMathMasks.entries()]);
  html = replaceTokensOutsideTags(html, allTokenMasks);

  return html;
}

function escapeBracketLabel(raw: string): string {
  return raw.replace(/\\/g, '\\\\').replace(/\[/g, '\\[').replace(/\]/g, '\\]');
}

function formatLinkDestination(rawUrl: string): string {
  const url = String(rawUrl || '').trim();
  if (!url) return '';
  if (/[\s()<>]/.test(url)) {
    return `<${url.replace(/[<>]/g, (ch) => encodeURIComponent(ch))}>`;
  }
  return url;
}

function wrapInlineCode(text: string): string {
  const runs = Array.from(text.matchAll(/`+/g), (m) => m[0].length);
  const fence = '`'.repeat(runs.length > 0 ? Math.max(...runs) + 1 : 1);
  const needsPadding = text.startsWith('`') || text.endsWith('`') || (text.startsWith(' ') && text.endsWith(' ') && text.trim().length > 0);
  return needsPadding ? `${fence} ${text} ${fence}` : `${fence}${text}${fence}`;
}

function serializeInline(nodes?: JSONContent[]): string {
  if (!nodes || nodes.length === 0) return '';
  return nodes
    .map((node) => {
      if (node.type === 'hardBreak') return '  \n';
      if (node.type === 'inlineMath') {
        const tex = String(node.attrs?.tex || '').trim();
        return `$${tex}$`;
      }
      if (node.type === 'image') {
        const alt = escapeBracketLabel(String(node.attrs?.alt || ''));
        const src = formatLinkDestination(String(node.attrs?.src || ''));
        return `![${alt}](${src})`;
      }
      if (node.type !== 'text') return serializeNode(node);

      let text = node.text || '';
      const marks = node.marks || [];
      const hasCode = marks.some((m) => m.type === 'code');

      if (hasCode) {
        text = wrapInlineCode(text);
      }

      // Apply non-code marks outside inline code so [`fn()`](url) and **`code`** round-trip losslessly
      const nonCodeMarks = marks.filter((m) => m.type !== 'code');
      // Apply link outermost so [**bold**](url) is clean CommonMark
      const orderedMarks = [
        ...nonCodeMarks.filter((m) => m.type !== 'link'),
        ...nonCodeMarks.filter((m) => m.type === 'link'),
      ];

      for (const mark of orderedMarks) {
        if (mark.type === 'bold') {
          const m = text.match(/^(\s*)([\s\S]*?)(\s*)$/);
          text = m && m[2] ? `${m[1]}**${m[2]}**${m[3]}` : text;
        } else if (mark.type === 'italic') {
          const m = text.match(/^(\s*)([\s\S]*?)(\s*)$/);
          text = m && m[2] ? `${m[1]}*${m[2]}*${m[3]}` : text;
        } else if (mark.type === 'strike') {
          const m = text.match(/^(\s*)([\s\S]*?)(\s*)$/);
          text = m && m[2] ? `${m[1]}~~${m[2]}~~${m[3]}` : text;
        } else if (mark.type === 'highlight') {
          const m = text.match(/^(\s*)([\s\S]*?)(\s*)$/);
          text = m && m[2] ? `${m[1]}==${m[2]}==${m[3]}` : text;
        } else if (mark.type === 'link') {
          const href = formatLinkDestination(String(mark.attrs?.href || ''));
          const safeLabel = hasCode ? text : escapeBracketLabel(text);
          text = `[${safeLabel}](${href})`;
        }
      }
      return text;
    })
    .join('');
}

function serializeTable(node: JSONContent): string {
  const rows = node.content || [];
  if (rows.length === 0) return '';

  const alignments: Array<'left' | 'center' | 'right' | null> = [];
  const matrix: string[][] = rows.map((row, rowIdx) =>
    (row.content || []).map((cell, colIdx) => {
      if (rowIdx === 0) {
        const alignRaw = String(cell.attrs?.textAlign || cell.attrs?.style || '').toLowerCase();
        if (alignRaw.includes('center')) alignments[colIdx] = 'center';
        else if (alignRaw.includes('right')) alignments[colIdx] = 'right';
        else if (alignRaw.includes('left')) alignments[colIdx] = 'left';
        else alignments[colIdx] = null;
      }
      return (cell.content || [])
        .map((p) => serializeInline(p.content))
        .join('<br>')
        .replace(/(?<!\\)\|/g, '\\|')
        .replace(/\n/g, ' ')
        .trim();
    })
  );

  const colCount = Math.max(1, ...matrix.map((r) => r.length));
  const padRow = (r: string[]) =>
    `| ${Array.from({ length: colCount }, (_, i) => r[i] || '').join(' | ')} |`;
  const divider = `| ${Array.from({ length: colCount }, (_, i) => {
    const align = alignments[i];
    if (align === 'center') return ':---:';
    if (align === 'right') return '---:';
    if (align === 'left') return ':---';
    return '---';
  }).join(' | ')} |`;

  const lines = [padRow(matrix[0]), divider];
  for (let i = 1; i < matrix.length; i++) {
    lines.push(padRow(matrix[i]));
  }
  return lines.join('\n');
}

function indentBlock(text: string, indent: string): string {
  if (!indent) return text;
  return text
    .split('\n')
    .map((line) => (line ? `${indent}${line}` : ''))
    .join('\n');
}

function serializeNode(node: JSONContent, listIndent = ''): string {
  switch (node.type) {
    case 'doc':
      // Never run global /\n{3,}/g replacement across code blocks; join top-level blocks cleanly
      return (node.content || [])
        .map((child) => serializeNode(child))
        .filter((part) => part !== undefined && part !== '')
        .join('\n\n')
        .trim();

    case 'paragraph':
      return serializeInline(node.content);

    case 'heading': {
      const level = Math.max(1, Math.min(6, Number(node.attrs?.level || 1)));
      return `${'#'.repeat(level)} ${serializeInline(node.content)}`;
    }

    case 'blockquote': {
      const inner = (node.content || []).map((c) => serializeNode(c)).join('\n\n');
      return inner
        .split('\n')
        .map((line) => (line.trim() ? `> ${line}` : '>'))
        .join('\n');
    }

    case 'codeBlock': {
      const lang = String(node.attrs?.language || '');
      const text = (node.content || []).map((c) => c.text || '').join('');
      // Use dynamic fence length so code blocks containing ``` never break prematurely
      const runs = Array.from(text.matchAll(/`{3,}/g), (m) => m[0].length);
      const fence = '`'.repeat(runs.length > 0 ? Math.max(...runs) + 1 : 3);
      return `${fence}${lang}\n${text}\n${fence}`;
    }

    case 'mermaidBlock': {
      const code = String(node.attrs?.code || '').trim();
      return `\`\`\`mermaid\n${code}\n\`\`\``;
    }

    case 'mathBlock': {
      const tex = String(node.attrs?.tex || '').trim();
      return `$$\n${tex}\n$$`;
    }

    case 'horizontalRule':
      return '---';

    case 'bulletList':
      return (node.content || [])
        .map((item) => serializeListItem(item, '- ', listIndent))
        .join('\n');

    case 'orderedList': {
      const start = Math.max(1, Number(node.attrs?.start ?? 1) || 1);
      return (node.content || [])
        .map((item, idx) => serializeListItem(item, `${start + idx}. `, listIndent))
        .join('\n');
    }

    case 'taskList':
      return (node.content || [])
        .map((item) => {
          const checked = item.attrs?.checked ? 'x' : ' ';
          return serializeListItem(item, `- [${checked}] `, listIndent);
        })
        .join('\n');

    case 'table':
      return serializeTable(node);

    case 'image': {
      const alt = escapeBracketLabel(String(node.attrs?.alt || ''));
      const src = formatLinkDestination(String(node.attrs?.src || ''));
      return `![${alt}](${src})`;
    }

    default:
      return serializeInline(node.content);
  }
}

function serializeListItem(item: JSONContent, prefix: string, indent: string): string {
  const children = item.content || [];
  if (children.length === 0) return `${indent}${prefix}`;
  // CommonMark requires child indent >= marker width (e.g. 3 spaces under "1. ", 2 spaces under "- ")
  const childIndent = `${indent}${' '.repeat(Math.max(2, prefix.length))}`;
  const first = serializeNode(children[0], childIndent);
  const firstLines = first.split('\n');
  const head = [
    `${indent}${prefix}${firstLines[0] || ''}`,
    ...firstLines.slice(1).map((l) => (l ? `${childIndent}${l}` : '')),
  ].join('\n');

  const rest = children
    .slice(1)
    .map((c) => {
      const isNestedList =
        c.type === 'bulletList' || c.type === 'orderedList' || c.type === 'taskList';
      if (isNestedList) {
        return serializeNode(c, childIndent);
      }
      const rendered = serializeNode(c, childIndent);
      return rendered ? `\n${indentBlock(rendered, childIndent)}` : '';
    })
    .filter(Boolean);

  return [head, ...rest].join('\n');
}

export function editorJsonToMarkdown(doc: JSONContent): string {
  return serializeNode(doc);
}
