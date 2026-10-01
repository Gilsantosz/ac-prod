import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.49.4';
import { createWorkspaceTransport, createHeaderlessWorkspaceTransport, requestSectorId } from './sectorWorkspaceTransport.mjs';

/** Adds selected-sector reads without weakening the function's original role/operation checks. */
export function createWorkspaceClient(req: Request, url: string, key: string, options: any = {}) {
  const sectorId = requestSectorId(req);
  if (!sectorId) {
    const token = (req.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '');
    const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '';
    const trustedService = Boolean(serviceKey && token === serviceKey);
    const transport = createHeaderlessWorkspaceTransport(req, new URL(url).origin, trustedService, options.global?.fetch || globalThis.fetch);
    return createClient(url, key, { ...options, global: { ...options.global, fetch: transport } });
  }
  const transport = createWorkspaceTransport(req, new URL(url).origin, async (id: string) => {
    const caller = createClient(url, Deno.env.get('SUPABASE_ANON_KEY') || '', {
      auth: { persistSession: false, autoRefreshToken: false },
      global: { headers: { Authorization: req.headers.get('Authorization') || '' } },
    });
    const [{ data: context, error }, { data: release, error: releaseError }] = await Promise.all([
      caller.rpc('get_active_sector_context_v1', { p_sector_id: id }),
      caller.rpc('get_workspace_release_v1'),
    ]);
    if (error || releaseError || release?.version !== 1 || context?.id !== id) throw new Error('WORKSPACE_ACCESS_DENIED');
    return { ...context, scopedRelations: release.scoped_relations };
  }, options.global?.fetch || globalThis.fetch);
  return createClient(url, key, { ...options, global: { ...options.global, fetch: transport } });
}
