-- Reverte supabase/migrations/20261224010000_manual_report_covers_history_v1.sql: devolve à
-- célula anterior os apontamentos e as linhas "Capas fechadas" que a migração moveu, lendo o
-- estado guardado no registro de auditoria. Só toca o que ainda está na célula para onde foi
-- movido. O registro da ida fica; a volta ganha um registro próprio.
BEGIN;
SET LOCAL lock_timeout='5s';
DO $restore$
DECLARE moved record; restored_entries integer; restored_reports integer;
BEGIN
 FOR moved IN
  SELECT a.id,a.metadata FROM public.system_audit_logs a
  WHERE a.action='manual_report.covers_history_moved' AND a.success
   AND NOT EXISTS(SELECT 1 FROM public.system_audit_logs b WHERE b.action='manual_report.covers_history_restored' AND b.entity_id=a.id::text)
  ORDER BY a.created_at DESC
 LOOP
  UPDATE public.production_entries e SET cell=x.value->>'cell'
  FROM jsonb_array_elements(moved.metadata->'entries') x
  WHERE e.id=(x.value->>'id')::uuid AND e.cell=moved.metadata->>'cell';
  GET DIAGNOSTICS restored_entries=ROW_COUNT;
  UPDATE private.manual_daily_reports r SET body=jsonb_set(r.body,'{rows}',(
   SELECT jsonb_agg(CASE WHEN row_item.value->>'key'='emb_capas' AND row_item.value->>'cell_id'=moved.metadata->>'cell_id'
     THEN (row_item.value-'cellAliases')||jsonb_build_object('cell_id',saved.value->'cell_id')
       ||CASE WHEN saved.value->'cellAliases' IS NULL OR saved.value->'cellAliases'='null'::jsonb THEN '{}'::jsonb ELSE jsonb_build_object('cellAliases',saved.value->'cellAliases') END
     ELSE row_item.value END ORDER BY row_item.ordinality)
   FROM jsonb_array_elements(r.body->'rows') WITH ORDINALITY row_item))
  FROM jsonb_array_elements(moved.metadata->'reports') saved
  WHERE r.id=(saved.value->>'id')::uuid;
  GET DIAGNOSTICS restored_reports=ROW_COUNT;
  INSERT INTO public.system_audit_logs(action,entity,entity_id,metadata,success)
  VALUES('manual_report.covers_history_restored','system_audit_logs',moved.id::text,
   jsonb_build_object('sector_id',moved.metadata->'sector_id','entries',restored_entries,'reports',restored_reports),true);
 END LOOP;
END $restore$;
COMMIT;
