import MarkdownIt from 'markdown-it';
import footnotePlugin from 'markdown-it-footnote';
import hljs from 'highlight.js';
import katex from 'katex';
import { computeDocStats, extractHeadings, slugifyHeading } from './docOutline';
import {
  hasPersistedCanvasLayout,
  parseMermaidToCanvas,
  renderCanvasToSvg,
} from './diagramCanvasModel';
import { registerHighlightMarkRule } from './markdownCodec';
import {
  createMaskNonce,
  replaceTokensOutsideTags,
  sanitizeMarkdownHtml,
} from './sanitizeHtml';
import { parseTotpDeclaration } from './totpUtils';

export { computeDocStats, extractHeadings, slugifyHeading };

function escapeHtml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function renderKatexSafe(tex: string, displayMode: boolean): string {
  try {
    return katex.renderToString(tex.trim(), {
      displayMode,
      throwOnError: false,
      strict: 'ignore',
    });
  } catch {
    return `<code class="md-math-error">${escapeHtml(tex)}</code>`;
  }
}

/**
 * Protect fenced code blocks & inline code while rendering LaTeX math ($...$ and $$...$$).
 */
function preprocessMath(markdown: string): {
  text: string;
  blocks: Map<string, { html: string; attrFallback: string }>;
} {
  const nonce = createMaskNonce();
  const blocks = new Map<string, { html: string; attrFallback: string }>();
  let idx = 0;

  const store = (html: string, rawSource: string) => {
    const token = `@@ZME${nonce}M${idx++}@@`;
    blocks.set(token, { html, attrFallback: escapeHtml(rawSource) });
    return token;
  };

  // Normalize Windows CRLF/CR line endings so fenced code masks never break
  const normalized = markdown.replace(/\r\n?/g, '\n');

  // Temporarily mask fenced code blocks and inline code so $ inside code is untouched
  const codeMasks = new Map<string, string>();
  let codeIdx = 0;
  let working = normalized.replace(
    /(^|\n)( {0,3}(`{3,}|~{3,})[^\n]*\n[\s\S]*?\n {0,3}\3+[ \t]*(?=\n|$))/g,
    (_m, lead: string, block: string) => {
      const key = `@@ZME${nonce}C${codeIdx++}@@`;
      codeMasks.set(key, block);
      return `${lead}${key}`;
    }
  );

  working = working.replace(/(`+)([^\n]*?)\1/g, (match) => {
    const key = `@@ZME${nonce}IC${codeIdx++}@@`;
    codeMasks.set(key, match);
    return key;
  });

  // Strip mojian-table metadata comments cleanly before HTML export
  working = working.replace(/<!--\s*mojian-table:\s*\{[^\n]*?\}\s*-->/g, '');

  const buildRedactedBadge = (label?: string) => {
    const badgeText = label ? `[2FA: ${label}]` : '[2FA 身份验证器]';
    return {
      badgeText,
      html: `<span class="md-totp-redacted" style="display:inline-flex;align-items:center;padding:1px 7px;border-radius:999px;font-size:0.85em;border:1px solid var(--md-border);background:var(--md-surface);color:var(--md-muted);">${escapeHtml(badgeText)}</span>`,
    };
  };

  // Redact inline TOTP declarations (including malformed multiline variants) so raw 2FA secrets NEVER leak
  working = working.replace(/\{\{\s*totp\s*:[\s\S]*?\}\}/gi, (raw) => {
    const spec = parseTotpDeclaration(raw);
    const { badgeText, html } = buildRedactedBadge(spec.label);
    return store(html, badgeText);
  });

  // Redact raw `otpauth://totp/...` and `otpauth://hotp/...` URIs so pasted/typed seeds never leak in HTML export
  working = working.replace(/otpauth:\/\/(?:totp|hotp)\/[^\s"'<>)\]]+/gi, (raw) => {
    const spec = parseTotpDeclaration(raw);
    const { badgeText, html } = buildRedactedBadge(spec.label);
    return store(html, badgeText);
  });

  // Preserve explicit `<br>` / `<br/>` line breaks (e.g. Shift+Enter inside GFM table cells)
  working = working.replace(/<br\s*\/?>/gi, (raw) => store('<br />', raw));

  // Preserve merged HTML <table> blocks safely in HTML export / print output
  working = working.replace(
    /(^|\n)[ \t]*(<table\b[\s\S]*?<\/table>)[ \t]*(?=\n|$)/gi,
    (_m, lead: string, tableHtml: string) => {
      const safeTable = sanitizeMarkdownHtml(tableHtml);
      return `${lead}\n\n${store(safeTable, '')}\n\n`;
    }
  );

  // Block math $$ ... $$
  working = working.replace(/\$\$([\s\S]+?)\$\$/g, (raw, expr: string) => {
    const rendered = renderKatexSafe(expr, true);
    return `\n\n${store(`<div class="md-math-block">${rendered}</div>`, raw)}\n\n`;
  });

  // Inline math $ ... $ (avoid currency like "$5~$10" and "$100")
  working = working.replace(
    /(^|[^\\$])\$([^\s$](?:[^$\n]*?[^\s$])?)\$(?!\$|\d)/g,
    (match, pre: string, expr: string) => {
      if (/^\d+(?:[.,]\d+)?$/.test(expr.trim())) return match;
      const rendered = renderKatexSafe(expr, false);
      return `${pre}${store(`<span class="md-math-inline">${rendered}</span>`, `$${expr}$`)}`;
    }
  );

  // Restore code masks
  for (const [key, original] of codeMasks.entries()) {
    working = working.split(key).join(original);
  }

  return { text: working, blocks };
}

/**
 * Token-level GFM task list transformer for HTML preview/export that preserves nested sublists cleanly.
 */
function registerPreviewTaskListRule(md: InstanceType<typeof MarkdownIt>): void {
  md.core.ruler.after('inline', 'mojian_preview_task_list', (state) => {
    const tokens = state.tokens;
    let taskIndex = 0;

    for (let i = 0; i < tokens.length; i++) {
      if (tokens[i].type !== 'list_item_open') continue;
      const pTok = tokens[i + 1];
      const inlineTok = tokens[i + 2];
      if (pTok?.type === 'paragraph_open' && inlineTok?.type === 'inline') {
        const m = inlineTok.content.match(/^\[( |x|X)\]\s+/);
        if (m) {
          const checked = m[1].toLowerCase() === 'x';
          const idx = taskIndex++;
          tokens[i].attrJoin('class', 'md-task-item');
          inlineTok.content = inlineTok.content.slice(m[0].length);
          if (inlineTok.children && inlineTok.children.length > 0) {
            const first = inlineTok.children[0];
            if (first.type === 'text') {
              first.content = first.content.replace(/^\[( |x|X)\]\s+/, '');
            }
            const labelOpen = new state.Token('html_inline', '', 0);
            labelOpen.content = `<label class="md-task-label"><input type="checkbox" class="md-task-checkbox" data-task-index="${idx}"${checked ? ' checked' : ''} /><span>`;
            const labelClose = new state.Token('html_inline', '', 0);
            labelClose.content = '</span></label>';
            inlineTok.children.unshift(labelOpen);
            inlineTok.children.push(labelClose);
          }
        }
      }
    }
  });
}

function createMarkdownParser() {
  const md = new MarkdownIt({
    html: false,
    linkify: true,
    typographer: true,
    breaks: false,
  });

  md.use(footnotePlugin);
  registerHighlightMarkRule(md);
  registerPreviewTaskListRule(md);

  // Heading anchor IDs for Table of Contents navigation
  const defaultHeadingOpen =
    md.renderer.rules.heading_open ||
    ((tokens, idx, options, _env, self) => self.renderToken(tokens, idx, options));

  md.renderer.rules.heading_open = (tokens, idx, options, env, self) => {
    const nextToken = tokens[idx + 1];
    const rawText = nextToken?.content || '';
    const baseSlug = slugifyHeading(rawText);
    const safeEnv = (env || {}) as { slugCounts?: Record<string, number> };
    const counts = (safeEnv.slugCounts = safeEnv.slugCounts || {});
    counts[baseSlug] = (counts[baseSlug] || 0) + 1;
    const uniqueSlug = counts[baseSlug] === 1 ? baseSlug : `${baseSlug}-${counts[baseSlug]}`;
    tokens[idx].attrSet('id', uniqueSlug);
    return defaultHeadingOpen(tokens, idx, options, env, self);
  };

  // Custom fenced code renderer: Mermaid diagrams + Highlight.js code blocks with copy affordance
  md.renderer.rules.fence = (tokens, idx, _options, env) => {
    const token = tokens[idx];
    const info = token.info ? token.info.trim() : '';
    const lang = info.split(/\s+/)[0]?.toLowerCase() || '';
    const code = token.content;
    const isDark = Boolean((env as { isDark?: boolean } | undefined)?.isDark);

    if (lang === 'mermaid') {
      if (hasPersistedCanvasLayout(code)) {
        const parsed = parseMermaidToCanvas(code);
        if (parsed && parsed.nodes.length > 0) {
          const svg = renderCanvasToSvg(parsed, { isDark, idPrefix: `mojian-export-canvas-${idx}` });
          return `<div class="md-mermaid-block">${svg}</div>\n`;
        }
      }
      const encoded = encodeURIComponent(code.trim());
      return `<div class="md-mermaid-block" data-mermaid-source="${encoded}"><pre class="md-mermaid-fallback"><code>${escapeHtml(code.trim())}</code></pre></div>\n`;
    }

    let highlighted = '';
    if (lang && hljs.getLanguage(lang)) {
      try {
        highlighted = hljs.highlight(code, { language: lang, ignoreIllegals: true }).value;
      } catch {
        highlighted = escapeHtml(code);
      }
    } else {
      try {
        highlighted = hljs.highlightAuto(code).value;
      } catch {
        highlighted = escapeHtml(code);
      }
    }

    const displayLang = lang || 'text';
    const encodedRaw = encodeURIComponent(code);
    return `<div class="md-code-wrap"><div class="md-code-header"><span class="md-code-lang">${escapeHtml(displayLang)}</span><button type="button" class="md-code-copy" data-copy-code="${encodedRaw}">复制</button></div><pre class="hljs"><code class="language-${escapeHtml(displayLang)}">${highlighted}</code></pre></div>\n`;
  };

  // Safe external links
  const defaultLinkOpen =
    md.renderer.rules.link_open ||
    ((tokens, idx, options, _env, self) => self.renderToken(tokens, idx, options));

  md.renderer.rules.link_open = (tokens, idx, options, env, self) => {
    const href = String(tokens[idx].attrGet('href') || '');
    if (href.startsWith('http://') || href.startsWith('https://')) {
      tokens[idx].attrSet('target', '_blank');
      tokens[idx].attrSet('rel', 'noopener noreferrer');
    }
    return defaultLinkOpen(tokens, idx, options, env, self);
  };

  return md;
}

const parser = createMarkdownParser();

export function renderMarkdownToHtml(
  markdown: string,
  options?: { isDark?: boolean }
): string {
  const { text, blocks } = preprocessMath(markdown);
  const env: Record<string, unknown> = { isDark: Boolean(options?.isDark) };
  let html = parser.render(text, env);

  // Restore math blocks safely outside HTML tags/attributes
  for (const [token, entry] of blocks.entries()) {
    html = html.split(`<p>${token}</p>`).join(entry.html);
  }
  html = replaceTokensOutsideTags(html, blocks);

  return sanitizeMarkdownHtml(html);
}

/**
 * Toggle the Nth GFM task checkbox outside fenced code blocks.
 */
export function toggleTaskCheckboxInMarkdown(markdown: string, taskIndex: number): string {
  const lines = markdown.replace(/\r\n?/g, '\n').split('\n');
  let openFenceChar: '`' | '~' | null = null;
  let openFenceLen = 0;
  let current = 0;

  return lines
    .map((line) => {
      const fenceMatch = line.match(/^\s*(`{3,}|~{3,})(.*)$/);
      if (fenceMatch) {
        const marker = fenceMatch[1];
        const ch = marker[0] as '`' | '~';
        const rest = fenceMatch[2].trim();
        if (!openFenceChar) {
          openFenceChar = ch;
          openFenceLen = marker.length;
          return line;
        }
        if (ch === openFenceChar && marker.length >= openFenceLen && rest === '') {
          openFenceChar = null;
          openFenceLen = 0;
          return line;
        }
      }
      if (openFenceChar) return line;
      return line.replace(
        /^(\s*(?:[-*+]|\d+\.)\s+\[)( |x|X)(\]\s+)/,
        (match, pre: string, state: string, post: string) => {
          if (current++ !== taskIndex) return match;
          const nextState = state.toLowerCase() === 'x' ? ' ' : 'x';
          return `${pre}${nextState}${post}`;
        }
      );
    })
    .join('\n');
}

export function buildStandaloneHtmlDocument(title: string, bodyHtml: string, isDark: boolean): string {
  const bg = isDark ? '#0D1117' : '#FFFFFF';
  const surface = isDark ? '#161B22' : '#F8F9FA';
  const fg = isDark ? '#E6EDF3' : '#111827';
  const muted = isDark ? '#8B949E' : '#6B7280';
  const border = isDark ? '#262D3A' : '#E5E7EB';
  const codeBg = isDark ? '#161B22' : '#F4F5F7';
  const accent = isDark ? '#58A6FF' : '#2563EB';
  const safeBody = sanitizeMarkdownHtml(bodyHtml);

  const hljsStyles = isDark
    ? `.hljs-comment,.hljs-quote{color:#8b949e;font-style:italic}.hljs-keyword,.hljs-selector-tag,.hljs-type{color:#ff7b72;font-weight:500}.hljs-string,.hljs-attr,.hljs-template-variable{color:#a5d6ff}.hljs-number,.hljs-literal,.hljs-variable{color:#ffa657}.hljs-title,.hljs-function .hljs-title,.hljs-built_in{color:#d2a8ff}`
    : `.hljs-comment,.hljs-quote{color:#6b7280;font-style:italic}.hljs-keyword,.hljs-selector-tag,.hljs-type{color:#be123c;font-weight:500}.hljs-string,.hljs-attr,.hljs-template-variable{color:#047857}.hljs-number,.hljs-literal,.hljs-variable{color:#b45309}.hljs-title,.hljs-function .hljs-title,.hljs-built_in{color:#1d4ed8}`;

  return `<!doctype html>
<html lang="zh-CN"${isDark ? ' class="dark"' : ''}>
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escapeHtml(title)}</title>
  <style>
    :root { --md-bg: ${bg}; --md-surface: ${surface}; --md-text: ${fg}; --md-muted: ${muted}; --md-border: ${border}; --md-code-bg: ${codeBg}; --md-accent: ${accent}; }
    body { margin: 0; padding: 40px 24px; background: var(--md-bg); color: var(--md-text); font-family: -apple-system, BlinkMacSystemFont, "Noto Sans SC", "Segoe UI", sans-serif; line-height: 1.75; }
    article { max-width: 820px; margin: 0 auto; word-wrap: break-word; }
    h1, h2, h3 { line-height: 1.3; margin-top: 1.6em; }
    h1 { border-bottom: 1px solid var(--md-border); padding-bottom: 0.35em; }
    a { color: var(--md-accent); text-decoration: underline; text-underline-offset: 3px; }
    mark { background: rgba(250, 204, 21, 0.35); color: inherit; padding: 0.05em 0.25em; border-radius: 4px; }
    img { max-width: 100%; height: auto; border-radius: 8px; border: 1px solid var(--md-border); }
    pre { background: var(--md-code-bg); padding: 14px 16px; border-radius: 8px; overflow-x: auto; border: 1px solid var(--md-border); }
    code { font-family: "JetBrains Mono", Consolas, monospace; font-size: 0.9em; }
    table { width: 100%; border-collapse: collapse; margin: 1.25em 0; }
    th, td { border: 1px solid var(--md-border); padding: 8px 12px; text-align: left; }
    th { background: var(--md-surface); font-weight: 600; }
    blockquote { margin: 1.2em 0; padding: 12px 16px; background: var(--md-surface); border: 1px solid var(--md-border); border-radius: 8px; color: var(--md-muted); }
    li.md-task-item { list-style: none; margin-left: -1.3em; }
    .md-task-label { display: inline-flex; align-items: flex-start; gap: 0.5em; }
    .md-task-checkbox { margin-top: 0.35em; accent-color: var(--md-accent); }
    .md-mermaid-block { margin: 1.25em 0; padding: 14px; border-radius: 10px; border: 1px solid var(--md-border); background: var(--md-surface); text-align: center; overflow-x: auto; }
    .md-mermaid-block svg { max-width: 100%; height: auto; }
    .md-mermaid-fallback { text-align: left; margin: 0; }
    .md-math-block { margin: 1.25em 0; text-align: center; overflow-x: auto; }
    .katex .katex-html { display: none; }
    .md-code-copy { display: none; }
    .md-code-header { font-size: 12px; color: var(--md-muted); margin-bottom: 4px; }
    ${hljsStyles}
  </style>
</head>
<body>
  <article>${safeBody}</article>
</body>
</html>`;
}
