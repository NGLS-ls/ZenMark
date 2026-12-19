import DOMPurify, { type Config as DOMPurifyConfig } from 'dompurify';

type ExtendedDOMPurifyConfig = DOMPurifyConfig & {
  HTML_INTEGRATION_POINTS?: Record<string, boolean>;
};

const FORBID_TAGS = ['script', 'iframe', 'object', 'embed', 'form', 'input', 'textarea', 'button'];

/**
 * Sanitize Mermaid/Canvas SVG before mounting into DOM via dangerouslySetInnerHTML.
 * Enables DOMPurify's `HTML_INTEGRATION_POINTS.foreignobject` so Mermaid <foreignObject>
 * HTML labels (<div>/<span>/<p>) are preserved while stripping all script/event-handler XSS vectors.
 */
export function sanitizeSvgHtml(rawSvg: string): string {
  if (!rawSvg) return '';
  if (typeof window === 'undefined' || typeof DOMPurify?.sanitize !== 'function') {
    return rawSvg;
  }
  const config: ExtendedDOMPurifyConfig = {
    USE_PROFILES: { svg: true, svgFilters: true, html: true },
    ADD_TAGS: ['foreignObject'],
    ADD_ATTR: ['xmlns'],
    HTML_INTEGRATION_POINTS: { foreignobject: true },
    FORBID_TAGS: ['script', 'iframe', 'object', 'embed', 'form'],
  };
  return DOMPurify.sanitize(rawSvg, config) as string;
}

/**
 * Sanitize rendered Markdown HTML (including KaTeX MathML/HTML and SVG diagrams) for safe export/render.
 */
export function sanitizeMarkdownHtml(rawHtml: string): string {
  if (!rawHtml) return '';
  if (typeof window === 'undefined' || typeof DOMPurify?.sanitize !== 'function') {
    return rawHtml;
  }
  const config: ExtendedDOMPurifyConfig = {
    USE_PROFILES: { html: true, svg: true, svgFilters: true, mathMl: true },
    ADD_TAGS: ['foreignObject', 'input', 'button'],
    HTML_INTEGRATION_POINTS: { foreignobject: true },
    ADD_ATTR: [
      'xmlns',
      'target',
      'rel',
      'type',
      'checked',
      'data-type',
      'data-code',
      'data-tex',
      'data-checked',
      'data-task-index',
      'data-copy-code',
      'data-mermaid-source',
      'data-mojian-canvas-svg',
      'data-node-id',
      'data-node-x',
      'data-node-y',
    ],
    FORBID_TAGS: FORBID_TAGS.filter((t) => t !== 'input' && t !== 'button'),
  };
  return DOMPurify.sanitize(rawHtml, config) as string;
}

/**
 * Generate a collision-resistant random token prefix per parse/render invocation.
 */
export function createMaskNonce(): string {
  try {
    if (typeof globalThis.crypto?.randomUUID === 'function') {
      return globalThis.crypto.randomUUID().replace(/-/g, '').slice(0, 16);
    }
  } catch {
    // Fallback below
  }
  return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
}

/**
 * Replace placeholder tokens with rich HTML ONLY in HTML text content (never inside `<tag attr="...">`),
 * while restoring safe attribute-escaped fallback text if a token landed inside an HTML attribute.
 */
export function replaceTokensOutsideTags(
  html: string,
  tokenMap: Map<string, { html: string; attrFallback: string }>
): string {
  if (tokenMap.size === 0 || !html) return html;

  const replaceFromMap = (segment: string, inTag: boolean): string => {
    let out = segment;
    for (const [token, entry] of tokenMap.entries()) {
      if (out.includes(token)) {
        out = out.split(token).join(inTag ? entry.attrFallback : entry.html);
      }
    }
    return out;
  };

  let result = '';
  let lastIndex = 0;
  const tagRe = /<[^>]*>/g;
  let match: RegExpExecArray | null;
  while ((match = tagRe.exec(html)) !== null) {
    if (match.index > lastIndex) {
      result += replaceFromMap(html.slice(lastIndex, match.index), false);
    }
    result += replaceFromMap(match[0], true);
    lastIndex = tagRe.lastIndex;
  }
  if (lastIndex < html.length) {
    result += replaceFromMap(html.slice(lastIndex), false);
  }
  return result;
}
