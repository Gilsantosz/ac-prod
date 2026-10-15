-- Full canonical piece identity, authorized by the existing bounded status permission path.
-- New functions/journal only. No existing status DTO, policy, helper or business data changes.
DO $details_install$
DECLARE
 expected_source jsonb:=$details_source$[{"signature":"private.collection_piece_status_contract_valid_v1()","body_md5":"7913a6fe6fd1837105aee89b298cdbd8","owner":"postgres","acl":["postgres=X/postgres","authenticated=X/postgres","service_role=X/postgres"],"config":["search_path=pg_catalog, public"],"definer":true,"volatility":"s","strict":false,"returns_set":false,"return_type":"boolean"},{"signature":"private.get_collection_piece_statuses_point_v1(uuid[])","body_md5":"7b02360e753fe710bc3551820b696e0c","owner":"postgres","acl":["postgres=X/postgres","authenticated=X/postgres"],"config":["search_path=pg_catalog"],"definer":true,"volatility":"s","strict":false,"returns_set":true,"return_type":"TABLE(id uuid, status text, replacement_status text, lot_id uuid, lot_code text, order_number text, customer_name text, current_stage text, piece_uid text, traceability_code text, piece_name text, route_steps text[], completed_steps text[])"}]$details_source$::jsonb;
 expected_envelope jsonb:=$details_envelope$[{"acl":["postgres=X/postgres","authenticated=X/postgres","service_role=X/postgres"],"owner":"postgres","config":["search_path=pg_catalog, public"],"strict":false,"definer":true,"body_md5":"2105fd8f53924cd289d0ef6f8d40664b","signature":"private.collection_piece_details_contract_valid_v1()","volatility":"s","return_type":"boolean","returns_set":false},{"acl":["postgres=X/postgres","authenticated=X/postgres","service_role=X/postgres"],"owner":"postgres","config":["search_path=pg_catalog, public"],"strict":false,"definer":true,"body_md5":"18e10e9aa9844b133334f065152e8dfa","signature":"private.get_collection_piece_details_point_v1(uuid)","volatility":"s","return_type":"jsonb","returns_set":false},{"acl":["postgres=X/postgres","service_role=X/postgres","authenticated=X/postgres"],"owner":"postgres","config":["search_path=pg_catalog, public"],"strict":false,"definer":false,"body_md5":"d09862ec62d77279340369091c51481a","signature":"public.get_collection_piece_details_v1(uuid)","volatility":"s","return_type":"jsonb","returns_set":false}]$details_envelope$::jsonb;
 expected jsonb;actual jsonb;signature text;journal oid:=to_regclass('private.collection_piece_details_contract_v1');
BEGIN
 IF current_user<>'postgres' THEN RAISE EXCEPTION 'COLLECTION_PIECE_DETAILS_MIGRATION_OWNER_REQUIRED';END IF;

 FOR expected IN SELECT value FROM jsonb_array_elements(expected_source) LOOP
  signature:=expected->>'signature';SELECT jsonb_build_object('signature',signature,'body_md5',md5(pg_get_functiondef(p.oid)),
 'owner',pg_get_userbyid(p.proowner),'acl',p.proacl,'config',p.proconfig,'definer',p.prosecdef,
 'volatility',p.provolatile,'strict',p.proisstrict,'returns_set',p.proretset,'return_type',pg_get_function_result(p.oid))
 INTO actual FROM pg_proc p WHERE p.oid=to_regprocedure(signature);
  IF actual IS DISTINCT FROM expected THEN RAISE EXCEPTION 'COLLECTION_PIECE_DETAILS_SOURCE_DRIFT: %',signature;END IF;
 END LOOP;

 IF journal IS NULL THEN
  IF EXISTS(SELECT 1 FROM jsonb_array_elements(expected_envelope) value WHERE to_regprocedure(value->>'signature') IS NOT NULL)
  THEN RAISE EXCEPTION 'COLLECTION_PIECE_DETAILS_OBJECT_COLLISION';END IF;
  EXECUTE $details_definition$
-- Offline candidate only. The canonical migration must reject preexisting unknown
-- objects and capture/guard exact helpers, journal structure and all metadata.
CREATE TABLE private.collection_piece_details_contract_v1(
 singleton boolean PRIMARY KEY CHECK(singleton),contract jsonb NOT NULL,envelope jsonb NOT NULL
);
ALTER TABLE private.collection_piece_details_contract_v1 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.collection_piece_details_contract_v1 FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION private.collection_piece_details_contract_valid_v1() RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $guard$
DECLARE saved_contract jsonb;saved_envelope jsonb;expected jsonb;actual jsonb;signature text;
BEGIN
 IF to_regclass('private.collection_piece_details_contract_v1') IS NULL THEN RETURN false;END IF;
 IF NOT coalesce((SELECT pg_get_userbyid(c.relowner)='postgres' AND c.relrowsecurity AND NOT c.relforcerowsecurity
   AND NOT EXISTS(SELECT 1 FROM pg_policy p WHERE p.polrelid=c.oid)
   AND NOT (has_table_privilege('authenticated',c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
     OR has_table_privilege('anon',c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
     OR has_table_privilege('service_role',c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER'))
   FROM pg_class c WHERE c.oid='private.collection_piece_details_contract_v1'::regclass),false) THEN RETURN false;END IF;
 SELECT contract,envelope INTO saved_contract,saved_envelope FROM private.collection_piece_details_contract_v1 WHERE singleton;
 IF jsonb_typeof(saved_contract) IS DISTINCT FROM 'array' OR jsonb_array_length(saved_contract)<>2
   OR jsonb_typeof(saved_envelope) IS DISTINCT FROM 'array' OR jsonb_array_length(saved_envelope)<>3 THEN RETURN false;END IF;
 IF (SELECT array_agg(x->>'signature' ORDER BY x->>'signature') FROM jsonb_array_elements(saved_contract) x)
   IS DISTINCT FROM ARRAY['private.collection_piece_status_contract_valid_v1()','private.get_collection_piece_statuses_point_v1(uuid[])']::text[] THEN RETURN false;END IF;
 IF (SELECT array_agg(x->>'signature' ORDER BY x->>'signature') FROM jsonb_array_elements(saved_envelope) x)
   IS DISTINCT FROM ARRAY['private.collection_piece_details_contract_valid_v1()','private.get_collection_piece_details_point_v1(uuid)','public.get_collection_piece_details_v1(uuid)']::text[] THEN RETURN false;END IF;
 FOR expected IN SELECT value FROM jsonb_array_elements(saved_contract||saved_envelope) LOOP
  signature:=expected->>'signature';
  SELECT jsonb_build_object('signature',signature,'body_md5',md5(pg_get_functiondef(p.oid)),
   'owner',pg_get_userbyid(p.proowner),'acl',p.proacl,'config',p.proconfig,'definer',p.prosecdef,
   'volatility',p.provolatile,'strict',p.proisstrict,'returns_set',p.proretset,'return_type',pg_get_function_result(p.oid))
  INTO actual FROM pg_proc p WHERE p.oid=to_regprocedure(signature);
  IF actual IS DISTINCT FROM expected THEN RETURN false;END IF;
 END LOOP;
 RETURN true;
EXCEPTION WHEN undefined_table OR undefined_function OR insufficient_privilege OR invalid_schema_name THEN RETURN false;
END;$guard$;
REVOKE ALL ON FUNCTION private.collection_piece_details_contract_valid_v1() FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION private.collection_piece_details_contract_valid_v1() TO authenticated,service_role;

CREATE FUNCTION private.get_collection_piece_details_point_v1(p_piece_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $point$
DECLARE allowed_id uuid;result jsonb;
BEGIN
 IF NOT (current_setting('role',true)='authenticated' OR current_setting('role',true)='none' AND session_user='authenticated')
   OR auth.role() IS DISTINCT FROM 'authenticated' OR auth.uid() IS NULL
   OR NOT private.collection_piece_details_contract_valid_v1()
   OR NOT has_table_privilege('authenticated','public.production_pieces','SELECT')
   OR NOT has_function_privilege('authenticated','private.get_collection_piece_statuses_point_v1(uuid[])','EXECUTE')
 THEN RAISE EXCEPTION 'COLLECTION_PIECE_DETAILS_POINT_CONTEXT_REQUIRED' USING ERRCODE='42501';END IF;
 -- The existing point helper performs fresh authorization, complete source and
 -- policy/ACL/RLS checks. A caller-supplied UUID never authorizes the full row.
 SELECT authorized.id INTO allowed_id FROM private.get_collection_piece_statuses_point_v1(ARRAY[p_piece_id]) authorized
 WHERE authorized.id=p_piece_id;
 IF allowed_id IS NULL THEN RETURN NULL;END IF;
 SELECT to_jsonb(piece) INTO result FROM public.production_pieces piece WHERE piece.id=allowed_id;
 RETURN result;
END;$point$;
REVOKE ALL ON FUNCTION private.get_collection_piece_details_point_v1(uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION private.get_collection_piece_details_point_v1(uuid) TO authenticated,service_role;

CREATE FUNCTION public.get_collection_piece_details_v1(p_piece_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path=pg_catalog,public AS $wrapper$
DECLARE fast boolean:=false;result jsonb;
BEGIN
 IF p_piece_id IS NOT NULL AND current_user='authenticated'
   AND row_security_active('public.production_pieces'::regclass)
   AND has_table_privilege(current_user,'public.production_pieces','SELECT') THEN
  BEGIN
   fast:=auth.role()='authenticated' AND auth.uid() IS NOT NULL AND private.ws_requested_sector() IS NOT NULL
     AND to_regprocedure('private.collection_piece_details_contract_valid_v1()') IS NOT NULL
     AND to_regprocedure('private.get_collection_piece_details_point_v1(uuid)') IS NOT NULL
     AND has_function_privilege(current_user,'private.collection_piece_details_contract_valid_v1()','EXECUTE')
     AND has_function_privilege(current_user,'private.get_collection_piece_details_point_v1(uuid)','EXECUTE')
     AND private.collection_piece_details_contract_valid_v1();
  EXCEPTION WHEN data_exception OR insufficient_privilege OR undefined_function OR undefined_table OR invalid_schema_name THEN fast:=false;
  END;
 END IF;
 IF fast THEN
  BEGIN
   RETURN private.get_collection_piece_details_point_v1(p_piece_id);
  EXCEPTION WHEN data_exception OR insufficient_privilege OR undefined_function OR undefined_table OR invalid_schema_name THEN NULL;
  END;
 END IF;
 -- Original SELECT * row visibility and failures, including headerless roles,
 -- drift, revoked ACLs and missing helpers. No SECURITY DEFINER fallback.
 EXECUTE 'SELECT to_jsonb(piece) FROM public.production_pieces piece WHERE piece.id=$1'
 INTO result USING p_piece_id;
 RETURN result;
END;$wrapper$;
REVOKE ALL ON FUNCTION public.get_collection_piece_details_v1(uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.get_collection_piece_details_v1(uuid) TO authenticated,service_role;

-- Installation captures these five exact metadata records into contract/envelope.
-- No source status function, status DTO, policy or existing status journal changes.

  $details_definition$;

 FOR expected IN SELECT value FROM jsonb_array_elements(expected_envelope) LOOP
  signature:=expected->>'signature';SELECT jsonb_build_object('signature',signature,'body_md5',md5(pg_get_functiondef(p.oid)),
 'owner',pg_get_userbyid(p.proowner),'acl',p.proacl,'config',p.proconfig,'definer',p.prosecdef,
 'volatility',p.provolatile,'strict',p.proisstrict,'returns_set',p.proretset,'return_type',pg_get_function_result(p.oid))
 INTO actual FROM pg_proc p WHERE p.oid=to_regprocedure(signature);
  IF actual IS DISTINCT FROM expected THEN RAISE EXCEPTION 'COLLECTION_PIECE_DETAILS_INSTALLATION_DRIFT: %',signature;END IF;
 END LOOP;

  INSERT INTO private.collection_piece_details_contract_v1 VALUES(true,expected_source,expected_envelope);
  journal:=to_regclass('private.collection_piece_details_contract_v1');
 END IF;

 IF NOT coalesce((SELECT c.relkind='r' AND c.relpersistence='p' AND pg_get_userbyid(c.relowner)='postgres'
   AND c.relrowsecurity AND NOT c.relforcerowsecurity
   AND NOT EXISTS(SELECT 1 FROM pg_policy pol WHERE pol.polrelid=c.oid)
   AND NOT (has_table_privilege('authenticated',c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
      OR has_table_privilege('anon',c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
      OR has_table_privilege('service_role',c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER'))
   AND (SELECT jsonb_agg(jsonb_build_object('name',a.attname,'type',format_type(a.atttypid,a.atttypmod),'not_null',a.attnotnull) ORDER BY a.attnum)
     FROM pg_attribute a WHERE a.attrelid=c.oid AND a.attnum>0 AND NOT a.attisdropped)
     = '[{"name":"singleton","type":"boolean","not_null":true},{"name":"contract","type":"jsonb","not_null":true},{"name":"envelope","type":"jsonb","not_null":true}]'::jsonb
   AND (SELECT count(*) FROM pg_constraint con WHERE con.conrelid=c.oid)=2
   AND EXISTS(SELECT 1 FROM pg_constraint con WHERE con.conrelid=c.oid AND con.contype='p' AND con.conkey=ARRAY[1]::smallint[])
   AND EXISTS(SELECT 1 FROM pg_constraint con WHERE con.conrelid=c.oid AND con.contype='c' AND pg_get_constraintdef(con.oid)='CHECK (singleton)')
 FROM pg_class c WHERE c.oid=journal),false) THEN RAISE EXCEPTION 'COLLECTION_PIECE_DETAILS_JOURNAL_DRIFT';END IF;
 IF (SELECT count(*) FROM private.collection_piece_details_contract_v1)<>1
   OR NOT EXISTS(SELECT 1 FROM private.collection_piece_details_contract_v1 WHERE singleton AND contract=expected_source AND envelope=expected_envelope)
 THEN RAISE EXCEPTION 'COLLECTION_PIECE_DETAILS_SAVED_CONTRACT_DRIFT';END IF;

 FOR expected IN SELECT value FROM jsonb_array_elements(expected_envelope) LOOP
  signature:=expected->>'signature';SELECT jsonb_build_object('signature',signature,'body_md5',md5(pg_get_functiondef(p.oid)),
 'owner',pg_get_userbyid(p.proowner),'acl',p.proacl,'config',p.proconfig,'definer',p.prosecdef,
 'volatility',p.provolatile,'strict',p.proisstrict,'returns_set',p.proretset,'return_type',pg_get_function_result(p.oid))
 INTO actual FROM pg_proc p WHERE p.oid=to_regprocedure(signature);
  IF actual IS DISTINCT FROM expected THEN RAISE EXCEPTION 'COLLECTION_PIECE_DETAILS_INSTALLATION_DRIFT: %',signature;END IF;
 END LOOP;

 IF NOT private.collection_piece_details_contract_valid_v1() THEN RAISE EXCEPTION 'COLLECTION_PIECE_DETAILS_RUNTIME_GUARD_FAILED';END IF;
END;$details_install$;
