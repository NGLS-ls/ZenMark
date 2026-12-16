import MarkdownIt from 'markdown-it';
import type { JSONContent } from '@tiptap/react';
import { createMaskNonce, replaceTokensOutsideTags } from './sanitizeHtml';
import { formatTotpMarkdown, parseTotpDeclaration } from './totpUtils';

export interface TableMetaPayload {
  widths?: number[];
}

const TABLE_META_COMMENT_RE = /<!--\s*mojian-table:\s*(\{[^\n]*?\})\s*-->/g;

function parseTableMetaJson(rawJson: string): TableMetaPayload | null {
  try {
    const parsed = JSON.parse(rawJson) as TableMetaPayload;
    if (!parsed || typeof parsed !== 'object') return null;
    if (Array.isArray(parsed.widths)) {
      const cleanWidths = parsed.widths.map((w) => {
        const n = Math.round(Number(w));
        return Number.isFinite(n) && n >= 48 && n <= 1600 ? n : 0;
      });
      if (cleanWidths.some((w) => w > 0)) {
        return { widths: cleanWidths };
      }
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * Sanitize a standalone HTML `<table>...</table>` block so merged tables round-trip safely
 * into TipTap without allowing arbitrary script/event-handler HTML injection.
 */
function sanitizeHtmlTableForCodec(rawTableHtml: string): string {
  const ALLOWED_TAGS = new Set([
    'table',
    'thead',
    'tbody',
    'tfoot',
    'tr',
    'th',
    'td',
    'colgroup',
    'col',
    'p',
    'br',
    'strong',
    'b',
    'em',
    'i',
    'del',
    's',
    'code',
    'mark',
    'a',
    'span',
    'img',
  ]);

  // Strip script/style/iframe blocks completely first
  const stripped = rawTableHtml
    .replace(/<(script|style|iframe|object|embed|svg)[\s\S]*?<\/\1>/gi, '')
    .replace(/<!--[\s\S]*?-->/g, '');

  return stripped.replace(/<\/?([a-zA-Z0-9]+)([^>]*)>/g, (full, rawTag: string, rawAttrs: string) => {
    const tag = rawTag.toLowerCase();
    if (!ALLOWED_TAGS.has(tag)) return '';
    if (full.startsWith('</')) return `</${tag}>`;

    const safeAttrs: string[] = [];
    const attrRe = /([a-zA-Z0-9:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/g;
    let m: RegExpExecArray | null;
    while ((m = attrRe.exec(rawAttrs)) !== null) {
      const name = m[1].toLowerCase();
      const val = m[2] ?? m[3] ?? m[4] ?? '';
      if (name === 'colspan' || name === 'rowspan') {
        const n = parseInt(val, 10);
        if (Number.isFinite(n) && n >= 1 && n <= 50) {
          safeAttrs.push(`${name}="${n}"`);
        }
      } else if (name === 'align') {
        const al = val.trim().toLowerCase();
        if (al === 'left' || al === 'center' || al === 'right') {
          safeAttrs.push(`style="text-align:${al}"`);
        }
      } else if (name === 'style') {
        const tm = val.match(/text-align\s*:\s*(left|center|right)/i);
        if (tm) {
          safeAttrs.push(`style="text-align:${tm[1].toLowerCase()}"`);
        }
      } else if (name === 'colwidth' || name === 'data-colwidth') {
        const parts = val
          .split(',')
          .map((p) => parseInt(p.trim(), 10))
          .filter((n) => Number.isFinite(n) && n >= 48 && n <= 1600);
        if (parts.length > 0) {
          safeAttrs.push(`colwidth="${parts.join(',')}"`);
        }
      } else if (name === 'href' && tag === 'a') {
        const trimmedHref = val.trim();
        if (/^(https?:\/\/|mailto:|#)/i.test(trimmedHref)) {
          safeAttrs.push(`href="${escapeAttr(trimmedHref)}"`);
        }
      } else if (name === 'src' && tag === 'img') {
        const trimmedSrc = val.trim();
        if (/^(https?:\/\/|data:image\/(?:png|jpe?g|gif|webp|avif);base64,)/i.test(trimmedSrc)) {
          safeAttrs.push(`src="${escapeAttr(trimmedSrc)}"`);
        }
      } else if (name === 'alt' && tag === 'img') {
        safeAttrs.push(`alt="${escapeAttr(val)}"`);
      } else if (tag === 'span' && name === 'data-type') {
        const cleanType = val.trim().toLowerCase();
        if (cleanType === 'totp-token' || cleanType === 'inline-math') {
          safeAttrs.push(`data-type="${cleanType}"`);
        }
      } else if (
        tag === 'span' &&
        (name === 'data-secret' ||
          name === 'data-label' ||
          name === 'data-digits' ||
          name === 'data-period' ||
          name === 'data-algorithm' ||
          name === 'data-tex')
      ) {
        safeAttrs.push(`${name}="${escapeAttr(val)}"`);
      }
    }

    const selfClose = tag === 'br' || tag === 'img' || tag === 'col' ? ' /' : '';
    const attrStr = safeAttrs.length > 0 ? ` ${safeAttrs.join(' ')}` : '';
    return `<${tag}${attrStr}${selfClose}>`;
  });
}

/**
 * Apply persisted column widths (`colwidth`) onto each cell of a rendered HTML `<table>`,
 * accurately tracking `rowspan` & `colspan` occupancy so merged cells never shift subsequent rows' widths.
 */
function applyColWidthsToHtmlTable(tableHtml: string, widths: number[]): string {
  if (!widths || widths.length === 0) return tableHtml;
  const occupied = new Set<string>();
  let rowIndex = 0;

  return tableHtml.replace(/<tr\b[^>]*>[\s\S]*?<\/tr>/gi, (rowHtml) => {
    const r = rowIndex++;
    let colCursor = 0;
    return rowHtml.replace(/<(th|td)\b([^>]*)>/gi, (cellOpen, tag: string, attrs: string) => {
      while (occupied.has(`${r},${colCursor}`)) {
        colCursor++;
      }
      const colSpanMatch = attrs.match(/\bcolspan\s*=\s*"?(\d+)"?/i);
      const rowSpanMatch = attrs.match(/\browspan\s*=\s*"?(\d+)"?/i);
      const colspan = colSpanMatch ? Math.max(1, parseInt(colSpanMatch[1], 10)) : 1;
      const rowspan = rowSpanMatch ? Math.max(1, parseInt(rowSpanMatch[1], 10)) : 1;

      for (let dr = 0; dr < rowspan; dr++) {
        for (let dc = 0; dc < colspan; dc++) {
          occupied.add(`${r + dr},${colCursor + dc}`);
        }
      }

      const slice = widths.slice(colCursor, colCursor + colspan);
      colCursor += colspan;

      if (slice.length === 0 || slice.every((w) => !w || w <= 0)) {
        return cellOpen;
      }
      if (/\b(?:data-)?colwidth\s*=/i.test(attrs)) {
        return cellOpen;
      }
      const colwidthVal = slice.map((w) => (w > 0 ? w : 120)).join(',');
      return `<${tag}${attrs} colwidth="${colwidthVal}">`;
    });
  });
}

function buildTotpTokenHtml(rawDeclaration: string): string {
  const spec = parseTotpDeclaration(rawDeclaration);
  return `<span data-type="totp-token" data-secret="${escapeAttr(spec.secret)}" data-label="${escapeAttr(spec.label)}" data-digits="${spec.digits}" data-period="${spec.period}" data-algorithm="${escapeAttr(spec.algorithm)}"></span>`;
}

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

  // Extract optional `<!-- mojian-table: {...} -->` metadata comments right after tables
  const tableMetaMasks = new Map<string, TableMetaPayload>();
  let tableMetaIdx = 0;
  working = working.replace(TABLE_META_COMMENT_RE, (full, rawJson: string) => {
    const meta = parseTableMetaJson(rawJson);
    if (!meta) return full;
    const key = `@@ZM${nonce}TM${tableMetaIdx++}@@`;
    tableMetaMasks.set(key, meta);
    return `\n\n${key}\n\n`;
  });

  // Extract standalone HTML `<table>...</table>` blocks (used for tables with merged cells)
  const htmlTableMasks = new Map<string, { html: string; attrFallback: string }>();
  let htmlTableIdx = 0;
  working = working.replace(
    /(^|\n)[ \t]*(<table\b[\s\S]*?<\/table>)[ \t]*(?=\n|$)/gi,
    (_m, lead: string, tableHtml: string) => {
      const key = `@@ZM${nonce}HT${htmlTableIdx++}@@`;
      // Convert any inline `{{totp:...}}` inside HTML table cells before sanitizing
      const withTotp = tableHtml.replace(/\{\{\s*totp\s*:[\s\S]*?\}\}/gi, (raw) =>
        buildTotpTokenHtml(raw)
      );
      htmlTableMasks.set(key, {
        html: sanitizeHtmlTableForCodec(withTotp),
        attrFallback: '',
      });
      return `${lead}\n\n${key}\n\n`;
    }
  );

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

  // Extract inline `{{totp:SECRET|Label}}` declarations (including accidental multiline labels) outside code spans/fences
  const totpMasks = new Map<string, { html: string; attrFallback: string }>();
  let totpIdx = 0;
  working = working.replace(/\{\{\s*totp\s*:[\s\S]*?\}\}/gi, (raw) => {
    const key = `@@ZM${nonce}TP${totpIdx++}@@`;
    totpMasks.set(key, {
      html: buildTotpTokenHtml(raw),
      attrFallback: escapeAttr(raw),
    });
    return key;
  });

  // Preserve explicit `<br>` / `<br/>` line breaks (e.g. Shift+Enter inside GFM pipe table cells)
  const brMasks = new Map<string, { html: string; attrFallback: string }>();
  let brIdx = 0;
  working = working.replace(/<br\s*\/?>/gi, (raw) => {
    const key = `@@ZM${nonce}BR${brIdx++}@@`;
    brMasks.set(key, {
      html: '<br />',
      attrFallback: escapeAttr(raw),
    });
    return key;
  });

  for (const [key, original] of inlineCodeMasks.entries()) {
    working = working.split(key).join(original);
  }

  // Restore code masks before markdown-it rendering
  for (const [key, original] of codeMasks.entries()) {
    working = working.split(key).join(original);
  }

  let html = codecParser.render(working);

  // Restore block math & HTML tables wrapped in <p> first, then safely restore inline tokens outside HTML tags
  for (const [key, entry] of mathMasks.entries()) {
    html = html.split(`<p>${key}</p>`).join(entry.html);
  }
  for (const [key, entry] of htmlTableMasks.entries()) {
    html = html.split(`<p>${key}</p>`).join(entry.html);
  }
  const allTokenMasks = new Map([
    ...mathMasks.entries(),
    ...htmlTableMasks.entries(),
    ...inlineMathMasks.entries(),
    ...totpMasks.entries(),
    ...brMasks.entries(),
  ]);
  html = replaceTokensOutsideTags(html, allTokenMasks);

  // Bind persisted `<!-- mojian-table: {"widths":[...]} -->` metadata to the immediately preceding `<table>`
  for (const [key, meta] of tableMetaMasks.entries()) {
    const escapedKey = key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const precedingTableRe = new RegExp(`(<table\\b[\\s\\S]*?<\\/table>)\\s*(?:<p>\\s*)?${escapedKey}(?:\\s*<\\/p>)?`, 'i');
    if (precedingTableRe.test(html) && meta.widths) {
      html = html.replace(precedingTableRe, (_m, tableHtml: string) =>
        applyColWidthsToHtmlTable(tableHtml, meta.widths || [])
      );
    } else {
      html = html.split(`<p>${key}</p>`).join('').split(key).join('');
    }
  }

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
      if (node.type === 'totpToken') {
        return formatTotpMarkdown({
          secret: String(node.attrs?.secret || ''),
          label: String(node.attrs?.label || ''),
          digits: Number(node.attrs?.digits || 6),
          period: Number(node.attrs?.period || 30),
          algorithm: String(node.attrs?.algorithm || 'SHA1'),
        });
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

function serializeInlineToHtml(nodes?: JSONContent[]): string {
  if (!nodes || nodes.length === 0) return '';
  return nodes
    .map((node) => {
      if (node.type === 'hardBreak') return '<br />';
      if (node.type === 'inlineMath') {
        const tex = String(node.attrs?.tex || '').trim();
        return `<span data-type="inline-math" data-tex="${escapeAttr(encodeURIComponent(tex))}"></span>`;
      }
      if (node.type === 'totpToken') {
        return formatTotpMarkdown({
          secret: String(node.attrs?.secret || ''),
          label: String(node.attrs?.label || ''),
          digits: Number(node.attrs?.digits || 6),
          period: Number(node.attrs?.period || 30),
          algorithm: String(node.attrs?.algorithm || 'SHA1'),
        });
      }
      if (node.type === 'image') {
        const alt = escapeAttr(String(node.attrs?.alt || ''));
        const src = escapeAttr(String(node.attrs?.src || ''));
        return `<img src="${src}" alt="${alt}" />`;
      }
      if (node.type !== 'text') return escapeHtml(serializeNode(node));

      let html = escapeHtml(node.text || '');
      const marks = node.marks || [];
      for (const mark of marks) {
        if (mark.type === 'code') html = `<code>${html}</code>`;
        else if (mark.type === 'bold') html = `<strong>${html}</strong>`;
        else if (mark.type === 'italic') html = `<em>${html}</em>`;
        else if (mark.type === 'strike') html = `<del>${html}</del>`;
        else if (mark.type === 'highlight') html = `<mark>${html}</mark>`;
        else if (mark.type === 'link') {
          const href = escapeAttr(String(mark.attrs?.href || '').trim());
          if (href) html = `<a href="${href}">${html}</a>`;
        }
      }
      return html;
    })
    .join('');
}

function readCellAlign(cell: JSONContent): 'left' | 'center' | 'right' | null {
  const alignRaw = String(
    cell.attrs?.align || cell.attrs?.textAlign || cell.attrs?.style || ''
  ).toLowerCase();
  if (alignRaw.includes('center')) return 'center';
  if (alignRaw.includes('right')) return 'right';
  if (alignRaw.includes('left')) return 'left';
  return null;
}

function extractCustomColWidths(rows: JSONContent[]): number[] | null {
  if (rows.length === 0) return null;
  const widths: number[] = [];
  let hasAny = false;
  for (const row of rows) {
    let colIdx = 0;
    for (const cell of row.content || []) {
      const colspan = Math.max(1, Number(cell.attrs?.colspan || 1));
      const cw = cell.attrs?.colwidth;
      if (Array.isArray(cw)) {
        for (let k = 0; k < colspan; k++) {
          const v = Math.round(Number(cw[k] || 0));
          if (Number.isFinite(v) && v >= 48 && v <= 1600 && !widths[colIdx + k]) {
            widths[colIdx + k] = v;
            hasAny = true;
          }
        }
      }
      colIdx += colspan;
    }
    if (hasAny) break;
  }
  return hasAny ? widths.map((w) => (w && w >= 48 ? w : 120)) : null;
}

function serializeHtmlTable(rows: JSONContent[], customWidths: number[] | null): string {
  const renderRow = (row: JSONContent) => {
    const cells = (row.content || []).map((cell) => {
      const tag = cell.type === 'tableHeader' ? 'th' : 'td';
      const attrs: string[] = [];
      const colspan = Math.max(1, Number(cell.attrs?.colspan || 1));
      const rowspan = Math.max(1, Number(cell.attrs?.rowspan || 1));
      const align = readCellAlign(cell);
      if (colspan > 1) attrs.push(`colspan="${colspan}"`);
      if (rowspan > 1) attrs.push(`rowspan="${rowspan}"`);
      if (align) attrs.push(`style="text-align:${align}"`);
      const inner = (cell.content || [])
        .map((p) => serializeInlineToHtml(p.content))
        .join('<br />');
      const attrStr = attrs.length > 0 ? ` ${attrs.join(' ')}` : '';
      return `    <${tag}${attrStr}>${inner}</${tag}>`;
    });
    return `  <tr>\n${cells.join('\n')}\n  </tr>`;
  };

  const firstRowIsHeader =
    rows.length > 0 &&
    (rows[0].content || []).length > 0 &&
    (rows[0].content || []).every((c) => c.type === 'tableHeader');

  const lines: string[] = ['<table>'];
  if (firstRowIsHeader) {
    lines.push('  <thead>');
    lines.push(renderRow(rows[0]));
    lines.push('  </thead>');
    if (rows.length > 1) {
      lines.push('  <tbody>');
      for (let i = 1; i < rows.length; i++) {
        lines.push(renderRow(rows[i]));
      }
      lines.push('  </tbody>');
    }
  } else {
    lines.push('  <tbody>');
    for (const row of rows) {
      lines.push(renderRow(row));
    }
    lines.push('  </tbody>');
  }
  lines.push('</table>');
  if (customWidths) {
    lines.push(`<!-- mojian-table: ${JSON.stringify({ widths: customWidths })} -->`);
  }
  return lines.join('\n');
}

function serializeTable(node: JSONContent): string {
  const rows = node.content || [];
  if (rows.length === 0) return '';

  const customWidths = extractCustomColWidths(rows);

  // Progressive compatibility: only emit standard HTML <table> when the table actually has merged cells
  const hasMergedCells = rows.some((row) =>
    (row.content || []).some(
      (cell) => Number(cell.attrs?.colspan || 1) > 1 || Number(cell.attrs?.rowspan || 1) > 1
    )
  );
  if (hasMergedCells) {
    return serializeHtmlTable(rows, customWidths);
  }

  const alignments: Array<'left' | 'center' | 'right' | null> = [];
  const matrix: string[][] = rows.map((row) =>
    (row.content || []).map((cell, colIdx) => {
      if (alignments[colIdx] === undefined || alignments[colIdx] === null) {
        const align = readCellAlign(cell);
        if (align) alignments[colIdx] = align;
        else if (alignments[colIdx] === undefined) alignments[colIdx] = null;
      }
      return (cell.content || [])
        .map((p) => serializeInline(p.content).replace(/ {2}\n|\n/g, '<br>'))
        .join('<br>')
        .replace(/(?<!\\)\|/g, '\\|')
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
  if (customWidths) {
    lines.push(`<!-- mojian-table: ${JSON.stringify({ widths: customWidths })} -->`);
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
