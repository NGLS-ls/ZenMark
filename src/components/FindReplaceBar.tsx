import React, { useEffect, useMemo, useState } from 'react';
import { Replace, X } from 'lucide-react';

interface FindReplaceBarProps {
  content: string;
  initialQuery?: string;
  onReplaceAll: (nextContent: string) => void;
  onClose: () => void;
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

  useEffect(() => {
    if (initialQuery) {
      setFindText(initialQuery);
    }
  }, [initialQuery]);

  const matchCount = useMemo(() => {
    if (!findText) return 0;
    const escaped = findText.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const regex = new RegExp(escaped, caseSensitive ? 'g' : 'gi');
    return (content.match(regex) || []).length;
  }, [content, findText, caseSensitive]);

  const handleReplaceOnce = () => {
    if (!findText || matchCount === 0) return;
    const escaped = findText.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const regex = new RegExp(escaped, caseSensitive ? '' : 'i');
    onReplaceAll(content.replace(regex, replaceText));
  };

  const handleReplaceAll = () => {
    if (!findText || matchCount === 0) return;
    const escaped = findText.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const regex = new RegExp(escaped, caseSensitive ? 'g' : 'gi');
    onReplaceAll(content.replace(regex, replaceText));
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
        onChange={(e) => setFindText(e.target.value)}
        placeholder="查找内容..."
        aria-label="查找内容"
        autoFocus
        className="px-2.5 py-1 rounded-md outline-none w-40 sm:w-48"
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
        placeholder="替换为..."
        aria-label="替换为"
        className="px-2.5 py-1 rounded-md outline-none w-36 sm:w-44"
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
      <span className="tabular-nums whitespace-nowrap" style={{ color: 'var(--md-muted)' }}>
        {findText ? `${matchCount} 处匹配` : '输入关键词'}
      </span>
      <button
        type="button"
        onClick={handleReplaceOnce}
        disabled={matchCount === 0}
        className="px-2.5 py-1 rounded-md cursor-pointer disabled:opacity-40 whitespace-nowrap shrink-0"
        style={{
          backgroundColor: 'var(--md-bg)',
          border: '1px solid var(--md-border)',
          color: 'var(--md-text)',
        }}
      >
        替换下一处
      </button>
      <button
        type="button"
        onClick={handleReplaceAll}
        disabled={matchCount === 0}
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
