-- Indicadores do turno (pedidos a cada peça lida): a permissão da célula era conferida de novo em cada
-- leitura do turno. No ensaio de 15/12/2026, 98 leituras custavam 3,3 s; conferida uma vez por célula, 0,09 s.
-- A regra de acesso e o resultado não mudam.
BEGIN;
SET LOCAL lock_timeout='3s';
SET LOCAL statement_timeout='20s';
DO $kpi_scope$
DECLARE target record; definition text; rewritten text; metadata jsonb;
  old_filter constant text:='(NOT private.sector_access_is_enforced() OR auth.role()=''service_role'' OR private.sector_can_read_cell(event.cell_name))';
  new_filter constant text:='(v_all_cells OR event.cell_name = ANY(v_cells))';
  old_declare constant text:=E'  v_blocked bigint := 0;\n';
  new_declare constant text:=E'  v_blocked bigint := 0;\n  v_all_cells boolean;\n  v_cells text[];\n';
  old_start constant text:=E'  IF v_inside THEN\n    SELECT\n';
  new_start constant text:=E'  IF v_inside THEN\n    v_all_cells := NOT private.sector_access_is_enforced() OR coalesce(auth.role()=''service_role'',false);\n    IF NOT v_all_cells THEN\n      SELECT array_agg(scope.cell_name) INTO v_cells\n      FROM (SELECT DISTINCT event.cell_name FROM sector_workspace.production_collection_events event\n        WHERE event.operator_id = %s AND event.occurred_at >= v_start AND event.occurred_at < v_end OFFSET 0) scope\n      WHERE private.sector_can_read_cell(scope.cell_name);\n    END IF;\n\n    SELECT\n';
BEGIN
 IF current_user<>'postgres' THEN RAISE EXCEPTION 'OPERATOR_SHIFT_KPIS_SCOPE_AUTHORITY'; END IF;
 FOR target IN SELECT * FROM (VALUES
  ('public.get_operator_shift_kpis_v2(text,timestamptz)'::regprocedure,'v_session.operator_id','c0a553540406b58ad908a8189d1bf9b0','47e50997ad8ec99b39ee07cd1d63615f'),
  ('public.get_operator_shift_kpis_v2(uuid,timestamptz)'::regprocedure,'p_operator_id','ef7e8e8fa5bd5f2b903c13eb074f0a3b','6e1bd0ab6058c8cd0aa0d9db0f15ca71')
 ) AS t(signature,operator_ref,md5_before,md5_after) LOOP
  SELECT pg_get_functiondef(p.oid),to_jsonb(p)-'prosrc' INTO STRICT definition,metadata FROM pg_proc p WHERE p.oid=target.signature;
  CONTINUE WHEN md5(definition)=target.md5_after;
  IF md5(definition) IS DISTINCT FROM target.md5_before THEN RAISE EXCEPTION 'OPERATOR_SHIFT_KPIS_SCOPE_DRIFT %',target.signature; END IF;
  rewritten:=replace(replace(replace(definition,old_filter,new_filter),old_declare,new_declare),old_start,format(new_start,target.operator_ref));
  EXECUTE rewritten;
  IF md5(pg_get_functiondef(target.signature)) IS DISTINCT FROM target.md5_after
  OR (SELECT to_jsonb(p)-'prosrc' FROM pg_proc p WHERE p.oid=target.signature) IS DISTINCT FROM metadata THEN RAISE EXCEPTION 'OPERATOR_SHIFT_KPIS_SCOPE_POSTFLIGHT %',target.signature; END IF;
 END LOOP;
END $kpi_scope$;
COMMIT;
