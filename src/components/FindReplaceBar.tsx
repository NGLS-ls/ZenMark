import React, { useEffect, useMemo, useState } from 'react';
import { ChevronDown, ChevronUp, Replace, X } from 'lucide-react';

interface FindReplaceBarProps {
  content: string;
  initialQuery?: string;
  onReplaceAll: (nextContent: string) => void;
  onClose: () => void;
}

interface TextMatchRange {
  start: number;
  end: number;
}

/**
 * Identify protected ranges (inline Base64 image data URLs and persisted Mermaid canvas metadata comments)
 * so Find & Replace never corrupts embedded images or visual diagram coordinates.
 */
function findProtectedRanges(source: string): TextMatchRange[] {
  const ranges: TextMatchRange[] = [];
  const patterns = [
    /data:image\/[a-zA-Z0-9.+-]+;base64,[A-Za-z0-9+/=]+/gi,
    /^[ \t]*%%[ \t]*mojian-canvas:[^\n]*$/gm,
  ];
  for (const re of patterns) {
    let m: RegExpExecArray | null;
    while ((m = re.exec(source)) !== null) {
      ranges.push({ start: m.index, end: m.index + m[0].length });
    }
  }
  return ranges;
}

function isRangeProtected(start: number, end: number, protectedRanges: TextMatchRange[]): boolean {
  return protectedRanges.some((r) => start < r.end && end > r.start);
}

export function findSafeMatches(
  content: string,
  query: string,
  caseSensitive: boolean
): TextMatchRange[] {
  if (!query) return [];
  const escaped = query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const regex = new RegExp(escaped, caseSensitive ? 'g' : 'gi');
  const protectedRanges = findProtectedRanges(content);
  const matches: TextMatchRange[] = [];
  let m: RegExpExecArray | null;
  while ((m = regex.exec(content)) !== null) {
    const start = m.index;
    const end = start + m[0].length;
    if (!isRangeProtected(start, end, protectedRanges)) {
      matches.push({ start, end });
    }
    if (m[0].length === 0) regex.lastIndex += 1;
  }
  return matches;
}

export const FindReplaceBar: React.FC<FindReplaceBarProps> = ({
  content,
  initialQuery = '',
  onReplaceAll,
  onClose,
}) => {
  const [findText, setFindText] = useState(initialQuery);
  const [replaceText, setReplaceText] = useState('');
  const [caseSensitive, setCaseSensitive] = useState(false);
  const [currentIdx, setCurrentIdx] = useState(0);

  useEffect(() => {
    if (initialQuery) {
      setFindText(initialQuery);
      setCurrentIdx(0);
    }
  }, [initialQuery]);

  const matches = useMemo(
    () => findSafeMatches(content, findText, caseSensitive),
    [content, findText, caseSensitive]
  );

  const safeIdx = matches.length > 0 ? ((currentIdx % matches.length) + matches.length) % matches.length : 0;

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  const handleReplaceCurrent = () => {
    if (!findText || matches.length === 0) return;
    const target = matches[safeIdx];
    const next = content.slice(0, target.start) + replaceText + content.slice(target.end);
    onReplaceAll(next);
    // Advance cursor past the replaced occurrence so replacing "foo" -> "foobar" never loops infinitely
    const nextCount = matches.length - 1;
    setCurrentIdx(nextCount > 0 ? safeIdx % nextCount : 0);
  };

  const handleReplaceAll = () => {
    if (!findText || matches.length === 0) return;
    let out = '';
    let last = 0;
    for (const m of matches) {
      out += content.slice(last, m.start) + replaceText;
      last = m.end;
    }
    out += content.slice(last);
    onReplaceAll(out);
    setCurrentIdx(0);
  };

  return (
    <div
      role="region"
      aria-label="查找与替换"
      className="flex flex-wrap items-center gap-2 px-3 py-2 text-xs shrink-0"
      style={{
        backgroundColor: 'var(--md-surface)',
        borderBottom: '1px solid var(--md-border)',
      }}
    >
      <input
        type="text"
        value={findText}
        onChange={(e) => {
          setFindText(e.target.value);
          setCurrentIdx(0);
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && matches.length > 0) {
            e.preventDefault();
            setCurrentIdx((i) => (e.shiftKey ? (i - 1 + matches.length) % matches.length : (i + 1) % matches.length));
          }
        }}
        placeholder="查找内容..."
        aria-label="查找内容"
        autoFocus
        className="px-2.5 py-1 rounded-md outline-none focus-visible:ring-2 focus-visible:ring-blue-500/40 w-40 sm:w-48"
        style={{
          backgroundColor: 'var(--md-bg)',
          border: '1px solid var(--md-border)',
          color: 'var(--md-text)',
        }}
      />
      <input
        type="text"
        value={replaceText}
        onChange={(e) => setReplaceText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            handleReplaceCurrent();
          }
        }}
        placeholder="替换为..."
        aria-label="替换为"
        className="px-2.5 py-1 rounded-md outline-none focus-visible:ring-2 focus-visible:ring-blue-500/40 w-36 sm:w-44"
        style={{
          backgroundColor: 'var(--md-bg)',
          border: '1px solid var(--md-border)',
          color: 'var(--md-text)',
        }}
      />
      <button
        type="button"
        onClick={() => setCaseSensitive((v) => !v)}
        aria-pressed={caseSensitive}
        className="px-2 py-1 rounded-md cursor-pointer whitespace-nowrap shrink-0"
        style={{
          backgroundColor: caseSensitive ? 'var(--md-accent)' : 'var(--md-bg)',
          color: caseSensitive ? '#FFFFFF' : 'var(--md-muted)',
          border: '1px solid var(--md-border)',
        }}
      >
        区分大小写
      </button>
      <div className="inline-flex items-center gap-1">
        <span className="tabular-nums whitespace-nowrap" style={{ color: 'var(--md-muted)' }}>
          {findText
            ? matches.length > 0
              ? `${safeIdx + 1} / ${matches.length} 处匹配`
              : '0 处匹配'
            : '输入关键词'}
        </span>
        {matches.length > 1 && (
          <>
            <button
              type="button"
              onClick={() => setCurrentIdx((i) => (i - 1 + matches.length) % matches.length)}
              aria-label="上一处匹配"
              className="p-0.5 rounded cursor-pointer hover:opacity-75"
              style={{ color: 'var(--md-muted)' }}
            >
              <ChevronUp className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => setCurrentIdx((i) => (i + 1) % matches.length)}
              aria-label="下一处匹配"
              className="p-0.5 rounded cursor-pointer hover:opacity-75"
              style={{ color: 'var(--md-muted)' }}
            >
              <ChevronDown className="w-3.5 h-3.5" />
            </button>
          </>
        )}
      </div>
      <button
        type="button"
        onClick={handleReplaceCurrent}
        disabled={matches.length === 0}
        className="px-2.5 py-1 rounded-md cursor-pointer disabled:opacity-40 whitespace-nowrap shrink-0"
        style={{
          backgroundColor: 'var(--md-bg)',
          border: '1px solid var(--md-border)',
          color: 'var(--md-text)',
        }}
      >
        替换当前
      </button>
      <button
        type="button"
        onClick={handleReplaceAll}
        disabled={matches.length === 0}
        className="px-2.5 py-1 rounded-md flex items-center gap-1 cursor-pointer disabled:opacity-40 whitespace-nowrap shrink-0"
        style={{
          backgroundColor: 'var(--md-accent)',
          color: '#FFFFFF',
        }}
      >
        <Replace className="w-3.5 h-3.5" />
        全部替换
      </button>
      <button
        type="button"
        onClick={onClose}
        aria-label="关闭查找替换栏"
        className="ml-auto p-1 rounded-md cursor-pointer hover:opacity-75"
        style={{ color: 'var(--md-muted)' }}
      >
        <X className="w-4 h-4" />
      </button>
    </div>
  );
};
