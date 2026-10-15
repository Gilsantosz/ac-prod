-- Keep one materialized, ordered input snapshot without per-request catalog DDL.
CREATE TABLE IF NOT EXISTS private.collection_materialized_input_rollback_v1(
 signature text PRIMARY KEY,original_definition text NOT NULL,optimized_definition text NOT NULL,
 original_metadata jsonb NOT NULL
);
ALTER TABLE private.collection_materialized_input_rollback_v1 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.collection_materialized_input_rollback_v1 FROM PUBLIC,anon,authenticated,service_role;
DO $upgrade$
DECLARE identity regprocedure:='private.process_collection_batch_v3(text,jsonb)'::regprocedure;
 body text:=pg_get_functiondef(identity);saved record;metadata jsonb;
 old_start text:=$old$  CREATE TEMP TABLE pg_temp.collection_v3_decision_input
  ON COMMIT DROP
  AS
  WITH messages AS MATERIALIZED ($old$;
 old_end text:=$old$ production_order ON true;

  FOR v_item IN
    SELECT *
    FROM pg_temp.collection_v3_decision_input
    ORDER BY piece_id NULLS LAST,$old$;
BEGIN
 SELECT * INTO saved FROM private.collection_materialized_input_rollback_v1 WHERE signature=identity::text;
 IF FOUND AND body=saved.optimized_definition THEN RETURN;END IF;
 IF FOUND OR md5(body)<>'5ba3d25246c7a4d071f5c1e4c91d2dbc' THEN RAISE EXCEPTION 'COLLECTION_MATERIALIZED_INPUT_BASELINE_CHANGED';END IF;
 IF strpos(body,old_start)=0 OR strpos(body,old_end)=0 THEN RAISE EXCEPTION 'COLLECTION_MATERIALIZED_INPUT_SHAPE_CHANGED';END IF;
 SELECT jsonb_build_object('owner',proowner,'acl',proacl,'config',proconfig,'definer',prosecdef) INTO metadata FROM pg_proc WHERE oid=identity;
 body:=replace(body,old_start,$new$  FOR v_item IN
    WITH decision_input AS MATERIALIZED (
  WITH messages AS MATERIALIZED ($new$);
 body:=replace(body,old_end,$new$ production_order ON true
    )
    SELECT *
    FROM decision_input
    ORDER BY piece_id NULLS LAST,$new$);
 INSERT INTO private.collection_materialized_input_rollback_v1 VALUES(identity::text,pg_get_functiondef(identity),body,metadata);
 EXECUTE body;
 IF (SELECT jsonb_build_object('owner',proowner,'acl',proacl,'config',proconfig,'definer',prosecdef) FROM pg_proc WHERE oid=identity)<>metadata THEN RAISE EXCEPTION 'COLLECTION_MATERIALIZED_INPUT_METADATA_CHANGED';END IF;
END;$upgrade$;
