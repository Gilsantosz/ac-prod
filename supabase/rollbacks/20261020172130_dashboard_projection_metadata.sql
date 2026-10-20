-- Run after reverting the metadata-consuming RPC. Remove only derived metadata, preserving snapshots and business rows.
BEGIN;
SET LOCAL lock_timeout='3s';
SET LOCAL statement_timeout='20s';
DO $guard$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM pg_proc WHERE oid=to_regprocedure('private.dashboard_external_completion_metrics_v1(date,date)')
  AND md5(prosrc)='0d1c227479c3fc687445ae65c50eda97' AND prosecdef AND provolatile='s'
  AND pg_get_userbyid(proowner)='postgres' AND proconfig=ARRAY['search_path=pg_catalog','statement_timeout=20s']::text[]
  AND proacl::text='{postgres=X/postgres,authenticated=X/postgres}')
 THEN RAISE EXCEPTION 'EXTERNAL_METRICS_METADATA_RPC_CHANGED'; END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_proc WHERE oid=to_regprocedure('private.refresh_external_completion_decision_projection_v1()')
  AND md5(prosrc)='84401aafbae001ef03725fa1d244ab65' AND prosecdef AND provolatile='v' AND pg_get_userbyid(proowner)='postgres'
  AND proconfig=ARRAY['search_path=pg_catalog']::text[] AND proacl::text='{postgres=X/postgres}')
 THEN RAISE EXCEPTION 'EXTERNAL_METRICS_METADATA_TRIGGER_CHANGED'; END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_class cache WHERE cache.oid=to_regclass('private.external_completion_decision_projections')
  AND cache.relrowsecurity AND pg_get_userbyid(cache.relowner)='postgres'
  AND NOT EXISTS(SELECT 1 FROM aclexplode(coalesce(cache.relacl,acldefault('r',cache.relowner))) grant_row WHERE grant_row.grantee<>cache.relowner))
 THEN RAISE EXCEPTION 'EXTERNAL_METRICS_METADATA_PRIVACY_CHANGED'; END IF;
 IF EXISTS(SELECT 1 FROM (VALUES('import_id','uuid'),('piece_id','uuid'),('root_piece_id','uuid'),('route_prefix','text[]'),('match_context','jsonb'),('metadata_ready','boolean')) expected(name,type)
  WHERE NOT EXISTS(SELECT 1 FROM pg_attribute WHERE attrelid=to_regclass('private.external_completion_decision_projections')
   AND attname=expected.name AND atttypid=to_regtype(expected.type) AND attnum>0 AND NOT attisdropped))
 THEN RAISE EXCEPTION 'EXTERNAL_METRICS_METADATA_SHAPE_CHANGED'; END IF;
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
 THEN RAISE EXCEPTION 'EXTERNAL_METRICS_METADATA_RELATION_CHANGED'; END IF;
END $guard$;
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
   AND NEW.after_state IS NOT DISTINCT FROM OLD.after_state THEN
   RETURN NEW;
  END IF;
 END IF;
 IF NEW.processed AND NEW.action='complete' AND NEW.result='externally_completed' THEN
  INSERT INTO private.external_completion_decision_projections(decision_id,before_projection,after_projection)
   VALUES(NEW.id,private.external_completion_snapshot_projection_v1(NEW.apply_before_state,true),
    private.external_completion_snapshot_projection_v1(NEW.after_state,false))
   ON CONFLICT(decision_id) DO UPDATE SET before_projection=EXCLUDED.before_projection,
    after_projection=EXCLUDED.after_projection;
 ELSE
  DELETE FROM private.external_completion_decision_projections WHERE decision_id=NEW.id;
 END IF;
 RETURN NEW;
END
$refresh$;
ALTER TABLE private.external_completion_decision_projections
 DROP COLUMN metadata_ready,DROP COLUMN match_context,DROP COLUMN route_prefix,
 DROP COLUMN root_piece_id,DROP COLUMN piece_id,DROP COLUMN import_id;
COMMIT;
