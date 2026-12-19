export type EditorScrollJumpTarget = 'bottom' | 'cursor' | 'top';

export interface EditorScrollJumpState {
  visible: boolean;
  /** Visual arrow direction: 'bottom' (down arrow) or 'top' (up arrow) */
  direction: 'bottom' | 'top';
  /** Concrete destination when clicked */
  target: EditorScrollJumpTarget;
  /** Target scrollTop in px when target === 'cursor' */
  cursorTargetScrollTop?: number;
}

const MIN_OVERFLOW_PX = 96;
const BOTTOM_THRESHOLD_PX = 40;
const CURSOR_TOP_EQUIVALENT_PX = 40;
const CURSOR_MEANINGFUL_DELTA_PX = 64;

/**
 * Computes floating scroll-jump arrow visibility, direction, and destination:
 * - Short documents (overflow <= 96px): hidden.
 * - Above the bottom: shows Down arrow -> scrolls to document bottom.
 * - At the bottom: shows Up arrow:
 *   - If the user's active cursor is inside the document and NOT in the bottom-most portion
 *     (i.e. above the final viewport height of content), clicking Up jumps directly back to
 *     the cursor location.
 *   - If the active cursor is in the bottom-most portion of content (or near the very top / unset),
 *     clicking Up jumps to the very top of the document.
 */
export function computeEditorScrollState(
  scrollTop: number,
  scrollHeight: number,
  clientHeight: number,
  cursorTopInDoc?: number | null
): EditorScrollJumpState {
  const overflow = scrollHeight - clientHeight;
  if (!Number.isFinite(overflow) || overflow <= MIN_OVERFLOW_PX) {
    return { visible: false, direction: 'bottom', target: 'bottom' };
  }

  const distanceToBottom = scrollHeight - (scrollTop + clientHeight);
  if (distanceToBottom > BOTTOM_THRESHOLD_PX) {
    return { visible: true, direction: 'bottom', target: 'bottom' };
  }

  // At the bottom of the document -> Up arrow
  if (
    typeof cursorTopInDoc === 'number' &&
    Number.isFinite(cursorTopInDoc) &&
    cursorTopInDoc >= 0 &&
    cursorTopInDoc <= scrollHeight
  ) {
    // Bottom-most portion of the document (within the last viewport of content)
    const bottomZoneStart = Math.max(0, scrollHeight - clientHeight);
    if (cursorTopInDoc < bottomZoneStart) {
      const targetTop = Math.max(0, Math.round(cursorTopInDoc - clientHeight * 0.35));
      if (
        targetTop > CURSOR_TOP_EQUIVALENT_PX &&
        scrollTop - targetTop >= CURSOR_MEANINGFUL_DELTA_PX
      ) {
        return {
          visible: true,
          direction: 'top',
          target: 'cursor',
          cursorTargetScrollTop: targetTop,
        };
      }
    }
  }

  return { visible: true, direction: 'top', target: 'top' };
}
