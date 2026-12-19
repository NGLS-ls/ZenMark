export const LIGHTBOX_MIN_ZOOM = 0.25;
export const LIGHTBOX_MAX_ZOOM = 5;

export type LightboxMediaPayload =
  | {
      kind: 'image';
      src: string;
      alt?: string;
    }
  | {
      kind: 'svg';
      svgHtml: string;
      title?: string;
    };

export function clampLightboxZoom(value: number): number {
  if (!Number.isFinite(value)) return 1;
  const clamped = Math.max(LIGHTBOX_MIN_ZOOM, Math.min(LIGHTBOX_MAX_ZOOM, value));
  return Math.round(clamped * 100) / 100;
}

export function stepLightboxZoom(current: number, direction: 'in' | 'out'): number {
  const step = current >= 2 ? 0.5 : 0.25;
  const next = direction === 'in' ? current + step : current - step;
  return clampLightboxZoom(next);
}

export function wheelLightboxZoom(current: number, deltaY: number): number {
  if (!Number.isFinite(deltaY) || deltaY === 0) return clampLightboxZoom(current);
  const factor = deltaY < 0 ? 1.15 : 1 / 1.15;
  return clampLightboxZoom(current * factor);
}

/**
 * Extracts intrinsic width/height from an SVG's `viewBox` or explicit `width`/`height` attributes
 * so Mermaid diagrams open comfortably fitted to the viewport and scale crisply when zoomed.
 */
export function parseSvgIntrinsicSize(
  svgHtml: string
): { width: number; height: number } | null {
  if (!svgHtml) return null;
  const openTagMatch = svgHtml.match(/<svg\b[^>]*>/i);
  if (!openTagMatch) return null;
  const openTag = openTagMatch[0];

  const vbMatch = openTag.match(/viewBox=["']\s*[-+]?[\d.]+[\s,]+[-+]?[\d.]+[\s,]+([\d.]+)[\s,]+([\d.]+)\s*["']/i);
  if (vbMatch) {
    const w = Number(vbMatch[1]);
    const h = Number(vbMatch[2]);
    if (Number.isFinite(w) && Number.isFinite(h) && w > 0 && h > 0) {
      return { width: w, height: h };
    }
  }

  const wMatch = openTag.match(/\bwidth=["']\s*([\d.]+)(?:px)?\s*["']/i);
  const hMatch = openTag.match(/\bheight=["']\s*([\d.]+)(?:px)?\s*["']/i);
  if (wMatch && hMatch) {
    const w = Number(wMatch[1]);
    const h = Number(hMatch[1]);
    if (Number.isFinite(w) && Number.isFinite(h) && w > 0 && h > 0) {
      return { width: w, height: h };
    }
  }
  return null;
}

/**
 * Computes an ideal initial display box inside a viewport while preserving aspect ratio.
 */
export function computeFittedSvgBox(
  intrinsic: { width: number; height: number } | null,
  viewportW: number,
  viewportH: number
): { width: number; height: number } {
  const maxW = Math.max(260, Math.round(viewportW * 0.84));
  const maxH = Math.max(220, Math.round(viewportH * 0.74));

  if (!intrinsic) {
    return { width: Math.min(820, maxW), height: Math.min(540, maxH) };
  }

  const ratio = intrinsic.width / intrinsic.height;
  // Scale up small diagrams slightly (up to 1.35x) so they look crisp, while fitting huge topologies inside viewport
  let w = intrinsic.width;
  let h = intrinsic.height;
  if (w < 420 && h < 320) {
    const boost = Math.min(1.35, maxW / w, maxH / h);
    w *= boost;
    h *= boost;
  }
  if (w > maxW) {
    w = maxW;
    h = w / ratio;
  }
  if (h > maxH) {
    h = maxH;
    w = h * ratio;
  }
  return {
    width: Math.max(180, Math.round(w)),
    height: Math.max(120, Math.round(h)),
  };
}
