export interface MenuPosition {
  left: number;
  top: number;
}

export interface SubmenuPosition {
  left: number;
  top: number;
  maxHeight: number;
  flippedLeft: boolean;
}

/**
 * Clamp and auto-flip a context menu within viewport bounds so it never clips off-screen.
 */
export function computeMenuPosition(
  anchorX: number,
  anchorY: number,
  menuWidth: number,
  menuHeight: number,
  viewportWidth: number,
  viewportHeight: number,
  padding = 10
): MenuPosition {
  const maxHeight = Math.max(120, viewportHeight - padding * 2);
  const effectiveHeight = Math.min(menuHeight, maxHeight);
  let left = anchorX;
  let top = anchorY;

  if (left + menuWidth > viewportWidth - padding) {
    left = anchorX - menuWidth;
  }
  if (top + effectiveHeight > viewportHeight - padding) {
    top = anchorY - effectiveHeight;
  }

  left = Math.max(padding, Math.min(left, Math.max(padding, viewportWidth - menuWidth - padding)));
  top = Math.max(padding, Math.min(top, Math.max(padding, viewportHeight - effectiveHeight - padding)));

  return { left: Math.round(left), top: Math.round(top) };
}

/**
 * Decide whether a submenu should open to the right or flip left based on remaining viewport width.
 */
export function shouldFlipSubmenuLeft(
  parentRight: number,
  subWidth: number,
  viewportWidth: number,
  padding = 10
): boolean {
  return parentRight + subWidth + 6 > viewportWidth - padding;
}

/**
 * Position a submenu relative to its trigger row while keeping both horizontal and vertical edges
 * completely inside the viewport (shifting upward near bottom edge and capping maxHeight for scroll).
 */
export function computeSubmenuPosition(
  triggerRect: { left: number; right: number; top: number; bottom: number },
  subWidth: number,
  subHeight: number,
  viewportWidth: number,
  viewportHeight: number,
  padding = 10,
  gap = 4
): SubmenuPosition {
  const maxHeight = Math.max(120, viewportHeight - padding * 2);
  const effectiveHeight = Math.min(subHeight, maxHeight);

  const flippedLeft = shouldFlipSubmenuLeft(triggerRect.right, subWidth, viewportWidth, padding);
  let left = flippedLeft ? triggerRect.left - subWidth - gap : triggerRect.right + gap;
  left = Math.max(padding, Math.min(left, Math.max(padding, viewportWidth - subWidth - padding)));

  let top = triggerRect.top - 6;
  if (top + effectiveHeight > viewportHeight - padding) {
    top = viewportHeight - padding - effectiveHeight;
  }
  top = Math.max(padding, top);

  return {
    left: Math.round(left),
    top: Math.round(top),
    maxHeight: Math.round(maxHeight),
    flippedLeft,
  };
}

/**
 * Format current local date-time as `YYYY-MM-DD HH:mm` for quick insert.
 */
export function formatLocalDateTime(date: Date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(
    date.getHours()
  )}:${pad(date.getMinutes())}`;
}
