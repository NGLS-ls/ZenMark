const ALLOWED_RASTER_MIMES = new Set([
  'image/png',
  'image/jpeg',
  'image/jpg',
  'image/gif',
  'image/webp',
]);

/** Max inline Base64 data URL length (~360 KB) to prevent exhausting localStorage / Firestore limits */
export const MAX_INLINE_IMAGE_DATA_URL_CHARS = 360_000;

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
 * Supports balanced parentheses (e.g. Wikipedia URLs) while stopping cleanly at CJK / full-width punctuation.
 */
export function extractUrlAtOffset(text: string, offset: number): string | null {
  if (!text) return null;
  const urlRe = /(?:https?:\/\/|www\.)[^\s<>[\]{}"'`\u3000-\u303F\uFF00-\uFFEF\u4E00-\u9FFF]+/gi;
  let match: RegExpExecArray | null;
  while ((match = urlRe.exec(text)) !== null) {
    const start = match.index;
    let raw = match[0].replace(/[.,;:!?。，；：！？]+$/, '');
    // Trim unbalanced trailing closing parentheses
    while (raw.endsWith(')')) {
      const opens = (raw.match(/\(/g) || []).length;
      const closes = (raw.match(/\)/g) || []).length;
      if (closes > opens) {
        raw = raw.slice(0, -1);
      } else {
        break;
      }
    }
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
 * Validate image source URL (supports https:, http:, strict Base64 raster data URLs,
 * and single-slash relative paths while rejecting protocol-relative `//` URLs and SVG data URLs).
 */
export function isValidImageSrc(rawSrc: string): boolean {
  const trimmed = String(rawSrc || '').trim();
  if (!trimmed) return false;
  if (/^data:image\/(?:png|jpeg|jpg|gif|webp);base64,[A-Za-z0-9+/=]+$/i.test(trimmed)) {
    return true;
  }
  if (trimmed.startsWith('./') || (trimmed.startsWith('/') && !trimmed.startsWith('//'))) {
    return !/\s/.test(trimmed);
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
 * Rejects non-raster MIME types (such as SVG/HTML), fills transparent backgrounds cleanly before
 * JPEG fallback, and progressively compresses oversized screenshots so local/cloud storage stays safe.
 */
export function readImageFileToDataUrl(
  file: Blob,
  maxDimension = 1440,
  compressThresholdBytes = 240 * 1024
): Promise<string> {
  return new Promise((resolve, reject) => {
    const mime = (file.type || '').toLowerCase().trim();
    if (mime && !ALLOWED_RASTER_MIMES.has(mime)) {
      reject(new Error('仅支持 PNG、JPG、WebP、GIF 位图格式'));
      return;
    }

    const reader = new FileReader();
    reader.onerror = () => reject(new Error('读取图片失败'));
    reader.onload = () => {
      const rawDataUrl = typeof reader.result === 'string' ? reader.result.replace(/\s+/g, '') : '';
      if (!rawDataUrl || !isValidImageSrc(rawDataUrl)) {
        reject(new Error('不支持的图片格式或内容为空'));
        return;
      }

      // Preserve small GIF animations directly, but reject massive GIFs that would blow up storage
      if (mime === 'image/gif') {
        if (rawDataUrl.length > MAX_INLINE_IMAGE_DATA_URL_CHARS * 2) {
          reject(new Error('GIF 动图体积过大（请控制在 500 KB 以内）'));
          return;
        }
        resolve(rawDataUrl);
        return;
      }

      if (file.size <= compressThresholdBytes && rawDataUrl.length <= MAX_INLINE_IMAGE_DATA_URL_CHARS) {
        resolve(rawDataUrl);
        return;
      }

      const img = new window.Image();
      img.onerror = () => {
        if (rawDataUrl.length <= MAX_INLINE_IMAGE_DATA_URL_CHARS) {
          resolve(rawDataUrl);
        } else {
          reject(new Error('图片解码压缩失败且原图体积过大'));
        }
      };
      img.onload = () => {
        try {
          const attempts = [
            { dim: maxDimension, quality: 0.84 },
            { dim: Math.min(maxDimension, 1120), quality: 0.72 },
            { dim: Math.min(maxDimension, 860), quality: 0.6 },
          ];
          let bestUrl = rawDataUrl;

          for (const { dim, quality } of attempts) {
            let { width, height } = img;
            if (width > dim || height > dim) {
              const ratio = Math.min(dim / width, dim / height);
              width = Math.max(1, Math.round(width * ratio));
              height = Math.max(1, Math.round(height * ratio));
            }
            const canvas = document.createElement('canvas');
            canvas.width = width;
            canvas.height = height;
            const ctx = canvas.getContext('2d');
            if (!ctx) break;

            // Try WebP first (supports alpha transparency natively)
            ctx.clearRect(0, 0, width, height);
            ctx.drawImage(img, 0, 0, width, height);
            const webpUrl = canvas.toDataURL('image/webp', quality);
            if (webpUrl.startsWith('data:image/webp') && webpUrl.length < bestUrl.length) {
              bestUrl = webpUrl;
            }
            if (bestUrl.length <= MAX_INLINE_IMAGE_DATA_URL_CHARS) {
              resolve(bestUrl);
              return;
            }

            // Fallback to JPEG with white canvas fill so transparent PNGs don't turn black
            ctx.fillStyle = '#ffffff';
            ctx.fillRect(0, 0, width, height);
            ctx.drawImage(img, 0, 0, width, height);
            const jpegUrl = canvas.toDataURL('image/jpeg', quality);
            if (jpegUrl.startsWith('data:image/jpeg') && jpegUrl.length < bestUrl.length) {
              bestUrl = jpegUrl;
            }
            if (bestUrl.length <= MAX_INLINE_IMAGE_DATA_URL_CHARS) {
              resolve(bestUrl);
              return;
            }
          }

          resolve(bestUrl);
        } catch {
          resolve(rawDataUrl);
        }
      };
      img.src = rawDataUrl;
    };
    reader.readAsDataURL(file);
  });
}
