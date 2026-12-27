BEGIN;
DO $patch$
DECLARE definition text; old_limit text:='length(draft->>''text'') NOT BETWEEN 1 AND 12000';
BEGIN
 SELECT pg_get_functiondef('public.whatsapp_report_run_v1(text,uuid,uuid,jsonb)'::regprocedure) INTO definition;
 IF position(old_limit IN definition)=0 THEN RAISE EXCEPTION 'COMETA_TEXT_LIMIT_PATCH_TARGET'; END IF;
 EXECUTE replace(definition,old_limit,'length(draft->>''text'') NOT BETWEEN 1 AND (CASE WHEN r.config->>''reportType''=''lot_progress'' THEN 30000 ELSE 12000 END)');
END $patch$;
NOTIFY pgrst,'reload schema';
COMMIT;
