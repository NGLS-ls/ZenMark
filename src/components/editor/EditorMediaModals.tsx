import React, { useRef } from 'react';
import { ImagePlus, Link2, Unlink, Upload, X } from 'lucide-react';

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
