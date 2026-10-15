-- Keep receipt insertion and all guards; eliminate its private RETURNING staging table.
DO $upgrade$
DECLARE identity regprocedure:='public.ingest_collection_batch_v3(uuid,uuid,jsonb)'::regprocedure;
 body text:=pg_get_functiondef(identity);revised text;metadata jsonb;saved record;prior record;n integer;
 journal regclass:=to_regclass('private.collection_ingress_returning_rollback_v1');
 needle text:=$old$  CREATE TEMP TABLE pg_temp.collection_v3_inserted (
    receipt_id uuid PRIMARY KEY,
    client_event_id text NOT NULL
  ) ON COMMIT DROP;

  WITH inserted AS (
    INSERT INTO public.coletas_producao (
      client_event_id,
      tag_lida,
      timestamp_leitura,
      status_sincronizacao,
      event_kind,
      reader_type,
      device_id,
      device_sequence,
      batch_id,
      batch_sequence,
      payload,
      auth_user_id,
      pipeline_version,
      captured_at_client,
      received_at_db,
      enqueued_at,
      source_mode,
      operator_session_id,
      operator_id,
      cell_id,
      machine_id,
      app_version,
      queue_name
    )
    SELECT
      input.client_event_id,
      input.normalized_value,
      input.captured_at_client,
      'recebida',
      'production_stage',
      input.reader_type,
      p_device_id::text,
      input.device_sequence,
      p_batch_id,
      input.ordinal - 1,
      input.safe_payload,
      v_auth_user_id,
      3,
      input.captured_at_client,
      v_now,
      v_now,
      v_source_mode,
      v_session.id,
      v_session.operator_id,
      v_session.cell_id,
      v_session.machine_id,
      v_app_version,
      v_queue_name
    FROM pg_temp.collection_v3_ingress_input input
    WHERE input.error_code IS NULL
      AND input.receipt_id IS NULL
      AND input.is_batch_duplicate IS FALSE
    ORDER BY input.ordinal
    ON CONFLICT DO NOTHING
    RETURNING id, client_event_id
  )
  INSERT INTO pg_temp.collection_v3_inserted (receipt_id, client_event_id)
  SELECT inserted.id, inserted.client_event_id
  FROM inserted;

  UPDATE pg_temp.collection_v3_ingress_input input
  SET receipt_id = inserted.receipt_id,
      inserted = true
  FROM pg_temp.collection_v3_inserted inserted
  WHERE inserted.client_event_id = input.client_event_id
    AND input.is_batch_duplicate IS FALSE;$old$;
 replacement text:=$new$  WITH inserted AS (
    INSERT INTO public.coletas_producao (
      client_event_id,
      tag_lida,
      timestamp_leitura,
      status_sincronizacao,
      event_kind,
      reader_type,
      device_id,
      device_sequence,
      batch_id,
      batch_sequence,
      payload,
      auth_user_id,
      pipeline_version,
      captured_at_client,
      received_at_db,
      enqueued_at,
      source_mode,
      operator_session_id,
      operator_id,
      cell_id,
      machine_id,
      app_version,
      queue_name
    )
    SELECT
      input.client_event_id,
      input.normalized_value,
      input.captured_at_client,
      'recebida',
      'production_stage',
      input.reader_type,
      p_device_id::text,
      input.device_sequence,
      p_batch_id,
      input.ordinal - 1,
      input.safe_payload,
      v_auth_user_id,
      3,
      input.captured_at_client,
      v_now,
      v_now,
      v_source_mode,
      v_session.id,
      v_session.operator_id,
      v_session.cell_id,
      v_session.machine_id,
      v_app_version,
      v_queue_name
    FROM pg_temp.collection_v3_ingress_input input
    WHERE input.error_code IS NULL
      AND input.receipt_id IS NULL
      AND input.is_batch_duplicate IS FALSE
    ORDER BY input.ordinal
    ON CONFLICT DO NOTHING
    RETURNING id, client_event_id
  )
  SELECT coalesce(jsonb_agg(jsonb_build_object(
    'receipt_id', inserted.id, 'client_event_id', inserted.client_event_id
  )), '[]'::jsonb)
  INTO v_inserted_receipts
  FROM inserted;

  UPDATE pg_temp.collection_v3_ingress_input input
  SET receipt_id = inserted.receipt_id,
      inserted = true
  FROM jsonb_to_recordset(v_inserted_receipts) AS inserted(receipt_id uuid, client_event_id text)
  WHERE inserted.client_event_id = input.client_event_id
    AND input.is_batch_duplicate IS FALSE;$new$;
 declaration text:='  v_results jsonb;';
BEGIN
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
 IF journal IS NOT NULL THEN
 IF NOT EXISTS(SELECT 1 FROM pg_class c WHERE c.oid=journal AND c.relkind='r' AND pg_get_userbyid(c.relowner)='postgres' AND c.relrowsecurity AND NOT c.relforcerowsecurity
 AND NOT EXISTS(SELECT 1 FROM aclexplode(coalesce(c.relacl,acldefault('r',c.relowner))) a WHERE a.grantee<>c.relowner)
 AND NOT EXISTS(SELECT 1 FROM pg_policy WHERE polrelid=c.oid)
 AND NOT EXISTS(SELECT 1 FROM pg_trigger WHERE tgrelid=c.oid AND NOT tgisinternal))
 OR (SELECT array_agg(a.attname::text||':'||format_type(a.atttypid,a.atttypmod)||':'||a.attnotnull::text ORDER BY a.attnum) FROM pg_attribute a WHERE a.attrelid=journal AND a.attnum>0 AND NOT a.attisdropped)
 IS DISTINCT FROM ARRAY['signature:text:true','original_definition:text:true','optimized_definition:text:true','metadata:jsonb:true','source_progress_metadata:jsonb:true']::text[]
 OR (SELECT count(*) FROM pg_index i WHERE i.indrelid=journal AND i.indisprimary AND i.indisunique AND i.indkey::text='1')<>1 THEN RAISE EXCEPTION 'COLLECTION_RETURNING_JOURNAL_CHANGED'; END IF;
 EXECUTE 'SELECT count(*) FROM private.collection_ingress_returning_rollback_v1' INTO n;
 IF n<>1 THEN RAISE EXCEPTION 'COLLECTION_RETURNING_JOURNAL_CHANGED';END IF;
 EXECUTE 'SELECT * FROM private.collection_ingress_returning_rollback_v1 WHERE signature=''public.ingest_collection_batch_v3(uuid,uuid,jsonb)''' INTO saved;
 IF saved.signature IS NULL OR md5(saved.original_definition)<>'966c6ac9b2d2b149ba0b3760fcee8894' OR md5(saved.optimized_definition)<>'5fa2889ed2ac10fc5d8384fd2bd30332'
 OR saved.metadata IS DISTINCT FROM metadata OR saved.source_progress_metadata IS DISTINCT FROM prior.original_metadata
 OR body IS DISTINCT FROM saved.optimized_definition THEN RAISE EXCEPTION 'COLLECTION_RETURNING_INSTALLATION_CHANGED';END IF;
 RETURN;
 END IF;
 IF md5(body)<>'966c6ac9b2d2b149ba0b3760fcee8894' OR body IS DISTINCT FROM prior.optimized_definition THEN RAISE EXCEPTION 'COLLECTION_RETURNING_BASELINE_CHANGED';END IF;
 IF (length(body)-length(replace(body,needle,'')))/length(needle)<>1 OR (length(body)-length(replace(body,declaration,'')))/length(declaration)<>1 THEN RAISE EXCEPTION 'COLLECTION_RETURNING_SHAPE_CHANGED';END IF;
 revised:=replace(replace(body,needle,replacement),declaration,declaration||chr(10)||'  v_inserted_receipts jsonb;');
 IF md5(revised)<>'5fa2889ed2ac10fc5d8384fd2bd30332' THEN RAISE EXCEPTION 'COLLECTION_RETURNING_REVISED_CHANGED';END IF;
 CREATE TABLE private.collection_ingress_returning_rollback_v1(signature text PRIMARY KEY,original_definition text NOT NULL,optimized_definition text NOT NULL,metadata jsonb NOT NULL,source_progress_metadata jsonb NOT NULL);
 ALTER TABLE private.collection_ingress_returning_rollback_v1 ENABLE ROW LEVEL SECURITY;
 REVOKE ALL ON private.collection_ingress_returning_rollback_v1 FROM PUBLIC,anon,authenticated,service_role;
 INSERT INTO private.collection_ingress_returning_rollback_v1 VALUES('public.ingest_collection_batch_v3(uuid,uuid,jsonb)',body,revised,metadata,prior.original_metadata);
 EXECUTE revised;
 IF pg_get_functiondef(identity) IS DISTINCT FROM revised
 OR (SELECT jsonb_build_object('owner',proowner,'acl',proacl,'config',proconfig,'definer',prosecdef,'volatility',provolatile) FROM pg_proc WHERE oid=identity) IS DISTINCT FROM metadata THEN RAISE EXCEPTION 'COLLECTION_RETURNING_METADATA_CHANGED';END IF;
END;$upgrade$;
