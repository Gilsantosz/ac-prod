CREATE OR REPLACE FUNCTION private.telegram_secret(p_token text DEFAULT NULL::text, p_actor uuid DEFAULT NULL::uuid, p_sector uuid DEFAULT NULL::uuid, p_confirm_capacity boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE secret_id uuid; version integer; token text; previous_headers text; BEGIN
 PERFORM private.telegram_service_guard();
 IF p_token IS NOT NULL OR p_confirm_capacity THEN
  PERFORM private.telegram_actor_guard(p_actor,p_sector,true);
  IF p_token IS NOT NULL THEN
   IF p_token !~ '^[0-9]+:[A-Za-z0-9_-]{25,}$' OR length(p_token)>250 THEN RAISE EXCEPTION 'TELEGRAM_TOKEN_INVALID'; END IF;
   SELECT id INTO secret_id FROM vault.secrets WHERE name='leoflow_telegram_bot_token';
   IF secret_id IS NULL THEN PERFORM vault.create_secret(p_token,'leoflow_telegram_bot_token','LeoFlow production report bot');
   ELSE PERFORM vault.update_secret(secret_id,p_token); END IF;
   UPDATE private.telegram_report_config SET token_version=token_version+1,updated_at=now() WHERE id=true;
   previous_headers:=current_setting('request.headers',true);
   PERFORM set_config('request.headers','{}',true);
   UPDATE public.report_schedules SET enabled=false,paused_reason='TELEGRAM_TOKEN_CHANGED' WHERE channel='telegram';
   PERFORM set_config('request.headers',coalesce(previous_headers,'{}'),true);
  END IF;
  IF p_confirm_capacity THEN UPDATE private.telegram_report_config SET capacity_confirmed_at=now(),capacity_confirmed_by=p_actor WHERE id=true; END IF;
  INSERT INTO public.system_audit_logs(user_id,action,entity,metadata,success)
  VALUES(p_actor,CASE WHEN p_token IS NOT NULL THEN 'telegram.token_configured' ELSE 'telegram.capacity_confirmed' END,'report_schedules',jsonb_build_object('sector_id',p_sector),true);
  RETURN jsonb_build_object('configured',true);
 END IF;
 SELECT decrypted_secret INTO token FROM vault.decrypted_secrets WHERE name='leoflow_telegram_bot_token';
 SELECT token_version INTO version FROM private.telegram_report_config;
 RETURN jsonb_build_object('token',token,'tokenVersion',version,'capacityConfirmed',(SELECT capacity_confirmed_at IS NOT NULL FROM private.telegram_report_config));
END $function$;
