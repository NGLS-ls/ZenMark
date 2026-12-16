import React, { useEffect, useMemo, useState } from 'react';
import {
  Node,
  mergeAttributes,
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
  parseTotpDeclaration,
  validateTotpSecret,
} from '../../utils/totpUtils';

const TotpTokenComponent: React.FC<NodeViewProps> = ({ node, updateAttributes, selected }) => {
  const secret = String(node.attrs.secret || '');
  const label = String(node.attrs.label || '');
  const digits = Number(node.attrs.digits || 6) === 8 ? 8 : 6;
  const period = Number(node.attrs.period || 30) || 30;

  const validation = useMemo(() => validateTotpSecret(secret), [secret]);
  const [mode, setMode] = useState<'code' | 'secret'>(() => (validation.valid ? 'code' : 'secret'));
  const [editing, setEditing] = useState(false);
  const [secretDraft, setSecretDraft] = useState(secret);
  const [labelDraft, setLabelDraft] = useState(label);
  const [copied, setCopied] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());

  // Keep draft synced when attributes change externally
  useEffect(() => {
    setSecretDraft(secret);
    setLabelDraft(label);
  }, [secret, label]);

  // If secret becomes invalid, fall back to warning/secret mode; if valid and not manually viewing secret, tick live
  useEffect(() => {
    if (!validation.valid) {
      setMode('secret');
    }
  }, [validation.valid]);

  useEffect(() => {
    if (!validation.valid || mode !== 'code' || editing) return;
    setNowMs(Date.now());
    const timer = window.setInterval(() => {
      setNowMs(Date.now());
    }, 500);
    return () => window.clearInterval(timer);
  }, [validation.valid, mode, editing]);

  const snapshot = useMemo(() => {
    if (!validation.valid) return null;
    return generateTotpSync(secret, { digits, period, timestampMs: nowMs });
  }, [validation.valid, secret, digits, period, nowMs]);

  const handleCopyCode = (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (!snapshot) return;
    void navigator.clipboard
      ?.writeText(snapshot.code)
      .then(() => {
        setCopied(true);
        window.dispatchEvent(
          new CustomEvent('mojian:toast', { detail: { message: '已复制验证码' } })
        );
        window.setTimeout(() => setCopied(false), 1600);
      })
      .catch(() => undefined);
  };

  const handleCopySecret = (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (!secret) return;
    void navigator.clipboard
      ?.writeText(secret)
      .then(() => {
        setCopied(true);
        window.dispatchEvent(
          new CustomEvent('mojian:toast', { detail: { message: '已复制原始密钥' } })
        );
        window.setTimeout(() => setCopied(false), 1600);
      })
      .catch(() => undefined);
  };

  const handleSaveEdit = () => {
    const trimmed = secretDraft.trim();
    if (/^otpauth:\/\/totp\//i.test(trimmed) || /^\{\{\s*totp\s*:/i.test(trimmed)) {
      const parsed = parseTotpDeclaration(trimmed);
      updateAttributes({
        secret: parsed.secret,
        label: labelDraft.trim() || parsed.label,
        digits: parsed.digits,
        period: parsed.period,
      });
      setEditing(false);
      if (parsed.valid) setMode('code');
      return;
    }

    const check = validateTotpSecret(trimmed);
    updateAttributes({
      secret: check.valid ? check.normalized : trimmed,
      label: labelDraft.trim().replace(/[|{}]/g, '').slice(0, 48),
    });
    setEditing(false);
    if (check.valid) setMode('code');
  };

  // Inline editor popover when fixing an invalid key or editing inside Secret Mode
  if (editing) {
    return (
      <NodeViewWrapper
        as="span"
        className="inline-flex flex-wrap items-center gap-1.5 align-middle rounded-lg px-2 py-1 my-0.5 text-xs shadow-sm"
        style={{
          backgroundColor: 'var(--md-surface)',
          border: '1.5px solid var(--md-accent)',
          color: 'var(--md-text)',
        }}
        contentEditable={false}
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
          className="px-1.5 py-0.5 rounded text-xs font-mono outline-none w-44"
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
          className="px-1.5 py-0.5 rounded text-xs outline-none w-24"
          style={{
            backgroundColor: 'var(--md-bg)',
            border: '1px solid var(--md-border)',
            color: 'var(--md-text)',
          }}
        />
        <button
          type="button"
          onClick={handleSaveEdit}
          className="px-2 py-0.5 rounded text-[11px] font-medium text-white cursor-pointer"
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
          className="px-1.5 py-0.5 rounded text-[11px] cursor-pointer"
          style={{
            backgroundColor: 'var(--md-bg)',
            border: '1px solid var(--md-border)',
            color: 'var(--md-muted)',
          }}
        >
          取消
        </button>
      </NodeViewWrapper>
    );
  }

  // Invalid Secret Warning Pill
  if (!validation.valid || !snapshot) {
    return (
      <NodeViewWrapper
        as="span"
        data-testid="live-totp-invalid"
        contentEditable={false}
        onClick={(e: React.MouseEvent) => {
          e.preventDefault();
          e.stopPropagation();
          setEditing(true);
        }}
        title={validation.error || '密钥格式无效，点击修改'}
        className="inline-flex items-center gap-1.5 align-middle rounded-lg px-2 py-0.5 mx-0.5 text-xs cursor-pointer select-none transition-opacity hover:opacity-90"
        style={{
          backgroundColor: 'rgba(220, 38, 38, 0.1)',
          border: '1px solid rgba(220, 38, 38, 0.45)',
          color: '#dc2626',
        }}
      >
        <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
        <span className="font-medium">密钥格式无效</span>
        <span className="text-[10px] opacity-80 underline">点击修复</span>
      </NodeViewWrapper>
    );
  }

  // Secret Mode Pill
  if (mode === 'secret') {
    const cleanSecret = normalizeBase32Secret(secret) || secret;
    return (
      <NodeViewWrapper
        as="span"
        data-testid="live-totp-secret"
        contentEditable={false}
        className="inline-flex items-center gap-1.5 align-middle rounded-lg px-2 py-0.5 mx-0.5 text-xs select-none"
        style={{
          backgroundColor: 'var(--md-surface)',
          border: selected ? '1.5px solid var(--md-accent)' : '1px solid var(--md-border)',
          color: 'var(--md-text)',
        }}
      >
        <KeyRound className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--md-accent)' }} />
        {label && (
          <span
            className="text-[11px] font-medium pr-1"
            style={{ color: 'var(--md-muted)', borderRight: '1px solid var(--md-border)' }}
          >
            {label}
          </span>
        )}
        <button
          type="button"
          onClick={handleCopySecret}
          title="点击复制原始密钥"
          className="font-mono text-[11px] tracking-wide cursor-pointer hover:opacity-80"
        >
          {cleanSecret}
        </button>
        <button
          type="button"
          onClick={(e) => {
            e.preventDefault();
            e.stopPropagation();
            setEditing(true);
          }}
          className="px-1 py-0.5 rounded text-[10px] cursor-pointer hover:opacity-80"
          style={{ backgroundColor: 'var(--md-bg)', border: '1px solid var(--md-border)', color: 'var(--md-muted)' }}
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
          className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded text-[10px] font-medium text-white cursor-pointer"
          style={{ backgroundColor: 'var(--md-accent)' }}
        >
          <ShieldCheck className="w-3 h-3" />
          验证码
        </button>
      </NodeViewWrapper>
    );
  }

  // Default Code Mode Pill (live 6/8-digit code + 30s SVG countdown ring + copy + toggle to Secret Mode)
  const radius = 6;
  const circumference = 2 * Math.PI * radius;
  const dashOffset = circumference * (1 - snapshot.progress);
  const urgent = snapshot.remainingSeconds <= 5;
  const ringColor = urgent ? '#f59e0b' : 'var(--md-accent)';

  return (
    <NodeViewWrapper
      as="span"
      data-testid="live-totp-code"
      contentEditable={false}
      className="inline-flex items-center gap-1.5 align-middle rounded-lg px-2 py-0.5 mx-0.5 text-xs select-none"
      style={{
        backgroundColor: 'var(--md-surface)',
        border: selected ? '1.5px solid var(--md-accent)' : '1px solid var(--md-border)',
        color: 'var(--md-text)',
      }}
    >
      <ShieldCheck className="w-3.5 h-3.5 shrink-0" style={{ color: ringColor }} />
      {label && (
        <span
          className="text-[11px] font-medium pr-1"
          style={{ color: 'var(--md-muted)', borderRight: '1px solid var(--md-border)' }}
        >
          {label}
        </span>
      )}

      {/* Clickable live code -> copies directly without toggling mode */}
      <button
        type="button"
        onClick={handleCopyCode}
        title="点击复制动态验证码"
        className="inline-flex items-center gap-1 font-mono font-semibold tracking-wider tabular-nums cursor-pointer hover:opacity-80"
        style={{ color: urgent ? '#d97706' : 'var(--md-text)' }}
      >
        <span>{snapshot.formattedCode}</span>
        {copied ? (
          <Check className="w-3 h-3 text-emerald-500" />
        ) : (
          <Copy className="w-3 h-3 opacity-55" />
        )}
      </button>

      {/* Live 30s countdown ring + remaining seconds */}
      <span
        className="inline-flex items-center gap-0.5 tabular-nums text-[10px]"
        style={{ color: urgent ? '#d97706' : 'var(--md-muted)' }}
        title={`剩余 ${snapshot.remainingSeconds} 秒自动刷新`}
      >
        <svg className="w-3.5 h-3.5 -rotate-90" viewBox="0 0 16 16" aria-hidden="true">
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

      {/* Explicit toggle button to switch to Secret Mode */}
      <button
        type="button"
        onClick={(e) => {
          e.preventDefault();
          e.stopPropagation();
          setMode('secret');
        }}
        title="点击切换为密钥形态"
        aria-label="点击切换为密钥形态"
        className="p-0.5 rounded cursor-pointer opacity-70 hover:opacity-100 transition-opacity"
        style={{ color: 'var(--md-muted)' }}
      >
        <KeyRound className="w-3.5 h-3.5" />
      </button>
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
      secret: { default: '' },
      label: { default: '' },
      digits: { default: 6 },
      period: { default: 30 },
    };
  },

  parseHTML() {
    return [
      {
        tag: 'span[data-type="totp-token"]',
        getAttrs: (el) => {
          const dom = el as HTMLElement;
          return {
            secret: dom.getAttribute('data-secret') || '',
            label: dom.getAttribute('data-label') || '',
            digits: Number(dom.getAttribute('data-digits') || '6') === 8 ? 8 : 6,
            period: Number(dom.getAttribute('data-period') || '30') || 30,
          };
        },
      },
    ];
  },

  renderHTML({ HTMLAttributes }) {
    return [
      'span',
      mergeAttributes(HTMLAttributes, {
        'data-type': 'totp-token',
        'data-secret': String(HTMLAttributes.secret || ''),
        'data-label': String(HTMLAttributes.label || ''),
        'data-digits': String(HTMLAttributes.digits || 6),
        'data-period': String(HTMLAttributes.period || 30),
      }),
    ];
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
          };
        },
      }),
    ];
  },

  addNodeView() {
    return ReactNodeViewRenderer(TotpTokenComponent);
  },
});
