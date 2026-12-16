import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, ImagePlus, Link2, ShieldCheck, Unlink, Upload, X } from 'lucide-react';
import {
  generateTotpSync,
  parseTotpDeclaration,
  sanitizeTotpLabel,
  type TotpAlgorithm,
} from '../../utils/totpUtils';

interface ImageInsertModalProps {
  open: boolean;
  imageUrl: string;
  imageAlt: string;
  busy: boolean;
  onChangeUrl: (val: string) => void;
  onChangeAlt: (val: string) => void;
  onPickFiles: (files: File[]) => void;
  onConfirmUrl: () => void;
  onClose: () => void;
}

export const ImageInsertModal: React.FC<ImageInsertModalProps> = ({
  open,
  imageUrl,
  imageAlt,
  busy,
  onChangeUrl,
  onChangeAlt,
  onPickFiles,
  onConfirmUrl,
  onClose,
}) => {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  if (!open) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="插入图片"
      onKeyDown={(e) => {
        if (e.key === 'Escape') onClose();
      }}
      className="fixed inset-0 z-50 flex items-center justify-center px-4 bg-black/35"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-md rounded-2xl shadow-2xl overflow-hidden"
        style={{
          backgroundColor: 'var(--md-bg)',
          border: '1px solid var(--md-border)',
          color: 'var(--md-text)',
        }}
      >
        <div
          className="px-4 py-3 flex items-center justify-between"
          style={{ borderBottom: '1px solid var(--md-border)' }}
        >
          <div className="flex items-center gap-2 text-sm font-semibold">
            <ImagePlus className="w-4 h-4" style={{ color: 'var(--md-accent)' }} />
            <span>插入图片</span>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭插入图片弹窗"
            className="p-1 rounded-md cursor-pointer opacity-70 hover:opacity-100"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-4 space-y-4">
          <div>
            <input
              ref={fileInputRef}
              type="file"
              accept="image/*"
              multiple
              className="hidden"
              onChange={(e) => {
                const picked = e.target.files ? Array.from(e.target.files) : [];
                e.target.value = '';
                if (picked.length > 0) {
                  onClose();
                  onPickFiles(picked);
                }
              }}
            />
            <button
              type="button"
              disabled={busy}
              onClick={() => fileInputRef.current?.click()}
              className="w-full py-4 px-3 rounded-xl border border-dashed flex flex-col items-center justify-center gap-1.5 text-xs transition-colors cursor-pointer hover:opacity-90"
              style={{
                backgroundColor: 'var(--md-surface)',
                borderColor: 'var(--md-border)',
              }}
            >
              <Upload className="w-5 h-5" style={{ color: 'var(--md-accent)' }} />
              <span className="font-medium">
                {busy ? '正在处理图片...' : '点击选择本地图片文件（支持多选）'}
              </span>
              <span className="text-[11px]" style={{ color: 'var(--md-muted)' }}>
                支持 PNG / JPG / WebP / GIF，自动压缩并离线存储，不依赖外部图床
              </span>
            </button>
          </div>

          <div className="flex items-center gap-2 text-[11px]" style={{ color: 'var(--md-muted)' }}>
            <span className="flex-1 h-px" style={{ backgroundColor: 'var(--md-border)' }} />
            <span>或输入网络图片链接</span>
            <span className="flex-1 h-px" style={{ backgroundColor: 'var(--md-border)' }} />
          </div>

          <div className="space-y-2.5">
            <div>
              <label htmlFor="mojian-img-url" className="block text-xs font-medium mb-1">
                图片地址 (URL)
              </label>
              <input
                id="mojian-img-url"
                type="url"
                value={imageUrl}
                onChange={(e) => onChangeUrl(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    onConfirmUrl();
                  } else if (e.key === 'Escape') {
                    onClose();
                  }
                }}
                placeholder="https://example.com/photo.png"
                className="w-full px-3 py-2 rounded-lg text-xs outline-none focus-visible:ring-2 focus-visible:ring-blue-500/40"
                style={{
                  backgroundColor: 'var(--md-surface)',
                  border: '1px solid var(--md-border)',
                  color: 'var(--md-text)',
                }}
              />
            </div>
            <div>
              <label htmlFor="mojian-img-alt" className="block text-xs font-medium mb-1">
                图片说明 (可选)
              </label>
              <input
                id="mojian-img-alt"
                type="text"
                value={imageAlt}
                onChange={(e) => onChangeAlt(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    onConfirmUrl();
                  } else if (e.key === 'Escape') {
                    onClose();
                  }
                }}
                placeholder="例如：架构示意图"
                className="w-full px-3 py-2 rounded-lg text-xs outline-none focus-visible:ring-2 focus-visible:ring-blue-500/40"
                style={{
                  backgroundColor: 'var(--md-surface)',
                  border: '1px solid var(--md-border)',
                  color: 'var(--md-text)',
                }}
              />
            </div>
          </div>

          <p className="hidden md:block text-[11px]" style={{ color: 'var(--md-muted)' }}>
            提示：在正文中可直接按{' '}
            <kbd className="px-1 py-0.5 rounded border" style={{ borderColor: 'var(--md-border)' }}>
              Ctrl+V
            </kbd>{' '}
            粘贴剪贴板截图，或直接拖入本地图片文件。
          </p>

          <div className="flex items-center justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={onClose}
              className="px-3 py-1.5 rounded-lg text-xs cursor-pointer"
              style={{
                backgroundColor: 'var(--md-surface)',
                border: '1px solid var(--md-border)',
              }}
            >
              取消
            </button>
            <button
              type="button"
              onClick={onConfirmUrl}
              disabled={!imageUrl.trim()}
              className="px-3.5 py-1.5 rounded-lg text-xs font-medium text-white cursor-pointer disabled:opacity-45"
              style={{ backgroundColor: 'var(--md-accent)' }}
            >
              插入链接图片
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

interface LinkEditModalProps {
  open: boolean;
  linkUrl: string;
  linkText: string;
  hasExisting: boolean;
  needsTextInput: boolean;
  onChangeUrl: (val: string) => void;
  onChangeText: (val: string) => void;
  onUnsetLink: () => void;
  onApply: () => void;
  onClose: () => void;
}

export const LinkEditModal: React.FC<LinkEditModalProps> = ({
  open,
  linkUrl,
  linkText,
  hasExisting,
  needsTextInput,
  onChangeUrl,
  onChangeText,
  onUnsetLink,
  onApply,
  onClose,
}) => {
  if (!open) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="编辑超链接"
      onKeyDown={(e) => {
        if (e.key === 'Escape') onClose();
      }}
      className="fixed inset-0 z-50 flex items-center justify-center px-4 bg-black/35"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-md rounded-2xl shadow-2xl overflow-hidden"
        style={{
          backgroundColor: 'var(--md-bg)',
          border: '1px solid var(--md-border)',
          color: 'var(--md-text)',
        }}
      >
        <div
          className="px-4 py-3 flex items-center justify-between"
          style={{ borderBottom: '1px solid var(--md-border)' }}
        >
          <div className="flex items-center gap-2 text-sm font-semibold">
            <Link2 className="w-4 h-4" style={{ color: 'var(--md-accent)' }} />
            <span>{hasExisting ? '编辑超链接' : '插入超链接'}</span>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭链接弹窗"
            className="p-1 rounded-md cursor-pointer opacity-70 hover:opacity-100"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-4 space-y-3">
          <div>
            <label htmlFor="mojian-link-url" className="block text-xs font-medium mb-1">
              链接地址 (URL)
            </label>
            <input
              id="mojian-link-url"
              type="url"
              autoFocus
              value={linkUrl}
              onChange={(e) => onChangeUrl(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  onApply();
                } else if (e.key === 'Escape') {
                  onClose();
                }
              }}
              placeholder="https://example.com"
              className="w-full px-3 py-2 rounded-lg text-xs outline-none focus-visible:ring-2 focus-visible:ring-blue-500/40 font-mono"
              style={{
                backgroundColor: 'var(--md-surface)',
                border: '1px solid var(--md-border)',
                color: 'var(--md-text)',
              }}
            />
          </div>

          {needsTextInput && (
            <div>
              <label htmlFor="mojian-link-text" className="block text-xs font-medium mb-1">
                显示文字 (可选)
              </label>
              <input
                id="mojian-link-text"
                type="text"
                value={linkText}
                onChange={(e) => onChangeText(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    onApply();
                  } else if (e.key === 'Escape') {
                    onClose();
                  }
                }}
                placeholder="留空则直接显示网址"
                className="w-full px-3 py-2 rounded-lg text-xs outline-none focus-visible:ring-2 focus-visible:ring-blue-500/40"
                style={{
                  backgroundColor: 'var(--md-surface)',
                  border: '1px solid var(--md-border)',
                  color: 'var(--md-text)',
                }}
              />
            </div>
          )}

          <div className="flex items-center justify-between gap-2 pt-1">
            {hasExisting ? (
              <button
                type="button"
                onClick={onUnsetLink}
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs text-red-600 dark:text-red-400 cursor-pointer"
                style={{
                  backgroundColor: 'var(--md-surface)',
                  border: '1px solid var(--md-border)',
                }}
              >
                <Unlink className="w-3.5 h-3.5" />
                <span>取消链接</span>
              </button>
            ) : (
              <span />
            )}

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onClose}
                className="px-3 py-1.5 rounded-lg text-xs cursor-pointer"
                style={{
                  backgroundColor: 'var(--md-surface)',
                  border: '1px solid var(--md-border)',
                }}
              >
                取消
              </button>
              <button
                type="button"
                onClick={onApply}
                className="px-3.5 py-1.5 rounded-lg text-xs font-medium text-white cursor-pointer"
                style={{ backgroundColor: 'var(--md-accent)' }}
              >
                确定
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};

interface TotpInsertModalProps {
  open: boolean;
  onConfirm: (spec: {
    secret: string;
    label: string;
    digits: number;
    period: number;
    algorithm: TotpAlgorithm;
  }) => void;
  onClose: () => void;
}

export const TotpInsertModal: React.FC<TotpInsertModalProps> = ({ open, onConfirm, onClose }) => {
  const [rawInput, setRawInput] = useState('');
  const [labelInput, setLabelInput] = useState('');
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    if (!open) return;
    setRawInput('');
    setLabelInput('');
    setNowMs(Date.now());
    const timer = window.setInterval(() => setNowMs(Date.now()), 500);
    return () => window.clearInterval(timer);
  }, [open]);

  const parsed = useMemo(() => parseTotpDeclaration(rawInput), [rawInput]);
  const preview = useMemo(() => {
    if (!parsed.valid) return null;
    return generateTotpSync(parsed.secret, {
      digits: parsed.digits,
      period: parsed.period,
      algorithm: parsed.algorithm,
      timestampMs: nowMs,
    });
  }, [parsed, nowMs]);

  if (!open) return null;

  const handleConfirm = () => {
    if (!parsed.valid) return;
    onConfirm({
      secret: parsed.secret,
      label: sanitizeTotpLabel(labelInput) || parsed.label,
      digits: parsed.digits,
      period: parsed.period,
      algorithm: parsed.algorithm,
    });
    onClose();
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="插入身份验证器"
      onKeyDown={(e) => {
        if (e.key === 'Escape') onClose();
      }}
      className="fixed inset-0 z-50 flex items-center justify-center px-4 bg-black/35"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-md rounded-2xl shadow-2xl overflow-hidden"
        style={{
          backgroundColor: 'var(--md-bg)',
          border: '1px solid var(--md-border)',
          color: 'var(--md-text)',
        }}
      >
        <div
          className="px-4 py-3 flex items-center justify-between"
          style={{ borderBottom: '1px solid var(--md-border)' }}
        >
          <div className="flex items-center gap-2 text-sm font-semibold">
            <ShieldCheck className="w-4 h-4" style={{ color: 'var(--md-accent)' }} />
            <span>插入身份验证器 (2FA 动态验证码)</span>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭身份验证器弹窗"
            className="p-1 rounded-md cursor-pointer opacity-70 hover:opacity-100"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-4 space-y-3">
          <div>
            <label htmlFor="mojian-totp-secret" className="block text-xs font-medium mb-1">
              Base32 密钥或 otpauth:// 链接
            </label>
            <input
              id="mojian-totp-secret"
              type="text"
              autoFocus
              value={rawInput}
              onChange={(e) => setRawInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && parsed.valid) {
                  e.preventDefault();
                  handleConfirm();
                } else if (e.key === 'Escape') {
                  onClose();
                }
              }}
              placeholder="例如 JBSWY3DPEHPK3PXP 或 otpauth://totp/..."
              className="w-full px-3 py-2 rounded-lg text-xs font-mono outline-none focus-visible:ring-2 focus-visible:ring-blue-500/40"
              style={{
                backgroundColor: 'var(--md-surface)',
                border: '1px solid var(--md-border)',
                color: 'var(--md-text)',
              }}
            />
          </div>

          <div>
            <label htmlFor="mojian-totp-label" className="block text-xs font-medium mb-1">
              备注标签 (可选)
            </label>
            <input
              id="mojian-totp-label"
              type="text"
              value={labelInput}
              onChange={(e) => setLabelInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && parsed.valid) {
                  e.preventDefault();
                  handleConfirm();
                } else if (e.key === 'Escape') {
                  onClose();
                }
              }}
              placeholder={parsed.label || '例如：GitHub、生产控制台'}
              className="w-full px-3 py-2 rounded-lg text-xs outline-none focus-visible:ring-2 focus-visible:ring-blue-500/40"
              style={{
                backgroundColor: 'var(--md-surface)',
                border: '1px solid var(--md-border)',
                color: 'var(--md-text)',
              }}
            />
          </div>

          {/* Live offline verification preview */}
          {rawInput.trim() && (
            <div
              className="rounded-xl px-3 py-2.5 text-xs flex items-center justify-between gap-2"
              style={{
                backgroundColor: parsed.valid ? 'var(--md-surface)' : 'rgba(220, 38, 38, 0.08)',
                border: parsed.valid
                  ? '1px solid var(--md-border)'
                  : '1px solid rgba(220, 38, 38, 0.4)',
              }}
            >
              {parsed.valid && preview ? (
                <>
                  <div className="flex items-center gap-2">
                    <ShieldCheck className="w-4 h-4 text-emerald-500 shrink-0" />
                    <div>
                      <div className="text-[11px]" style={{ color: 'var(--md-muted)' }}>
                        校验通过 · 本地实时动态验证码
                        {parsed.algorithm !== 'SHA1' ? ` (${parsed.algorithm})` : ''}
                      </div>
                      <div className="font-mono font-bold text-base tracking-wider tabular-nums">
                        {preview.formattedCode}
                      </div>
                    </div>
                  </div>
                  <span className="text-[11px] tabular-nums" style={{ color: 'var(--md-muted)' }}>
                    {preview.remainingSeconds}s 后刷新
                  </span>
                </>
              ) : (
                <div className="flex items-center gap-2 text-red-600 dark:text-red-400">
                  <AlertTriangle className="w-4 h-4 shrink-0" />
                  <span>{parsed.error || '请输入有效的 Base32 密钥'}</span>
                </div>
              )}
            </div>
          )}

          <div
            className="rounded-lg px-2.5 py-2 text-[11px] leading-relaxed"
            style={{
              backgroundColor: 'rgba(245, 158, 11, 0.08)',
              border: '1px solid rgba(245, 158, 11, 0.35)',
              color: 'var(--md-text)',
            }}
          >
            <strong>安全提示：</strong>纯本地离线计算（支持 SHA1/SHA256/SHA512）。密钥将以{' '}
            <code className="px-1 py-0.5 rounded" style={{ backgroundColor: 'var(--md-surface)' }}>
              {'{{totp:密钥}}'}
            </code>{' '}
            保存在当前 `.md` 文档与本地存储中，<strong>请勿将含密钥的 `.md` 原文或云同步文档随意分享</strong>
            ；导出 HTML、打印/PDF 及复制选区均会自动脱敏隐藏密钥。
          </div>

          <div className="flex items-center justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={onClose}
              className="px-3 py-1.5 rounded-lg text-xs cursor-pointer"
              style={{
                backgroundColor: 'var(--md-surface)',
                border: '1px solid var(--md-border)',
              }}
            >
              取消
            </button>
            <button
              type="button"
              disabled={!parsed.valid}
              onClick={handleConfirm}
              className="px-3.5 py-1.5 rounded-lg text-xs font-medium text-white cursor-pointer disabled:opacity-45"
              style={{ backgroundColor: 'var(--md-accent)' }}
            >
              插入验证器
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
