-- Restore the exact preceding ingress, immediate response, and release audit; leave all business rows and older journals intact.
DO $rollback$
DECLARE original_contract jsonb:='{"public.ingest_collection_batch_immediate_v3(uuid,uuid,jsonb)":{"hash":"7fd7b444d8a8691e01fd76a01f02cfd5","metadata":{"owner":"postgres","acl":["postgres=X/postgres","authenticated=X/postgres"],"config":["search_path=pg_catalog, public, private, pgmq, pg_temp"],"definer":true,"volatility":"v"}},"public.ingest_collection_batch_v3(uuid,uuid,jsonb)":{"hash":"5fa2889ed2ac10fc5d8384fd2bd30332","metadata":{"owner":"postgres","acl":["postgres=X/postgres","authenticated=X/postgres"],"config":["search_path=pg_catalog, public, private, extensions, pgmq, realtime, pg_temp"],"definer":true,"volatility":"v"}},"private.audit_collection_immediate_release_v1()":{"hash":"c9b4e6840aeecae84f4ae8e0f92fbef1","metadata":{"owner":"postgres","acl":["postgres=X/postgres"],"config":["search_path=pg_catalog, public, private, pg_temp"],"definer":true,"volatility":"s"}},"private.collection_immediate_context_active_v3()":{"hash":"2794fb5ae19c50d223ec84e1247b26a4","metadata":{"owner":"postgres","acl":["postgres=X/postgres"],"config":["search_path=pg_catalog, private, pg_temp"],"definer":true,"volatility":"v"}},"private.process_collection_batch_v3(text,jsonb)":{"hash":"6c9dd231cf9c763e119de95d6760050e","metadata":{"owner":"postgres","acl":["postgres=X/postgres","service_role=X/postgres"],"config":["search_path=pg_catalog, public, private, extensions, pgmq, realtime, pg_temp","TimeZone=America/Sao_Paulo"],"definer":true,"volatility":"v"}}}'::jsonb;optimized_contract jsonb:='{"public.ingest_collection_batch_v3(uuid,uuid,jsonb)":{"hash":"bc32d751220783e44f203b1efae20cce","metadata":{"owner":"postgres","acl":["postgres=X/postgres","authenticated=X/postgres"],"config":["search_path=pg_catalog, public, private, extensions, pgmq, realtime, pg_temp"],"definer":true,"volatility":"v"}},"public.ingest_collection_batch_immediate_v3(uuid,uuid,jsonb)":{"hash":"0b6e527576ca65fbfbd257c39366cd57","metadata":{"owner":"postgres","acl":["postgres=X/postgres","authenticated=X/postgres"],"config":["search_path=pg_catalog, public, private, pgmq, pg_temp"],"definer":true,"volatility":"v"}},"private.ingest_collection_batch_core_v4(uuid,uuid,jsonb)":{"hash":"c9c4074ebda6a52ecbd48101bde217a1","metadata":{"owner":"postgres","acl":["postgres=X/postgres"],"config":["search_path=pg_catalog, public, private, extensions, pgmq, realtime, pg_temp"],"definer":true,"volatility":"v"}},"private.audit_collection_immediate_release_v1()":{"hash":"9575f148e3486174f931e10bee5afda8","metadata":{"owner":"postgres","acl":["postgres=X/postgres"],"config":["search_path=pg_catalog, public, private, pg_temp"],"definer":true,"volatility":"s"}}}'::jsonb;
 journal regclass:=to_regclass('private.collection_ingress_typed_rollback_v1');saved record;item record;identity regprocedure;dependency text;current_value jsonb;
 original_now jsonb:='{}'::jsonb;optimized_now jsonb:='{}'::jsonb;predecessors_now jsonb;types_now jsonb;body text;n integer;
BEGIN
 IF NOT EXISTS(SELECT 1 FROM pg_class c JOIN pg_attribute a ON a.attrelid=c.oid AND a.attname='id' JOIN pg_attribute b ON b.attrelid=c.oid AND b.attname='client_event_id'
 WHERE c.oid=to_regclass('public.coletas_producao') AND c.relkind='r' AND a.attnotnull AND a.atttypid='uuid'::regtype AND b.attnotnull AND b.atttypid='text'::regtype
 AND EXISTS(SELECT 1 FROM pg_constraint k JOIN pg_index i ON i.indexrelid=k.conindid WHERE k.conrelid=c.oid AND k.contype='p' AND k.conkey=ARRAY[a.attnum]::smallint[] AND NOT k.condeferrable AND k.convalidated AND i.indisvalid AND i.indisready)) THEN RAISE EXCEPTION 'COLLECTION_TYPED_RECEIPT_MAP_CHANGED';END IF;
 predecessors_now:='{}'::jsonb;
 FOREACH dependency IN ARRAY ARRAY['private.collection_ingress_returning_rollback_v1','private.collection_progress_rollback_v1','private.collection_response_point_rollback_v1'] LOOP
  IF to_regclass(dependency) IS NULL THEN RAISE EXCEPTION 'COLLECTION_TYPED_PREDECESSOR_MISSING: %',dependency;END IF;
  IF NOT EXISTS(SELECT 1 FROM pg_class c WHERE c.oid=to_regclass(dependency) AND c.relkind='r' AND pg_get_userbyid(c.relowner)='postgres' AND c.relrowsecurity
    AND NOT EXISTS(SELECT 1 FROM aclexplode(coalesce(c.relacl,acldefault('r',c.relowner))) a WHERE a.grantee<>c.relowner)
    AND NOT EXISTS(SELECT 1 FROM pg_policy WHERE polrelid=c.oid) AND NOT EXISTS(SELECT 1 FROM pg_trigger WHERE tgrelid=c.oid AND NOT tgisinternal)) THEN RAISE EXCEPTION 'COLLECTION_TYPED_PREDECESSOR_CHANGED: %',dependency;END IF;
  EXECUTE format('SELECT coalesce(jsonb_agg(to_jsonb(t) ORDER BY to_jsonb(t)::text),''[]''::jsonb) FROM %s t',to_regclass(dependency)) INTO current_value;
  SELECT jsonb_build_object('rows',current_value,'owner',pg_get_userbyid(c.relowner),'acl',to_jsonb(c.relacl),'rls',c.relrowsecurity,'forced',c.relforcerowsecurity,
   'columns',(SELECT jsonb_agg(jsonb_build_object('name',a.attname,'type',format_type(a.atttypid,a.atttypmod),'not_null',a.attnotnull,'default',pg_get_expr(d.adbin,d.adrelid)) ORDER BY a.attnum) FROM pg_attribute a LEFT JOIN pg_attrdef d ON d.adrelid=a.attrelid AND d.adnum=a.attnum WHERE a.attrelid=c.oid AND a.attnum>0 AND NOT a.attisdropped),
   'constraints',(SELECT jsonb_agg(pg_get_constraintdef(k.oid) ORDER BY k.conname) FROM pg_constraint k WHERE k.conrelid=c.oid)) INTO current_value FROM pg_class c WHERE c.oid=to_regclass(dependency);
  predecessors_now:=predecessors_now||jsonb_build_object(dependency,current_value);
 END LOOP;
 SELECT jsonb_agg(jsonb_build_object('name',n.nspname||'.'||t.typname,'owner',pg_get_userbyid(t.typowner),'acl',to_jsonb(t.typacl),'kind',t.typtype,
  'columns',(SELECT jsonb_agg(jsonb_build_object('name',a.attname,'type',CASE WHEN a.atttypid=to_regtype('private.collection_ingress_input_v4[]') THEN 'private.collection_ingress_input_v4[]' ELSE format_type(a.atttypid,a.atttypmod) END) ORDER BY a.attnum) FROM pg_attribute a WHERE a.attrelid=t.typrelid AND a.attnum>0 AND NOT a.attisdropped)) ORDER BY t.typname)
 INTO types_now FROM pg_type t JOIN pg_namespace n ON n.oid=t.typnamespace WHERE t.oid IN(to_regtype('private.collection_ingress_input_v4'),to_regtype('private.collection_ingress_bundle_v4'));
 FOR item IN SELECT key,value FROM jsonb_each(original_contract) WHERE key IN('private.process_collection_batch_v3(text,jsonb)','private.collection_immediate_context_active_v3()') LOOP
  IF md5(pg_get_functiondef(to_regprocedure(item.key))) IS DISTINCT FROM item.value->>'hash'
  OR (SELECT jsonb_build_object('owner',pg_get_userbyid(p.proowner),'acl',to_jsonb(p.proacl),'config',to_jsonb(p.proconfig),'definer',p.prosecdef,'volatility',p.provolatile) FROM pg_proc p WHERE p.oid=to_regprocedure(item.key)) IS DISTINCT FROM item.value->'metadata' THEN RAISE EXCEPTION 'COLLECTION_TYPED_DECISION_SOURCE_CHANGED: %',item.key;END IF;
 END LOOP;

 IF journal IS NULL THEN
  IF to_regprocedure('private.ingest_collection_batch_core_v4(uuid,uuid,jsonb)') IS NOT NULL OR types_now IS NOT NULL THEN RAISE EXCEPTION 'COLLECTION_TYPED_OBJECT_COLLISION';END IF;
  FOR item IN SELECT key,value FROM jsonb_each(original_contract) WHERE key NOT IN('private.process_collection_batch_v3(text,jsonb)','private.collection_immediate_context_active_v3()') LOOP
   IF md5(pg_get_functiondef(to_regprocedure(item.key))) IS DISTINCT FROM item.value->>'hash' OR (SELECT jsonb_build_object('owner',pg_get_userbyid(p.proowner),'acl',to_jsonb(p.proacl),'config',to_jsonb(p.proconfig),'definer',p.prosecdef,'volatility',p.provolatile) FROM pg_proc p WHERE p.oid=to_regprocedure(item.key)) IS DISTINCT FROM item.value->'metadata' THEN RAISE EXCEPTION 'COLLECTION_TYPED_BASELINE_CHANGED: %',item.key;END IF;
  END LOOP;RETURN;
 END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_class c WHERE c.oid=journal AND c.relkind='r' AND pg_get_userbyid(c.relowner)='postgres' AND c.relrowsecurity AND NOT c.relforcerowsecurity
 AND NOT EXISTS(SELECT 1 FROM aclexplode(coalesce(c.relacl,acldefault('r',c.relowner))) a WHERE a.grantee<>c.relowner)
 AND NOT EXISTS(SELECT 1 FROM pg_policy WHERE polrelid=c.oid) AND NOT EXISTS(SELECT 1 FROM pg_trigger WHERE tgrelid=c.oid AND NOT tgisinternal))
 OR (SELECT array_agg(a.attname::text||':'||format_type(a.atttypid,a.atttypmod)||':'||a.attnotnull::text ORDER BY a.attnum) FROM pg_attribute a WHERE a.attrelid=journal AND a.attnum>0 AND NOT a.attisdropped)
 IS DISTINCT FROM ARRAY['singleton:boolean:true','original:jsonb:true','optimized:jsonb:true','predecessors:jsonb:true','type_contract:jsonb:true','old_audit_hash:text:true']::text[]
 OR (SELECT count(*) FROM pg_index i WHERE i.indrelid=journal AND i.indisprimary AND i.indisunique AND i.indkey::text='1')<>1
 OR (SELECT count(*) FROM private.collection_ingress_typed_rollback_v1)<>1 THEN RAISE EXCEPTION 'COLLECTION_TYPED_JOURNAL_CHANGED';END IF;
 SELECT * INTO saved FROM private.collection_ingress_typed_rollback_v1 WHERE singleton;
 IF saved.singleton IS DISTINCT FROM true OR saved.old_audit_hash<>original_contract->'private.audit_collection_immediate_release_v1()'->>'hash' THEN RAISE EXCEPTION 'COLLECTION_TYPED_JOURNAL_CHANGED';END IF;
 FOR item IN SELECT key,value FROM jsonb_each(original_contract) WHERE key NOT IN('private.process_collection_batch_v3(text,jsonb)','private.collection_immediate_context_active_v3()') LOOP
  IF md5(saved.original->item.key->>'definition') IS DISTINCT FROM item.value->>'hash' OR saved.original->item.key->'metadata' IS DISTINCT FROM item.value->'metadata' THEN RAISE EXCEPTION 'COLLECTION_TYPED_ORIGINAL_CHANGED: %',item.key;END IF;
 END LOOP;
 FOR item IN SELECT key,value FROM jsonb_each(optimized_contract) LOOP
  IF md5(saved.optimized->item.key->>'definition') IS DISTINCT FROM item.value->>'hash' OR saved.optimized->item.key->'metadata' IS DISTINCT FROM item.value->'metadata'
  OR md5(pg_get_functiondef(to_regprocedure(item.key))) IS DISTINCT FROM item.value->>'hash'
  OR (SELECT jsonb_build_object('owner',pg_get_userbyid(p.proowner),'acl',to_jsonb(p.proacl),'config',to_jsonb(p.proconfig),'definer',p.prosecdef,'volatility',p.provolatile) FROM pg_proc p WHERE p.oid=to_regprocedure(item.key)) IS DISTINCT FROM item.value->'metadata' THEN RAISE EXCEPTION 'COLLECTION_TYPED_INSTALLATION_CHANGED: %',item.key;END IF;
 END LOOP;
 IF saved.predecessors IS DISTINCT FROM predecessors_now OR saved.type_contract IS DISTINCT FROM types_now THEN RAISE EXCEPTION 'COLLECTION_TYPED_DEPENDENCY_CHANGED';END IF;
 IF types_now IS DISTINCT FROM '[{"name":"private.collection_ingress_bundle_v4","owner":"postgres","acl":["postgres=U/postgres"],"kind":"c","columns":[{"name":"response","type":"jsonb"},{"name":"input_state","type":"private.collection_ingress_input_v4[]"}]},{"name":"private.collection_ingress_input_v4","owner":"postgres","acl":["postgres=U/postgres"],"kind":"c","columns":[{"name":"ordinal","type":"integer"},{"name":"client_event_id","type":"text"},{"name":"raw_value","type":"text"},{"name":"normalized_value","type":"text"},{"name":"reader_type","type":"text"},{"name":"captured_at_client","type":"timestamp with time zone"},{"name":"device_sequence","type":"bigint"},{"name":"quantity","type":"integer"},{"name":"safe_payload","type":"jsonb"},{"name":"error_code","type":"text"},{"name":"receipt_id","type":"uuid"},{"name":"inserted","type":"boolean"},{"name":"is_batch_duplicate","type":"boolean"},{"name":"queue_message_id","type":"bigint"}]}]'::jsonb OR NOT EXISTS(SELECT 1 FROM private.collection_immediate_release_snapshot_v1 WHERE singleton AND expected_audit_function_hash=optimized_contract->'private.audit_collection_immediate_release_v1()'->>'hash') THEN RAISE EXCEPTION 'COLLECTION_TYPED_RELEASE_SNAPSHOT_CHANGED';END IF;
 FOR item IN SELECT key,value FROM jsonb_each(saved.original) LOOP
  EXECUTE item.value->>'definition';
  IF pg_get_functiondef(to_regprocedure(item.key)) IS DISTINCT FROM item.value->>'definition' OR (SELECT jsonb_build_object('owner',pg_get_userbyid(p.proowner),'acl',to_jsonb(p.proacl),'config',to_jsonb(p.proconfig),'definer',p.prosecdef,'volatility',p.provolatile) FROM pg_proc p WHERE p.oid=to_regprocedure(item.key)) IS DISTINCT FROM item.value->'metadata' THEN RAISE EXCEPTION 'COLLECTION_TYPED_ROLLBACK_METADATA_CHANGED: %',item.key;END IF;
 END LOOP;
 DROP FUNCTION private.ingest_collection_batch_core_v4(uuid,uuid,jsonb);
 DROP TYPE private.collection_ingress_bundle_v4;
 DROP TYPE private.collection_ingress_input_v4;
 UPDATE private.collection_immediate_release_snapshot_v1 SET expected_audit_function_hash=saved.old_audit_hash WHERE singleton;
 IF NOT coalesce((private.refresh_collection_immediate_release_snapshot_v1()->>'ready')::boolean,false) THEN RAISE EXCEPTION 'COLLECTION_TYPED_ROLLBACK_AUDIT_FAILED';END IF;
 DROP TABLE private.collection_ingress_typed_rollback_v1;
END;$rollback$;
