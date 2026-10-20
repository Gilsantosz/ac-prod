-- Run one owner-only batch after migration A. No RPC or business-fact mutation.
BEGIN;
SET LOCAL lock_timeout='1s';
SET LOCAL statement_timeout='5s';
DO $installed$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM pg_proc WHERE oid=to_regprocedure('private.external_completion_audit_projection_v1(uuid,text[],jsonb,jsonb)')
  AND md5(prosrc)='e35642feeae5f4cede589f58abe64427' AND NOT prosecdef AND provolatile='i' AND NOT proisstrict AND proparallel='s'
  AND prorows=1 AND proretset AND pg_get_userbyid(proowner)='postgres' AND proconfig=ARRAY['search_path=pg_catalog']::text[]
  AND proacl::text='{postgres=X/postgres}')
  OR NOT EXISTS(SELECT 1 FROM pg_proc WHERE oid=to_regprocedure('private.refresh_external_completion_decision_projection_v1()')
   AND md5(prosrc)='0731f6581b6bb22e8beab4692416f5fa' AND prosecdef AND provolatile='v' AND pg_get_userbyid(proowner)='postgres'
   AND proconfig=ARRAY['search_path=pg_catalog']::text[] AND proacl::text='{postgres=X/postgres}')
 THEN RAISE EXCEPTION 'EXTERNAL_METRICS_AUDIT_INSTALLATION_CHANGED'; END IF;
END $installed$;
DO $maintenance_guard$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM pg_trigger WHERE tgrelid=to_regclass('private.external_packaging_decisions')
  AND tgname='external_completion_decision_projection_refresh' AND tgenabled='O' AND tgtype=21
  AND cardinality(tgattr::smallint[])=0 AND tgqual IS NULL AND tgnargs=0
  AND tgfoid=to_regprocedure('private.refresh_external_completion_decision_projection_v1()'))
  OR NOT EXISTS(SELECT 1 FROM pg_constraint WHERE conrelid=to_regclass('private.external_completion_decision_projections')
   AND contype='p' AND conkey=ARRAY[(SELECT attnum FROM pg_attribute WHERE attrelid=conrelid AND attname='decision_id')]::smallint[])
  OR NOT EXISTS(SELECT 1 FROM pg_constraint WHERE conrelid=to_regclass('private.external_completion_decision_projections')
   AND contype='f' AND confrelid=to_regclass('private.external_packaging_decisions') AND confdeltype='c' AND confupdtype='a'
   AND convalidated AND NOT condeferrable
   AND conkey=ARRAY[(SELECT attnum FROM pg_attribute WHERE attrelid=conrelid AND attname='decision_id')]::smallint[]
   AND confkey=ARRAY[(SELECT attnum FROM pg_attribute WHERE attrelid=confrelid AND attname='id')]::smallint[])
 THEN RAISE EXCEPTION 'EXTERNAL_METRICS_AUDIT_RELATION_CHANGED'; END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_proc WHERE oid=to_regprocedure('private.external_completion_snapshot_projection_v1(jsonb,boolean)')
  AND md5(prosrc)='eaade13ed0c5e3be1730d91025f62fb0' AND NOT prosecdef AND provolatile='i'
  AND pg_get_userbyid(proowner)='postgres' AND proconfig=ARRAY['search_path=pg_catalog']::text[]
  AND proacl::text='{postgres=X/postgres}')
 THEN RAISE EXCEPTION 'EXTERNAL_METRICS_AUDIT_SNAPSHOT_HELPER_CHANGED'; END IF;
 IF EXISTS(SELECT 1 FROM (VALUES('import_id','uuid'),('piece_id','uuid'),('root_piece_id','uuid'),('route_prefix','text[]'),('match_context','jsonb'),('metadata_ready','boolean')) expected(name,type)
  WHERE NOT EXISTS(SELECT 1 FROM pg_attribute WHERE attrelid=to_regclass('private.external_completion_decision_projections')
   AND attname=expected.name AND atttypid=to_regtype(expected.type) AND attnum>0 AND NOT attisdropped))
  OR EXISTS(SELECT 1 FROM pg_policy WHERE polrelid=to_regclass('private.external_completion_decision_projections'))
  OR EXISTS(SELECT 1 FROM pg_attribute column_row CROSS JOIN LATERAL aclexplode(column_row.attacl) grant_row
   WHERE column_row.attrelid=to_regclass('private.external_completion_decision_projections')
    AND grant_row.grantee<>(SELECT relowner FROM pg_class WHERE oid=column_row.attrelid))
 THEN RAISE EXCEPTION 'EXTERNAL_METRICS_AUDIT_CACHE_CHANGED'; END IF;
 IF EXISTS(SELECT 1 FROM (VALUES('audit_ready','boolean'),('audit_valid','boolean'),('audit_before_lot_text','text'),('audit_after_lot_text','text'),('audit_before_batch_text','text'),('audit_after_batch_text','text'),('audit_before_steps','text[]'),('audit_after_steps','text[]')) expected(name,type)
  WHERE NOT EXISTS(SELECT 1 FROM pg_attribute WHERE attrelid=to_regclass('private.external_completion_decision_projections')
   AND attname=expected.name AND atttypid=to_regtype(expected.type) AND attnum>0 AND NOT attisdropped))
 THEN RAISE EXCEPTION 'EXTERNAL_METRICS_AUDIT_SHAPE_CHANGED'; END IF;
END $maintenance_guard$;
WITH started AS MATERIALIZED (
 SELECT clock_timestamp() at
), chosen AS MATERIALIZED (
 SELECT decision.id,decision.apply_before_state,decision.after_state,
  decision.import_id,decision.piece_id,decision.root_piece_id,decision.route_prefix,decision.match_context
 FROM private.external_packaging_decisions decision
 WHERE decision.processed AND decision.action='complete' AND decision.result='externally_completed'
  AND NOT EXISTS(SELECT 1 FROM private.external_completion_decision_projections projection
    WHERE projection.decision_id=decision.id AND projection.audit_ready)
 ORDER BY decision.id LIMIT 1000
 FOR SHARE OF decision SKIP LOCKED
), inserted AS (
 INSERT INTO private.external_completion_decision_projections
  (decision_id,before_projection,after_projection,import_id,piece_id,root_piece_id,route_prefix,match_context,metadata_ready,
   audit_ready,audit_valid,audit_before_lot_text,audit_after_lot_text,audit_before_batch_text,audit_after_batch_text,audit_before_steps,audit_after_steps)
 SELECT chosen.id,private.external_completion_snapshot_projection_v1(chosen.apply_before_state,true),
  private.external_completion_snapshot_projection_v1(chosen.after_state,false),
  chosen.import_id,chosen.piece_id,chosen.root_piece_id,chosen.route_prefix,chosen.match_context,true,
  true,audited.audit_valid,audited.before_lot_text,audited.after_lot_text,audited.before_batch_text,audited.after_batch_text,audited.before_steps,audited.after_steps
 FROM chosen CROSS JOIN started
 CROSS JOIN LATERAL private.external_completion_audit_projection_v1(chosen.piece_id,chosen.route_prefix,chosen.apply_before_state,chosen.after_state) audited
 ON CONFLICT(decision_id) DO UPDATE SET before_projection=EXCLUDED.before_projection,after_projection=EXCLUDED.after_projection,
  import_id=EXCLUDED.import_id,piece_id=EXCLUDED.piece_id,root_piece_id=EXCLUDED.root_piece_id,
  route_prefix=EXCLUDED.route_prefix,match_context=EXCLUDED.match_context,metadata_ready=true,
  audit_ready=true,audit_valid=EXCLUDED.audit_valid,
  audit_before_lot_text=EXCLUDED.audit_before_lot_text,audit_after_lot_text=EXCLUDED.audit_after_lot_text,
  audit_before_batch_text=EXCLUDED.audit_before_batch_text,audit_after_batch_text=EXCLUDED.audit_after_batch_text,
  audit_before_steps=EXCLUDED.audit_before_steps,audit_after_steps=EXCLUDED.audit_after_steps
 WHERE NOT private.external_completion_decision_projections.audit_ready
 RETURNING decision_id
)
SELECT (SELECT count(*) FROM chosen) selected_rows,count(*) inserted_rows,
 extract(epoch FROM clock_timestamp()-(SELECT at FROM started)) elapsed_seconds
FROM inserted;
COMMIT;
