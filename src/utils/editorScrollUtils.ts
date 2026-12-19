export interface EditorScrollJumpState {
  visible: boolean;
  direction: 'bottom' | 'top';
}

const MIN_OVERFLOW_PX = 96;
const BOTTOM_THRESHOLD_PX = 40;

/**
 * Computes whether the floating scroll-jump arrow button should be displayed
 * and whether it should point to the bottom (default) or flip to the top
 * once the user has reached the bottom of the document.
 */
export function computeEditorScrollState(
  scrollTop: number,
  scrollHeight: number,
  clientHeight: number
): EditorScrollJumpState {
  const overflow = scrollHeight - clientHeight;
  if (!Number.isFinite(overflow) || overflow <= MIN_OVERFLOW_PX) {
    return { visible: false, direction: 'bottom' };
  }
  const distanceToBottom = scrollHeight - (scrollTop + clientHeight);
  return {
    visible: true,
    direction: distanceToBottom <= BOTTOM_THRESHOLD_PX ? 'top' : 'bottom',
  };
}
