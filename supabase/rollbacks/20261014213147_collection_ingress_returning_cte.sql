-- Restore only the exact recorded predecessor; roll this back before progress isolation.
DO $rollback$
DECLARE identity regprocedure:=to_regprocedure('public.ingest_collection_batch_v3(uuid,uuid,jsonb)');
 journal regclass:=to_regclass('private.collection_ingress_returning_rollback_v1');metadata jsonb;saved record;prior record;n integer;
BEGIN
 IF journal IS NULL THEN RETURN;END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_class c WHERE c.oid=journal AND c.relkind='r' AND pg_get_userbyid(c.relowner)='postgres' AND c.relrowsecurity AND NOT c.relforcerowsecurity
 AND NOT EXISTS(SELECT 1 FROM aclexplode(coalesce(c.relacl,acldefault('r',c.relowner))) a WHERE a.grantee<>c.relowner)
 AND NOT EXISTS(SELECT 1 FROM pg_policy WHERE polrelid=c.oid)
 AND NOT EXISTS(SELECT 1 FROM pg_trigger WHERE tgrelid=c.oid AND NOT tgisinternal))
 OR (SELECT array_agg(a.attname::text||':'||format_type(a.atttypid,a.atttypmod)||':'||a.attnotnull::text ORDER BY a.attnum) FROM pg_attribute a WHERE a.attrelid=journal AND a.attnum>0 AND NOT a.attisdropped)
 IS DISTINCT FROM ARRAY['signature:text:true','original_definition:text:true','optimized_definition:text:true','metadata:jsonb:true','source_progress_metadata:jsonb:true']::text[]
 OR (SELECT count(*) FROM pg_index i WHERE i.indrelid=journal AND i.indisprimary AND i.indisunique AND i.indkey::text='1')<>1 THEN RAISE EXCEPTION 'COLLECTION_RETURNING_JOURNAL_CHANGED'; END IF;
 IF identity IS NULL THEN RAISE EXCEPTION 'COLLECTION_RETURNING_ROLLBACK_CHANGED';END IF;
 SELECT jsonb_build_object('owner',proowner,'acl',proacl,'config',proconfig,'definer',prosecdef,'volatility',provolatile) INTO metadata FROM pg_proc WHERE oid=identity;
 IF NOT EXISTS(SELECT 1 FROM pg_class c JOIN pg_attribute a ON a.attrelid=c.oid AND a.attname='id' JOIN pg_attribute b ON b.attrelid=c.oid AND b.attname='client_event_id'
 WHERE c.oid=to_regclass('public.coletas_producao') AND c.relkind='r' AND a.attnotnull AND a.atttypid='uuid'::regtype AND b.attnotnull AND b.atttypid='text'::regtype
 AND EXISTS(SELECT 1 FROM pg_constraint k JOIN pg_index i ON i.indexrelid=k.conindid WHERE k.conrelid=c.oid AND k.contype='p' AND k.conkey=ARRAY[a.attnum]::smallint[] AND NOT k.condeferrable AND k.convalidated AND i.indisvalid AND i.indisready)) THEN RAISE EXCEPTION 'COLLECTION_RETURNING_RECEIPT_MAP_CONSTRAINT_CHANGED';END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_class c WHERE c.oid=to_regclass('private.collection_progress_rollback_v1') AND pg_get_userbyid(c.relowner)='postgres' AND c.relrowsecurity
 AND NOT EXISTS(SELECT 1 FROM aclexplode(coalesce(c.relacl,acldefault('r',c.relowner))) a WHERE a.grantee<>c.relowner)) THEN RAISE EXCEPTION 'COLLECTION_RETURNING_PROGRESS_SOURCE_CHANGED';END IF;
 SELECT count(*) INTO n FROM private.collection_progress_rollback_v1 r WHERE to_regprocedure(r.signature)=identity;
 IF n<>1 THEN RAISE EXCEPTION 'COLLECTION_RETURNING_PROGRESS_SOURCE_CHANGED';END IF;
 SELECT r.original_definition,r.optimized_definition,r.original_metadata INTO prior FROM private.collection_progress_rollback_v1 r WHERE to_regprocedure(r.signature)=identity;
 IF md5(prior.original_definition)<>'ba23b29f2b4d8d77812232c21d676f31' OR md5(prior.optimized_definition)<>'966c6ac9b2d2b149ba0b3760fcee8894'
 OR prior.original_metadata IS DISTINCT FROM metadata-'volatility' THEN RAISE EXCEPTION 'COLLECTION_RETURNING_PROGRESS_SOURCE_CHANGED';END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_proc p WHERE p.oid=identity AND pg_get_userbyid(p.proowner)='postgres' AND p.prosecdef AND p.provolatile='v'
 AND p.proconfig=ARRAY['search_path=pg_catalog, public, private, extensions, pgmq, realtime, pg_temp']::text[]) THEN RAISE EXCEPTION 'COLLECTION_RETURNING_METADATA_CHANGED';END IF;
 EXECUTE 'SELECT count(*) FROM private.collection_ingress_returning_rollback_v1' INTO n;
 IF n<>1 THEN RAISE EXCEPTION 'COLLECTION_RETURNING_JOURNAL_CHANGED';END IF;
 EXECUTE 'SELECT * FROM private.collection_ingress_returning_rollback_v1 WHERE signature=''public.ingest_collection_batch_v3(uuid,uuid,jsonb)''' INTO saved;
 IF saved.signature IS NULL OR md5(saved.original_definition)<>'966c6ac9b2d2b149ba0b3760fcee8894' OR md5(saved.optimized_definition)<>'5fa2889ed2ac10fc5d8384fd2bd30332'
 OR saved.metadata IS DISTINCT FROM metadata OR saved.source_progress_metadata IS DISTINCT FROM prior.original_metadata
 OR pg_get_functiondef(identity) IS DISTINCT FROM saved.optimized_definition THEN RAISE EXCEPTION 'COLLECTION_RETURNING_ROLLBACK_CHANGED';END IF;
 EXECUTE saved.original_definition;
 IF pg_get_functiondef(identity) IS DISTINCT FROM saved.original_definition
 OR (SELECT jsonb_build_object('owner',proowner,'acl',proacl,'config',proconfig,'definer',prosecdef,'volatility',provolatile) FROM pg_proc WHERE oid=identity) IS DISTINCT FROM metadata THEN RAISE EXCEPTION 'COLLECTION_RETURNING_ROLLBACK_CHANGED';END IF;
 DROP TABLE private.collection_ingress_returning_rollback_v1;
END;$rollback$;
