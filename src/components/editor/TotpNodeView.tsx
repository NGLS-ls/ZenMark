import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Node,
  nodeInputRule,
  nodePasteRule,
  ReactNodeViewRenderer,
  NodeViewWrapper,
  type NodeViewProps,
} from '@tiptap/react';
import {
  AlertTriangle,
  Check,
  Copy,
  KeyRound,
  ShieldCheck,
} from 'lucide-react';
import {
  generateTotpSync,
  normalizeBase32Secret,
  normalizeTotpAlgorithm,
  parseTotpDeclaration,
  sanitizeTotpLabel,
  validateTotpSecret,
} from '../../utils/totpUtils';

// Shared 500ms ticker so documents with many TOTP pills run only one timer instead of N intervals
const tickListeners = new Set<(now: number) => void>();
let sharedTickTimer: number | null = null;

function subscribeTotpTick(cb: (now: number) => void): () => void {
  tickListeners.add(cb);
  if (sharedTickTimer === null && typeof window !== 'undefined') {
    sharedTickTimer = window.setInterval(() => {
      const now = Date.now();
      tickListeners.forEach((fn) => fn(now));
    }, 500);
  }
  return () => {
    tickListeners.delete(cb);
    if (tickListeners.size === 0 && sharedTickTimer !== null) {
      window.clearInterval(sharedTickTimer);
      sharedTickTimer = null;
    }
  };
}

export function formatRedactedTotpBadge(label?: string): string {
  const clean = sanitizeTotpLabel(label || '');
  return clean ? `[2FA: ${clean}]` : '[2FA 身份验证器]';
}

const TotpTokenComponent: React.FC<NodeViewProps> = ({ node, updateAttributes, selected }) => {
  const secret = String(node.attrs.secret || '');
  const label = sanitizeTotpLabel(String(node.attrs.label || ''));
  const rawDigits = Number(node.attrs.digits ?? 6);
  const rawPeriod = Number(node.attrs.period ?? 30);
  const rawAlgorithm = String(node.attrs.algorithm || 'SHA1');

  const validation = useMemo(() => {
    const secretCheck = validateTotpSecret(secret);
    if (!secretCheck.valid) return secretCheck;
    const alg = normalizeTotpAlgorithm(rawAlgorithm);
    if (!alg) {
      return { valid: false, normalized: secretCheck.normalized, error: `不支持的哈希算法「${rawAlgorithm}」` };
    }
    if (rawDigits !== 6 && rawDigits !== 8) {
      return { valid: false, normalized: secretCheck.normalized, error: `仅支持 6 位或 8 位验证码（当前：${rawDigits}）` };
    }
    if (!Number.isInteger(rawPeriod) || rawPeriod < 10 || rawPeriod > 300) {
      return { valid: false, normalized: secretCheck.normalized, error: `刷新周期无效（当前：${rawPeriod}）` };
    }
    return secretCheck;
  }, [secret, rawAlgorithm, rawDigits, rawPeriod]);

  const algorithm = normalizeTotpAlgorithm(rawAlgorithm) || 'SHA1';
  const digits = rawDigits === 8 ? 8 : 6;
  const period = Number.isInteger(rawPeriod) && rawPeriod >= 10 && rawPeriod <= 300 ? rawPeriod : 30;

  const [mode, setMode] = useState<'code' | 'secret'>(() => (validation.valid ? 'code' : 'secret'));
  const [editing, setEditing] = useState(false);
  const [secretDraft, setSecretDraft] = useState(secret);
  const [labelDraft, setLabelDraft] = useState(label);
  const [copied, setCopied] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const copyTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
        copyTimerRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    setSecretDraft(secret);
    setLabelDraft(label);
  }, [secret, label]);

  useEffect(() => {
    if (!validation.valid) {
      setMode('secret');
    }
  }, [validation.valid]);

  useEffect(() => {
    if (!validation.valid || mode !== 'code' || editing) return;
    setNowMs(Date.now());
    return subscribeTotpTick(setNowMs);
  }, [validation.valid, mode, editing]);

  const snapshot = useMemo(() => {
    if (!validation.valid) return null;
    return generateTotpSync(secret, { digits, period, algorithm, timestampMs: nowMs });
  }, [validation.valid, secret, digits, period, algorithm, nowMs]);

  const flashCopied = (toastText: string) => {
    setCopied(true);
    window.dispatchEvent(new CustomEvent('mojian:toast', { detail: { message: toastText } }));
    if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
    copyTimerRef.current = window.setTimeout(() => {
      setCopied(false);
      copyTimerRef.current = null;
    }, 1600);
  };

  const handleCopyCode = (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (!snapshot) return;
    void navigator.clipboard
      ?.writeText(snapshot.code)
      .then(() => flashCopied('已复制验证码'))
      .catch(() => undefined);
  };

  const handleCopySecret = (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (!secret) return;
    void navigator.clipboard
      ?.writeText(secret)
      .then(() => flashCopied('已复制原始密钥'))
      .catch(() => undefined);
  };

  const handleSaveEdit = () => {
    const trimmed = secretDraft.trim();
    const cleanLabelDraft = sanitizeTotpLabel(labelDraft);
    if (/^otpauth:\/\/totp\//i.test(trimmed) || /^\{\{\s*totp\s*:/i.test(trimmed)) {
      const parsed = parseTotpDeclaration(trimmed);
      updateAttributes({
        secret: parsed.secret,
        label: cleanLabelDraft || parsed.label,
        digits: parsed.digits,
        period: parsed.period,
        algorithm: parsed.algorithm,
      });
      setEditing(false);
      if (parsed.valid) setMode('code');
      return;
    }

    const check = validateTotpSecret(trimmed);
    updateAttributes({
      secret: check.valid ? check.normalized : trimmed,
      label: cleanLabelDraft,
    });
    setEditing(false);
    if (check.valid) setMode('code');
  };

  // Dedicated print-only redacted badge (ALWAYS rendered for @media print; interactive UI is marked .no-print)
  const printBadge = (
    <span
      className="print-only-inline items-center px-1.5 py-0.5 rounded text-xs"
      style={{
        border: '1px solid var(--md-border)',
        color: 'var(--md-muted)',
      }}
    >
      {formatRedactedTotpBadge(label)}
    </span>
  );

  // Inline editor popover when fixing an invalid key or editing inside Secret Mode
  if (editing) {
    return (
      <NodeViewWrapper as="span" className="inline-flex max-w-full min-w-0 align-middle" contentEditable={false}>
        {printBadge}
        <span
          data-testid="live-totp-edit"
          className="no-print inline-flex flex-wrap items-center gap-1.5 align-middle max-w-full min-w-0 rounded-lg px-2 py-1 my-0.5 text-xs shadow-sm"
          style={{
            backgroundColor: 'var(--md-surface)',
            border: '1.5px solid var(--md-accent)',
            color: 'var(--md-text)',
          }}
        >
          <KeyRound className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--md-accent)' }} />
          <input
            type="text"
            autoFocus
            value={secretDraft}
            onChange={(e) => setSecretDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                handleSaveEdit();
              } else if (e.key === 'Escape') {
                e.preventDefault();
                setSecretDraft(secret);
                setLabelDraft(label);
                setEditing(false);
              }
            }}
            placeholder="Base32 密钥或 otpauth:// 链接"
            aria-label="编辑身份验证器密钥"
            className="px-1.5 py-0.5 rounded text-xs font-mono outline-none w-44 max-w-full min-w-0 flex-1"
            style={{
              backgroundColor: 'var(--md-bg)',
              border: '1px solid var(--md-border)',
              color: 'var(--md-text)',
            }}
          />
          <input
            type="text"
            value={labelDraft}
            onChange={(e) => setLabelDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                handleSaveEdit();
              } else if (e.key === 'Escape') {
                e.preventDefault();
                setSecretDraft(secret);
                setLabelDraft(label);
                setEditing(false);
              }
            }}
            placeholder="标签(可选)"
            aria-label="编辑身份验证器标签"
            className="px-1.5 py-0.5 rounded text-xs outline-none w-24 max-w-full min-w-0"
            style={{
              backgroundColor: 'var(--md-bg)',
              border: '1px solid var(--md-border)',
              color: 'var(--md-text)',
            }}
          />
          <span className="inline-flex items-center gap-1 shrink-0">
            <button
              type="button"
              onClick={handleSaveEdit}
              className="px-2 py-0.5 rounded text-[11px] font-medium text-white shrink-0 whitespace-nowrap cursor-pointer"
              style={{ backgroundColor: 'var(--md-accent)' }}
            >
              保存
            </button>
            <button
              type="button"
              onClick={() => {
                setSecretDraft(secret);
                setLabelDraft(label);
                setEditing(false);
              }}
              className="px-1.5 py-0.5 rounded text-[11px] shrink-0 whitespace-nowrap cursor-pointer"
              style={{
                backgroundColor: 'var(--md-bg)',
                border: '1px solid var(--md-border)',
                color: 'var(--md-muted)',
              }}
            >
              取消
            </button>
          </span>
        </span>
      </NodeViewWrapper>
    );
  }

  // Invalid Secret Warning Pill
  if (!validation.valid || !snapshot) {
    return (
      <NodeViewWrapper as="span" className="inline-flex max-w-full min-w-0 align-middle" contentEditable={false}>
        {printBadge}
        <span
          data-testid="live-totp-invalid"
          onClick={(e: React.MouseEvent) => {
            e.preventDefault();
            e.stopPropagation();
            setEditing(true);
          }}
          title={validation.error || '密钥格式无效，点击修改'}
          className="no-print inline-flex flex-wrap items-center gap-1.5 align-middle max-w-full min-w-0 rounded-lg px-2 py-0.5 mx-0.5 text-xs cursor-pointer select-none transition-opacity hover:opacity-90"
          style={{
            backgroundColor: 'rgba(220, 38, 38, 0.1)',
            border: '1px solid rgba(220, 38, 38, 0.45)',
            color: '#dc2626',
          }}
        >
          <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
          <span className="font-medium whitespace-nowrap">密钥格式无效</span>
          <span className="text-[10px] opacity-80 underline whitespace-nowrap">点击修复</span>
        </span>
      </NodeViewWrapper>
    );
  }

  // Secret Mode Pill
  if (mode === 'secret') {
    const cleanSecret = normalizeBase32Secret(secret) || secret;
    return (
      <NodeViewWrapper as="span" className="inline-flex max-w-full min-w-0 align-middle" contentEditable={false}>
        {printBadge}
        <span
          data-testid="live-totp-secret"
          className="no-print inline-flex flex-wrap items-center gap-x-1.5 gap-y-1 align-middle max-w-full min-w-0 rounded-lg px-2 py-1 mx-0.5 text-xs select-none"
          style={{
            backgroundColor: 'var(--md-surface)',
            border: selected ? '1.5px solid var(--md-accent)' : '1px solid var(--md-border)',
            color: 'var(--md-text)',
          }}
        >
          <span className="inline-flex items-center gap-1.5 min-w-0 max-w-full">
            <KeyRound className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--md-accent)' }} />
            {label && (
              <span
                title={label}
                className="text-[11px] font-medium pr-1 shrink-0 max-w-[7rem] truncate"
                style={{ color: 'var(--md-muted)', borderRight: '1px solid var(--md-border)' }}
              >
                {label}
              </span>
            )}
            <button
              type="button"
              onClick={handleCopySecret}
              title={`点击复制原始密钥：${cleanSecret}`}
              aria-label="点击复制原始密钥"
              className="inline-flex items-center gap-1 min-w-0 max-w-full font-mono text-[11px] tracking-wide cursor-pointer hover:opacity-80 text-left"
            >
              <span className="truncate min-w-0 block">{cleanSecret}</span>
              {copied ? (
                <Check className="w-3 h-3 shrink-0 text-emerald-500" />
              ) : (
                <Copy className="w-3 h-3 shrink-0 opacity-50" />
              )}
            </button>
          </span>
          <span className="inline-flex flex-wrap items-center gap-1 shrink-0">
            <button
              type="button"
              onClick={(e) => {
                e.preventDefault();
                e.stopPropagation();
                setEditing(true);
              }}
              className="px-1.5 py-0.5 rounded text-[10px] shrink-0 whitespace-nowrap cursor-pointer hover:opacity-80"
              style={{
                backgroundColor: 'var(--md-bg)',
                border: '1px solid var(--md-border)',
                color: 'var(--md-muted)',
              }}
              title="修改密钥或标签"
            >
              编辑
            </button>
            <button
              type="button"
              onClick={(e) => {
                e.preventDefault();
                e.stopPropagation();
                setMode('code');
              }}
              title="切换为动态验证码形态"
              aria-label="切换为动态验证码形态"
              className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded text-[10px] font-medium text-white shrink-0 whitespace-nowrap cursor-pointer"
              style={{ backgroundColor: 'var(--md-accent)' }}
            >
              <ShieldCheck className="w-3 h-3 shrink-0" />
              验证码
            </button>
          </span>
        </span>
      </NodeViewWrapper>
    );
  }

  // Default Code Mode Pill
  const radius = 6;
  const circumference = 2 * Math.PI * radius;
  const dashOffset = circumference * (1 - snapshot.progress);
  const urgent = snapshot.remainingSeconds <= 5;
  const ringColor = urgent ? '#f59e0b' : 'var(--md-accent)';

  return (
    <NodeViewWrapper as="span" className="inline-flex max-w-full min-w-0 align-middle" contentEditable={false}>
      {printBadge}
      <span
        data-testid="live-totp-code"
        className="no-print inline-flex flex-wrap items-center gap-x-1.5 gap-y-1 align-middle max-w-full min-w-0 rounded-lg px-2 py-0.5 mx-0.5 text-xs select-none"
        style={{
          backgroundColor: 'var(--md-surface)',
          border: selected ? '1.5px solid var(--md-accent)' : '1px solid var(--md-border)',
          color: 'var(--md-text)',
        }}
      >
        <ShieldCheck className="w-3.5 h-3.5 shrink-0" style={{ color: ringColor }} />
        {label && (
          <span
            title={label}
            className="text-[11px] font-medium pr-1 shrink-0 max-w-[7rem] truncate"
            style={{ color: 'var(--md-muted)', borderRight: '1px solid var(--md-border)' }}
          >
            {label}
          </span>
        )}

        <button
          type="button"
          onClick={handleCopyCode}
          title="点击复制动态验证码"
          className="inline-flex items-center gap-1 font-mono font-semibold tracking-wider tabular-nums shrink-0 whitespace-nowrap cursor-pointer hover:opacity-80"
          style={{ color: urgent ? '#d97706' : 'var(--md-text)' }}
        >
          <span>{snapshot.formattedCode}</span>
          {copied ? (
            <Check className="w-3 h-3 shrink-0 text-emerald-500" />
          ) : (
            <Copy className="w-3 h-3 shrink-0 opacity-55" />
          )}
        </button>

        <span
          className="inline-flex items-center gap-0.5 tabular-nums text-[10px] shrink-0 whitespace-nowrap"
          style={{ color: urgent ? '#d97706' : 'var(--md-muted)' }}
          title={`剩余 ${snapshot.remainingSeconds} 秒自动刷新${algorithm !== 'SHA1' ? ` (${algorithm})` : ''}`}
        >
          <svg className="w-3.5 h-3.5 -rotate-90 shrink-0" viewBox="0 0 16 16" aria-hidden="true">
            <circle
              cx="8"
              cy="8"
              r={radius}
              fill="none"
              stroke="var(--md-border)"
              strokeWidth="2"
            />
            <circle
              cx="8"
              cy="8"
              r={radius}
              fill="none"
              stroke={ringColor}
              strokeWidth="2"
              strokeDasharray={circumference}
              strokeDashoffset={dashOffset}
              strokeLinecap="round"
            />
          </svg>
          <span>{snapshot.remainingSeconds}s</span>
        </span>

        <button
          type="button"
          onClick={(e) => {
            e.preventDefault();
            e.stopPropagation();
            setMode('secret');
          }}
          title="点击切换为密钥形态"
          aria-label="点击切换为密钥形态"
          className="p-0.5 rounded shrink-0 cursor-pointer opacity-70 hover:opacity-100 transition-opacity"
          style={{ color: 'var(--md-muted)' }}
        >
          <KeyRound className="w-3.5 h-3.5" />
        </button>
      </span>
    </NodeViewWrapper>
  );
};

export const TotpTokenExtension = Node.create({
  name: 'totpToken',
  group: 'inline',
  inline: true,
  atom: true,
  selectable: true,

  addAttributes() {
    return {
      // Never emit raw secret/params into clipboard HTML via renderHTML
      secret: { default: '', renderHTML: () => ({}) },
      label: { default: '', renderHTML: () => ({}) },
      digits: { default: 6, renderHTML: () => ({}) },
      period: { default: 30, renderHTML: () => ({}) },
      algorithm: { default: 'SHA1', renderHTML: () => ({}) },
    };
  },

  parseHTML() {
    return [
      {
        tag: 'span[data-type="totp-token"]',
        getAttrs: (el) => {
          const dom = el as HTMLElement;
          const rawDigits = Number(dom.getAttribute('data-digits') || '6');
          const rawPeriod = Number(dom.getAttribute('data-period') || '30');
          return {
            secret: dom.getAttribute('data-secret') || '',
            label: sanitizeTotpLabel(dom.getAttribute('data-label') || ''),
            digits: Number.isFinite(rawDigits) ? rawDigits : 6,
            period: Number.isFinite(rawPeriod) ? rawPeriod : 30,
            algorithm: dom.getAttribute('data-algorithm') || 'SHA1',
          };
        },
      },
    ];
  },

  // Redacted HTML & plain-text serialization so Ctrl+C / Cut never leaks 2FA seeds to clipboard
  renderHTML({ node }) {
    const redacted = formatRedactedTotpBadge(String(node.attrs.label || ''));
    return ['span', { 'data-type': 'totp-redacted', class: 'md-totp-redacted' }, redacted];
  },

  renderText({ node }) {
    return formatRedactedTotpBadge(String(node.attrs.label || ''));
  },

  addInputRules() {
    return [
      nodeInputRule({
        find: /\{\{\s*totp\s*:([^}\n]+)\}\}$/i,
        type: this.type,
        getAttributes: (match) => {
          const spec = parseTotpDeclaration(match[0]);
          return {
            secret: spec.secret,
            label: spec.label,
            digits: spec.digits,
            period: spec.period,
            algorithm: spec.algorithm,
          };
        },
      }),
    ];
  },

  addPasteRules() {
    return [
      nodePasteRule({
        find: /\{\{\s*totp\s*:[^}\n]+\}\}/gi,
        type: this.type,
        getAttributes: (match) => {
          const spec = parseTotpDeclaration(match[0]);
          return {
            secret: spec.secret,
            label: spec.label,
            digits: spec.digits,
            period: spec.period,
            algorithm: spec.algorithm,
          };
        },
      }),
      nodePasteRule({
        find: /otpauth:\/\/totp\/[^\s"'<>]+/gi,
        type: this.type,
        getAttributes: (match) => {
          const spec = parseTotpDeclaration(match[0]);
          return {
            secret: spec.secret,
            label: spec.label,
            digits: spec.digits,
            period: spec.period,
            algorithm: spec.algorithm,
          };
        },
      }),
    ];
  },

  addNodeView() {
    return ReactNodeViewRenderer(TotpTokenComponent);
  },
});
