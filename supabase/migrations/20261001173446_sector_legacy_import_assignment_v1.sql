BEGIN;
SET LOCAL lock_timeout='3s';
CREATE OR REPLACE FUNCTION private.ws_unassigned_imports() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $f$
BEGIN
 IF auth.uid() IS NULL OR NOT private.sector_is_admin() THEN RAISE EXCEPTION 'SECTOR_ADMIN_REQUIRED' USING errcode='42501'; END IF;
 RETURN (SELECT coalesce(jsonb_agg(jsonb_build_object('id',b.id,'file_name',b.file_name,
   'code',coalesce(to_jsonb(b)->>'general_lot_code',b.id::text),'created_at',to_jsonb(b)->>'created_at',
   'total_parts',to_jsonb(b)->'total_parts','revision',md5(to_jsonb(b)::text)) ORDER BY b.id),'[]')
 FROM public.promob_import_batches b WHERE NOT EXISTS(SELECT 1 FROM private.ws_ownership o
 WHERE o.relation_name='promob_import_batches' AND o.resource_id=b.id::text));
END; $f$;
CREATE OR REPLACE FUNCTION private.ws_assign_legacy_import(p_batch_id uuid,p_sector_id uuid,p_revision text,p_confirmation text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog SET lock_timeout='3s' SET statement_timeout='30s' AS $f$
DECLARE body jsonb; e record; r record; changed integer; total integer; pass integer; selected uuid; assigned_count integer; conflicting boolean;
BEGIN
 IF auth.uid() IS NULL OR NOT private.sector_is_admin() THEN RAISE EXCEPTION 'SECTOR_ADMIN_REQUIRED' USING errcode='42501'; END IF;
 selected:=private.ws_requested_sector();
 IF selected IS NULL OR selected IS DISTINCT FROM p_sector_id THEN RAISE EXCEPTION 'WORKSPACE_ACCESS_DENIED' USING errcode='42501'; END IF;
 -- Metadata-only lock: classifications cannot race one another. Productive facts are not rewritten.
 LOCK TABLE private.ws_ownership IN SHARE ROW EXCLUSIVE MODE;
 SELECT to_jsonb(b) INTO body FROM public.promob_import_batches b WHERE id=p_batch_id FOR UPDATE;
 IF body IS NULL OR md5(body::text) IS DISTINCT FROM p_revision THEN RAISE EXCEPTION 'SECTOR_EDIT_CONFLICT' USING errcode='40001'; END IF;
 IF p_confirmation IS DISTINCT FROM coalesce(body->>'general_lot_code',p_batch_id::text) THEN RAISE EXCEPTION 'WORKSPACE_CONFIRMATION_REQUIRED' USING errcode='22023'; END IF;
 IF EXISTS(SELECT 1 FROM private.ws_ownership WHERE relation_name='promob_import_batches' AND resource_id=p_batch_id::text) THEN RAISE EXCEPTION 'WORKSPACE_IMPORT_ALREADY_ASSIGNED' USING errcode='40001'; END IF;
 CREATE TEMP TABLE ws_assignment_ids(relation_name text,resource_id text,PRIMARY KEY(relation_name,resource_id)) ON COMMIT DROP;
 INSERT INTO pg_temp.ws_assignment_ids VALUES('promob_import_batches',p_batch_id::text);
 INSERT INTO pg_temp.ws_assignment_ids SELECT 'production_lots',l.id::text FROM public.production_lots l WHERE l.pcp_import_batch_id=p_batch_id ON CONFLICT DO NOTHING;
 INSERT INTO pg_temp.ws_assignment_ids SELECT 'production_orders',coalesce(l.production_order_id,l.order_id)::text FROM public.production_lots l WHERE l.pcp_import_batch_id=p_batch_id AND coalesce(l.production_order_id,l.order_id) IS NOT NULL ON CONFLICT DO NOTHING;
 -- Reverse ownership only for the cover directly containing this import's lots.
 INSERT INTO pg_temp.ws_assignment_ids SELECT DISTINCT 'customer_covers',to_jsonb(l)->>'customer_cover_id' FROM public.production_lots l WHERE l.pcp_import_batch_id=p_batch_id AND nullif(to_jsonb(l)->>'customer_cover_id','') IS NOT NULL ON CONFLICT DO NOTHING;
 FOR pass IN 1..24 LOOP
  total:=0;
  FOR e IN SELECT edges.* FROM private.ws_edges edges JOIN private.ws_relations rel USING(relation_name)
    WHERE rel.kind IN('r','p') AND rel.relation_name NOT IN('cells','operators','profiles','production_machines')
    AND EXISTS(SELECT 1 FROM information_schema.columns col WHERE col.table_schema='public' AND col.table_name=rel.relation_name AND col.column_name='id') LOOP
    EXECUTE format('INSERT INTO pg_temp.ws_assignment_ids SELECT %L,c.id::text FROM public.%I c JOIN pg_temp.ws_assignment_ids p ON p.relation_name=%L AND p.resource_id=c.%I::text ON CONFLICT DO NOTHING',e.relation_name,e.relation_name,e.parent_relation,e.column_name);
    GET DIAGNOSTICS changed=ROW_COUNT; total:=total+changed;
  END LOOP;
  EXIT WHEN total=0;
 END LOOP;
 IF total<>0 THEN RAISE EXCEPTION 'WORKSPACE_LINEAGE_NOT_CONVERGED'; END IF;
 IF EXISTS(SELECT 1 FROM pg_temp.ws_assignment_ids WHERE relation_name='promob_import_batches' AND resource_id<>p_batch_id::text)
 OR EXISTS(SELECT 1 FROM public.production_lots l JOIN pg_temp.ws_assignment_ids i ON i.relation_name='production_lots' AND i.resource_id=l.id::text WHERE l.pcp_import_batch_id IS DISTINCT FROM p_batch_id)
 OR EXISTS(SELECT 1 FROM pg_temp.ws_assignment_ids i JOIN private.ws_ownership o USING(relation_name,resource_id) WHERE o.sector_id<>selected) THEN
   RAISE EXCEPTION 'WORKSPACE_CONFLICTING_LINEAGE' USING errcode='42501'; END IF;
 FOR r IN SELECT DISTINCT relation_name FROM pg_temp.ws_assignment_ids LOOP
   EXECUTE format('SELECT EXISTS(SELECT 1 FROM public.%I c JOIN pg_temp.ws_assignment_ids i ON i.relation_name=%L AND i.resource_id=c.id::text CROSS JOIN LATERAL unnest(private.ws_candidate_sectors(%L,to_jsonb(c))) s WHERE s<>$1)',r.relation_name,r.relation_name,r.relation_name) INTO conflicting USING selected;
   IF conflicting THEN RAISE EXCEPTION 'WORKSPACE_CONFLICTING_LINEAGE' USING errcode='42501'; END IF;
 END LOOP;
 INSERT INTO private.ws_ownership(relation_name,resource_id,sector_id,source)
 SELECT relation_name,resource_id,selected,'request' FROM pg_temp.ws_assignment_ids ON CONFLICT DO NOTHING;
 GET DIAGNOSTICS assigned_count=ROW_COUNT;
 INSERT INTO public.system_audit_logs(user_id,action,entity,entity_id,metadata,success)
 VALUES(auth.uid(),'legacy_import_sector_assigned','promob_import_batches',p_batch_id::text,
 jsonb_build_object('sector_id',selected,'assigned_records',assigned_count,'confirmation',p_confirmation),true);
 RETURN jsonb_build_object('success',true,'batch_id',p_batch_id,'sector_id',selected,'assigned_records',assigned_count);
END; $f$;
CREATE OR REPLACE FUNCTION public.list_unassigned_sector_imports_v1() RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path=pg_catalog AS $f$ SELECT private.ws_unassigned_imports(); $f$;
CREATE OR REPLACE FUNCTION public.assign_legacy_import_sector_v1(p_batch_id uuid,p_sector_id uuid,p_revision text,p_confirmation text) RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path=pg_catalog AS $f$ SELECT private.ws_assign_legacy_import(p_batch_id,p_sector_id,p_revision,p_confirmation); $f$;
REVOKE ALL ON FUNCTION private.ws_unassigned_imports(),private.ws_assign_legacy_import(uuid,uuid,text,text),public.list_unassigned_sector_imports_v1(),public.assign_legacy_import_sector_v1(uuid,uuid,text,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION private.ws_unassigned_imports(),private.ws_assign_legacy_import(uuid,uuid,text,text),public.list_unassigned_sector_imports_v1(),public.assign_legacy_import_sector_v1(uuid,uuid,text,text) TO authenticated;
NOTIFY pgrst,'reload schema';
COMMIT;
