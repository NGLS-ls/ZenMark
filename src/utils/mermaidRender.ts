import { sanitizeSvgHtml } from './sanitizeHtml';

let mermaidModulePromise: Promise<typeof import('mermaid')> | null = null;
let mermaidRenderQueue: Promise<void> = Promise.resolve();

export function loadMermaid() {
  if (!mermaidModulePromise) {
    mermaidModulePromise = import('mermaid');
  }
  return mermaidModulePromise;
}

/**
 * Removes any temporary containers or leaked error-bomb SVGs that Mermaid v11/v12
 * may attach directly to `document.body` during rendering or parse failures.
 */
export function cleanupMermaidArtifacts(renderId?: string): void {
  if (typeof document === 'undefined') return;
  if (renderId) {
    document.getElementById(renderId)?.remove();
    document.getElementById(`d${renderId}`)?.remove();
  }
  const bodyChildren = Array.from(document.body?.children || []);
  for (const el of bodyChildren) {
    if (el.id === 'root') continue;
    const id = el.id || '';
    const isStaleMojianMermaid =
      id.startsWith('dmojian-live-mermaid-') ||
      id.startsWith('mojian-live-mermaid-') ||
      id.startsWith('dmojian-graph-preview-') ||
      id.startsWith('mojian-graph-preview-');
    const isMermaidErrorBomb =
      el.getAttribute('aria-roledescription') === 'error' ||
      Boolean(el.querySelector?.('svg[aria-roledescription="error"]'));
    if (isStaleMojianMermaid || isMermaidErrorBomb) {
      el.remove();
    }
  }
}

/**
 * Non-destructive compatibility fallback for Mermaid v12 `stateDiagram` / `stateDiagram-v2`
 * transition labels containing `::` (e.g. Rust/C++ paths like `HostCommand::Alert`),
 * which Mermaid 12's stateDiagram lexer otherwise misparses as state syntax.
 * Returns `null` if no rewrite applies.
 */
export function buildStateDiagramFallback(source: string): string | null {
  const trimmed = source.trim();
  if (!/^stateDiagram(?:-v2)?\b/i.test(trimmed)) return null;

  let changed = false;
  const rewritten = trimmed
    .split('\n')
    .map((line) => {
      const m = line.match(/^(\s*[^\n]+?-->\s*[^\n:]+?:\s*)(.+)$/);
      if (!m) return line;
      const prefix = m[1];
      let label = m[2].trim();
      const orig = label;
      if (label.length >= 2 && label.startsWith('"') && label.endsWith('"')) {
        label = label.slice(1, -1);
      }
      // Replace Rust/C++ scope operator `::` with Unicode ratio colons so Mermaid's lexer won't choke
      label = label.replace(/::/g, '\u2236\u2236');
      if (label !== orig) {
        changed = true;
        return `${prefix}${label}`;
      }
      return line;
    })
    .join('\n');

  return changed ? rewritten : null;
}

function isMermaidErrorSvg(svg: string): boolean {
  return (
    /aria-roledescription=["']error["']/i.test(svg) ||
    /Syntax error in text/i.test(svg)
  );
}

export interface SafeMermaidRenderOptions {
  id: string;
  code: string;
  isDark: boolean;
  sanitize?: boolean;
}

/**
 * Serialized, sandboxed Mermaid renderer with `suppressErrorRendering: true` and strict
 * DOM artifact cleanup so syntax errors NEVER leak error-bomb SVGs onto `document.body`.
 */
export async function renderMermaidSvgSafe({
  id,
  code,
  isDark,
  sanitize = true,
}: SafeMermaidRenderOptions): Promise<string> {
  const trimmed = code.trim();
  if (!trimmed) {
    throw new Error('图表代码为空');
  }

  let outputSvg = '';
  let capturedError: unknown = null;

  const task = mermaidRenderQueue.then(async () => {
    let sandbox: HTMLDivElement | null = null;
    try {
      const { default: mermaid } = await loadMermaid();
      mermaid.initialize({
        startOnLoad: false,
        suppressErrorRendering: true,
        theme: isDark ? 'dark' : 'neutral',
        securityLevel: 'strict',
        htmlLabels: false,
        flowchart: { htmlLabels: false },
        class: { htmlLabels: false },
        fontFamily: "'Plus Jakarta Sans', 'Noto Sans SC', sans-serif",
      });

      if (typeof document !== 'undefined' && document.body) {
        sandbox = document.createElement('div');
        sandbox.setAttribute('data-mojian-mermaid-sandbox', id);
        sandbox.style.cssText =
          'position:fixed;left:-99999px;top:-99999px;width:1200px;visibility:hidden;pointer-events:none;overflow:hidden;';
        document.body.appendChild(sandbox);
      }

      const attemptRender = async (renderId: string, source: string): Promise<string> => {
        const res = sandbox
          ? await mermaid.render(renderId, source, sandbox)
          : await mermaid.render(renderId, source);
        if (!res?.svg || isMermaidErrorSvg(res.svg)) {
          throw new Error('Mermaid 图表语法解析失败');
        }
        return res.svg;
      };

      try {
        const rawSvg = await attemptRender(id, trimmed);
        outputSvg = sanitize ? sanitizeSvgHtml(rawSvg) : rawSvg;
      } catch (primaryErr) {
        cleanupMermaidArtifacts(id);
        const fallbackSource = buildStateDiagramFallback(trimmed);
        if (fallbackSource) {
          const fallbackId = `${id}-fb`;
          try {
            const rawSvg = await attemptRender(fallbackId, fallbackSource);
            outputSvg = sanitize ? sanitizeSvgHtml(rawSvg) : rawSvg;
          } catch {
            cleanupMermaidArtifacts(fallbackId);
            throw primaryErr;
          } finally {
            cleanupMermaidArtifacts(fallbackId);
          }
        } else {
          throw primaryErr;
        }
      }
    } catch (err) {
      capturedError = err;
    } finally {
      sandbox?.remove();
      cleanupMermaidArtifacts(id);
    }
  });

  mermaidRenderQueue = task.catch(() => {});
  await task;

  if (capturedError) {
    throw capturedError instanceof Error ? capturedError : new Error(String(capturedError));
  }
  return outputSvg;
}
