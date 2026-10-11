import { createWorkspaceClient } from '../../supabase/functions/_shared/sectorWorkspace.ts';

const sector = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
const marker = `acprod-workspace/1/${sector}`;

async function fixture(authorized: boolean) {
  const originalFetch = globalThis.fetch;
  const originalKey = Deno.env.get('SUPABASE_ANON_KEY');
  const writes: string[] = [];
  Deno.env.set('SUPABASE_ANON_KEY', 'synthetic-anon');
  globalThis.fetch = async (input, init) => {
    const path = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url).pathname;
    let body: unknown;
    if (path.endsWith('/get_workspace_release_v1')) body = { version: 1, scoped_relations: ['profiles'] };
    else if (path.endsWith('/get_active_sector_context_v1')) body = { id: authorized ? sector : 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', active: true, cells: [] };
    else if (path.endsWith('/admin_edit_profile_contact_v1')) {
      writes.push(new Headers(init?.headers).get('x-client-info') || '');
      body = { id: 'synthetic-profile', report_phone: null };
    } else throw new Error(`Unexpected synthetic request: ${path}`);
    return new Response(JSON.stringify(body), { headers: { 'Content-Type': 'application/json' } });
  };
  try {
    const request = new Request('https://synthetic.supabase.co/functions/v1/admin-users', { headers: { 'x-client-info': marker, Authorization: 'Bearer synthetic-caller' } });
    const client = createWorkspaceClient(request, 'https://synthetic.supabase.co', 'synthetic-service', { auth: { persistSession: false, autoRefreshToken: false } });
    const result = await client.rpc('admin_edit_profile_contact_v1', { p_payload: { report_phone: null } });
    return { result, writes };
  } finally {
    globalThis.fetch = originalFetch;
    if (originalKey === undefined) Deno.env.delete('SUPABASE_ANON_KEY');
    else Deno.env.set('SUPABASE_ANON_KEY', originalKey);
  }
}

Deno.test('real SDK profile edit uses the canonical sector marker after PostgREST prefixes its client info', async () => {
  const { result, writes } = await fixture(true);
  if (result.error || writes.length !== 1 || writes[0] !== marker) throw new Error('Canonical sector marker was not delivered');
});

Deno.test('a rejected caller sector never reaches the profile write', async () => {
  const { result, writes } = await fixture(false);
  if (!result.error?.message.includes('WORKSPACE_ACCESS_DENIED') || writes.length) throw new Error('Unauthorized profile write reached the database');
});
