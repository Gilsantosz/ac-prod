-- Bound the unresolved-receipt fallback before workspace authorization; retain identical predicates and decision transaction.
DO $upgrade$
DECLARE original_contract jsonb:='{"public.ingest_collection_batch_v3(uuid,uuid,jsonb)":{"hash":"bc32d751220783e44f203b1efae20cce","metadata":{"owner":"postgres","acl":["postgres=X/postgres","authenticated=X/postgres"],"config":["search_path=pg_catalog, public, private, extensions, pgmq, realtime, pg_temp"],"definer":true,"volatility":"v"}},"public.ingest_collection_batch_immediate_v3(uuid,uuid,jsonb)":{"hash":"0b6e527576ca65fbfbd257c39366cd57","metadata":{"owner":"postgres","acl":["postgres=X/postgres","authenticated=X/postgres"],"config":["search_path=pg_catalog, public, private, pgmq, pg_temp"],"definer":true,"volatility":"v"}},"private.ingest_collection_batch_core_v4(uuid,uuid,jsonb)":{"hash":"c9c4074ebda6a52ecbd48101bde217a1","metadata":{"owner":"postgres","acl":["postgres=X/postgres"],"config":["search_path=pg_catalog, public, private, extensions, pgmq, realtime, pg_temp"],"definer":true,"volatility":"v"}},"private.audit_collection_immediate_release_v1()":{"hash":"9575f148e3486174f931e10bee5afda8","metadata":{"owner":"postgres","acl":["postgres=X/postgres"],"config":["search_path=pg_catalog, public, private, pg_temp"],"definer":true,"volatility":"s"}}}'::jsonb;optimized_contract jsonb:='{"public.ingest_collection_batch_v3(uuid,uuid,jsonb)":{"hash":"bc32d751220783e44f203b1efae20cce","metadata":{"owner":"postgres","acl":["postgres=X/postgres","authenticated=X/postgres"],"config":["search_path=pg_catalog, public, private, extensions, pgmq, realtime, pg_temp"],"definer":true,"volatility":"v"}},"public.ingest_collection_batch_immediate_v3(uuid,uuid,jsonb)":{"hash":"0b6e527576ca65fbfbd257c39366cd57","metadata":{"owner":"postgres","acl":["postgres=X/postgres","authenticated=X/postgres"],"config":["search_path=pg_catalog, public, private, pgmq, pg_temp"],"definer":true,"volatility":"v"}},"private.ingest_collection_batch_core_v4(uuid,uuid,jsonb)":{"hash":"774e3f2584885193d60dc21526d1b34e","metadata":{"owner":"postgres","acl":["postgres=X/postgres"],"config":["search_path=pg_catalog, public, private, extensions, pgmq, realtime, pg_temp"],"definer":true,"volatility":"v"}},"private.audit_collection_immediate_release_v1()":{"hash":"8ddf89c5e117be7509910342631f642d","metadata":{"owner":"postgres","acl":["postgres=X/postgres"],"config":["search_path=pg_catalog, public, private, pg_temp"],"definer":true,"volatility":"s"}}}'::jsonb;source_types jsonb:='[{"name":"private.collection_ingress_bundle_v4","owner":"postgres","acl":["postgres=U/postgres"],"kind":"c","columns":[{"name":"response","type":"jsonb"},{"name":"input_state","type":"private.collection_ingress_input_v4[]"}]},{"name":"private.collection_ingress_input_v4","owner":"postgres","acl":["postgres=U/postgres"],"kind":"c","columns":[{"name":"ordinal","type":"integer"},{"name":"client_event_id","type":"text"},{"name":"raw_value","type":"text"},{"name":"normalized_value","type":"text"},{"name":"reader_type","type":"text"},{"name":"captured_at_client","type":"timestamp with time zone"},{"name":"device_sequence","type":"bigint"},{"name":"quantity","type":"integer"},{"name":"safe_payload","type":"jsonb"},{"name":"error_code","type":"text"},{"name":"receipt_id","type":"uuid"},{"name":"inserted","type":"boolean"},{"name":"is_batch_duplicate","type":"boolean"},{"name":"queue_message_id","type":"bigint"}]}]'::jsonb;
 journal regclass:=to_regclass('private.collection_ingress_typed_point_rollback_v1');saved record;parent_now jsonb;types_now jsonb;item record;identity regprocedure;
 original_now jsonb:='{}'::jsonb;optimized_now jsonb:='{}'::jsonb;body text;n integer;prior_path text:=current_setting('search_path');
BEGIN
 PERFORM set_config('search_path','pg_catalog',true);
 IF NOT EXISTS(SELECT 1 FROM pg_class c WHERE c.oid=to_regclass('private.collection_ingress_typed_rollback_v1') AND c.relkind='r' AND pg_get_userbyid(c.relowner)='postgres' AND c.relrowsecurity AND NOT c.relforcerowsecurity
  AND NOT EXISTS(SELECT 1 FROM aclexplode(coalesce(c.relacl,acldefault('r',c.relowner))) a WHERE a.grantee<>c.relowner)
  AND NOT EXISTS(SELECT 1 FROM pg_policy WHERE polrelid=c.oid) AND NOT EXISTS(SELECT 1 FROM pg_trigger WHERE tgrelid=c.oid AND NOT tgisinternal))
 OR NOT EXISTS(SELECT 1 FROM private.collection_ingress_typed_rollback_v1 WHERE singleton AND md5(optimized->'private.ingest_collection_batch_core_v4(uuid,uuid,jsonb)'->>'definition')=original_contract->'private.ingest_collection_batch_core_v4(uuid,uuid,jsonb)'->>'hash' AND md5(optimized->'private.audit_collection_immediate_release_v1()'->>'definition')=original_contract->'private.audit_collection_immediate_release_v1()'->>'hash') THEN RAISE EXCEPTION 'COLLECTION_TYPED_POINT_PARENT_CHANGED';END IF;
 SELECT jsonb_build_object('row',to_jsonb(t),'columns',(SELECT jsonb_agg(jsonb_build_object('name',a.attname,'type',format_type(a.atttypid,a.atttypmod),'not_null',a.attnotnull,'default',pg_get_expr(d.adbin,d.adrelid)) ORDER BY a.attnum) FROM pg_attribute a LEFT JOIN pg_attrdef d ON d.adrelid=a.attrelid AND d.adnum=a.attnum WHERE a.attrelid='private.collection_ingress_typed_rollback_v1'::regclass AND a.attnum>0 AND NOT a.attisdropped)) INTO parent_now FROM private.collection_ingress_typed_rollback_v1 t WHERE singleton;
 SELECT jsonb_agg(jsonb_build_object('name',n.nspname||'.'||t.typname,'owner',pg_get_userbyid(t.typowner),'acl',to_jsonb(t.typacl),'kind',t.typtype,
  'columns',(SELECT jsonb_agg(jsonb_build_object('name',a.attname,'type',CASE WHEN a.atttypid=to_regtype('private.collection_ingress_input_v4[]') THEN 'private.collection_ingress_input_v4[]' ELSE format_type(a.atttypid,a.atttypmod) END) ORDER BY a.attnum) FROM pg_attribute a WHERE a.attrelid=t.typrelid AND a.attnum>0 AND NOT a.attisdropped)) ORDER BY t.typname)
 INTO types_now FROM pg_type t JOIN pg_namespace n ON n.oid=t.typnamespace WHERE t.oid IN(to_regtype('private.collection_ingress_input_v4'),to_regtype('private.collection_ingress_bundle_v4'));
 IF types_now IS DISTINCT FROM source_types THEN RAISE EXCEPTION 'COLLECTION_TYPED_POINT_TYPES_CHANGED';END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_class c WHERE c.oid=to_regclass('private.collection_immediate_release_snapshot_v1') AND c.relkind='r' AND pg_get_userbyid(c.relowner)='postgres' AND c.relrowsecurity AND NOT c.relforcerowsecurity
  AND NOT EXISTS(SELECT 1 FROM aclexplode(coalesce(c.relacl,acldefault('r',c.relowner))) a WHERE a.grantee<>c.relowner) AND NOT EXISTS(SELECT 1 FROM pg_policy WHERE polrelid=c.oid)) THEN RAISE EXCEPTION 'COLLECTION_TYPED_POINT_RELEASE_PROTECTION_CHANGED';END IF;

 IF journal IS NOT NULL THEN IF NOT EXISTS(SELECT 1 FROM pg_class c WHERE c.oid=journal AND c.relkind='r' AND pg_get_userbyid(c.relowner)='postgres' AND c.relrowsecurity AND NOT c.relforcerowsecurity
 AND NOT EXISTS(SELECT 1 FROM aclexplode(coalesce(c.relacl,acldefault('r',c.relowner))) a WHERE a.grantee<>c.relowner)
 AND NOT EXISTS(SELECT 1 FROM pg_policy WHERE polrelid=c.oid) AND NOT EXISTS(SELECT 1 FROM pg_trigger WHERE tgrelid=c.oid AND NOT tgisinternal))
 OR (SELECT array_agg(a.attname::text||':'||format_type(a.atttypid,a.atttypmod)||':'||a.attnotnull::text ORDER BY a.attnum) FROM pg_attribute a WHERE a.attrelid=journal AND a.attnum>0 AND NOT a.attisdropped)
 IS DISTINCT FROM ARRAY['singleton:boolean:true','original:jsonb:true','optimized:jsonb:true','parent:jsonb:true','old_audit_hash:text:true']::text[]
 OR (SELECT count(*) FROM pg_index i WHERE i.indrelid=journal AND i.indisprimary AND i.indisunique AND i.indkey::text='1')<>1 OR (SELECT count(*) FROM private.collection_ingress_typed_point_rollback_v1)<>1 THEN RAISE EXCEPTION 'COLLECTION_TYPED_POINT_JOURNAL_CHANGED';END IF;
 SELECT * INTO saved FROM private.collection_ingress_typed_point_rollback_v1 WHERE singleton;
 IF saved.singleton IS DISTINCT FROM true OR saved.old_audit_hash IS DISTINCT FROM original_contract->'private.audit_collection_immediate_release_v1()'->>'hash' OR saved.parent IS DISTINCT FROM parent_now THEN RAISE EXCEPTION 'COLLECTION_TYPED_POINT_PARENT_CHANGED';END IF;
 FOR item IN SELECT key,value FROM jsonb_each(original_contract) LOOP
  IF md5(saved.original->item.key->>'definition') IS DISTINCT FROM item.value->>'hash' OR saved.original->item.key->'metadata' IS DISTINCT FROM item.value->'metadata' THEN RAISE EXCEPTION 'COLLECTION_TYPED_POINT_ORIGINAL_CHANGED: %',item.key;END IF;
 END LOOP;
 FOR item IN SELECT key,value FROM jsonb_each(optimized_contract) LOOP
  IF md5(saved.optimized->item.key->>'definition') IS DISTINCT FROM item.value->>'hash' OR saved.optimized->item.key->'metadata' IS DISTINCT FROM item.value->'metadata'
   OR md5(pg_get_functiondef(to_regprocedure(item.key))) IS DISTINCT FROM item.value->>'hash' OR (SELECT jsonb_build_object('owner',pg_get_userbyid(p.proowner),'acl',to_jsonb(p.proacl),'config',to_jsonb(p.proconfig),'definer',p.prosecdef,'volatility',p.provolatile) FROM pg_proc p WHERE p.oid=to_regprocedure(item.key)) IS DISTINCT FROM item.value->'metadata' THEN RAISE EXCEPTION 'COLLECTION_TYPED_POINT_INSTALLATION_CHANGED: %',item.key;END IF;
 END LOOP;
 IF NOT EXISTS(SELECT 1 FROM private.collection_immediate_release_snapshot_v1 WHERE singleton AND expected_audit_function_hash=optimized_contract->'private.audit_collection_immediate_release_v1()'->>'hash') THEN RAISE EXCEPTION 'COLLECTION_TYPED_POINT_RELEASE_CHANGED';END IF; PERFORM set_config('search_path',prior_path,true);RETURN;END IF;
 FOR item IN SELECT key,value FROM jsonb_each(original_contract) LOOP
 identity:=to_regprocedure(item.key);
 IF md5(pg_get_functiondef(identity)) IS DISTINCT FROM item.value->>'hash' OR (SELECT jsonb_build_object('owner',pg_get_userbyid(p.proowner),'acl',to_jsonb(p.proacl),'config',to_jsonb(p.proconfig),'definer',p.prosecdef,'volatility',p.provolatile) FROM pg_proc p WHERE p.oid=identity) IS DISTINCT FROM item.value->'metadata' THEN RAISE EXCEPTION 'COLLECTION_TYPED_POINT_SOURCE_CHANGED: %',item.key;END IF;
 original_now:=original_now||jsonb_build_object(item.key,jsonb_build_object('definition',pg_get_functiondef(identity),'metadata',item.value->'metadata'));
 END LOOP;
 IF NOT EXISTS(SELECT 1 FROM private.collection_immediate_release_snapshot_v1 WHERE singleton AND expected_audit_function_hash=original_contract->'private.audit_collection_immediate_release_v1()'->>'hash') THEN RAISE EXCEPTION 'COLLECTION_TYPED_POINT_RELEASE_CHANGED';END IF;
 CREATE TABLE private.collection_ingress_typed_point_rollback_v1(singleton boolean PRIMARY KEY DEFAULT true CHECK(singleton),original jsonb NOT NULL,optimized jsonb NOT NULL,parent jsonb NOT NULL,old_audit_hash text NOT NULL);
 ALTER TABLE private.collection_ingress_typed_point_rollback_v1 ENABLE ROW LEVEL SECURITY;REVOKE ALL ON private.collection_ingress_typed_point_rollback_v1 FROM PUBLIC,anon,authenticated,service_role;
 body:=pg_get_functiondef('private.ingest_collection_batch_core_v4(uuid,uuid,jsonb)'::regprocedure);
 IF (length(body)-length(replace(body,'      LEFT JOIN sector_workspace.coletas_producao existing ON input.error_code IS NULL
    AND input.receipt_id IS NULL
    AND (
      existing.client_event_id = input.client_event_id
      OR (
        existing.device_id = p_device_id::text
        AND existing.device_sequence = input.device_sequence
      )
    )','')))/length('      LEFT JOIN sector_workspace.coletas_producao existing ON input.error_code IS NULL
    AND input.receipt_id IS NULL
    AND (
      existing.client_event_id = input.client_event_id
      OR (
        existing.device_id = p_device_id::text
        AND existing.device_sequence = input.device_sequence
      )
    )')<>1 THEN RAISE EXCEPTION 'COLLECTION_TYPED_POINT_SHAPE_CHANGED';END IF;
 body:=replace(body,'      LEFT JOIN sector_workspace.coletas_producao existing ON input.error_code IS NULL
    AND input.receipt_id IS NULL
    AND (
      existing.client_event_id = input.client_event_id
      OR (
        existing.device_id = p_device_id::text
        AND existing.device_sequence = input.device_sequence
      )
    )','      LEFT JOIN LATERAL (
        SELECT scoped.* FROM sector_workspace.coletas_producao scoped
        WHERE input.error_code IS NULL AND input.receipt_id IS NULL
          AND (scoped.client_event_id = input.client_event_id
            OR (scoped.device_id = p_device_id::text
              AND scoped.device_sequence = input.device_sequence))
        OFFSET 0
      ) existing ON true');EXECUTE body;
 body:=pg_get_functiondef('private.audit_collection_immediate_release_v1()'::regprocedure);
 IF (length(body)-length(replace(body,'9c8ca3a6a1942824e41e4e22559939de','')))/32<>1 THEN RAISE EXCEPTION 'COLLECTION_TYPED_POINT_AUDIT_SHAPE_CHANGED';END IF;
 body:=replace(body,'9c8ca3a6a1942824e41e4e22559939de','8ae1b641b26af579407148ae393f5eb7');EXECUTE body;
 FOR item IN SELECT key,value FROM jsonb_each(optimized_contract) LOOP
  identity:=to_regprocedure(item.key);
  IF md5(pg_get_functiondef(identity)) IS DISTINCT FROM item.value->>'hash' OR (SELECT jsonb_build_object('owner',pg_get_userbyid(p.proowner),'acl',to_jsonb(p.proacl),'config',to_jsonb(p.proconfig),'definer',p.prosecdef,'volatility',p.provolatile) FROM pg_proc p WHERE p.oid=identity) IS DISTINCT FROM item.value->'metadata' THEN RAISE EXCEPTION 'COLLECTION_TYPED_POINT_REVISED_CHANGED: %',item.key;END IF;
  optimized_now:=optimized_now||jsonb_build_object(item.key,jsonb_build_object('definition',pg_get_functiondef(identity),'metadata',item.value->'metadata'));
 END LOOP;
 INSERT INTO private.collection_ingress_typed_point_rollback_v1 VALUES(true,original_now,optimized_now,parent_now,original_contract->'private.audit_collection_immediate_release_v1()'->>'hash');
 UPDATE private.collection_immediate_release_snapshot_v1 SET expected_audit_function_hash=optimized_contract->'private.audit_collection_immediate_release_v1()'->>'hash' WHERE singleton;GET DIAGNOSTICS n=ROW_COUNT;
 IF n<>1 OR NOT coalesce((private.refresh_collection_immediate_release_snapshot_v1()->>'ready')::boolean,false) THEN RAISE EXCEPTION 'COLLECTION_TYPED_POINT_AUDIT_FAILED';END IF;
 PERFORM set_config('search_path',prior_path,true);
END;$upgrade$;
