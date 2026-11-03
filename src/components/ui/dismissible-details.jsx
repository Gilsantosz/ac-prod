import { forwardRef, useEffect, useRef } from 'react';

/** A native popup disclosure, with the same outside/Escape dismissal as the
 * Radix menus. Ordinary page accordions deliberately keep their own state. */
export const DismissibleDetails = forwardRef(function DismissibleDetails({
  onPointerDownCapture, onClickCapture, ...props
}, forwardedRef) {
  const ref = useRef(null);
  const insideEvents = useRef(new WeakSet());
  const markInside = (event, handler) => {
    insideEvents.current.add(event.nativeEvent);
    handler?.(event);
  };
  useEffect(() => {
    const node = ref.current;
    const document = node.ownerDocument;
    const outside = event => {
      if (!node.open) return;
      // React portals propagate through their owner even though their DOM is
      // elsewhere. Wait for that capture path before deciding it was outside.
      queueMicrotask(() => {
        if (node.isConnected && node.open && !node.contains(event.target) && !insideEvents.current.has(event)) node.open = false;
      });
    };
    const escape = event => {
      if (event.key !== 'Escape' || event.defaultPrevented || !node.open) return;
      node.open = false;
      node.querySelector('summary')?.focus();
      event.preventDefault();
    };
    document.addEventListener('pointerdown', outside, true);
    document.addEventListener('click', outside, true);
    document.addEventListener('keydown', escape);
    return () => {
      document.removeEventListener('pointerdown', outside, true);
      document.removeEventListener('click', outside, true);
      document.removeEventListener('keydown', escape);
    };
  }, []);
  return <details {...props} ref={node => {
    ref.current = node;
    if (typeof forwardedRef === 'function') forwardedRef(node);
    else if (forwardedRef) forwardedRef.current = node;
  }} onPointerDownCapture={event => markInside(event, onPointerDownCapture)} onClickCapture={event => markInside(event, onClickCapture)} />;
});
