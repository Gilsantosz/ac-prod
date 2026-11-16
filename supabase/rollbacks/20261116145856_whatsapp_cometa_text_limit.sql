BEGIN;
-- Restore the previous COMETA renderer before lowering the transport bound.
DO $patch$
DECLARE definition text; current_limit text:='length(draft->>''text'') NOT BETWEEN 1 AND (CASE WHEN r.config->>''reportType''=''lot_progress'' THEN 30000 ELSE 12000 END)';
BEGIN
 IF EXISTS(SELECT 1 FROM private.whatsapp_report_runs WHERE length(draft->>'text')>12000) THEN RAISE EXCEPTION 'COMETA_LONG_SNAPSHOT_PRESENT'; END IF;
 SELECT pg_get_functiondef('public.whatsapp_report_run_v1(text,uuid,uuid,jsonb)'::regprocedure) INTO definition;
 IF position(current_limit IN definition)=0 THEN RAISE EXCEPTION 'COMETA_TEXT_LIMIT_PATCH_TARGET'; END IF;
 EXECUTE replace(definition,current_limit,'length(draft->>''text'') NOT BETWEEN 1 AND 12000');
END $patch$;
NOTIFY pgrst,'reload schema';
COMMIT;
