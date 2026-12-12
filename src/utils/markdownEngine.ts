import MarkdownIt from 'markdown-it';
import footnotePlugin from 'markdown-it-footnote';
import hljs from 'highlight.js';
import katex from 'katex';
import type { DocStats, HeadingItem } from '../types/editor';

export function slugifyHeading(text: string): string {
  return (
    text
      .trim()
      .toLowerCase()
      .replace(/[^\u4e00-\u9fa5a-z0-9\s-]/g, '')
      .replace(/\s+/g, '-')
      .replace(/-+/g, '-') || 'section'
  );
}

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
function preprocessMath(markdown: string): { text: string; blocks: Map<string, string> } {
  const blocks = new Map<string, string>();
  let idx = 0;

  const store = (html: string) => {
    const token = `@@MDMATHTOKEN${idx++}@@`;
    blocks.set(token, html);
    return token;
  };

  // Temporarily mask fenced code blocks and inline code so $ inside code is untouched
  const codeMasks = new Map<string, string>();
  let codeIdx = 0;
  let working = markdown.replace(/(^|\n)(`{3,}|~{3,})[\s\S]*?\n\2(?=\n|$)/g, (match) => {
    const key = `@@MDCODEMASK${codeIdx++}@@`;
    codeMasks.set(key, match);
    return key;
  });

  working = working.replace(/`[^`\n]+`/g, (match) => {
    const key = `@@MDCODEMASK${codeIdx++}@@`;
    codeMasks.set(key, match);
    return key;
  });

  // Block math $$ ... $$
  working = working.replace(/\$\$([\s\S]+?)\$\$/g, (_, expr: string) => {
    const rendered = renderKatexSafe(expr, true);
    return `\n\n${store(`<div class="md-math-block">${rendered}</div>`)}\n\n`;
  });

  // Inline math $ ... $ (avoid currency like "$5 and $10" by requiring no leading/trailing space)
  working = working.replace(/(^|[^\\$])\$([^\s$](?:[^$\n]*?[^\s$])?)\$(?!\$)/g, (match, pre: string, expr: string) => {
    // Skip plain numeric currency such as $100
    if (/^\d+(?:[.,]\d+)?$/.test(expr.trim())) return match;
    const rendered = renderKatexSafe(expr, false);
    return `${pre}${store(`<span class="md-math-inline">${rendered}</span>`)}`;
  });

  // Restore code masks
  for (const [key, original] of codeMasks.entries()) {
    working = working.split(key).join(original);
  }

  return { text: working, blocks };
}

function createMarkdownParser() {
  const md = new MarkdownIt({
    html: false,
    linkify: true,
    typographer: true,
    breaks: false,
  });

  md.use(footnotePlugin);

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
  md.renderer.rules.fence = (tokens, idx) => {
    const token = tokens[idx];
    const info = token.info ? token.info.trim() : '';
    const lang = info.split(/\s+/)[0]?.toLowerCase() || '';
    const code = token.content;

    if (lang === 'mermaid') {
      const encoded = encodeURIComponent(code.trim());
      return `<div class="md-mermaid-block" data-mermaid-source="${encoded}"><div class="md-mermaid-loading">正在渲染图表...</div></div>\n`;
    }

    let highlighted: string;
    let displayLang = lang || 'text';
    if (lang && hljs.getLanguage(lang)) {
      try {
        highlighted = hljs.highlight(code, { language: lang, ignoreIllegals: true }).value;
      } catch {
        highlighted = escapeHtml(code);
      }
    } else if (!lang && code.trim().length > 0) {
      const auto = hljs.highlightAuto(code);
      highlighted = auto.value;
      if (auto.language) displayLang = auto.language;
    } else {
      highlighted = escapeHtml(code);
    }

    const encodedCopy = encodeURIComponent(code);
    return `<div class="md-code-wrap"><div class="md-code-header"><span class="md-code-lang">${escapeHtml(displayLang)}</span><button type="button" class="md-code-copy" data-copy-code="${encodedCopy}" aria-label="复制代码">复制</button></div><pre class="hljs"><code class="language-${escapeHtml(displayLang)}">${highlighted}</code></pre></div>\n`;
  };

  // Links open safely in new tab for external URLs
  const defaultLinkOpen =
    md.renderer.rules.link_open ||
    ((tokens, idx, options, _env, self) => self.renderToken(tokens, idx, options));

  md.renderer.rules.link_open = (tokens, idx, options, env, self) => {
    const href = String(tokens[idx].attrGet('href') || '');
    if (/^https?:\/\//i.test(href)) {
      tokens[idx].attrSet('target', '_blank');
      tokens[idx].attrSet('rel', 'noopener noreferrer');
    }
    return defaultLinkOpen(tokens, idx, options, env, self);
  };

  return md;
}

const parser = createMarkdownParser();

/**
 * Transform GFM task list items (`- [ ]` / `- [x]`) into clean accessible checkboxes.
 */
function transformTaskLists(html: string): string {
  let taskIndex = 0;
  return html.replace(/<li>(\s*(?:<p>)?)\s*\[( |x|X)\]\s+/g, (_match, prefix: string, state: string) => {
    const checked = state.toLowerCase() === 'x';
    const idx = taskIndex++;
    return `<li class="md-task-item">${prefix}<label class="md-task-label"><input type="checkbox" class="md-task-checkbox" data-task-index="${idx}" ${checked ? 'checked' : ''} /><span>`;
  }).replace(/(<li class="md-task-item">[\s\S]*?)(<\/p>)?<\/li>/g, (match, body: string, closeP?: string) => {
    if (!body.includes('class="md-task-label"')) return match;
    return `${body}</span></label>${closeP || ''}</li>`;
  });
}

export function renderMarkdownToHtml(markdown: string): string {
  const { text, blocks } = preprocessMath(markdown);
  const env: Record<string, unknown> = {};
  let html = parser.render(text, env);

  // Restore math blocks
  for (const [token, renderedHtml] of blocks.entries()) {
    html = html.split(`<p>${token}</p>`).join(renderedHtml);
    html = html.split(token).join(renderedHtml);
  }

  html = transformTaskLists(html);
  return html;
}

export function toggleTaskCheckboxInMarkdown(markdown: string, taskIndex: number): string {
  let current = 0;
  return markdown.replace(/^(\s*(?:[-*+]|\d+\.)\s+\[)( |x|X)(\]\s+)/gm, (match, pre: string, state: string, post: string) => {
    if (current++ !== taskIndex) return match;
    const nextState = state.toLowerCase() === 'x' ? ' ' : 'x';
    return `${pre}${nextState}${post}`;
  });
}

export function extractHeadings(markdown: string): HeadingItem[] {
  const headings: HeadingItem[] = [];
  const slugCounts: Record<string, number> = {};
  const lines = markdown.split('\n');
  let inCodeFence = false;

  lines.forEach((line, index) => {
    if (/^\s*(`{3,}|~{3,})/.test(line)) {
      inCodeFence = !inCodeFence;
      return;
    }
    if (inCodeFence) return;

    const match = line.match(/^(#{1,6})\s+(.+?)\s*#*\s*$/);
    if (match) {
      const level = match[1].length;
      const text = match[2].replace(/[*_`~]/g, '').trim();
      const baseSlug = slugifyHeading(text);
      slugCounts[baseSlug] = (slugCounts[baseSlug] || 0) + 1;
      const id = slugCounts[baseSlug] === 1 ? baseSlug : `${baseSlug}-${slugCounts[baseSlug]}`;
      headings.push({ id, level, text, line: index + 1 });
    }
  });

  return headings;
}

export function computeDocStats(markdown: string): DocStats {
  const trimmed = markdown.trim();
  if (!trimmed) {
    return { words: 0, characters: 0, lines: 1, readingMinutes: 0 };
  }
  const cjkChars = (trimmed.match(/[\u4e00-\u9fa5]/g) || []).length;
  const latinWords = (trimmed.replace(/[\u4e00-\u9fa5]/g, ' ').match(/[a-zA-Z0-9_'-]+/g) || []).length;
  const words = cjkChars + latinWords;
  const characters = markdown.length;
  const lines = markdown.split('\n').length;
  const readingMinutes = Math.max(1, Math.ceil(words / 300));
  return { words, characters, lines, readingMinutes };
}

export function buildStandaloneHtmlDocument(title: string, bodyHtml: string, isDark: boolean): string {
  const bg = isDark ? '#0D1117' : '#FFFFFF';
  const fg = isDark ? '#E6EDF3' : '#111827';
  const muted = isDark ? '#8B949E' : '#6B7280';
  const border = isDark ? '#262D3A' : '#E5E7EB';
  const codeBg = isDark ? '#161B22' : '#F4F5F7';

  return `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escapeHtml(title)}</title>
  <style>
    body { margin: 0; padding: 40px 24px; background: ${bg}; color: ${fg}; font-family: -apple-system, BlinkMacSystemFont, "Noto Sans SC", "Segoe UI", sans-serif; line-height: 1.75; }
    article { max-width: 820px; margin: 0 auto; }
    h1, h2, h3 { line-height: 1.3; margin-top: 1.6em; }
    h1 { border-bottom: 1px solid ${border}; padding-bottom: 0.35em; }
    pre { background: ${codeBg}; padding: 14px 16px; border-radius: 8px; overflow-x: auto; border: 1px solid ${border}; }
    code { font-family: "JetBrains Mono", Consolas, monospace; font-size: 0.9em; }
    table { width: 100%; border-collapse: collapse; margin: 1.25em 0; }
    th, td { border: 1px solid ${border}; padding: 8px 12px; text-align: left; }
    blockquote { margin: 1.2em 0; padding: 12px 16px; background: ${codeBg}; border-radius: 8px; color: ${muted}; }
    .md-code-copy { display: none; }
    .md-code-header { font-size: 12px; color: ${muted}; margin-bottom: 4px; }
  </style>
</head>
<body>
  <article>${bodyHtml}</article>
</body>
</html>`;
}
