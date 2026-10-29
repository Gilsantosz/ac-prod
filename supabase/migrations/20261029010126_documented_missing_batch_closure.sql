-- PostgreSQL 17 SET EXPRESSION preserves the generated column identity and its
-- dependent workspace view. No physical piece or administrative closure changes.
DO $guard$
DECLARE expression text;
BEGIN
 SELECT pg_get_expr(d.adbin,d.adrelid) INTO expression
 FROM pg_attrdef d JOIN pg_attribute a ON a.attrelid=d.adrelid AND a.attnum=d.adnum
 WHERE a.attrelid='public.promob_import_batches'::regclass AND a.attname='production_archived';
 IF md5(expression) IS DISTINCT FROM 'aa3e1113e348350fc006750f821758a6' THEN
  RAISE EXCEPTION 'DOCUMENTED_MISSING_ARCHIVE_EXPRESSION_DRIFT';
 END IF;
 IF current_setting('server_version_num')::integer<170000 THEN RAISE EXCEPTION 'POSTGRES_17_REQUIRED'; END IF;
END $guard$;

ALTER TABLE public.promob_import_batches ADD COLUMN documented_missing_parts bigint NOT NULL DEFAULT 0
 CHECK(documented_missing_parts>=0);

CREATE INDEX external_packaging_documented_missing_v1_idx
 ON private.external_packaging_decisions(import_id,source_row) INCLUDE(source_quantity,id)
 WHERE action='external' AND processed AND result='external_missing'
 AND piece_id IS NULL AND root_piece_id IS NULL;

CREATE FUNCTION private.active_documented_missing_parts_v1(p_batch_id uuid)
RETURNS bigint LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $function$
 SELECT coalesce(sum(source.quantity),0)::bigint FROM (
  -- A source row may have several logical-unit decisions. Count its declared
  -- product quantity once, never multiply source_quantity by source_unit rows.
  SELECT i.id,coalesce(d.source_row::text,'decision:'||d.id::text) source_row,
   max(greatest(coalesce(d.source_quantity,1),1)) quantity
  FROM private.external_packaging_imports i JOIN private.external_packaging_decisions d ON d.import_id=i.id
  WHERE i.batch_id=p_batch_id AND i.is_active AND i.state='completed' AND i.source_kind='official_csv'
   AND EXISTS(SELECT 1 FROM private.ws_ownership own WHERE own.relation_name='promob_import_batches'
    AND own.resource_id=p_batch_id::text AND own.sector_id=i.sector_id)
   AND d.action='external' AND d.processed AND d.result='external_missing'
   AND d.piece_id IS NULL AND d.root_piece_id IS NULL
  GROUP BY i.id,coalesce(d.source_row::text,'decision:'||d.id::text)
 ) source
$function$;
REVOKE ALL ON FUNCTION private.active_documented_missing_parts_v1(uuid) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION private.guard_documented_missing_parts_v1()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $function$
BEGIN
 NEW.documented_missing_parts:=private.active_documented_missing_parts_v1(NEW.id);
 RETURN NEW;
END $function$;
REVOKE ALL ON FUNCTION private.guard_documented_missing_parts_v1() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER zz_documented_missing_parts_v1
 BEFORE INSERT OR UPDATE OF documented_missing_parts ON public.promob_import_batches
 FOR EACH ROW EXECUTE FUNCTION private.guard_documented_missing_parts_v1();

CREATE FUNCTION private.sync_documented_missing_parts_v1()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $function$
DECLARE affected uuid[]; target uuid; quantity bigint;
BEGIN
 affected:=CASE WHEN TG_OP='INSERT' THEN ARRAY[NEW.batch_id]
  WHEN TG_OP='DELETE' THEN ARRAY[OLD.batch_id] ELSE ARRAY[OLD.batch_id,NEW.batch_id] END;
 FOR target IN SELECT DISTINCT value FROM unnest(affected) value WHERE value IS NOT NULL ORDER BY value LOOP
  quantity:=private.active_documented_missing_parts_v1(target);
  UPDATE public.promob_import_batches SET documented_missing_parts=quantity
  WHERE id=target AND documented_missing_parts IS DISTINCT FROM quantity;
 END LOOP;
 RETURN NULL;
END $function$;
REVOKE ALL ON FUNCTION private.sync_documented_missing_parts_v1() FROM PUBLIC,anon,authenticated,service_role;
-- State/is_active transitions happen after all decisions and the final physical
-- checkpoint are saved. Summary/checkpoint updates do not run this trigger.
CREATE TRIGGER documented_missing_parts_v1
 AFTER INSERT OR DELETE OR UPDATE OF state,is_active,batch_id,source_kind,sector_id ON private.external_packaging_imports
 FOR EACH ROW EXECUTE FUNCTION private.sync_documented_missing_parts_v1();

-- Backfill only counts proved by the current active, completed official source.
-- Preserve physical PCP totals and every original file, decision and evidence.
UPDATE public.promob_import_batches batch
SET documented_missing_parts=private.active_documented_missing_parts_v1(batch.id)
WHERE documented_missing_parts IS DISTINCT FROM private.active_documented_missing_parts_v1(batch.id);

WITH repairs AS (
INSERT INTO public.system_audit_logs(user_id,action,entity,entity_id,entity_label,metadata,success)
SELECT NULL,'production_batch.documented_missing_restored','promob_import_batches',batch.id::text,batch.general_lot_code,
 jsonb_build_object('origin','system_correction','correction','documented_missing_batch_closure_v1','sector_id',batch_scope.sector_id,
  'cause','Natural completion omitted pending products documented in the active official CSV.',
  'before',jsonb_build_object('production_archived',true,'production_closed_at',NULL),
  'after',jsonb_build_object('production_archived',false,'documented_missing_parts',batch.documented_missing_parts),
  'physical_totals_unchanged',true,'administrative_closure_unchanged',true,
  'source_import_id',(SELECT i.id FROM private.external_packaging_imports i WHERE i.batch_id=batch.id
    AND i.is_active AND i.state='completed' AND i.source_kind='official_csv')),
 true
FROM public.promob_import_batches batch
JOIN private.ws_ownership batch_scope ON batch_scope.relation_name='promob_import_batches' AND batch_scope.resource_id=batch.id::text
WHERE batch.production_archived AND batch.production_closed_at IS NULL AND batch.documented_missing_parts>0
RETURNING id,metadata
)
-- Migration has no request workspace. Link only these newly created system
-- audit rows to their canonical batch sector so normal scoped log reads see them.
INSERT INTO private.ws_ownership(relation_name,resource_id,sector_id,source)
SELECT 'system_audit_logs',id::text,(metadata->>'sector_id')::uuid,'linked' FROM repairs
ON CONFLICT(relation_name,resource_id) DO NOTHING;

ALTER TABLE public.promob_import_batches ALTER COLUMN production_archived SET EXPRESSION AS (
 (production_closed_at IS NOT NULL) OR ((NOT production_closure_pending)
  AND documented_missing_parts=0 AND COALESCE(total_parts,0)>0
  AND COALESCE(completed_parts,0)>=COALESCE(total_parts,0))
);

-- Append the derived count without replacing or dropping old view columns,
-- changing its owner/ACL/options, or losing its automatic updatability.
DO $view$
DECLARE columns text;
BEGIN
 IF md5(pg_get_viewdef('sector_workspace.promob_import_batches'::regclass,true))
  IS DISTINCT FROM '56e4fec14708685e8041bd48df0cc529' THEN RAISE EXCEPTION 'DOCUMENTED_MISSING_WORKSPACE_VIEW_DRIFT'; END IF;
 SELECT string_agg('r.'||quote_ident(attname),',' ORDER BY attnum) INTO columns FROM pg_attribute
 WHERE attrelid='sector_workspace.promob_import_batches'::regclass AND attnum>0 AND NOT attisdropped;
 EXECUTE 'CREATE OR REPLACE VIEW sector_workspace.promob_import_batches AS SELECT '||columns||',r.documented_missing_parts
 FROM public.promob_import_batches r WHERE private.ws_matches_in_sector((SELECT private.ws_requested_sector()),''promob_import_batches'',to_jsonb(r.*))';
END $view$;
ANALYZE public.promob_import_batches;
