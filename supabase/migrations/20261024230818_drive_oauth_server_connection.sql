BEGIN;
SET LOCAL lock_timeout='3s';
SET LOCAL statement_timeout='30s';
CREATE TABLE private.drive_oauth_sessions_v1 (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), state_hash text UNIQUE NOT NULL,
 verifier text NOT NULL, folder_id text NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
 expires_at timestamptz NOT NULL DEFAULT now()+interval '10 minutes', claimed_at timestamptz, completed_at timestamptz
);
ALTER TABLE private.drive_oauth_sessions_v1 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.drive_oauth_sessions_v1 FROM PUBLIC,anon,authenticated,service_role;
CREATE FUNCTION public.create_drive_oauth_session_v1(p_state text,p_verifier text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $fn$
DECLARE folder text;
BEGIN
 IF auth.role() IS DISTINCT FROM 'service_role' THEN RAISE EXCEPTION 'SERVICE_REQUIRED' USING errcode='42501'; END IF;
 IF p_state !~ '^[A-Za-z0-9_-]{43}$' OR p_verifier !~ '^[A-Za-z0-9_-]{43}$' THEN RAISE EXCEPTION 'INVALID_OAUTH_SESSION'; END IF;
 SELECT drive_folder_id INTO folder FROM public.pcp_integration_settings WHERE integration_type='google_drive' AND enabled IS TRUE;
 IF folder IS NULL OR folder !~ '^[A-Za-z0-9_-]{10,}$' THEN RAISE EXCEPTION 'DRIVE_FOLDER_REQUIRED'; END IF;
 DELETE FROM private.drive_oauth_sessions_v1 WHERE expires_at<now()-interval '1 day';
 INSERT INTO private.drive_oauth_sessions_v1(state_hash,verifier,folder_id) VALUES(encode(sha256(convert_to(p_state,'UTF8')),'hex'),p_verifier,folder);
 RETURN true;
END $fn$;
CREATE FUNCTION public.claim_drive_oauth_session_v1(p_state text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $fn$
DECLARE session private.drive_oauth_sessions_v1;
BEGIN
 IF auth.role() IS DISTINCT FROM 'service_role' THEN RAISE EXCEPTION 'SERVICE_REQUIRED' USING errcode='42501'; END IF;
 IF p_state !~ '^[A-Za-z0-9_-]{43}$' THEN RAISE EXCEPTION 'OAUTH_SESSION_INVALID_OR_EXPIRED'; END IF;
 UPDATE private.drive_oauth_sessions_v1 SET claimed_at=now()
 WHERE state_hash=encode(sha256(convert_to(p_state,'UTF8')),'hex') AND expires_at>now() AND claimed_at IS NULL
 RETURNING * INTO session;
 IF NOT FOUND THEN RAISE EXCEPTION 'OAUTH_SESSION_INVALID_OR_EXPIRED'; END IF;
 RETURN jsonb_build_object('id',session.id,'verifier',session.verifier,'folder_id',session.folder_id);
END $fn$;
CREATE FUNCTION public.complete_drive_oauth_session_v1(p_session uuid,p_refresh_token text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $fn$
DECLARE secret_id uuid;session private.drive_oauth_sessions_v1;
BEGIN
 IF auth.role() IS DISTINCT FROM 'service_role' THEN RAISE EXCEPTION 'SERVICE_REQUIRED' USING errcode='42501'; END IF;
 SELECT * INTO session FROM private.drive_oauth_sessions_v1 WHERE id=p_session FOR UPDATE;
 IF NOT FOUND OR session.claimed_at IS NULL OR session.claimed_at<now()-interval '2 minutes' OR session.expires_at<now() OR session.completed_at IS NOT NULL THEN RAISE EXCEPTION 'OAUTH_SESSION_INVALID_OR_EXPIRED'; END IF;
 IF length(p_refresh_token)<20 OR length(p_refresh_token)>4096 THEN RAISE EXCEPTION 'INVALID_REFRESH_TOKEN'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.pcp_integration_settings WHERE integration_type='google_drive' AND enabled IS TRUE AND drive_folder_id=session.folder_id) THEN RAISE EXCEPTION 'DRIVE_FOLDER_CHANGED'; END IF;
 SELECT id INTO secret_id FROM vault.secrets WHERE name='leoflow_drive_oauth_refresh_token_v1';
 IF secret_id IS NULL THEN
  PERFORM vault.create_secret(p_refresh_token,'leoflow_drive_oauth_refresh_token_v1','LeoFlow Drive OAuth refresh token; server only');
 ELSE
  PERFORM vault.update_secret(secret_id,p_refresh_token);
 END IF;
 UPDATE private.drive_oauth_sessions_v1 SET completed_at=now(),verifier='' WHERE id=p_session;
 UPDATE public.pcp_integration_settings SET settings_json=coalesce(settings_json,'{}')||jsonb_build_object('oauthPublishingStatus','production','oauthTokenStore','vault','oauthConnectedAt',now(),'oauthScope','drive.file','sourceDeletionEnabled',false),updated_at=now()
 WHERE integration_type='google_drive';
 RETURN true;
END $fn$;
CREATE FUNCTION public.get_drive_oauth_refresh_token_v1() RETURNS text
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $fn$
BEGIN
 IF auth.role() IS DISTINCT FROM 'service_role' THEN RAISE EXCEPTION 'SERVICE_REQUIRED' USING errcode='42501'; END IF;
 RETURN (SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name='leoflow_drive_oauth_refresh_token_v1');
END $fn$;
REVOKE ALL ON FUNCTION public.create_drive_oauth_session_v1(text,text),public.claim_drive_oauth_session_v1(text),public.complete_drive_oauth_session_v1(uuid,text),public.get_drive_oauth_refresh_token_v1() FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.create_drive_oauth_session_v1(text,text),public.claim_drive_oauth_session_v1(text),public.complete_drive_oauth_session_v1(uuid,text),public.get_drive_oauth_refresh_token_v1() TO service_role;
NOTIFY pgrst,'reload schema';
COMMIT;
