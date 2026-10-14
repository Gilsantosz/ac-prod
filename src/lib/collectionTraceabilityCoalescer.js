export const COLLECTION_AUTOMATIC_TRACE_WINDOW_MS = 5_000;

/** One leading automatic read, then the latest selection at a fixed deadline. */
export function createCollectionTraceabilityCoalescer({
  load, onSelection = () => {}, onStart = () => {}, onResult = () => {}, onError = () => {},
  intervalMs = COLLECTION_AUTOMATIC_TRACE_WINDOW_MS,
  now = Date.now, setTimeoutFn = setTimeout, clearTimeoutFn = clearTimeout,
}) {
  let stopped = false, generation = 0, deadline = null, timer = null, pending = null, active = null;
  if (typeof load !== 'function' || !Number.isFinite(intervalMs) || intervalMs <= 0) throw new Error('Invalid traceability scheduler');
  const cancelActive = () => { active?.controller.abort(); active = null; };
  const start = async request => {
    if (stopped || request.generation !== generation) return;
    cancelActive();
    const controller = new AbortController(); active = { controller, generation: request.generation };
    onStart(request.target);
    try {
      const result = await load(request.target, { signal: controller.signal });
      if (!stopped && !controller.signal.aborted && request.generation === generation) onResult(result, request.target);
    } catch (error) {
      if (!stopped && !controller.signal.aborted && request.generation === generation) onError(error, request.target);
    } finally { if (active?.generation === request.generation) active = null; }
  };
  const schedule = () => {
    if (stopped || timer !== null || !pending) return;
    timer = setTimeoutFn(() => {
      timer = null; const request = pending; pending = null;
      if (!request || stopped) return;
      deadline = now() + intervalMs; void start(request);
    }, Math.max(0, deadline - now()));
  };
  const select = (target, immediate) => {
    if (stopped) return;
    const request = { target, generation: ++generation };
    cancelActive(); onSelection(target);
    if (immediate) {
      pending = null;
      if (timer !== null) { clearTimeoutFn(timer); timer = null; }
      void start(request); return;
    }
    if (deadline === null || now() >= deadline) {
      if (timer !== null) { clearTimeoutFn(timer); timer = null; }
      pending = null; deadline = now() + intervalMs; void start(request);
    } else { pending = request; schedule(); }
  };
  const clear = () => {
    generation++; pending = null; deadline = null; cancelActive();
    if (timer !== null) { clearTimeoutFn(timer); timer = null; }
  };
  return {
    requestAutomatic: target => select(target, false),
    requestImmediate: target => select(target, true),
    clear,
    stop() { clear(); stopped = true; },
  };
}
