export interface MenuPosition {
  left: number;
  top: number;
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
  let left = anchorX;
  let top = anchorY;

  if (left + menuWidth > viewportWidth - padding) {
    left = anchorX - menuWidth;
  }
  if (top + menuHeight > viewportHeight - padding) {
    top = anchorY - menuHeight;
  }

  left = Math.max(padding, Math.min(left, Math.max(padding, viewportWidth - menuWidth - padding)));
  top = Math.max(padding, Math.min(top, Math.max(padding, viewportHeight - menuHeight - padding)));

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
 * Format current local date-time as `YYYY-MM-DD HH:mm` for quick insert.
 */
export function formatLocalDateTime(date: Date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(
    date.getHours()
  )}:${pad(date.getMinutes())}`;
}
