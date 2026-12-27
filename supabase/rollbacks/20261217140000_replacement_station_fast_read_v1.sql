-- Volta aos textos anteriores do Posto de Reposição, guardados no diário da migração. A baixa volta a levar mais de 3,5 s.
BEGIN;
SET LOCAL lock_timeout='3s';
SET LOCAL statement_timeout='30s';
DO $station_rollback$
DECLARE r record; saved jsonb; target regprocedure; meta jsonb;
BEGIN
 IF current_user<>'postgres' THEN RAISE EXCEPTION 'STATION_READ_ROLLBACK_AUTHORITY_DRIFT'; END IF;
 SELECT before_snapshot INTO STRICT saved FROM private.file_job_contract_journal_v1 WHERE name='replacement_station_fast_read_v1' FOR UPDATE;
 FOR r IN SELECT * FROM (VALUES
  ('public.collect_replacement_stage_v2(text,text,uuid,text,timestamptz,jsonb)','1e06e30a5177ce14cc9e4419c44835a2','d2ee572b57d8e8414cb3de3e163f1355'),
  ('public.recalculate_replacement_lot_v2(uuid)','a253fff0e07cf2f7629595d3b8e45ab4','b5d9827bde183ded5e4f50a8113f7664'),
  ('public.sync_pcp_batch_progress_from_piece()','91fa357f7ae66fa509b2da4e4525cb4f','21dae84d793de420cce3aab5fb9c207d'),
  ('private.drain_collection_batch_refresh_pending_v1(integer)','039c9a4888f1d06d4a4a275cf4308660','ef7ecd081cd44da123f13d2e7769cec5'),
  ('public.reconcile_replacement_piece_trail(uuid)','5807053c83daaff2bd67b91f9bb566d1','93b68b0f34295394b03d4cc712c9fc75'),
  ('private.job_cadence_has_work_v1(text)','1161262ecede54c6984fd7447b514c04','06042d4f3d6cf79c9b83c9bd4d731172')) x(signature,before_md5,after_md5) LOOP
  target:=r.signature::regprocedure;
  SELECT to_jsonb(p)-'prosrc' INTO STRICT meta FROM pg_proc p WHERE p.oid=target;
  IF md5(pg_get_functiondef(target)) IS DISTINCT FROM r.after_md5 OR md5(saved->>r.signature) IS DISTINCT FROM r.before_md5 THEN RAISE EXCEPTION 'STATION_READ_ROLLBACK_DRIFT %',r.signature; END IF;
  EXECUTE saved->>r.signature;
  IF md5(pg_get_functiondef(target)) IS DISTINCT FROM r.before_md5 OR (SELECT to_jsonb(p)-'prosrc' FROM pg_proc p WHERE p.oid=target) IS DISTINCT FROM meta THEN RAISE EXCEPTION 'STATION_READ_ROLLBACK_POSTFLIGHT_DRIFT %',r.signature; END IF;
 END LOOP;
 -- Uma leitura em andamento termina antes; nenhum pedido de recálculo se perde.
 LOCK TABLE private.collection_batch_refresh_requests_v1 IN ACCESS EXCLUSIVE MODE;
 INSERT INTO private.collection_batch_refresh_pending_v1(batch_id) SELECT DISTINCT batch_id FROM private.collection_batch_refresh_requests_v1 ON CONFLICT (batch_id) DO NOTHING;
 DROP TABLE private.collection_batch_refresh_requests_v1;
 DROP INDEX public.replacement_orders_station_barcode_v1;
 DROP INDEX public.replacement_orders_station_code_v1;
 IF NOT coalesce(private.file_job_context_trusted_v1(),false) THEN RAISE EXCEPTION 'STATION_READ_ROLLBACK_CONTEXT_DRIFT'; END IF;
 DELETE FROM private.file_job_contract_journal_v1 WHERE name='replacement_station_fast_read_v1';
END $station_rollback$;
COMMIT;
