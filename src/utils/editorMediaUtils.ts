/**
 * Validate and normalize user-authored Markdown links for safe external opening.
 * Allows https:, http:, and mailto: only (blocks javascript:, file:, data:, etc.).
 */
export function normalizeDocumentLink(rawUrl: string): string | null {
  const trimmed = String(rawUrl || '').trim();
  if (!trimmed) return null;
  const candidate = /^www\./i.test(trimmed) ? `https://${trimmed}` : trimmed;
  try {
    const parsed = new URL(candidate);
    if (
      parsed.protocol === 'https:' ||
      parsed.protocol === 'http:' ||
      parsed.protocol === 'mailto:'
    ) {
      return parsed.href;
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * Extract a URL at a given character offset inside plain text (fallback when text is not yet link-marked).
 */
export function extractUrlAtOffset(text: string, offset: number): string | null {
  if (!text) return null;
  const urlRe = /(?:https?:\/\/|www\.)[^\s<>()[\]{}"'`\u3000-\u303F\uFF00-\uFFEF\u4E00-\u9FFF]+/gi;
  let match: RegExpExecArray | null;
  while ((match = urlRe.exec(text)) !== null) {
    const start = match.index;
    const raw = match[0].replace(/[.,;:!?。，；：！？]+$/, '');
    const end = start + raw.length;
    if (offset >= start && offset <= end) {
      return normalizeDocumentLink(raw);
    }
  }
  return null;
}

/**
 * Open a validated document link in the system default browser (Electron) or a new tab (Web/Mobile).
 */
export async function openDocumentLinkInBrowser(rawUrl: string): Promise<boolean> {
  const normalized = normalizeDocumentLink(rawUrl);
  if (!normalized) return false;
  if (typeof window !== 'undefined' && window.mojianDesktop?.openDocumentLink) {
    return window.mojianDesktop.openDocumentLink(normalized);
  }
  if (typeof window !== 'undefined') {
    window.open(normalized, '_blank', 'noopener,noreferrer');
    return true;
  }
  return false;
}

/**
 * Validate image source URL (supports https:, http:, data:image/..., and relative paths).
 */
export function isValidImageSrc(rawSrc: string): boolean {
  const trimmed = String(rawSrc || '').trim();
  if (!trimmed) return false;
  if (/^data:image\/(?:png|jpeg|jpg|gif|webp);base64,[A-Za-z0-9+/=\s]+$/i.test(trimmed)) {
    return true;
  }
  if (trimmed.startsWith('./') || trimmed.startsWith('/')) {
    return true;
  }
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

/**
 * Read an image File/Blob into a compact Base64 Data URL suitable for offline Markdown embedding.
 * Compresses large non-GIF screenshots (> 1600px or > 450KB) to avoid exhausting localStorage quota.
 */
export function readImageFileToDataUrl(
  file: Blob,
  maxDimension = 1600,
  compressThresholdBytes = 450 * 1024
): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('读取图片失败'));
    reader.onload = () => {
      const rawDataUrl = typeof reader.result === 'string' ? reader.result : '';
      if (!rawDataUrl) {
        reject(new Error('图片内容为空'));
        return;
      }

      const mime = (file.type || '').toLowerCase();
      // Preserve GIF animations or already-small PNG/WebP/JPEG images directly
      if (mime === 'image/gif' || file.size <= compressThresholdBytes) {
        resolve(rawDataUrl);
        return;
      }

      const img = new window.Image();
      img.onerror = () => resolve(rawDataUrl);
      img.onload = () => {
        try {
          let { width, height } = img;
          if (width > maxDimension || height > maxDimension) {
            const ratio = Math.min(maxDimension / width, maxDimension / height);
            width = Math.max(1, Math.round(width * ratio));
            height = Math.max(1, Math.round(height * ratio));
          }
          const canvas = document.createElement('canvas');
          canvas.width = width;
          canvas.height = height;
          const ctx = canvas.getContext('2d');
          if (!ctx) {
            resolve(rawDataUrl);
            return;
          }
          ctx.drawImage(img, 0, 0, width, height);
          const webpUrl = canvas.toDataURL('image/webp', 0.86);
          if (webpUrl.startsWith('data:image/webp') && webpUrl.length < rawDataUrl.length) {
            resolve(webpUrl);
            return;
          }
          const jpegUrl = canvas.toDataURL('image/jpeg', 0.86);
          resolve(jpegUrl.length < rawDataUrl.length ? jpegUrl : rawDataUrl);
        } catch {
          resolve(rawDataUrl);
        }
      };
      img.src = rawDataUrl;
    };
    reader.readAsDataURL(file);
  });
}
