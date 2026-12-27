-- Painel da coleta numa célula cujo último lote foi excluído: ao excluir o lote, o contexto da célula fica com o
-- código antigo e sem identificador. Sem identificador, o painel somava TODAS as peças da fábrica: na produção, em
-- 17/12/2026, o Corte mostrava 96.038 peças para o lote 13200, que não existe mais, e levava de 3,3 a 4,9 s.
-- Agora a célula aparece sem lote ativo, com os indicadores em branco (—) até a primeira leitura de um lote que existe.
-- Com lote ativo, ou com lote pedido pela tela, nada muda.
BEGIN;
SET LOCAL lock_timeout='3s';
SET LOCAL statement_timeout='30s';
DO $panel$
DECLARE r record; target regprocedure; source text; changed text; meta jsonb; saved jsonb:='{}'; pairs text[];
BEGIN
 IF current_user<>'postgres' OR NOT coalesce(private.file_job_context_trusted_v1(),false) THEN RAISE EXCEPTION 'COLLECTION_PANEL_AUTHORITY_DRIFT'; END IF;
 FOR r IN SELECT * FROM (VALUES
  ('public.get_collection_dashboard_snapshot_v3(text,uuid,uuid,uuid,uuid,timestamptz)','70fa62a00b7a5cf9d00ea840b737a606','872b872e905f050b06a484a87b9936df',ARRAY[
   [$f$  v_metrics_source text := 'production_cell_lot_states';
$f$,$t$  v_metrics_source text := 'production_cell_lot_states';
  v_context_version bigint := 0;
$t$],
   [$f$  IF p_lot_id IS NOT NULL THEN
    v_target_lot_id := p_lot_id;
$f$,$t$  v_context_version := coalesce(v_context.state_version, 0);
  -- O lote deste contexto foi excluído: a célula está sem lote ativo.
  IF v_context.active_pcp_import_batch_id IS NULL AND v_context.active_lot_id IS NULL THEN
    v_context := NULL;
  END IF;

  IF p_lot_id IS NOT NULL THEN
    v_target_lot_id := p_lot_id;
$t$],
   [$f$  IF v_target_lot_id IS NULL AND v_target_batch_id IS NOT NULL THEN
$f$,$t$  IF v_target_lot_id IS NULL AND v_target_batch_id IS NULL THEN
    -- Sem lote não há o que contar; somar a fábrica inteira seria um número errado e lento.
    v_metrics_source := 'no_active_lot';
    v_cache_rows := 1;
    v_expected := NULL; v_approved := NULL; v_rejected := NULL;
    v_pending := NULL; v_rework := NULL; v_replacement := NULL;
  ELSIF v_target_lot_id IS NULL AND v_target_batch_id IS NOT NULL THEN
$t$],
   [$f$    coalesce(v_context.state_version, 0)
  );
$f$,$t$    v_context_version
  );
$t$]]),
  ('private.get_sector_collection_snapshot_v1(text,uuid,uuid,uuid,timestamptz)','317ab1dcdd20f01dad5c357bb71e506f','970482ca1d2c7108c4d181dec1bb2a60',ARRAY[
   [$f$ v_approved bigint; v_rejected bigint; v_blocked bigint; v_kpis jsonb; v_context_json jsonb;
$f$,$t$ v_approved bigint; v_rejected bigint; v_blocked bigint; v_kpis jsonb; v_context_json jsonb; v_context_version bigint;
$t$],
   [$f$ IF v_lot_id IS NULL AND v_batch_id IS NULL THEN
$f$,$t$ v_context_version:=coalesce(v_context.state_version,0);
 -- O lote deste contexto foi excluído: a célula está sem lote ativo.
 IF v_context.active_pcp_import_batch_id IS NULL AND v_context.active_lot_id IS NULL THEN v_context:=NULL; END IF;
 IF v_lot_id IS NULL AND v_batch_id IS NULL THEN
$t$],
   [$f$'state_version',coalesce(v_context.state_version,0),'step_code'$f$,$t$'state_version',v_context_version,'step_code'$t$]])) x(signature,before_md5,after_md5,fragments) LOOP
  target:=r.signature::regprocedure;
  SELECT pg_get_functiondef(p.oid),to_jsonb(p)-'prosrc' INTO STRICT source,meta FROM pg_proc p WHERE p.oid=target;
  IF md5(source)=r.after_md5 THEN CONTINUE; END IF;
  IF md5(source) IS DISTINCT FROM r.before_md5 THEN RAISE EXCEPTION 'COLLECTION_PANEL_SOURCE_DRIFT % %',r.signature,md5(source); END IF;
  changed:=source;
  FOREACH pairs SLICE 1 IN ARRAY r.fragments LOOP
   IF length(changed)-length(replace(changed,pairs[1],''))<>length(pairs[1]) THEN RAISE EXCEPTION 'COLLECTION_PANEL_FRAGMENT_DRIFT % %',r.signature,left(pairs[1],60); END IF;
   changed:=replace(changed,pairs[1],pairs[2]);
  END LOOP;
  EXECUTE changed;
  IF md5(pg_get_functiondef(target)) IS DISTINCT FROM r.after_md5 OR (SELECT to_jsonb(p)-'prosrc' FROM pg_proc p WHERE p.oid=target) IS DISTINCT FROM meta THEN
   RAISE EXCEPTION 'COLLECTION_PANEL_POSTFLIGHT_DRIFT % %',r.signature,md5(pg_get_functiondef(target)); END IF;
  saved:=saved||jsonb_build_object(r.signature,source);
 END LOOP;
 IF NOT coalesce(private.file_job_context_trusted_v1(),false) THEN RAISE EXCEPTION 'COLLECTION_PANEL_CONTEXT_DRIFT'; END IF;
 IF saved<>'{}'::jsonb THEN
  INSERT INTO private.file_job_contract_journal_v1(name,before_snapshot,after_snapshot) VALUES('collection_panel_without_lot_v1',saved,'{}'::jsonb)
  ON CONFLICT (name) DO UPDATE SET before_snapshot=excluded.before_snapshot,after_snapshot=excluded.after_snapshot;
 END IF;
END $panel$;
COMMIT;
