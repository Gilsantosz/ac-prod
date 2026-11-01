-- LOCAL PROTOTYPE ONLY: no deployment migration, baseline guard, or live proof gate yet.
-- Canonical data is computed by INVOKER. Definer functions below read catalogs
-- or maintain only private derived cache/revision metadata; they never return DTOs.
CREATE TABLE private.consultation_cache_settings_v3(singleton boolean PRIMARY KEY CHECK(singleton),enabled boolean NOT NULL DEFAULT false,capture_enabled boolean NOT NULL DEFAULT false,target_ids uuid[] NOT NULL DEFAULT '{}' CHECK(cardinality(target_ids)<=2),target_sectors jsonb NOT NULL DEFAULT '{}',approved_classes jsonb NOT NULL DEFAULT '[]' CHECK(jsonb_typeof(approved_classes)='array' AND jsonb_array_length(approved_classes)<=2),max_entries integer NOT NULL DEFAULT 32 CHECK(max_entries BETWEEN 1 AND 32),max_bytes bigint NOT NULL DEFAULT 8388608 CHECK(max_bytes BETWEEN 2097152 AND 8388608));
INSERT INTO private.consultation_cache_settings_v3(singleton) VALUES(true);
ALTER TABLE private.consultation_cache_settings_v3 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.consultation_cache_settings_v3 FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT(singleton,enabled,capture_enabled,max_entries,max_bytes) ON private.consultation_cache_settings_v3 TO authenticated;
CREATE POLICY cache_settings_read_v3 ON private.consultation_cache_settings_v3 FOR SELECT TO authenticated USING(true);
CREATE TABLE private.consultation_cache_contract_v3(singleton boolean PRIMARY KEY CHECK(singleton),expected jsonb);
INSERT INTO private.consultation_cache_contract_v3 VALUES(true,NULL);
ALTER TABLE private.consultation_cache_contract_v3 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.consultation_cache_contract_v3 FROM PUBLIC,anon,authenticated,service_role;
CREATE TABLE private.consultation_cache_entries_v3(
 operation text NOT NULL CHECK(operation IN('initial','summary','pieces','missing')),
 kind text NOT NULL CHECK(kind IN('general_lot','lot','order')),target_id uuid NOT NULL,
 request jsonb NOT NULL CHECK(jsonb_typeof(request)='object' AND pg_column_size(request)<=1536),
 scope_hash text NOT NULL,scope jsonb NOT NULL CHECK(octet_length(scope::text)<=16384),slot_id smallint NOT NULL CHECK(slot_id BETWEEN 0 AND 31),resource_prefix text,
 payload jsonb NOT NULL CHECK(octet_length(payload::text)<=262144),created_at timestamptz NOT NULL,
 PRIMARY KEY(kind,target_id,operation,request,scope_hash),UNIQUE(kind,target_id,slot_id)
);
ALTER TABLE private.consultation_cache_entries_v3 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.consultation_cache_entries_v3 FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT ON private.consultation_cache_entries_v3 TO authenticated;
GRANT INSERT(operation,kind,target_id,request) ON private.consultation_cache_entries_v3 TO authenticated;
CREATE INDEX consultation_cache_revision_v3 ON private.consultation_cache_entries_v3(kind,target_id) INCLUDE(resource_prefix) WHERE resource_prefix IS NOT NULL;
CREATE INDEX IF NOT EXISTS consultation_revision_transaction_v3 ON private.consultation_resource_revisions_v2(transaction_id,kind,target_id);

CREATE FUNCTION private.consultation_cache_catalog_v3() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $f$
BEGIN
 RETURN (SELECT jsonb_build_object(
 'functions',(SELECT jsonb_agg(jsonb_build_object('xmin',p.xmin::text,'signature',p.oid::regprocedure::text,'source',md5(p.prosrc),'arguments',pg_get_function_arguments(p.oid),'result',pg_get_function_result(p.oid),'owner',pg_get_userbyid(p.proowner),'acl',p.proacl::text,'config',p.proconfig,'definer',p.prosecdef,'volatility',p.provolatile,'strict',p.proisstrict,'parallel',p.proparallel,'leakproof',p.proleakproof,'language',l.lanname) ORDER BY p.oid::regprocedure::text)
 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace JOIN pg_language l ON l.oid=p.prolang
 WHERE n.nspname='private' AND(p.proname LIKE 'consultation_%' OR p.proname LIKE 'sector_%' OR p.proname LIKE 'ws_%' OR p.proname IN('file_job_actor_v1','file_job_sector_v1','external_packaging_authorize','current_profile_authorized_cells'))
 OR n.nspname='public' AND(p.proname LIKE '%order_consultation%' OR p.proname IN('get_my_role','has_permission','canonical_production_stage_name','normalize_route_step_code','profile_can_access_cell','current_profile_has_global_cell_access','current_profile_readable_lot_ids','current_profile_readable_order_ids','current_profile_readable_recorded_piece_ids'))
 OR n.nspname='auth' AND p.proname IN('uid','role')
 OR p.oid IN(SELECT t.tgfoid FROM pg_trigger t JOIN pg_class tr ON tr.oid=t.tgrelid JOIN pg_namespace tn ON tn.oid=tr.relnamespace WHERE NOT t.tgisinternal AND(tn.nspname='public' AND tr.relname IN('production_pieces','production_lots','production_orders','production_lot_items','promob_import_batches','production_entries','production_routes','production_stage_readings','production_collection_events','profiles','sector_profiles','sector_cells','cells','sectors') OR tn.nspname='private' AND(tr.relname LIKE 'consultation_%' OR tr.relname IN('external_packaging_imports','external_packaging_decisions','external_packaging_evidence','ws_ownership','ws_edges','ws_relations','sector_access_control'))))),
 'relations',(SELECT jsonb_agg(jsonb_build_object('name',c.oid::regclass::text,'owner',pg_get_userbyid(c.relowner),'acl',c.relacl::text,'options',c.reloptions,'rls',c.relrowsecurity,'forced',c.relforcerowsecurity,'definition',CASE WHEN c.relkind='v' THEN md5(pg_get_viewdef(c.oid)) END) ORDER BY c.oid::regclass::text)
 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='sector_workspace' AND c.relkind='v'
 OR n.nspname='public' AND c.relname IN('production_pieces','production_lots','production_orders','production_lot_items','promob_import_batches','production_entries','production_routes','production_stage_readings','production_collection_events','profiles','sector_profiles','sector_cells','cells','sectors')
 OR n.nspname='private' AND(c.relname LIKE 'consultation_%' OR c.relname IN('external_packaging_imports','external_packaging_decisions','external_packaging_evidence','ws_ownership','ws_edges','ws_relations','ws_authorized_ownership_v2','ws_authorized_unowned_v2','sector_access_control'))),
 'policies',(SELECT jsonb_agg(jsonb_build_object('xmin',p.xmin::text,'table',p.polrelid::regclass::text,'name',p.polname,'command',p.polcmd,'permissive',p.polpermissive,'roles',(SELECT jsonb_agg(CASE WHEN r=0 THEN 'public' ELSE pg_get_userbyid(r) END ORDER BY r) FROM unnest(p.polroles)r),'qual',pg_get_expr(p.polqual,p.polrelid),'check',pg_get_expr(p.polwithcheck,p.polrelid)) ORDER BY p.polrelid::regclass::text,p.polname)
 FROM pg_policy p JOIN pg_class c ON c.oid=p.polrelid JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relname IN('production_pieces','production_lots','production_orders','production_lot_items','promob_import_batches','production_entries','production_routes','production_stage_readings','production_collection_events','profiles','sector_profiles','sector_cells','cells','sectors')
 OR n.nspname='private' AND(c.relname LIKE 'consultation_%' OR c.relname IN('external_packaging_imports','external_packaging_decisions','external_packaging_evidence','ws_ownership','ws_edges','ws_relations','sector_access_control'))),
 'triggers',(SELECT jsonb_agg(jsonb_build_object('xmin',t.xmin::text,'table',t.tgrelid::regclass::text,'name',t.tgname,'definition',pg_get_triggerdef(t.oid),'enabled',t.tgenabled) ORDER BY t.tgrelid::regclass::text,t.tgname) FROM pg_trigger t JOIN pg_class tr ON tr.oid=t.tgrelid JOIN pg_namespace tn ON tn.oid=tr.relnamespace WHERE NOT t.tgisinternal AND(
 tn.nspname='public' AND tr.relname IN('production_pieces','production_lots','production_orders','production_lot_items','promob_import_batches','production_entries','production_routes','production_stage_readings','production_collection_events','profiles','sector_profiles','sector_cells','cells','sectors')
 OR tn.nspname='private' AND(tr.relname LIKE 'consultation_%' OR tr.relname IN('external_packaging_imports','external_packaging_decisions','external_packaging_evidence','ws_ownership','ws_edges','ws_relations','sector_access_control')))),
 'columns',(SELECT jsonb_agg(jsonb_build_object('xmin',a.xmin::text,'column',a.attname,'type',format_type(a.atttypid,a.atttypmod),'not_null',a.attnotnull,'acl',a.attacl::text) ORDER BY a.attnum) FROM pg_attribute a WHERE a.attrelid='private.consultation_cache_entries_v3'::regclass AND a.attnum>0 AND NOT a.attisdropped),
 'constraints',(SELECT jsonb_agg(jsonb_build_object('xmin',xmin::text,'definition',pg_get_constraintdef(oid)) ORDER BY conname) FROM pg_constraint WHERE conrelid='private.consultation_cache_entries_v3'::regclass),
 'indexes',(SELECT jsonb_agg(jsonb_build_object('xmin',i.xmin::text,'definition',pg_get_indexdef(i.indexrelid),'valid',i.indisvalid,'ready',i.indisready) ORDER BY i.indexrelid::regclass::text) FROM pg_index i WHERE i.indrelid IN('private.consultation_cache_entries_v3'::regclass,'private.consultation_resource_revisions_v2'::regclass)),
 'role',(SELECT to_jsonb(r)-'rolpassword' FROM pg_roles r WHERE rolname='authenticated'),
 'memberships',(SELECT jsonb_agg(rolname ORDER BY rolname) FROM pg_roles WHERE pg_has_role('authenticated',oid,'USAGE'))
));
END $f$;
CREATE FUNCTION private.consultation_cache_proven_v3() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $f$
 SELECT coalesce((SELECT expected=private.consultation_cache_catalog_v3() FROM private.consultation_cache_contract_v3 WHERE singleton),false)
 AND NOT has_schema_privilege('authenticated','private','CREATE')
 AND NOT has_table_privilege('authenticated','private.consultation_cache_entries_v3','INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
 AND NOT has_column_privilege('authenticated','private.consultation_cache_entries_v3','payload','INSERT')
 AND NOT has_table_privilege('authenticated','private.consultation_cache_contract_v3','SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER');
$f$;
CREATE FUNCTION private.consultation_cache_target_v3(kind text,target_id uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $f$
 SELECT coalesce((SELECT enabled AND capture_enabled AND $1='general_lot' AND $2=ANY(target_ids) AND target_sectors->>($2::text)=private.ws_requested_sector()::text FROM private.consultation_cache_settings_v3 WHERE singleton),false)
$f$;
CREATE FUNCTION private.consultation_cache_actor_class_v3() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $f$
DECLARE selected uuid;profile record;allowed text[];
BEGIN
 IF auth.uid() IS NULL OR auth.role() IS DISTINCT FROM 'authenticated' THEN RETURN NULL;END IF;
 selected:=private.ws_requested_sector();
 IF selected IS NULL OR NOT public.can_view_order_consultation() OR NOT private.sector_can_read(selected) THEN RETURN NULL;END IF;
 SELECT p.role,p.active,p.permissions,p.cell,p.managed_cells INTO profile FROM public.profiles p WHERE p.id=auth.uid();
 IF NOT FOUND OR profile.active IS NOT TRUE OR profile.role IS DISTINCT FROM 'operator' THEN RETURN NULL;END IF;
 SELECT coalesce(array_agg(DISTINCT name ORDER BY name),'{}') INTO allowed FROM private.current_profile_authorized_cells() name;
 RETURN jsonb_build_object('sector',selected,'role',profile.role,'active',profile.active,'permissions',profile.permissions,'cell',profile.cell,'managed_cells',profile.managed_cells,'global',public.current_profile_has_global_cell_access(),'cells',allowed);
END $f$;
CREATE FUNCTION private.consultation_cache_scope_data_v3() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $f$
DECLARE actor_class jsonb;authority bigint;generation bigint;
BEGIN
 IF NOT private.consultation_paging_enabled_v2() OR NOT EXISTS(SELECT 1 FROM private.consultation_cache_settings_v3 WHERE singleton AND enabled AND capture_enabled)
 OR NOT private.consultation_cache_proven_v3() THEN RETURN NULL;END IF;
 actor_class:=private.consultation_cache_actor_class_v3();IF actor_class IS NULL THEN RETURN NULL;END IF;
 IF NOT EXISTS(SELECT 1 FROM private.consultation_cache_settings_v3, jsonb_array_elements(approved_classes) x WHERE singleton AND x=actor_class) THEN RETURN NULL;END IF;
 SELECT coalesce((SELECT revision FROM private.consultation_resource_revisions_v2 WHERE kind='authority' AND target_id='00000000-0000-0000-0000-000000000000'),0) INTO authority;
 generation:=private.consultation_projection_generation_v2();
 RETURN actor_class||jsonb_build_object('authority',authority,'generation',generation);
END $f$;
CREATE FUNCTION private.consultation_cache_admit_v3(kind text,target_id uuid,p_bytes bigint) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $f$
DECLARE n bigint;b bigint;settings private.consultation_cache_settings_v3;
BEGIN
 IF $3<0 OR $3>262144 OR NOT private.consultation_cache_target_v3($1,$2) OR private.consultation_cache_scope_data_v3() IS NULL THEN RETURN false;END IF;
 SELECT * INTO STRICT settings FROM private.consultation_cache_settings_v3 WHERE singleton;
 SELECT count(*),coalesce(sum(octet_length(payload::text)),0) INTO n,b FROM private.consultation_cache_entries_v3 c WHERE c.kind=$1 AND c.target_id=$2;
 RETURN n<settings.max_entries AND b+$3<=settings.max_bytes;
END $f$;
CREATE FUNCTION private.consultation_cache_slot_v3(kind text,target_id uuid) RETURNS smallint
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $f$
DECLARE result smallint;max_slots integer;
BEGIN
 IF NOT private.consultation_cache_target_v3($1,$2) OR private.consultation_cache_scope_data_v3() IS NULL THEN RETURN NULL;END IF;
 SELECT max_entries INTO max_slots FROM private.consultation_cache_settings_v3 WHERE singleton;
 SELECT slot::smallint INTO result FROM generate_series(0,max_slots-1) slot
 WHERE NOT EXISTS(SELECT 1 FROM private.consultation_cache_entries_v3 c WHERE c.kind=$1 AND c.target_id=$2 AND c.slot_id=slot) ORDER BY slot LIMIT 1;
 RETURN result;
END $f$;
CREATE FUNCTION private.consultation_cache_scope_v3() RETURNS jsonb
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog AS $f$
 SELECT CASE WHEN current_user='authenticated' AND row_security_active('public.production_pieces'::regclass) THEN private.consultation_cache_scope_data_v3() END
$f$;
CREATE FUNCTION private.consultation_cache_entry_current_v3(kind text,target_id uuid,prefix text,scope jsonb) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $f$
DECLARE actual_scope jsonb;actual_prefix text;
BEGIN
 actual_scope:=private.consultation_cache_scope_data_v3();
 IF actual_scope IS NULL OR $4 IS DISTINCT FROM actual_scope OR $3 IS NULL THEN RETURN false;END IF;
 IF NOT EXISTS(SELECT 1 FROM private.consultation_cache_entries_v3 c WHERE c.kind=$1 AND c.target_id=$2 AND c.resource_prefix=$3 AND c.scope=$4) THEN RETURN false;END IF;
 SELECT coalesce((SELECT revision::text FROM private.consultation_resource_revisions_v2 r WHERE r.kind=$1 AND r.target_id=$2),'0')||'.'||(actual_scope->>'authority')||'.'||(actual_scope->>'generation') INTO actual_prefix;
 RETURN actual_prefix IS NOT DISTINCT FROM $3;
END $f$;
CREATE FUNCTION private.consultation_cache_prune_v3(kind text,target_id uuid) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $f$
DECLARE actual_scope jsonb;actual_prefix text;
BEGIN
 actual_scope:=private.consultation_cache_scope_data_v3();IF actual_scope IS NULL THEN RETURN;END IF;
 SELECT coalesce((SELECT revision::text FROM private.consultation_resource_revisions_v2 r WHERE r.kind=$1 AND r.target_id=$2),'0')||'.'||(actual_scope->>'authority')||'.'||(actual_scope->>'generation') INTO actual_prefix;
 DELETE FROM private.consultation_cache_entries_v3 c WHERE c.kind=$1 AND c.target_id=$2 AND c.resource_prefix IS DISTINCT FROM actual_prefix;
END $f$;
CREATE POLICY consultation_cache_read_v3 ON private.consultation_cache_entries_v3 FOR SELECT TO authenticated USING(
 CASE WHEN private.consultation_cache_target_v3(consultation_cache_entries_v3.kind,consultation_cache_entries_v3.target_id)
  AND consultation_cache_entries_v3.scope=(SELECT private.consultation_cache_scope_v3())
 THEN consultation_cache_entries_v3.resource_prefix IS NOT NULL
  AND consultation_cache_entries_v3.resource_prefix=(
   coalesce((SELECT r.revision::text FROM private.consultation_resource_revisions_v2 r
    WHERE r.kind=consultation_cache_entries_v3.kind AND r.target_id=consultation_cache_entries_v3.target_id),
    CASE WHEN private.consultation_target_exists_v2(consultation_cache_entries_v3.kind,consultation_cache_entries_v3.target_id) THEN '0'::text END)
   ||'.'||(consultation_cache_entries_v3.scope->>'authority')||'.'||(consultation_cache_entries_v3.scope->>'generation'))
 ELSE false END);
CREATE POLICY consultation_cache_insert_v3 ON private.consultation_cache_entries_v3 FOR INSERT TO authenticated WITH CHECK(scope=(SELECT private.consultation_cache_scope_v3()));

CREATE FUNCTION private.consultation_cache_args_v3(operation text,request jsonb) RETURNS jsonb
LANGUAGE sql IMMUTABLE SET search_path=pg_catalog AS $f$
SELECT CASE operation
 WHEN 'summary' THEN '{}'::jsonb
 WHEN 'initial' THEN jsonb_build_object('limit',request->'limit','missing_limit',request->'missing_limit')
 ELSE jsonb_build_object('after',request->'after','limit',request->'limit','filters',request->'filters','include_totals',request->'include_totals') END;
$f$;
CREATE FUNCTION private.consultation_cache_canonical_v3(operation text,kind text,target_id uuid,request jsonb,expected_revision text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path=pg_catalog AS $f$
DECLARE revision text;
BEGIN
 CASE operation
 WHEN 'initial' THEN RETURN public.get_order_consultation_initial_v2(kind,target_id,(request->>'limit')::integer,(request->>'missing_limit')::integer);
 WHEN 'summary' THEN RETURN public.get_order_consultation_summary_v2(kind,target_id);
 WHEN 'pieces' THEN
  revision:=coalesce(expected_revision,public.get_order_consultation_revision_v2(kind,target_id)->>'revision');
  RETURN public.list_order_consultation_pieces_v2(kind,target_id,revision,(request->>'after')::uuid,(request->>'limit')::integer,request->'filters',(request->>'include_totals')::boolean);
 WHEN 'missing' THEN
  IF kind IS DISTINCT FROM 'general_lot' THEN RAISE EXCEPTION 'CONSULTATION_CACHE_TARGET_INVALID' USING errcode='22023';END IF;
  revision:=coalesce(expected_revision,public.get_order_consultation_revision_v2(kind,target_id)->>'revision');
  RETURN public.list_order_consultation_missing_v2(target_id,revision,request->>'after',(request->>'limit')::integer,request->'filters',(request->>'include_totals')::boolean);
 ELSE RAISE EXCEPTION 'CONSULTATION_CACHE_OPERATION_INVALID' USING errcode='22023';
 END CASE;
END $f$;
CREATE FUNCTION private.consultation_cache_token_v3(prefix text) RETURNS text
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog AS $f$
 SELECT prefix||'.'||md5(auth.uid()::text||private.ws_requested_sector()::text)
$f$;
CREATE FUNCTION private.consultation_cache_bind_v3(payload jsonb,prefix text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path=pg_catalog AS $f$
DECLARE result jsonb:=payload;token text;
BEGIN
 IF prefix IS NULL THEN RETURN result;END IF;
 token:=private.consultation_cache_token_v3(prefix);result:=result||jsonb_build_object('revision',token);
 IF result ? 'initial_page' THEN result:=jsonb_set(result,'{initial_page,revision}',to_jsonb(token));END IF;
 RETURN result;
END $f$;
CREATE FUNCTION private.consultation_cache_fill_v3() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path=pg_catalog AS $f$
DECLARE actual_scope jsonb;result jsonb;parts text[];
BEGIN
 actual_scope:=private.consultation_cache_scope_v3();
 IF actual_scope IS NULL OR NOT private.consultation_cache_target_v3(NEW.kind,NEW.target_id) THEN RAISE EXCEPTION 'CONSULTATION_CACHE_UNAVAILABLE' USING errcode='55000';END IF;
 NEW.request:=private.consultation_cache_args_v3(NEW.operation,NEW.request);
 PERFORM pg_advisory_xact_lock(hashtextextended('consultation-cache-v3/'||NEW.kind||'/'||NEW.target_id,0));
 result:=private.consultation_cache_canonical_v3(NEW.operation,NEW.kind,NEW.target_id,NEW.request);
 IF (result->>'found')::boolean IS DISTINCT FROM true THEN RAISE EXCEPTION 'CONSULTATION_CACHE_NOT_STORABLE' USING errcode='P0004';END IF;
 NEW.scope:=actual_scope;NEW.scope_hash:=md5(actual_scope::text);NEW.created_at:=statement_timestamp();NEW.resource_prefix:=NULL;
 IF (result->>'found')::boolean IS TRUE THEN
  parts:=string_to_array(result->>'revision','.');
  IF cardinality(parts) IS DISTINCT FROM 4 OR parts[2] IS DISTINCT FROM actual_scope->>'authority' OR parts[3] IS DISTINCT FROM actual_scope->>'generation'
  OR parts[4] IS DISTINCT FROM md5(auth.uid()::text||(actual_scope->>'sector')) THEN RAISE EXCEPTION 'CONSULTATION_CACHE_REVISION_INVALID' USING errcode='40001';END IF;
  NEW.resource_prefix:=array_to_string(parts[1:3],'.');
 END IF;
 NEW.payload:=result-'revision';
 IF NEW.payload ? 'initial_page' THEN NEW.payload:=jsonb_set(NEW.payload,'{initial_page}',(NEW.payload->'initial_page')-'revision');END IF;
 NEW.slot_id:=private.consultation_cache_slot_v3(NEW.kind,NEW.target_id);
 IF NEW.slot_id IS NULL OR NOT private.consultation_cache_admit_v3(NEW.kind,NEW.target_id,octet_length(NEW.payload::text)) THEN RAISE EXCEPTION 'CONSULTATION_CACHE_CAPACITY' USING errcode='P0004';END IF;
 RETURN NEW;
END $f$;
CREATE TRIGGER consultation_cache_fill_v3 BEFORE INSERT ON private.consultation_cache_entries_v3 FOR EACH ROW EXECUTE FUNCTION private.consultation_cache_fill_v3();

CREATE FUNCTION private.consultation_cache_lookup_v3(operation text,kind text,target_id uuid,request jsonb) RETURNS jsonb
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog AS $f$
 SELECT private.consultation_cache_bind_v3(c.payload,c.resource_prefix) FROM private.consultation_cache_entries_v3 c
 WHERE c.kind=$2 AND c.target_id=$3 AND c.operation=$1 AND c.request=$4 LIMIT 1;
$f$;
CREATE FUNCTION private.consultation_cache_revision_v3(kind text,target_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path=pg_catalog AS $f$
BEGIN
 RETURN public.get_order_consultation_revision_v2(kind,target_id);
END $f$;
CREATE FUNCTION private.consultation_cache_read_v3(operation text,kind text,target_id uuid,request jsonb,expected_revision text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path=pg_catalog AS $f$
DECLARE result jsonb;before_scope jsonb;current_scope jsonb;actual_prefix text;actual_payload jsonb;normalized jsonb;
 target_lock_key bigint;barrier_acquired boolean:=false;barrier_message text;barrier_detail text;
BEGIN
 normalized:=private.consultation_cache_args_v3(operation,request);
 IF NOT private.consultation_cache_target_v3(kind,target_id) THEN RETURN private.consultation_cache_canonical_v3(operation,kind,target_id,normalized,expected_revision);END IF;
 -- Public RPC admission must remain fail-closed even if the cache's own RLS
 -- policy or table RLS is altered. Do not rely solely on a policy for this proof.
 before_scope:=private.consultation_cache_scope_v3();
 IF before_scope IS NULL THEN RETURN private.consultation_cache_canonical_v3(operation,kind,target_id,normalized,expected_revision);END IF;
 result:=private.consultation_cache_lookup_v3(operation,kind,target_id,normalized);
 IF result IS NULL THEN
  IF operation IN('pieces','missing') AND (private.consultation_cache_revision_v3(kind,target_id)->>'revision') IS DISTINCT FROM expected_revision THEN RAISE EXCEPTION 'CONSULTATION_REVISION_CHANGED' USING errcode='40001';END IF;
  IF before_scope IS NULL OR pg_column_size(normalized)>1536 THEN RETURN private.consultation_cache_canonical_v3(operation,kind,target_id,normalized,expected_revision);END IF;
  target_lock_key:=hashtextextended('consultation-cache-v3/'||kind||'/'||target_id,0);
  IF NOT pg_try_advisory_xact_lock(target_lock_key) THEN
   -- Wait for the existing publisher, then roll back only this lock acquisition.
   -- The fresh protected hit lookup must not serialize all waiting readers.
   barrier_acquired:=false;
   BEGIN
    PERFORM pg_advisory_xact_lock(target_lock_key);
    barrier_acquired:=true;
    RAISE EXCEPTION USING ERRCODE='ZC001',MESSAGE='CONSULTATION_CACHE_WAIT_BARRIER_RELEASE',DETAIL='consultation-cache-v3/subtransaction-wait/v1';
   EXCEPTION WHEN SQLSTATE 'ZC001' THEN
    GET STACKED DIAGNOSTICS barrier_message=MESSAGE_TEXT,barrier_detail=PG_EXCEPTION_DETAIL;
    IF NOT barrier_acquired OR barrier_message IS DISTINCT FROM 'CONSULTATION_CACHE_WAIT_BARRIER_RELEASE' OR barrier_detail IS DISTINCT FROM 'consultation-cache-v3/subtransaction-wait/v1' THEN RAISE;END IF;
   END;
   result:=private.consultation_cache_lookup_v3(operation,kind,target_id,normalized);
   IF result IS NULL THEN
    -- A different request, failed publisher or invalidated entry is still a miss.
    -- Reacquire the outer transaction mutex before admission/pruning/filling.
    PERFORM pg_advisory_xact_lock(target_lock_key);
    result:=private.consultation_cache_lookup_v3(operation,kind,target_id,normalized);
   END IF;
  ELSE
   result:=private.consultation_cache_lookup_v3(operation,kind,target_id,normalized);
  END IF;
  IF result IS NULL THEN
   current_scope:=private.consultation_cache_scope_v3();
   IF current_scope IS DISTINCT FROM before_scope OR NOT private.consultation_cache_admit_v3(kind,target_id,0)
   THEN RETURN private.consultation_cache_canonical_v3(operation,kind,target_id,normalized,expected_revision);END IF;
   PERFORM private.consultation_cache_prune_v3(kind,target_id);
   BEGIN
    INSERT INTO private.consultation_cache_entries_v3(operation,kind,target_id,request) VALUES(operation,kind,target_id,normalized) ON CONFLICT DO NOTHING;
   EXCEPTION WHEN SQLSTATE 'P0004' THEN RETURN private.consultation_cache_canonical_v3(operation,kind,target_id,normalized,expected_revision);
   END;
   -- A second command gets a fresh snapshot after publication. A stale fill
   -- that raced a committed business mutation is invisible under its stamp.
   result:=private.consultation_cache_lookup_v3(operation,kind,target_id,normalized);
   IF result IS NULL THEN RETURN private.consultation_cache_canonical_v3(operation,kind,target_id,normalized,expected_revision);END IF;
  END IF;
 END IF;
 IF operation IN('pieces','missing') AND result->>'revision' IS DISTINCT FROM expected_revision THEN RAISE EXCEPTION 'CONSULTATION_REVISION_CHANGED' USING errcode='40001';END IF;
 RETURN result;
END $f$;
CREATE FUNCTION private.consultation_cache_invalidate_v3() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $f$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM private.consultation_cache_settings_v3 WHERE singleton AND capture_enabled) THEN RETURN NULL;END IF;
 IF TG_OP='TRUNCATE' THEN PERFORM private.bump_consultation_revision_v2('authority','00000000-0000-0000-0000-000000000000');DELETE FROM private.consultation_cache_entries_v3 WHERE kind IN('general_lot','lot','order');RETURN NULL;END IF;
 IF EXISTS(SELECT 1 FROM private.consultation_resource_revisions_v2 r WHERE r.transaction_id=txid_current() AND r.kind='authority') THEN DELETE FROM private.consultation_cache_entries_v3 WHERE kind IN('general_lot','lot','order');
 ELSE DELETE FROM private.consultation_cache_entries_v3 c USING private.consultation_resource_revisions_v2 r WHERE r.transaction_id=txid_current() AND r.kind=c.kind AND r.target_id=c.target_id;END IF;
 RETURN NULL;
END $f$;
DO $triggers$
DECLARE relation text;
BEGIN
 FOR relation IN SELECT target FROM unnest(ARRAY['private.external_packaging_decisions','private.external_packaging_evidence','private.external_packaging_imports','private.sector_access_control','private.ws_edges','private.ws_ownership','private.ws_relations','public.cells','public.production_collection_events','public.production_entries','public.production_lot_items','public.production_lots','public.production_orders','public.production_pieces','public.production_routes','public.production_stage_readings','public.profiles','public.promob_import_batches','public.sector_cells','public.sector_profiles','public.sectors']::text[]) roots(target) LOOP
  EXECUTE format('CREATE TRIGGER zzz_consultation_cache_insert_v3 AFTER INSERT ON %s FOR EACH STATEMENT EXECUTE FUNCTION private.consultation_cache_invalidate_v3()',relation);
  EXECUTE format('CREATE TRIGGER zzz_consultation_cache_update_v3 AFTER UPDATE ON %s FOR EACH STATEMENT EXECUTE FUNCTION private.consultation_cache_invalidate_v3()',relation);
  EXECUTE format('CREATE TRIGGER zzz_consultation_cache_delete_v3 AFTER DELETE ON %s FOR EACH STATEMENT EXECUTE FUNCTION private.consultation_cache_invalidate_v3()',relation);
  EXECUTE format('CREATE TRIGGER zzz_consultation_cache_truncate_v3 AFTER TRUNCATE ON %s FOR EACH STATEMENT EXECUTE FUNCTION private.consultation_cache_invalidate_v3()',relation);
 END LOOP;
END $triggers$;
CREATE FUNCTION private.consultation_cache_no_client_update_v3() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path=pg_catalog AS $f$
BEGIN
 IF current_user<>'postgres' THEN RAISE EXCEPTION 'CONSULTATION_CACHE_IMMUTABLE' USING errcode='42501';END IF;
 RETURN NEW;
END $f$;
CREATE TRIGGER consultation_cache_no_client_update_v3 BEFORE UPDATE ON private.consultation_cache_entries_v3 FOR EACH ROW EXECUTE FUNCTION private.consultation_cache_no_client_update_v3();
CREATE FUNCTION private.consultation_cache_semantic_v3(document jsonb) RETURNS jsonb
LANGUAGE plpgsql IMMUTABLE SECURITY INVOKER SET search_path=pg_catalog AS $f$
BEGIN
 IF jsonb_typeof(document)='object' THEN
  RETURN coalesce((SELECT jsonb_object_agg(key,private.consultation_cache_semantic_v3(value)) FROM jsonb_each(document) WHERE key<>'xmin'),'{}'::jsonb);
 ELSIF jsonb_typeof(document)='array' THEN
  RETURN coalesce((SELECT jsonb_agg(private.consultation_cache_semantic_v3(value) ORDER BY ordinality) FROM jsonb_array_elements(document) WITH ORDINALITY),'[]'::jsonb);
 END IF;
 RETURN document;
END $f$;
CREATE FUNCTION private.consultation_cache_activate_v3() RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $f$
BEGIN
 IF (SELECT md5(prosrc) FROM pg_proc WHERE oid='private.consultation_cache_semantic_v3(jsonb)'::regprocedure) IS DISTINCT FROM '336f42a4cb9cf123a37a54fa26afb89b' THEN RAISE EXCEPTION 'CONSULTATION_CACHE_DEPLOYMENT_DRIFT';END IF;
 IF NOT EXISTS(SELECT 1 FROM private.consultation_cache_contract_v3 WHERE singleton AND expected IS NOT NULL AND private.consultation_cache_semantic_v3(expected)=private.consultation_cache_semantic_v3(private.consultation_cache_catalog_v3())) THEN RAISE EXCEPTION 'CONSULTATION_CACHE_DEPLOYMENT_DRIFT';END IF;
 IF (SELECT array_agg(tgname ORDER BY tgname) FROM pg_trigger WHERE tgrelid='private.consultation_cache_entries_v3'::regclass AND NOT tgisinternal)
 IS DISTINCT FROM ARRAY['consultation_cache_fill_v3','consultation_cache_no_client_update_v3']::name[] THEN RAISE EXCEPTION 'CONSULTATION_CACHE_TRIGGER_DRIFT';END IF;
 PERFORM private.bump_consultation_revision_v2('authority','00000000-0000-0000-0000-000000000000');
 DELETE FROM private.consultation_cache_entries_v3 WHERE kind IN('general_lot','lot','order');
 UPDATE private.consultation_cache_settings_v3 SET enabled=true,capture_enabled=true WHERE singleton;
 UPDATE private.consultation_cache_contract_v3 SET expected=private.consultation_cache_catalog_v3() WHERE singleton;
END $f$;

CREATE FUNCTION public.get_order_consultation_initial_cached_v3(p_kind text,p_target_id uuid,p_limit integer DEFAULT 50,p_missing_limit integer DEFAULT 3) RETURNS jsonb
LANGUAGE sql VOLATILE SECURITY INVOKER SET search_path=pg_catalog AS $f$
 SELECT private.consultation_cache_read_v3('initial',p_kind,p_target_id,jsonb_build_object('limit',p_limit,'missing_limit',p_missing_limit))
$f$;
CREATE FUNCTION public.get_order_consultation_summary_cached_v3(p_kind text,p_target_id uuid) RETURNS jsonb
LANGUAGE sql VOLATILE SECURITY INVOKER SET search_path=pg_catalog AS $f$
 SELECT private.consultation_cache_read_v3('summary',p_kind,p_target_id,'{}')
$f$;
CREATE FUNCTION public.list_order_consultation_pieces_cached_v3(p_kind text,p_target_id uuid,p_revision text,p_after uuid DEFAULT NULL,p_limit integer DEFAULT 50,p_filters jsonb DEFAULT '{}',p_include_totals boolean DEFAULT true) RETURNS jsonb
LANGUAGE sql VOLATILE SECURITY INVOKER SET search_path=pg_catalog AS $f$
 SELECT private.consultation_cache_read_v3('pieces',p_kind,p_target_id,jsonb_build_object('after',p_after,'limit',p_limit,'filters',p_filters,'include_totals',p_include_totals),p_revision)
$f$;
CREATE FUNCTION public.list_order_consultation_missing_cached_v3(p_batch_id uuid,p_revision text,p_after text DEFAULT NULL,p_limit integer DEFAULT 50,p_filters jsonb DEFAULT '{}',p_include_totals boolean DEFAULT true) RETURNS jsonb
LANGUAGE sql VOLATILE SECURITY INVOKER SET search_path=pg_catalog AS $f$
 SELECT private.consultation_cache_read_v3('missing','general_lot',p_batch_id,jsonb_build_object('after',p_after,'limit',p_limit,'filters',p_filters,'include_totals',p_include_totals),p_revision)
$f$;
CREATE FUNCTION public.get_order_consultation_revision_cached_v3(p_kind text,p_target_id uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog AS $f$
 SELECT private.consultation_cache_revision_v3(p_kind,p_target_id)
$f$;
DO $acl$
DECLARE signature text;
BEGIN
 FOR signature IN SELECT p.oid::regprocedure::text FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
 WHERE n.nspname='private' AND p.proname LIKE 'consultation_cache_%'
 OR n.nspname='public' AND p.proname IN('get_order_consultation_initial_cached_v3','get_order_consultation_summary_cached_v3','list_order_consultation_pieces_cached_v3','list_order_consultation_missing_cached_v3','get_order_consultation_revision_cached_v3') LOOP
 EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC,anon,authenticated,service_role',signature);
 END LOOP;
 FOR signature IN SELECT p.oid::regprocedure::text FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
 WHERE n.nspname='private' AND p.proname IN('consultation_cache_proven_v3','consultation_cache_actor_class_v3','consultation_cache_slot_v3','consultation_cache_admit_v3','consultation_cache_target_v3','consultation_cache_scope_v3','consultation_cache_scope_data_v3','consultation_cache_entry_current_v3','consultation_cache_prune_v3','consultation_cache_args_v3','consultation_cache_canonical_v3','consultation_cache_token_v3','consultation_cache_bind_v3','consultation_cache_lookup_v3','consultation_cache_revision_v3','consultation_cache_read_v3')
 OR n.nspname='public' AND p.proname IN('get_order_consultation_initial_cached_v3','get_order_consultation_summary_cached_v3','list_order_consultation_pieces_cached_v3','list_order_consultation_missing_cached_v3','get_order_consultation_revision_cached_v3') LOOP
 EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated',signature);
 END LOOP;
END $acl$;

-- Installation seals only this known candidate, while flags remain OFF.
UPDATE private.consultation_cache_contract_v3 SET expected=private.consultation_cache_catalog_v3() WHERE singleton;
