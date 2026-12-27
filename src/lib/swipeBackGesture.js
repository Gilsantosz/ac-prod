/**
 * Two-finger horizontal swipe on a notebook touchpad → previous page.
 *
 * Touchpads report the gesture as pixel `wheel` events with a dominant
 * horizontal delta. Swiping the fingers to the right produces negative
 * `deltaX`, the same direction browsers use for "back". The browser's own
 * gesture is disabled by `overscroll-behavior: none` (and does not exist in the
 * desktop app), so the workspace implements it once, consistently.
 */
export const SWIPE_BACK_DISTANCE = 220;
export const SWIPE_BACK_IDLE_MS = 220;

const IGNORED_TARGETS = 'input, textarea, select, [contenteditable=""], [contenteditable="true"], [data-swipe-back="off"]';

/** Only touchpad-like pixel deltas without modifiers can start a back swipe. */
export function isHorizontalSwipeEvent(event) {
  if (!event || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return false;
  if (event.deltaMode !== 0) return false;
  const x = Math.abs(event.deltaX || 0);
  const y = Math.abs(event.deltaY || 0);
  return x > 0 && x > y * 1.5;
}

/** A horizontally scrollable area that can still move left keeps its scroll. */
export function canAncestorScrollBack(target, root, getStyle = node => window.getComputedStyle(node)) {
  for (let node = target; node && node.nodeType === 1; node = node.parentElement) {
    if (node.scrollWidth > node.clientWidth + 1 && node.scrollLeft > 0) {
      const { overflowX } = getStyle(node);
      if (overflowX === 'auto' || overflowX === 'scroll') return true;
    }
    if (node === root) break;
  }
  return false;
}

export function isIgnoredSwipeTarget(target) {
  return Boolean(target?.closest?.(IGNORED_TARGETS));
}

/**
 * Accumulates one gesture. `push` returns the progress (0–1) and whether the
 * threshold was crossed by this event; afterwards the tracker stays locked
 * until `reset` (idle), so trackpad momentum never triggers a second "back".
 */
export function createSwipeBackTracker({ distance = SWIPE_BACK_DISTANCE } = {}) {
  let total = 0;
  let locked = false;
  return {
    get locked() { return locked; },
    get active() { return total > 0 || locked; },
    push(deltaX) {
      if (locked) return { progress: 1, triggered: false };
      total = Math.max(0, total - deltaX);
      const progress = Math.min(1, total / distance);
      if (progress >= 1) {
        locked = true;
        return { progress, triggered: true };
      }
      return { progress, triggered: false };
    },
    reset() { total = 0; locked = false; },
  };
}

/** React Router keeps the in-app history position in `history.state.idx`. */
export function canNavigateBack(historyState = window.history.state) {
  return Number(historyState?.idx) > 0;
}
