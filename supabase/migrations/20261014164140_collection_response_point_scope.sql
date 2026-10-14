-- Resolve response metadata by primary keys inside the existing scoped views.
CREATE TABLE IF NOT EXISTS private.collection_response_point_rollback_v1(
 signature text PRIMARY KEY,original_definition text NOT NULL,optimized_definition text NOT NULL,
 original_metadata jsonb NOT NULL
);
ALTER TABLE private.collection_response_point_rollback_v1 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.collection_response_point_rollback_v1 FROM PUBLIC,anon,authenticated,service_role;
DO $upgrade$
DECLARE identity regprocedure:='public.ingest_collection_batch_immediate_v3(uuid,uuid,jsonb)'::regprocedure;
 body text:=pg_get_functiondef(identity);saved record;metadata jsonb;
 old_block text:=$old$  LEFT JOIN sector_workspace.production_lots l ON l.id=p.lot_id
  LEFT JOIN sector_workspace.promob_import_batches b ON b.id=p.pcp_import_batch_id
  LEFT JOIN sector_workspace.production_orders o ON o.id=coalesce(p.production_order_id,l.production_order_id,l.order_id)
  LEFT JOIN sector_workspace.cells c ON c.id=r.cell_id$old$;
 new_block text:=$new$  LEFT JOIN LATERAL (SELECT scoped_lot.* FROM sector_workspace.production_lots scoped_lot WHERE scoped_lot.id=p.lot_id OFFSET 0) l ON true
  LEFT JOIN LATERAL (SELECT scoped_batch.* FROM sector_workspace.promob_import_batches scoped_batch WHERE scoped_batch.id=p.pcp_import_batch_id OFFSET 0) b ON true
  LEFT JOIN LATERAL (SELECT coalesce(p.production_order_id,l.production_order_id,l.order_id) AS id OFFSET 0) order_key ON true
  LEFT JOIN LATERAL (SELECT scoped_order.* FROM sector_workspace.production_orders scoped_order WHERE scoped_order.id=order_key.id OFFSET 0) o ON true
  LEFT JOIN LATERAL (SELECT scoped_cell.* FROM sector_workspace.cells scoped_cell WHERE scoped_cell.id=r.cell_id OFFSET 0) c ON true$new$;
BEGIN
 SELECT * INTO saved FROM private.collection_response_point_rollback_v1 WHERE signature=identity::text;
 IF FOUND AND body=saved.optimized_definition THEN RETURN;END IF;
 IF FOUND OR md5(body)<>'994de0bdfe171848e25a83792364f422' THEN RAISE EXCEPTION 'COLLECTION_RESPONSE_POINT_BASELINE_CHANGED';END IF;
 IF strpos(body,old_block)=0 THEN RAISE EXCEPTION 'COLLECTION_RESPONSE_POINT_SHAPE_CHANGED';END IF;
 SELECT jsonb_build_object('owner',proowner,'acl',proacl,'config',proconfig,'definer',prosecdef) INTO metadata FROM pg_proc WHERE oid=identity;
 body:=replace(body,old_block,new_block);
 INSERT INTO private.collection_response_point_rollback_v1 VALUES(identity::text,pg_get_functiondef(identity),body,metadata);
 EXECUTE body;
 IF (SELECT jsonb_build_object('owner',proowner,'acl',proacl,'config',proconfig,'definer',prosecdef) FROM pg_proc WHERE oid=identity)<>metadata THEN RAISE EXCEPTION 'COLLECTION_RESPONSE_POINT_METADATA_CHANGED';END IF;
END;$upgrade$;
DO $audit$
DECLARE identity regprocedure:='private.audit_collection_immediate_release_v1()'::regprocedure;
 body text:=pg_get_functiondef(identity);saved record;metadata jsonb;new_rpc_hash text;
BEGIN
 SELECT * INTO saved FROM private.collection_response_point_rollback_v1 WHERE signature=identity::text;
 IF FOUND AND body=saved.optimized_definition THEN RETURN;END IF;
 IF FOUND OR md5(body)<>'fc333681669ce80bbbe4dbffa47f6dde'
 OR NOT EXISTS(SELECT 1 FROM private.collection_immediate_release_snapshot_v1 WHERE singleton AND expected_audit_function_hash=md5(body))
 THEN RAISE EXCEPTION 'COLLECTION_RESPONSE_POINT_AUDIT_BASELINE_CHANGED';END IF;
 SELECT jsonb_build_object('owner',proowner,'acl',proacl,'config',proconfig,'definer',prosecdef) INTO metadata FROM pg_proc WHERE oid=identity;
 new_rpc_hash:=md5(pg_get_functiondef('public.ingest_collection_batch_immediate_v3(uuid,uuid,jsonb)'::regprocedure));
 IF new_rpc_hash<>'f8b3cda1775339baf99be28a235b4cef' THEN RAISE EXCEPTION 'COLLECTION_RESPONSE_POINT_RPC_HASH_CHANGED';END IF;
 body:=replace(body,'994de0bdfe171848e25a83792364f422',new_rpc_hash);
 INSERT INTO private.collection_response_point_rollback_v1 VALUES(identity::text,pg_get_functiondef(identity),body,metadata);
 EXECUTE body;
 IF (SELECT jsonb_build_object('owner',proowner,'acl',proacl,'config',proconfig,'definer',prosecdef) FROM pg_proc WHERE oid=identity)<>metadata THEN RAISE EXCEPTION 'COLLECTION_RESPONSE_POINT_AUDIT_METADATA_CHANGED';END IF;
 UPDATE private.collection_immediate_release_snapshot_v1 SET expected_audit_function_hash=md5(pg_get_functiondef(identity)) WHERE singleton;
 IF NOT coalesce((private.refresh_collection_immediate_release_snapshot_v1()->>'ready')::boolean,false) THEN RAISE EXCEPTION 'COLLECTION_RESPONSE_POINT_RELEASE_AUDIT_FAILED';END IF;
END;$audit$;
