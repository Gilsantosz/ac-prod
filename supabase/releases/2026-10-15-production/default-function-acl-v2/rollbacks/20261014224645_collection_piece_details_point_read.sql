-- Removes only this migration's guarded functions/journal; no DROP CASCADE or data deletion.
-- Existing status helpers/policies/DTO/journal remain untouched.
DO $details_rollback$
DECLARE
 expected_source jsonb:=$details_source$[{"signature":"private.collection_piece_status_contract_valid_v1()","body_md5":"7913a6fe6fd1837105aee89b298cdbd8","owner":"postgres","acl":["postgres=X/postgres","authenticated=X/postgres","service_role=X/postgres"],"config":["search_path=pg_catalog, public"],"definer":true,"volatility":"s","strict":false,"returns_set":false,"return_type":"boolean"},{"signature":"private.get_collection_piece_statuses_point_v1(uuid[])","body_md5":"7b02360e753fe710bc3551820b696e0c","owner":"postgres","acl":["postgres=X/postgres","authenticated=X/postgres"],"config":["search_path=pg_catalog"],"definer":true,"volatility":"s","strict":false,"returns_set":true,"return_type":"TABLE(id uuid, status text, replacement_status text, lot_id uuid, lot_code text, order_number text, customer_name text, current_stage text, piece_uid text, traceability_code text, piece_name text, route_steps text[], completed_steps text[])"}]$details_source$::jsonb;
 expected_envelope jsonb:=$details_envelope$[{"acl":["postgres=X/postgres","authenticated=X/postgres","service_role=X/postgres"],"owner":"postgres","config":["search_path=pg_catalog, public"],"strict":false,"definer":true,"body_md5":"2105fd8f53924cd289d0ef6f8d40664b","signature":"private.collection_piece_details_contract_valid_v1()","volatility":"s","return_type":"boolean","returns_set":false},{"acl":["postgres=X/postgres","authenticated=X/postgres","service_role=X/postgres"],"owner":"postgres","config":["search_path=pg_catalog, public"],"strict":false,"definer":true,"body_md5":"18e10e9aa9844b133334f065152e8dfa","signature":"private.get_collection_piece_details_point_v1(uuid)","volatility":"s","return_type":"jsonb","returns_set":false},{"acl":["postgres=X/postgres","service_role=X/postgres","authenticated=X/postgres"],"owner":"postgres","config":["search_path=pg_catalog, public"],"strict":false,"definer":false,"body_md5":"d09862ec62d77279340369091c51481a","signature":"public.get_collection_piece_details_v1(uuid)","volatility":"s","return_type":"jsonb","returns_set":false}]$details_envelope$::jsonb;
 expected jsonb;actual jsonb;signature text;journal oid:=to_regclass('private.collection_piece_details_contract_v1');
BEGIN
 IF current_user<>'postgres' THEN RAISE EXCEPTION 'COLLECTION_PIECE_DETAILS_ROLLBACK_OWNER_REQUIRED';END IF;

 IF journal IS NULL THEN
  IF EXISTS(SELECT 1 FROM jsonb_array_elements(expected_envelope) value WHERE to_regprocedure(value->>'signature') IS NOT NULL)
   THEN RAISE EXCEPTION 'COLLECTION_PIECE_DETAILS_ROLLBACK_OBJECT_COLLISION';END IF;
  RETURN;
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

 DROP FUNCTION public.get_collection_piece_details_v1(uuid);
 DROP FUNCTION private.get_collection_piece_details_point_v1(uuid);
 DROP FUNCTION private.collection_piece_details_contract_valid_v1();
 DROP TABLE private.collection_piece_details_contract_v1;
END;$details_rollback$;
