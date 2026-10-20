-- Revert the RPC candidate first. Remove only derived audit fields; preserve source facts and existing projections.
BEGIN;
SET LOCAL lock_timeout='3s';
SET LOCAL statement_timeout='20s';
DO $guard$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM pg_proc WHERE oid=to_regprocedure('private.dashboard_external_completion_metrics_v1(date,date)')
  AND md5(prosrc)='142b4f07c0b23767a31b42dd2cce853f' AND prosecdef AND provolatile='s'
  AND pg_get_userbyid(proowner)='postgres' AND proconfig=ARRAY['search_path=pg_catalog','statement_timeout=20s','plan_cache_mode=force_generic_plan']::text[]
  AND proacl::text='{postgres=X/postgres,authenticated=X/postgres}')
 THEN RAISE EXCEPTION 'EXTERNAL_METRICS_AUDIT_RPC_CHANGED'; END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_proc WHERE oid=to_regprocedure('private.refresh_external_completion_decision_projection_v1()')
  AND md5(prosrc)='0731f6581b6bb22e8beab4692416f5fa' AND prosecdef AND provolatile='v' AND pg_get_userbyid(proowner)='postgres'
  AND proconfig=ARRAY['search_path=pg_catalog']::text[] AND proacl::text='{postgres=X/postgres}')
 THEN RAISE EXCEPTION 'EXTERNAL_METRICS_AUDIT_TRIGGER_CHANGED'; END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_class cache WHERE cache.oid=to_regclass('private.external_completion_decision_projections')
  AND cache.relrowsecurity AND pg_get_userbyid(cache.relowner)='postgres'
  AND NOT EXISTS(SELECT 1 FROM aclexplode(coalesce(cache.relacl,acldefault('r',cache.relowner))) grant_row WHERE grant_row.grantee<>cache.relowner))
 THEN RAISE EXCEPTION 'EXTERNAL_METRICS_AUDIT_PRIVACY_CHANGED'; END IF;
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
END $guard$;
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
CREATE OR REPLACE FUNCTION private.refresh_external_completion_decision_projection_v1()
 RETURNS trigger
 LANGUAGE plpgsql SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $refresh$
BEGIN
 IF TG_RELID IS DISTINCT FROM 'private.external_packaging_decisions'::regclass
  OR TG_WHEN IS DISTINCT FROM 'AFTER' OR TG_LEVEL IS DISTINCT FROM 'ROW'
  OR TG_OP NOT IN ('INSERT','UPDATE') THEN
  RAISE EXCEPTION 'INVALID_EXTERNAL_COMPLETION_PROJECTION_SOURCE' USING errcode='42501';
 END IF;
 IF TG_OP='UPDATE' THEN
  IF NEW.processed IS NOT DISTINCT FROM OLD.processed AND NEW.action IS NOT DISTINCT FROM OLD.action
   AND NEW.result IS NOT DISTINCT FROM OLD.result
   AND NEW.apply_before_state IS NOT DISTINCT FROM OLD.apply_before_state
   AND NEW.after_state IS NOT DISTINCT FROM OLD.after_state
   AND NEW.import_id IS NOT DISTINCT FROM OLD.import_id AND NEW.piece_id IS NOT DISTINCT FROM OLD.piece_id
   AND NEW.root_piece_id IS NOT DISTINCT FROM OLD.root_piece_id AND NEW.route_prefix IS NOT DISTINCT FROM OLD.route_prefix
   AND NEW.match_context IS NOT DISTINCT FROM OLD.match_context THEN
   RETURN NEW;
  END IF;
 END IF;
 IF NEW.processed AND NEW.action='complete' AND NEW.result='externally_completed' THEN
  INSERT INTO private.external_completion_decision_projections(decision_id,before_projection,after_projection,
    import_id,piece_id,root_piece_id,route_prefix,match_context,metadata_ready)
   VALUES(NEW.id,private.external_completion_snapshot_projection_v1(NEW.apply_before_state,true),
    private.external_completion_snapshot_projection_v1(NEW.after_state,false),
    NEW.import_id,NEW.piece_id,NEW.root_piece_id,NEW.route_prefix,NEW.match_context,true)
   ON CONFLICT(decision_id) DO UPDATE SET before_projection=EXCLUDED.before_projection,
    after_projection=EXCLUDED.after_projection,import_id=EXCLUDED.import_id,piece_id=EXCLUDED.piece_id,
    root_piece_id=EXCLUDED.root_piece_id,route_prefix=EXCLUDED.route_prefix,
    match_context=EXCLUDED.match_context,metadata_ready=true;
 ELSE
  DELETE FROM private.external_completion_decision_projections WHERE decision_id=NEW.id;
 END IF;
 RETURN NEW;
END
$refresh$;
ALTER TABLE private.external_completion_decision_projections
 DROP COLUMN audit_after_steps,
 DROP COLUMN audit_before_steps,
 DROP COLUMN audit_after_batch_text,
 DROP COLUMN audit_before_batch_text,
 DROP COLUMN audit_after_lot_text,
 DROP COLUMN audit_before_lot_text,
 DROP COLUMN audit_valid,
 DROP COLUMN audit_ready;
DROP FUNCTION private.external_completion_audit_projection_v1(uuid,text[],jsonb,jsonb);
COMMIT;
