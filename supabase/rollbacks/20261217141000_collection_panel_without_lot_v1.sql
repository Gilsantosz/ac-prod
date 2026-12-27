-- Volta aos textos anteriores do painel da coleta, guardados no diário da migração. Uma célula cujo lote foi excluído
-- volta a somar a fábrica inteira e a levar de 3,3 a 4,9 s.
BEGIN;
SET LOCAL lock_timeout='3s';
SET LOCAL statement_timeout='30s';
DO $panel_rollback$
DECLARE r record; saved jsonb; target regprocedure; meta jsonb;
BEGIN
 IF current_user<>'postgres' THEN RAISE EXCEPTION 'COLLECTION_PANEL_ROLLBACK_AUTHORITY_DRIFT'; END IF;
 SELECT before_snapshot INTO STRICT saved FROM private.file_job_contract_journal_v1 WHERE name='collection_panel_without_lot_v1' FOR UPDATE;
 FOR r IN SELECT * FROM (VALUES
  ('public.get_collection_dashboard_snapshot_v3(text,uuid,uuid,uuid,uuid,timestamptz)','70fa62a00b7a5cf9d00ea840b737a606','872b872e905f050b06a484a87b9936df'),
  ('private.get_sector_collection_snapshot_v1(text,uuid,uuid,uuid,timestamptz)','317ab1dcdd20f01dad5c357bb71e506f','970482ca1d2c7108c4d181dec1bb2a60')) x(signature,before_md5,after_md5) LOOP
  target:=r.signature::regprocedure;
  SELECT to_jsonb(p)-'prosrc' INTO STRICT meta FROM pg_proc p WHERE p.oid=target;
  IF md5(pg_get_functiondef(target)) IS DISTINCT FROM r.after_md5 OR md5(saved->>r.signature) IS DISTINCT FROM r.before_md5 THEN RAISE EXCEPTION 'COLLECTION_PANEL_ROLLBACK_DRIFT %',r.signature; END IF;
  EXECUTE saved->>r.signature;
  IF md5(pg_get_functiondef(target)) IS DISTINCT FROM r.before_md5 OR (SELECT to_jsonb(p)-'prosrc' FROM pg_proc p WHERE p.oid=target) IS DISTINCT FROM meta THEN RAISE EXCEPTION 'COLLECTION_PANEL_ROLLBACK_POSTFLIGHT_DRIFT %',r.signature; END IF;
 END LOOP;
 IF NOT coalesce(private.file_job_context_trusted_v1(),false) THEN RAISE EXCEPTION 'COLLECTION_PANEL_ROLLBACK_CONTEXT_DRIFT'; END IF;
 DELETE FROM private.file_job_contract_journal_v1 WHERE name='collection_panel_without_lot_v1';
END $panel_rollback$;
COMMIT;
