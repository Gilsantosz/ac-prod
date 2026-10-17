-- Only metadata/no-op updates skip synchronization. Every change to a
-- productive field, INSERT, auth guard, row policy and audit stays in place.
SET LOCAL lock_timeout='2s';
DO $migration$
DECLARE identity regprocedure:='public.sync_production_lot_item_to_piece()'::regprocedure;
 source text:=pg_get_functiondef(identity);metadata jsonb;
BEGIN
 IF md5(source)='57b4c558cad08506fdfd92f463702029' THEN RETURN;END IF;
 IF md5(source)<>'4d82ca37ec19e432c7209ca04fc4d6e2' THEN RAISE EXCEPTION 'PCP_IMAGE_STATE_SOURCE_CHANGED';END IF;
 SELECT jsonb_build_object('owner',proowner,'acl',proacl,'config',proconfig,'definer',prosecdef,'volatility',provolatile)
 INTO metadata FROM pg_proc WHERE oid=identity;
 source:=replace(source,$old$BEGIN
  -- Busca o production_order_id do lote pai$old$,$new$BEGIN
  -- B1/image metadata is not a production transition. In particular, do not
  -- turn planned/completed pieces into in_progress or refresh their whole batch.
  IF TG_OP='UPDATE' AND
     (to_jsonb(NEW)-ARRAY['edge_meters','updated_at']) IS NOT DISTINCT FROM
     (to_jsonb(OLD)-ARRAY['edge_meters','updated_at']) THEN
    RETURN NEW;
  END IF;
  -- Busca o production_order_id do lote pai$new$);
 EXECUTE source;
 IF md5(pg_get_functiondef(identity))<>'57b4c558cad08506fdfd92f463702029' OR
 (SELECT jsonb_build_object('owner',proowner,'acl',proacl,'config',proconfig,'definer',prosecdef,'volatility',provolatile) FROM pg_proc WHERE oid=identity) IS DISTINCT FROM metadata THEN
 RAISE EXCEPTION 'PCP_IMAGE_STATE_POSTFLIGHT_FAILED';END IF;
END;$migration$;
