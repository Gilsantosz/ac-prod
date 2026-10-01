/** Every invocation owns its validation promise and headers: concurrent sectors never share state. */
export const SECTOR_MARKER = /^acprod-workspace\/1\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i;
export function requestSectorId(request) {
  const marker = request.headers.get('x-client-info') || '';
  if (!marker.startsWith('acprod-workspace/')) return null;
  const match = marker.match(SECTOR_MARKER);
  if (!match) throw new Error('WORKSPACE_INVALID_CONTEXT');
  return match[1].toLowerCase();
}
export function createWorkspaceTransport(request, origin, validate, transport = globalThis.fetch) {
  const sectorId = requestSectorId(request);
  if (!sectorId) return transport;
  let validation;
  const validated = () => validation ||= Promise.resolve().then(() => validate(sectorId));
  return async (input, init = {}) => {
    const target = new URL(typeof input === 'string' ? input : input.url);
    if (target.origin !== origin || target.pathname.startsWith('/auth/v1/')) return transport(input, init);
    const context = await validated();
    if (context.id !== sectorId || context.active !== true || !Array.isArray(context.scopedRelations)) throw new Error('WORKSPACE_ACCESS_DENIED');
    const headers = new Headers(typeof input === 'string' ? undefined : input.headers);
    new Headers(init.headers).forEach((value, name) => headers.set(name, value));
    headers.set('x-client-info', `acprod-workspace/1/${sectorId}`);
    const method = String(init.method || (typeof input !== 'string' && input.method) || 'GET').toUpperCase();
    const table = target.pathname.match(/^\/rest\/v1\/([^/]+)$/)?.[1];
    if (table && ['GET','HEAD'].includes(method) && context.scopedRelations.includes(table)) {
      target.pathname = `/rest/v1/ws_data_${table}`;
    }
    // A nested interactive function receives the original caller, never a service-key impersonation.
    if (target.pathname.startsWith('/functions/v1/')) headers.set('Authorization', request.headers.get('Authorization') || '');
    return transport(target.toString(), { ...init, headers });
  };
}
