-- The Data API loads pg-safeupdate: every UPDATE must identify its target.
-- Configuration has one row, constrained to id=true. Preserve service/admin guards and Vault storage.

CREATE OR REPLACE FUNCTION private.telegram_secret(p_token text DEFAULT NULL,p_actor uuid DEFAULT NULL,p_sector uuid DEFAULT NULL,p_confirm_capacity boolean DEFAULT false)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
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
END $$;

CREATE OR REPLACE FUNCTION public.telegram_webhook_config_v1(p_secret text DEFAULT NULL,p_username text DEFAULT NULL,p_actor uuid DEFAULT NULL,p_sector uuid DEFAULT NULL) RETURNS jsonb
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE secret_id uuid; BEGIN
 PERFORM private.telegram_service_guard();
 IF p_secret IS NOT NULL THEN
  PERFORM private.telegram_actor_guard(p_actor,p_sector,true);
  IF p_secret !~ '^[a-f0-9]{64}$' OR p_username !~ '^[A-Za-z0-9_]{5,32}$' THEN RAISE EXCEPTION 'TELEGRAM_LINK_INVALID'; END IF;
  SELECT id INTO secret_id FROM vault.secrets WHERE name='leoflow_telegram_webhook_secret';
  IF secret_id IS NULL THEN PERFORM vault.create_secret(p_secret,'leoflow_telegram_webhook_secret','Telegram webhook authentication'); ELSE PERFORM vault.update_secret(secret_id,p_secret); END IF;
  UPDATE private.telegram_report_config SET bot_username=p_username,webhook_ready_at=NULL,webhook_token_version=NULL WHERE id=true;
 END IF;
 RETURN jsonb_build_object('secret',(SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name='leoflow_telegram_webhook_secret'),'botUsername',(SELECT bot_username FROM private.telegram_report_config),'webhookReady',(SELECT webhook_ready_at IS NOT NULL AND webhook_token_version=token_version FROM private.telegram_report_config));
END $$;

CREATE OR REPLACE FUNCTION public.confirm_telegram_webhook_v1(p_actor uuid,p_sector uuid) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN PERFORM private.telegram_actor_guard(p_actor,p_sector,true); UPDATE private.telegram_report_config SET webhook_ready_at=now(),webhook_token_version=token_version WHERE id=true; END $$;

REVOKE ALL ON FUNCTION private.telegram_secret(text,uuid,uuid,boolean),public.telegram_webhook_config_v1(text,text,uuid,uuid),public.confirm_telegram_webhook_v1(uuid,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION private.telegram_secret(text,uuid,uuid,boolean),public.telegram_webhook_config_v1(text,text,uuid,uuid),public.confirm_telegram_webhook_v1(uuid,uuid) TO service_role;
