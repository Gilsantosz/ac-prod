import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.106.2';
import { DRIVE_SCOPE, DRIVE_CALLBACK } from '../_shared/driveRetention/oauth.ts';
const page = (success: boolean) => new Response(null, { status: 303, headers: {
  Location: 'https://leoflow.net/integracoes/drive/' + (success ? 'conectado' : 'falha'),
  'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer', 'X-Content-Type-Options': 'nosniff',
} });
Deno.serve(async request => {
  if (request.method !== 'GET') return new Response('METHOD_NOT_ALLOWED', { status: 405 });
  try {
    const url = new URL(request.url), code = url.searchParams.get('code'), state = url.searchParams.get('state');
    if (url.searchParams.has('error') || !code || !state || code.length > 4096 || !/^[A-Za-z0-9_-]{43}$/.test(state)) return page(false);
    const admin = createClient(Deno.env.get('SUPABASE_URL') || '', Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '', { auth: { persistSession: false, autoRefreshToken: false } });
    const { data: session, error } = await admin.rpc('claim_drive_oauth_session_v1', { p_state: state });
    if (error || !session?.verifier || !session?.folder_id) return page(false);
    const exchange = await fetch('https://oauth2.googleapis.com/token', { method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ code, client_id: Deno.env.get('GOOGLE_OAUTH_CLIENT_ID') || '',
        client_secret: Deno.env.get('GOOGLE_OAUTH_CLIENT_SECRET') || '', redirect_uri: DRIVE_CALLBACK,
        code_verifier: session.verifier, grant_type: 'authorization_code' }), signal: AbortSignal.timeout(15000),
    });
    const token = await exchange.json();
    const scopes = String(token.scope || '').split(/\s+/).filter(Boolean);
    if (!exchange.ok || !token.refresh_token || !token.access_token || scopes.length !== 1 || scopes[0] !== DRIVE_SCOPE) return page(false);
    const identity = await fetch('https://www.googleapis.com/drive/v3/about?fields=user(emailAddress)', {
      headers: { Authorization: 'Bearer ' + token.access_token }, signal: AbortSignal.timeout(15000),
    });
    const account = await identity.json();
    if (!identity.ok || account.user?.emailAddress?.toLowerCase() !== 'gilsantos229@gmail.com') return page(false);
    // The existing private app folder pins authorization to the approved account.
    const check = await fetch('https://www.googleapis.com/drive/v3/files/' + encodeURIComponent(session.folder_id) + '?fields=id,mimeType,trashed,capabilities(canAddChildren)', {
      headers: { Authorization: 'Bearer ' + token.access_token }, signal: AbortSignal.timeout(15000),
    });
    const folder = await check.json();
    if (!check.ok || folder.id !== session.folder_id || folder.trashed || folder.mimeType !== 'application/vnd.google-apps.folder' || folder.capabilities?.canAddChildren !== true) return page(false);
    const saved = await admin.rpc('complete_drive_oauth_session_v1', { p_session: session.id, p_refresh_token: token.refresh_token });
    if (saved.error || saved.data !== true) return page(false);
    return page(true);
  } catch { return page(false); }
});
