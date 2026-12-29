-- Reverte supabase/migrations/20261228230100_closed_covers_in_volumes_v1.sql: as capas fechadas do
-- relatório manual voltam a ser gravadas em capas.
--   * o que a migração mudou volta com o nome de medida que tinha, lido do registro de auditoria;
--   * o que foi salvo depois dela, já em volumes, vai junto para capas: o catálogo volta a mandar
--     capas e um relatório não pode ficar com unidade diferente da dos seus apontamentos.
-- Meta cadastrada em volumes depois da migração não é tocada: foi escolha de quem cadastrou.
BEGIN;
SET LOCAL lock_timeout='5s';
DO $restore$
DECLARE moved record; restored_entries integer; restored_reports integer; restored_goals integer;
BEGIN
 SELECT a.id,a.metadata INTO moved FROM public.system_audit_logs a
 WHERE a.action='manual_report.closed_covers_to_volumes' AND a.success
  AND NOT EXISTS(SELECT 1 FROM public.system_audit_logs b WHERE b.action='manual_report.closed_covers_restored' AND b.entity_id=a.id::text)
 ORDER BY a.created_at DESC LIMIT 1;
 IF NOT FOUND THEN RETURN; END IF;
 PERFORM 1 FROM private.manual_daily_reports ORDER BY id FOR UPDATE;
 UPDATE private.manual_daily_report_catalog SET definition=definition||'{"unit":"covers"}'::jsonb
 WHERE row_key='emb_capas' AND definition->>'unit'='volumes';
 UPDATE public.production_entries e SET metric_unit='covers',
  metric_name=(SELECT x->>'metric_name' FROM jsonb_array_elements(moved.metadata->'entries') x WHERE (x->>'id')::uuid=e.id)
 WHERE e.metric_unit='volumes' AND EXISTS(SELECT 1 FROM private.manual_daily_report_entries link WHERE link.entry_id=e.id AND link.row_key='emb_capas');
 GET DIAGNOSTICS restored_entries=ROW_COUNT;
 UPDATE private.manual_daily_reports r SET body=jsonb_set(r.body,'{rows}',(
  SELECT jsonb_agg(CASE WHEN x.value->>'key'='emb_capas' AND x.value->>'unit'='volumes'
    THEN x.value||'{"unit":"covers"}'::jsonb ELSE x.value END ORDER BY x.ordinality)
  FROM jsonb_array_elements(r.body->'rows') WITH ORDINALITY x))
 WHERE EXISTS(SELECT 1 FROM jsonb_array_elements(r.body->'rows') x WHERE x.value->>'key'='emb_capas' AND x.value->>'unit'='volumes');
 GET DIAGNOSTICS restored_reports=ROW_COUNT;
 UPDATE public.production_daily_goals g SET metric_unit='covers',metric_unit_label='capas',metric_name=saved.value->>'metric_name'
 FROM jsonb_array_elements(moved.metadata->'goals') saved
 WHERE g.id=(saved.value->>'id')::uuid AND g.metric_unit='volumes';
 GET DIAGNOSTICS restored_goals=ROW_COUNT;
 INSERT INTO public.system_audit_logs(action,entity,entity_id,metadata,success)
 VALUES('manual_report.closed_covers_restored','system_audit_logs',moved.id::text,
  jsonb_build_object('entries',restored_entries,'reports',restored_reports,'goals',restored_goals),true);
END $restore$;
COMMIT;
