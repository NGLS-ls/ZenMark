import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Node, mergeAttributes } from '@tiptap/core';
import {
  NodeViewContent,
  NodeViewWrapper,
  ReactNodeViewRenderer,
  type NodeViewProps,
} from '@tiptap/react';
import katex from 'katex';
import { Check, Copy, GitBranch, Sigma, Trash2, Edit3 } from 'lucide-react';
import {
  hasPersistedCanvasLayout,
  parseMermaidToCanvas,
  renderCanvasToSvg,
} from '../../utils/diagramCanvasModel';
import { sanitizeSvgHtml } from '../../utils/sanitizeHtml';

let mermaidModulePromise: Promise<typeof import('mermaid')> | null = null;
let mermaidRenderQueue: Promise<void> = Promise.resolve();
export function loadMermaid() {
  if (!mermaidModulePromise) {
    mermaidModulePromise = import('mermaid');
  }
  return mermaidModulePromise;
}

// Shared single MutationObserver for dark-mode changes across all diagrams
const darkListeners = new Set<(isDark: boolean) => void>();
let sharedDarkObserver: MutationObserver | null = null;
function subscribeDarkMode(cb: (isDark: boolean) => void): () => void {
  darkListeners.add(cb);
  if (!sharedDarkObserver && typeof document !== 'undefined') {
    sharedDarkObserver = new MutationObserver(() => {
      const dark = document.documentElement.classList.contains('dark');
      darkListeners.forEach((fn) => fn(dark));
    });
    sharedDarkObserver.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['class'],
    });
  }
  return () => {
    darkListeners.delete(cb);
    if (darkListeners.size === 0 && sharedDarkObserver) {
      sharedDarkObserver.disconnect();
      sharedDarkObserver = null;
    }
  };
}

const LANGUAGES = [
  'typescript',
  'javascript',
  'python',
  'go',
  'rust',
  'java',
  'cpp',
  'html',
  'css',
  'json',
  'sql',
  'bash',
  'yaml',
  'markdown',
  'plaintext',
];

export const CodeBlockNodeView: React.FC<NodeViewProps> = ({
  node,
  updateAttributes,
  deleteNode,
}) => {
  const [copied, setCopied] = useState(false);
  const copyTimerRef = useRef<number | null>(null);
  const language = String(node.attrs.language || 'typescript');
  const languageOptions = useMemo(
    () => (LANGUAGES.includes(language) ? LANGUAGES : [language, ...LANGUAGES]),
    [language]
  );

  useEffect(() => {
    return () => {
      if (copyTimerRef.current) window.clearTimeout(copyTimerRef.current);
    };
  }, []);

  const handleCopy = async () => {
    if (!navigator.clipboard?.writeText) return;
    try {
      await navigator.clipboard.writeText(node.textContent);
      setCopied(true);
      if (copyTimerRef.current) window.clearTimeout(copyTimerRef.current);
      copyTimerRef.current = window.setTimeout(() => setCopied(false), 1400);
    } catch {
      setCopied(false);
    }
  };

  return (
    <NodeViewWrapper className="md-editor-code-block my-4 rounded-xl overflow-hidden" data-testid="live-code-block">
      <div
        contentEditable={false}
        className="flex items-center justify-between px-3 py-1.5 text-xs select-none"
        style={{
          backgroundColor: 'var(--md-surface)',
          borderBottom: '1px solid var(--md-border)',
          color: 'var(--md-muted)',
        }}
      >
        <select
          aria-label="代码块编程语言"
          value={language}
          onChange={(e) => updateAttributes({ language: e.target.value })}
          className="bg-transparent font-mono text-xs outline-none cursor-pointer"
          style={{ color: 'var(--md-text)' }}
        >
          {languageOptions.map((lang) => (
            <option
              key={lang}
              value={lang}
              style={{ backgroundColor: 'var(--md-bg)', color: 'var(--md-text)' }}
            >
              {lang}
            </option>
          ))}
        </select>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => void handleCopy()}
            className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] cursor-pointer hover:opacity-80"
            style={{
              backgroundColor: 'var(--md-bg)',
              border: '1px solid var(--md-border)',
              color: 'var(--md-text)',
            }}
          >
            {copied ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
            {copied ? '已复制' : '复制'}
          </button>
          <button
            type="button"
            onClick={deleteNode}
            aria-label="删除代码块"
            className="p-1 rounded hover:text-red-500 cursor-pointer"
            style={{ color: 'var(--md-muted)' }}
          >
            <Trash2 className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      <pre
        className="hljs m-0 px-4 py-3.5 overflow-x-auto font-mono text-[0.88em] leading-relaxed"
        style={{ backgroundColor: 'var(--md-code-bg)' }}
      >
        <NodeViewContent as={'code' as 'div'} />
      </pre>
    </NodeViewWrapper>
  );
};

// ---------------- Mermaid Block Custom Node ----------------

let inlineMermaidSeq = 0;

interface MermaidEditEventDetail {
  code: string;
  onSave: (nextCode: string) => void;
}

const MermaidNodeView: React.FC<NodeViewProps> = ({
  editor,
  getPos,
  node,
  updateAttributes,
  deleteNode,
}) => {
  const code = String(node.attrs.code || '');
  const [svg, setSvg] = useState<string>('');
  const [error, setError] = useState<string>('');
  const [isDark, setIsDark] = useState<boolean>(() =>
    typeof document !== 'undefined' ? document.documentElement.classList.contains('dark') : false
  );

  // Subscribe to shared html.dark observer so diagrams automatically re-theme
  useEffect(() => subscribeDarkMode(setIsDark), []);

  useEffect(() => {
    let cancelled = false;

    // If the diagram was saved from the Graphical Diagram Editor with persisted canvas
    // coordinates/routing (`%% mojian-canvas:`), render the exact WYSIWYG canvas SVG so
    // node positions, newly added nodes, colors, and polyline connectors match 1:1.
    if (hasPersistedCanvasLayout(code)) {
      const parsed = parseMermaidToCanvas(code);
      if (parsed && parsed.nodes.length > 0) {
        const idPrefix = `mojian-live-canvas-${++inlineMermaidSeq}`;
        setSvg(sanitizeSvgHtml(renderCanvasToSvg(parsed, { isDark, idPrefix })));
        setError('');
        return;
      }
    }

    const render = async () => {
      // Serialize mermaid.initialize + mermaid.render across concurrent diagrams
      const task = mermaidRenderQueue.then(async () => {
        if (cancelled) return;
        try {
          const { default: mermaid } = await loadMermaid();
          if (cancelled) return;
          mermaid.initialize({
            startOnLoad: false,
            theme: isDark ? 'dark' : 'neutral',
            securityLevel: 'strict',
            fontFamily: "'Plus Jakarta Sans', 'Noto Sans SC', sans-serif",
          });
          const id = `mojian-live-mermaid-${++inlineMermaidSeq}`;
          const result = await mermaid.render(id, code.trim());
          if (!cancelled) {
            setSvg(sanitizeSvgHtml(result.svg));
            setError('');
          }
        } catch (err) {
          if (!cancelled) {
            setError(err instanceof Error ? err.message : '图表渲染失败');
          }
        }
      });
      mermaidRenderQueue = task.catch(() => {});
      await task;
    };

    void render();
    return () => {
      cancelled = true;
    };
  }, [code, isDark]);

  const handleOpenGraphicalEditor = () => {
    const detail: MermaidEditEventDetail = {
      code,
      onSave: (nextCode: string) => {
        if (editor && !editor.isDestroyed && typeof getPos === 'function') {
          const pos = getPos();
          if (typeof pos === 'number' && pos >= 0) {
            const currentNode = editor.state.doc.nodeAt(pos);
            if (currentNode && currentNode.type.name === 'mermaidBlock') {
              const tr = editor.state.tr.setNodeMarkup(pos, undefined, {
                ...currentNode.attrs,
                code: nextCode,
              });
              editor.view.dispatch(tr);
              return;
            }
          }
        }
        updateAttributes({ code: nextCode });
      },
    };
    window.dispatchEvent(new CustomEvent('mojian:edit-diagram', { detail }));
  };

  return (
    <NodeViewWrapper
      className="my-5 rounded-xl overflow-hidden group"
      contentEditable={false}
      data-testid="live-mermaid-block"
      style={{
        backgroundColor: 'var(--md-surface)',
        border: '1px solid var(--md-border)',
      }}
    >
      <div
        className="flex items-center justify-between px-3.5 py-2 text-xs select-none"
        style={{ borderBottom: '1px solid var(--md-border)', color: 'var(--md-muted)' }}
      >
        <span className="inline-flex items-center gap-1.5 font-medium">
          <GitBranch className="w-3.5 h-3.5" style={{ color: 'var(--md-accent)' }} />
          交互图表（点击可图形化编辑）
        </span>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={handleOpenGraphicalEditor}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-[11px] font-medium cursor-pointer transition-opacity hover:opacity-85"
            style={{
              backgroundColor: 'var(--md-bg)',
              border: '1px solid var(--md-border)',
              color: 'var(--md-accent)',
            }}
          >
            <Edit3 className="w-3 h-3" />
            图形化编辑
          </button>
          <button
            type="button"
            onClick={deleteNode}
            aria-label="删除图表"
            className="p-1 rounded hover:text-red-500 cursor-pointer"
            style={{ color: 'var(--md-muted)' }}
          >
            <Trash2 className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      <div
        onDoubleClick={handleOpenGraphicalEditor}
        className="p-5 overflow-x-auto text-center cursor-pointer"
        title="双击进入图形化图表编辑器"
      >
        {error ? (
          <div className="text-xs font-mono text-red-500 text-left whitespace-pre-wrap">{error}</div>
        ) : svg ? (
          <div
            className="inline-block max-w-full [&>svg]:max-w-full [&>svg]:h-auto"
            dangerouslySetInnerHTML={{ __html: svg }}
          />
        ) : (
          <span className="text-xs" style={{ color: 'var(--md-muted)' }}>
            正在渲染图表...
          </span>
        )}
      </div>
    </NodeViewWrapper>
  );
};

export const MermaidBlockExtension = Node.create({
  name: 'mermaidBlock',
  group: 'block',
  atom: true,
  selectable: true,

  addAttributes() {
    return {
      code: {
        default: 'flowchart LR\n  A["开始"] --> B["完成"]',
        parseHTML: (el) => {
          const encoded = el.getAttribute('data-code') || '';
          try {
            return decodeURIComponent(encoded);
          } catch {
            return encoded;
          }
        },
        renderHTML: (attrs) => ({
          'data-type': 'mermaid-block',
          'data-code': encodeURIComponent(String(attrs.code || '')),
        }),
      },
    };
  },

  parseHTML() {
    return [{ tag: 'div[data-type="mermaid-block"]' }];
  },

  renderHTML({ HTMLAttributes }) {
    return ['div', mergeAttributes(HTMLAttributes)];
  },

  addNodeView() {
    return ReactNodeViewRenderer(MermaidNodeView);
  },
});

// ---------------- KaTeX Math Block Custom Node ----------------

const MathNodeView: React.FC<NodeViewProps> = ({ node, updateAttributes, deleteNode }) => {
  const tex = String(node.attrs.tex || '');
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(tex);

  useEffect(() => {
    setDraft(tex);
  }, [tex]);

  const rendered = useMemo(() => {
    const expr = (editing ? draft : tex).trim() || '\\text{公式}';
    try {
      return {
        html: katex.renderToString(expr, {
          displayMode: true,
          throwOnError: false,
          strict: 'ignore',
        }),
        fallback: null as string | null,
      };
    } catch {
      return { html: '', fallback: expr };
    }
  }, [editing, draft, tex]);

  return (
    <NodeViewWrapper
      className="my-4 rounded-xl overflow-hidden"
      contentEditable={false}
      data-testid="live-math-block"
      style={{
        backgroundColor: 'var(--md-surface)',
        border: '1px solid var(--md-border)',
      }}
    >
      {editing ? (
        <div className="p-3.5 space-y-2.5">
          <div className="flex items-center justify-between text-xs">
            <span className="inline-flex items-center gap-1.5 font-medium" style={{ color: 'var(--md-muted)' }}>
              <Sigma className="w-3.5 h-3.5" style={{ color: 'var(--md-accent)' }} />
              LaTeX 数学公式编辑
            </span>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => {
                  updateAttributes({ tex: draft });
                  setEditing(false);
                }}
                className="px-2.5 py-1 rounded-md text-xs font-medium text-white cursor-pointer"
                style={{ backgroundColor: 'var(--md-accent)' }}
              >
                完成
              </button>
              <button
                type="button"
                onClick={deleteNode}
                aria-label="删除数学公式"
                className="p-1 rounded hover:text-red-500 cursor-pointer"
                style={{ color: 'var(--md-muted)' }}
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
          <textarea
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            rows={2}
            aria-label="LaTeX 数学公式源码"
            className="w-full p-2.5 text-xs font-mono rounded-lg outline-none resize-y"
            style={{
              backgroundColor: 'var(--md-bg)',
              border: '1px solid var(--md-border)',
              color: 'var(--md-text)',
            }}
          />
          <div
            className="p-3 rounded-lg text-center overflow-x-auto"
            style={{ backgroundColor: 'var(--md-bg)' }}
          >
            {rendered.fallback !== null ? (
              <code>{rendered.fallback}</code>
            ) : (
              <div dangerouslySetInnerHTML={{ __html: rendered.html }} />
            )}
          </div>
        </div>
      ) : (
        <div
          onClick={() => setEditing(true)}
          role="button"
          tabIndex={0}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') setEditing(true);
          }}
          title="点击编辑数学公式"
          className="px-4 py-3.5 text-center overflow-x-auto cursor-pointer hover:opacity-85 transition-opacity"
        >
          {rendered.fallback !== null ? (
            <code>{rendered.fallback}</code>
          ) : (
            <div dangerouslySetInnerHTML={{ __html: rendered.html }} />
          )}
        </div>
      )}
    </NodeViewWrapper>
  );
};

export const MathBlockExtension = Node.create({
  name: 'mathBlock',
  group: 'block',
  atom: true,
  selectable: true,

  addAttributes() {
    return {
      tex: {
        default: 'E = mc^2',
        parseHTML: (el) => {
          const encoded = el.getAttribute('data-tex') || '';
          try {
            return decodeURIComponent(encoded);
          } catch {
            return encoded;
          }
        },
        renderHTML: (attrs) => ({
          'data-type': 'math-block',
          'data-tex': encodeURIComponent(String(attrs.tex || '')),
        }),
      },
    };
  },

  parseHTML() {
    return [{ tag: 'div[data-type="math-block"]' }];
  },

  renderHTML({ HTMLAttributes }) {
    return ['div', mergeAttributes(HTMLAttributes)];
  },

  addNodeView() {
    return ReactNodeViewRenderer(MathNodeView);
  },
});

// ---------------- KaTeX Inline Math Custom Node ----------------

const InlineMathNodeView: React.FC<NodeViewProps> = ({ node, updateAttributes }) => {
  const tex = String(node.attrs.tex || '');
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(tex);

  useEffect(() => {
    setDraft(tex);
  }, [tex]);

  const rendered = useMemo(() => {
    const expr = tex.trim() || 'x';
    try {
      return {
        html: katex.renderToString(expr, {
          displayMode: false,
          throwOnError: false,
          strict: 'ignore',
        }),
        fallback: null as string | null,
      };
    } catch {
      return { html: '', fallback: expr };
    }
  }, [tex]);

  return (
    <NodeViewWrapper as="span" className="inline-block align-baseline mx-0.5" contentEditable={false}>
      {editing ? (
        <input
          type="text"
          autoFocus
          value={draft}
          aria-label="编辑行内公式"
          onChange={(e) => setDraft(e.target.value)}
          onBlur={() => {
            updateAttributes({ tex: draft.trim() || tex });
            setEditing(false);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              updateAttributes({ tex: draft.trim() || tex });
              setEditing(false);
            } else if (e.key === 'Escape') {
              setDraft(tex);
              setEditing(false);
            }
          }}
          className="px-1.5 py-0.5 text-xs font-mono rounded outline-none"
          style={{
            backgroundColor: 'var(--md-surface)',
            border: '1px solid var(--md-accent)',
            color: 'var(--md-text)',
            width: `${Math.max(8, draft.length + 2)}ch`,
          }}
        />
      ) : (
        <span
          role="button"
          tabIndex={0}
          onClick={() => setEditing(true)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') setEditing(true);
          }}
          title="点击编辑行内公式"
          className="px-1 py-0.5 rounded cursor-pointer hover:opacity-80 transition-opacity"
          style={{ backgroundColor: 'var(--md-surface)' }}
        >
          {rendered.fallback !== null ? (
            <code>{rendered.fallback}</code>
          ) : (
            <span dangerouslySetInnerHTML={{ __html: rendered.html }} />
          )}
        </span>
      )}
    </NodeViewWrapper>
  );
};

export const InlineMathExtension = Node.create({
  name: 'inlineMath',
  group: 'inline',
  inline: true,
  atom: true,
  selectable: true,

  addAttributes() {
    return {
      tex: {
        default: 'E = mc^2',
        parseHTML: (el) => {
          const encoded = el.getAttribute('data-tex') || '';
          try {
            return decodeURIComponent(encoded);
          } catch {
            return encoded;
          }
        },
        renderHTML: (attrs) => ({
          'data-type': 'inline-math',
          'data-tex': encodeURIComponent(String(attrs.tex || '')),
        }),
      },
    };
  },

  parseHTML() {
    return [{ tag: 'span[data-type="inline-math"]' }];
  },

  renderHTML({ HTMLAttributes }) {
    return ['span', mergeAttributes(HTMLAttributes)];
  },

  addNodeView() {
    return ReactNodeViewRenderer(InlineMathNodeView);
  },
});

