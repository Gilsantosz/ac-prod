import { useEffect, useRef } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import {
  canAncestorScrollBack, canNavigateBack, createSwipeBackTracker, isHorizontalSwipeEvent,
  isIgnoredSwipeTarget, SWIPE_BACK_IDLE_MS,
} from '@/lib/swipeBackGesture';

function paint(indicator, progress, ready = false) {
  if (!indicator) return;
  indicator.style.opacity = progress > 0 ? String(Math.min(1, 0.25 + progress)) : '0';
  indicator.style.transform = `translate(${Math.round(-56 + 72 * progress)}px, -50%)`;
  indicator.dataset.ready = ready ? 'true' : 'false';
}

/**
 * Touchpad swipe-back for the workspace. The indicator is painted directly so
 * the page does not re-render for every wheel event.
 */
export function useSwipeBackNavigation({ rootRef, indicatorRef, enabled = true }) {
  const navigate = useNavigate();
  const location = useLocation();
  const locationKeyRef = useRef(location.key);
  locationKeyRef.current = location.key;
  // `navigate` changes with every route; the listener (and its lock against
  // trackpad momentum) must survive the navigation it triggers.
  const navigateRef = useRef(navigate);
  navigateRef.current = navigate;

  useEffect(() => {
    const root = rootRef.current;
    if (!enabled || !root) return undefined;
    const tracker = createSwipeBackTracker();
    let idleTimer = null;
    let startKey = null;

    const finish = () => {
      tracker.reset();
      startKey = null;
      paint(indicatorRef.current, 0);
    };

    const onWheel = event => {
      const tracking = tracker.active;
      if (!tracking) {
        if (event.defaultPrevented || !isHorizontalSwipeEvent(event) || event.deltaX >= 0) return;
        if (document.body.hasAttribute('data-scroll-locked')) return;
        if (isIgnoredSwipeTarget(event.target) || canAncestorScrollBack(event.target, root)) return;
        if (!canNavigateBack()) return;
        startKey = locationKeyRef.current;
      } else if (!tracker.locked && Math.abs(event.deltaX) <= Math.abs(event.deltaY)) {
        // A vertical event before the threshold cancels the swipe. After it,
        // only the idle pause unlocks, so momentum cannot go back twice.
        window.clearTimeout(idleTimer);
        finish();
        return;
      }

      event.preventDefault();
      window.clearTimeout(idleTimer);
      idleTimer = window.setTimeout(finish, SWIPE_BACK_IDLE_MS);
      const { progress, triggered } = tracker.push(event.deltaX);
      paint(indicatorRef.current, progress, progress >= 1);
      // Never go back twice: skip when the browser already changed the page.
      if (triggered && startKey === locationKeyRef.current) navigateRef.current(-1);
    };

    root.addEventListener('wheel', onWheel, { passive: false });
    return () => {
      root.removeEventListener('wheel', onWheel);
      window.clearTimeout(idleTimer);
      paint(indicatorRef.current, 0);
    };
  }, [enabled, indicatorRef, rootRef]);
}
