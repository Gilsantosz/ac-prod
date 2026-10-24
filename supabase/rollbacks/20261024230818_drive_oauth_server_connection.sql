-- First deploy the previous Edge functions. Keep the verified Vault token for recovery.
BEGIN;
DROP FUNCTION public.create_drive_oauth_session_v1(text,text);
DROP FUNCTION public.claim_drive_oauth_session_v1(text);
DROP FUNCTION public.complete_drive_oauth_session_v1(uuid,text);
DROP FUNCTION public.get_drive_oauth_refresh_token_v1();
DROP TABLE private.drive_oauth_sessions_v1;
COMMIT;
