-- Reverte supabase/migrations/20261225210000_read_speed_v1.sql: a política dos eventos da coleta,
-- os dois trechos de função e o ajuste do planejador voltam ao texto anterior; sai o índice
-- criado. Nenhum dado é apagado ou alterado.
SET LOCAL lock_timeout='3s';
SET LOCAL statement_timeout='60s';

ALTER FUNCTION public.get_lot_route_stage_progress(uuid) RESET work_mem;
ALTER FUNCTION public.get_lot_route_stage_progress(uuid) RESET hash_mem_multiplier;
ALTER FUNCTION private.consultation_authorized_features_v2(text,uuid,uuid,integer,jsonb) RESET work_mem;
ALTER FUNCTION private.consultation_authorized_features_v2(text,uuid,uuid,integer,jsonb) RESET hash_mem_multiplier;

ALTER POLICY collection_events_scoped_read ON public.production_collection_events
  USING (public.profile_can_access_cell(cell_name));

DO $rollback$
DECLARE item record; definition text;
BEGIN
 FOR item IN SELECT * FROM (VALUES
  ('private.consultation_matches_v2(jsonb,text[],text,boolean,jsonb)','2c0a43dbbcaa5df307b71f1dddc408c4','-- sem-busca-v1',
$new$ -- sem-busca-v1: sem texto nem medida para procurar, nada do que vem abaixo pode recusar a peça.
 IF coalesce(filters->>'descriptionSearch','')='' AND coalesce(filters->>'search','')=''
  AND (NOT filters ? 'measure' OR filters->'measure' IN ('null'::jsonb,'{"completed":[],"prefix":null}'::jsonb)) THEN RETURN true; END IF;
$new$,''),
  ('public.reconcile_mes_alert_config_batch_v1(jsonb,text[],boolean,text)','41043536a727b5107b916b58f363fe94','-- escopo-aberto-v1',
$new$ -- escopo-aberto-v1: a reconciliação só muda alerta aberto ou com a condição ativa. O histórico já
 -- encerrado fica fora da lista, menos o que este envio reabre. A trava é a mesma que a
 -- reconciliação toma em seguida: nenhum outro diagnóstico muda os alertas entre a lista e o uso.
 PERFORM pg_advisory_xact_lock(hashtext('public.reconcile_mes_alerts/'||private.ws_requested_sector()::text));
 SELECT signatures||coalesce(array_agg(l.signature),ARRAY[]::text[]) INTO signatures
 FROM (
  SELECT o.signature,o.metadata,o.cell FROM public.alert_logs o
  WHERE o.source='mes_diagnostic' AND (o.resolved IS NOT TRUE OR o.condition_active IS TRUE)
  UNION ALL
  SELECT d.signature,d.metadata,d.cell FROM public.alert_logs d
  WHERE d.source='mes_diagnostic' AND d.resolved IS TRUE AND d.condition_active IS NOT TRUE
   AND d.signature=ANY(ARRAY(SELECT btrim(sent.value->>'signature') FROM jsonb_array_elements(p_alerts) sent))
 ) l WHERE (
$new$,
$old$ SELECT signatures||coalesce(array_agg(l.signature),ARRAY[]::text[]) INTO signatures
 FROM public.alert_logs l WHERE l.source='mes_diagnostic' AND (
$old$)
 ) changes(identity,before_md5,marker,new_part,old_part) LOOP
  definition:=pg_get_functiondef(item.identity::regprocedure);
  IF strpos(definition,item.marker)=0 THEN CONTINUE; END IF; -- já revertida
  definition:=replace(definition,item.new_part,item.old_part);
  IF md5(definition)<>item.before_md5 THEN RAISE EXCEPTION 'READ_SPEED_ROLLBACK_DRIFT: %',item.identity; END IF;
  EXECUTE definition;
 END LOOP;
END $rollback$;

DROP INDEX IF EXISTS public.alert_logs_reconcile_scope_v1_idx;
