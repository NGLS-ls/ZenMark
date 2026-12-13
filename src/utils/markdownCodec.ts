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

const codecParser = new MarkdownIt({
  html: false,
  linkify: true,
  typographer: false,
  breaks: false,
});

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
 * Convert standard Markdown text (GFM tables, task lists, code fences, $$ math blocks, mermaid fences)
 * into clean HTML that TipTap's schema parses into rich interactive nodes.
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

  // Transform GFM task lists into TipTap TaskList / TaskItem structure
  html = html.replace(/<ul>\s*((?:<li>(?:\s*<p>)?\s*\[(?: |x|X)\][\s\S]*?<\/li>\s*)+)<\/ul>/g, (_m, inner: string) => {
    const items = inner.replace(
      /<li>(\s*<p>)?\s*\[( |x|X)\]\s*([\s\S]*?)(<\/p>)?\s*<\/li>/g,
      (_im, _pOpen, state: string, content: string) => {
        const checked = state.toLowerCase() === 'x' ? 'true' : 'false';
        const cleanBody = content.replace(/^<p>|<\/p>$/g, '').trim();
        return `<li data-type="taskItem" data-checked="${checked}"><p>${cleanBody}</p></li>`;
      }
    );
    return `<ul data-type="taskList">${items}</ul>`;
  });

  return html;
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
        const alt = String(node.attrs?.alt || '');
        const src = String(node.attrs?.src || '');
        return `![${alt}](${src})`;
      }
      if (node.type !== 'text') return serializeNode(node);

      let text = node.text || '';
      const marks = node.marks || [];
      const hasCode = marks.some((m) => m.type === 'code');

      if (hasCode) {
        text = `\`${text}\``;
      } else {
        for (const mark of marks) {
          if (mark.type === 'bold') text = `**${text}**`;
          else if (mark.type === 'italic') text = `*${text}*`;
          else if (mark.type === 'strike') text = `~~${text}~~`;
          else if (mark.type === 'highlight') text = `==${text}==`;
          else if (mark.type === 'link') {
            const href = String(mark.attrs?.href || '');
            text = `[${text}](${href})`;
          }
        }
      }
      return text;
    })
    .join('');
}

function serializeTable(node: JSONContent): string {
  const rows = node.content || [];
  if (rows.length === 0) return '';
  const matrix: string[][] = rows.map((row) =>
    (row.content || []).map((cell) =>
      (cell.content || [])
        .map((p) => serializeInline(p.content))
        .join(' ')
        .replace(/\|/g, '\\|')
        .replace(/\n/g, ' ')
        .trim()
    )
  );
  const colCount = Math.max(1, ...matrix.map((r) => r.length));
  const padRow = (r: string[]) =>
    `| ${Array.from({ length: colCount }, (_, i) => r[i] || '').join(' | ')} |`;
  const divider = `| ${Array.from({ length: colCount }, () => '---').join(' | ')} |`;

  const lines = [padRow(matrix[0]), divider];
  for (let i = 1; i < matrix.length; i++) {
    lines.push(padRow(matrix[i]));
  }
  return lines.join('\n');
}

function serializeNode(node: JSONContent, listIndent = ''): string {
  switch (node.type) {
    case 'doc':
      return (node.content || [])
        .map((child) => serializeNode(child))
        .filter((part) => part !== undefined)
        .join('\n\n')
        .replace(/\n{3,}/g, '\n\n')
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
      return `\`\`\`${lang}\n${text}\n\`\`\``;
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

    case 'orderedList':
      return (node.content || [])
        .map((item, idx) => serializeListItem(item, `${idx + 1}. `, listIndent))
        .join('\n');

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
      const alt = String(node.attrs?.alt || '');
      const src = String(node.attrs?.src || '');
      return `![${alt}](${src})`;
    }

    default:
      return serializeInline(node.content);
  }
}

function serializeListItem(item: JSONContent, prefix: string, indent: string): string {
  const children = item.content || [];
  if (children.length === 0) return `${indent}${prefix}`;
  const first = serializeNode(children[0], `${indent}  `);
  const rest = children
    .slice(1)
    .map((c) => serializeNode(c, `${indent}  `))
    .filter(Boolean);
  return [`${indent}${prefix}${first}`, ...rest].join('\n');
}

export function editorJsonToMarkdown(doc: JSONContent): string {
  return serializeNode(doc);
}
