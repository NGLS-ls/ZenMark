import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { RotateCcw, X, ZoomIn, ZoomOut } from 'lucide-react';
import { sanitizeSvgHtml } from '../utils/sanitizeHtml';
import {
  LIGHTBOX_MAX_ZOOM,
  LIGHTBOX_MIN_ZOOM,
  clampLightboxZoom,
  computeFittedSvgBox,
  parseSvgIntrinsicSize,
  stepLightboxZoom,
  wheelLightboxZoom,
  type LightboxMediaPayload,
} from '../utils/lightboxUtils';

interface MediaLightboxProps {
  media: LightboxMediaPayload | null;
  onClose: () => void;
}

export const MediaLightbox: React.FC<MediaLightboxProps> = ({ media, onClose }) => {
  const [zoom, setZoom] = useState<number>(1);
  const [pan, setPan] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [dragging, setDragging] = useState<boolean>(false);
  const [viewport, setViewport] = useState<{ w: number; h: number }>(() => ({
    w: typeof window !== 'undefined' ? window.innerWidth : 1280,
    h: typeof window !== 'undefined' ? window.innerHeight : 800,
  }));

  const stageRef = useRef<HTMLDivElement | null>(null);
  const dragRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    originX: number;
    originY: number;
    moved: boolean;
  } | null>(null);
  const pinchRef = useRef<{ startDist: number; startZoom: number } | null>(null);
  const suppressBackdropCloseRef = useRef<boolean>(false);
  const zoomRef = useRef<number>(zoom);
  zoomRef.current = zoom;

  // Reset zoom & pan whenever a new image or updated diagram is opened
  useEffect(() => {
    if (!media) return;
    setZoom(1);
    setPan({ x: 0, y: 0 });
    setDragging(false);
    dragRef.current = null;
    pinchRef.current = null;
  }, [media]);

  useEffect(() => {
    if (!media) return;
    const onResize = () => setViewport({ w: window.innerWidth, h: window.innerHeight });
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, [media]);

  const handleReset = useCallback(() => {
    setZoom(1);
    setPan({ x: 0, y: 0 });
  }, []);

  const handleZoomIn = useCallback(() => {
    setZoom((z) => stepLightboxZoom(z, 'in'));
  }, []);

  const handleZoomOut = useCallback(() => {
    setZoom((z) => {
      const next = stepLightboxZoom(z, 'out');
      if (next <= 1) setPan({ x: 0, y: 0 });
      return next;
    });
  }, []);

  // Keyboard shortcuts: Esc close, +/- zoom, 0 reset
  useEffect(() => {
    if (!media) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      } else if (e.key === '+' || e.key === '=') {
        e.preventDefault();
        handleZoomIn();
      } else if (e.key === '-' || e.key === '_') {
        e.preventDefault();
        handleZoomOut();
      } else if (e.key === '0') {
        e.preventDefault();
        handleReset();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [media, onClose, handleZoomIn, handleZoomOut, handleReset]);

  // Non-passive wheel zoom on the lightbox stage
  useEffect(() => {
    if (!media) return;
    const stage = stageRef.current;
    if (!stage) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      setZoom((prev) => wheelLightboxZoom(prev, e.deltaY));
    };
    stage.addEventListener('wheel', onWheel, { passive: false });
    return () => stage.removeEventListener('wheel', onWheel);
  }, [media]);

  // Two-finger pinch zoom for mobile touch screens
  useEffect(() => {
    if (!media) return;
    const stage = stageRef.current;
    if (!stage) return;

    const touchDistance = (touches: TouchList) => {
      const dx = touches[0].clientX - touches[1].clientX;
      const dy = touches[0].clientY - touches[1].clientY;
      return Math.hypot(dx, dy);
    };

    const onTouchStart = (e: TouchEvent) => {
      if (e.touches.length === 2) {
        dragRef.current = null;
        setDragging(false);
        pinchRef.current = {
          startDist: Math.max(1, touchDistance(e.touches)),
          startZoom: zoomRef.current,
        };
      }
    };
    const onTouchMove = (e: TouchEvent) => {
      if (e.touches.length === 2 && pinchRef.current) {
        e.preventDefault();
        const dist = touchDistance(e.touches);
        const ratio = dist / pinchRef.current.startDist;
        setZoom(clampLightboxZoom(pinchRef.current.startZoom * ratio));
      }
    };
    const onTouchEnd = (e: TouchEvent) => {
      if (e.touches.length < 2) {
        pinchRef.current = null;
      }
    };

    stage.addEventListener('touchstart', onTouchStart, { passive: true });
    stage.addEventListener('touchmove', onTouchMove, { passive: false });
    stage.addEventListener('touchend', onTouchEnd, { passive: true });
    return () => {
      stage.removeEventListener('touchstart', onTouchStart);
      stage.removeEventListener('touchmove', onTouchMove);
      stage.removeEventListener('touchend', onTouchEnd);
    };
  }, [media]);

  const sanitizedSvg = useMemo(() => {
    if (!media || media.kind !== 'svg') return '';
    return sanitizeSvgHtml(media.svgHtml);
  }, [media]);

  const fittedSvgBox = useMemo(() => {
    if (!sanitizedSvg) return null;
    const intrinsic = parseSvgIntrinsicSize(sanitizedSvg);
    return computeFittedSvgBox(intrinsic, viewport.w, viewport.h);
  }, [sanitizedSvg, viewport.w, viewport.h]);

  if (!media) return null;

  const titleText =
    media.kind === 'image' ? media.alt || '图片预览' : media.title || '交互图表预览';

  const handlePointerDown = (e: React.PointerEvent) => {
    if (e.button !== 0 || pinchRef.current) return;
    e.stopPropagation();
    (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
    dragRef.current = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      originX: pan.x,
      originY: pan.y,
      moved: false,
    };
    setDragging(true);
  };

  const handlePointerMove = (e: React.PointerEvent) => {
    const d = dragRef.current;
    if (!d || d.pointerId !== e.pointerId || pinchRef.current) return;
    const dx = e.clientX - d.startX;
    const dy = e.clientY - d.startY;
    if (!d.moved && Math.hypot(dx, dy) > 4) {
      d.moved = true;
    }
    if (d.moved) {
      setPan({ x: d.originX + dx, y: d.originY + dy });
    }
  };

  const handlePointerUp = (e: React.PointerEvent) => {
    const d = dragRef.current;
    if (d && d.pointerId === e.pointerId) {
      if (d.moved) {
        suppressBackdropCloseRef.current = true;
        window.setTimeout(() => {
          suppressBackdropCloseRef.current = false;
        }, 80);
      }
      dragRef.current = null;
      setDragging(false);
    }
  };

  const handleDoubleClick = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (zoom > 1.05) {
      handleReset();
    } else {
      setZoom(2);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={titleText}
      data-testid="media-lightbox"
      className="no-print fixed inset-0 z-[70] flex flex-col bg-black/82 backdrop-blur-xs select-none"
      onClick={() => {
        if (!suppressBackdropCloseRef.current) {
          onClose();
        }
      }}
    >
      {/* Top Header */}
      <div
        className="flex items-center justify-between gap-3 px-4 sm:px-6 py-3 shrink-0 text-white/90"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="min-w-0">
          <div className="text-sm font-medium truncate">{titleText}</div>
          <div className="hidden sm:block text-[11px] text-white/60">
            滚轮或双指缩放 · 拖拽平移 · 双击切换 200% · Esc 关闭
          </div>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="关闭预览"
          className="p-2 rounded-full bg-white/10 hover:bg-white/20 text-white cursor-pointer transition-colors shrink-0"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* Interactive Zoom / Pan Stage */}
      <div
        ref={stageRef}
        className="flex-1 min-h-0 flex items-center justify-center overflow-hidden p-4 touch-none"
      >
        <div
          onClick={(e) => e.stopPropagation()}
          onDoubleClick={handleDoubleClick}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerUp}
          className={dragging ? 'cursor-grabbing' : 'cursor-grab'}
          style={{
            transform: `translate3d(${pan.x}px, ${pan.y}px, 0) scale(${zoom})`,
            transformOrigin: 'center center',
            transition: dragging ? 'none' : 'transform 120ms ease-out',
            willChange: 'transform',
          }}
        >
          {media.kind === 'image' ? (
            <img
              src={media.src}
              alt={media.alt || '图片预览'}
              draggable={false}
              className="max-w-[88vw] max-h-[78vh] object-contain rounded-lg shadow-2xl pointer-events-none"
            />
          ) : (
            <div
              data-testid="media-lightbox-svg"
              className="rounded-xl p-5 shadow-2xl flex items-center justify-center [&>svg]:w-full [&>svg]:h-full [&>svg]:max-w-none"
              style={{
                backgroundColor: 'var(--md-bg)',
                border: '1px solid var(--md-border)',
                width: fittedSvgBox ? `${fittedSvgBox.width}px` : '80vw',
                height: fittedSvgBox ? `${fittedSvgBox.height}px` : '70vh',
              }}
              dangerouslySetInnerHTML={{ __html: sanitizedSvg }}
            />
          )}
        </div>
      </div>

      {/* Bottom Floating Zoom Controls */}
      <div className="flex items-center justify-center pb-5 pt-2 shrink-0 pointer-events-none">
        <div
          onClick={(e) => e.stopPropagation()}
          className="pointer-events-auto inline-flex items-center gap-1 px-2.5 py-1.5 rounded-full bg-zinc-900/90 border border-white/15 text-white shadow-xl backdrop-blur-md"
        >
          <button
            type="button"
            onClick={handleZoomOut}
            disabled={zoom <= LIGHTBOX_MIN_ZOOM}
            aria-label="缩小"
            title="缩小 (-)"
            className="p-1.5 rounded-full hover:bg-white/15 disabled:opacity-35 cursor-pointer transition-colors"
          >
            <ZoomOut className="w-4 h-4" />
          </button>
          <span
            data-testid="media-lightbox-zoom-pct"
            className="min-w-[52px] text-center text-xs font-mono tabular-nums text-white/90"
          >
            {Math.round(zoom * 100)}%
          </span>
          <button
            type="button"
            onClick={handleZoomIn}
            disabled={zoom >= LIGHTBOX_MAX_ZOOM}
            aria-label="放大"
            title="放大 (+)"
            className="p-1.5 rounded-full hover:bg-white/15 disabled:opacity-35 cursor-pointer transition-colors"
          >
            <ZoomIn className="w-4 h-4" />
          </button>
          <span className="w-px h-4 bg-white/20 mx-1" aria-hidden="true" />
          <button
            type="button"
            onClick={handleReset}
            aria-label="重置缩放"
            title="复位 100% (0)"
            className="inline-flex items-center gap-1 px-2 py-1 rounded-full text-[11px] hover:bg-white/15 cursor-pointer transition-colors"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            复位
          </button>
        </div>
      </div>
    </div>
  );
};
