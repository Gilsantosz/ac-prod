export const AUTH_NETWORK_DEADLINE_MS = 10_000;

/** Auth shares the SDK's session lock. Bound its transport so a stalled HTTP
 * request cannot keep all later credential/refresh operations waiting forever.
 * Data reads, collection writes and long imports keep their existing policy. */
export function createAuthDeadlineFetch(underlying, timeoutMs = AUTH_NETWORK_DEADLINE_MS) {
  return async (input, init = {}) => {
    const url = new URL(typeof input === 'string' || input instanceof URL ? input : input.url, 'http://localhost');
    if (!url.pathname.startsWith('/auth/v1/')) return underlying(input, init);
    const controller = new AbortController();
    const signal = init.signal || (typeof input !== 'string' ? input.signal : undefined);
    const onAbort = () => controller.abort(signal?.reason);
    if (signal?.aborted) onAbort();
    else signal?.addEventListener('abort', onAbort, { once: true });
    const timer = setTimeout(() => controller.abort(new DOMException('A conexão de autenticação excedeu o prazo de resposta.', 'TimeoutError')), timeoutMs);
    try {
      const response = await underlying(input, { ...init, signal: controller.signal });
      // fetch resolves at headers; include the small Auth response body in the
      // deadline before releasing the SDK lock to the next operation.
      const bytes = await response.arrayBuffer();
      return new Response([204, 205, 304].includes(response.status) ? null : bytes,
        { status: response.status, statusText: response.statusText, headers: response.headers });
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
    }
  };
}
