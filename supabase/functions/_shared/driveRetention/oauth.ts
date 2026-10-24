export const DRIVE_SCOPE = 'https://www.googleapis.com/auth/drive.file';
export const DRIVE_CALLBACK = 'https://uozuzdfvnufsjsonswag.supabase.co/functions/v1/drive-oauth-callback';
const base64url = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)).replaceAll('+','-').replaceAll('/','_').replace(/=+$/,'');

export async function beginDriveOAuth(admin: any) {
  const clientId = Deno.env.get('GOOGLE_OAUTH_CLIENT_ID');
  if (!clientId || !Deno.env.get('GOOGLE_OAUTH_CLIENT_SECRET')) throw Error('OAUTH_CONFIGURATION_REQUIRED');
  const state = base64url(crypto.getRandomValues(new Uint8Array(32)));
  const verifier = base64url(crypto.getRandomValues(new Uint8Array(32)));
  const challenge = base64url(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))));
  const { data, error } = await admin.rpc('create_drive_oauth_session_v1', { p_state: state, p_verifier: verifier });
  if (error || data !== true) throw Error('OAUTH_SESSION_CREATE_FAILED');
  const url = new URL('https://accounts.google.com/o/oauth2/v2/auth');
  url.search = new URLSearchParams({ client_id: clientId, redirect_uri: DRIVE_CALLBACK,
    response_type: 'code', scope: DRIVE_SCOPE, access_type: 'offline', prompt: 'consent',
    login_hint: 'gilsantos229@gmail.com', state, code_challenge: challenge, code_challenge_method: 'S256',
    include_granted_scopes: 'false',
  }).toString();
  return url.toString();
}

export async function getDriveRefreshToken(admin: any): Promise<string> {
  const { data, error } = await admin.rpc('get_drive_oauth_refresh_token_v1');
  if (error) throw Error('OAUTH_CREDENTIAL_STORE_UNAVAILABLE');
  const token = data || Deno.env.get('GOOGLE_DRIVE_REFRESH_TOKEN');
  if (typeof token !== 'string' || !token) throw Error('OAUTH_CONNECTION_REQUIRED');
  return token;
}

export async function getDriveAccessToken(admin: any): Promise<string> {
  const refresh = await getDriveRefreshToken(admin);
  const response = await fetch('https://oauth2.googleapis.com/token', { method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: Deno.env.get('GOOGLE_OAUTH_CLIENT_ID') || '',
      client_secret: Deno.env.get('GOOGLE_OAUTH_CLIENT_SECRET') || '', refresh_token: refresh, grant_type: 'refresh_token' }),
    signal: AbortSignal.timeout(15000),
  });
  const body = await response.json();
  if (!response.ok || !body.access_token) throw Error('OAUTH_CONNECTION_REQUIRED');
  return body.access_token;
}
