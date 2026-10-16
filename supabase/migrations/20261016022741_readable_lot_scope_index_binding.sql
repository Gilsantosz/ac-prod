-- Bind the existing authorized cell array before the security-barrier view scan.
-- The equality is already required by the JOIN. No permission, view, RLS or ACL changes.
-- Update only its fingerprint in the status contract; the details contract is unchanged.
SET LOCAL search_path=pg_catalog,public;
SET LOCAL lock_timeout='2s';
SET LOCAL statement_timeout='30s';
DO $patch$
DECLARE identity regprocedure:='public.current_profile_readable_lot_ids()'::regprocedure;
 source text; revised text; metadata jsonb; saved record; journal regclass; item jsonb; functions jsonb; n integer;
BEGIN
 SELECT pg_get_functiondef(p.oid),jsonb_build_object('owner',p.proowner,'acl',p.proacl,'config',p.proconfig,'definer',p.prosecdef,'volatility',p.provolatile)
 INTO source,metadata FROM pg_proc p WHERE p.oid=identity;
 IF NOT coalesce((SELECT pg_get_userbyid(p.proowner)='postgres' AND p.prosecdef AND p.provolatile='s' AND p.proconfig=ARRAY['search_path=pg_catalog, public']::text[] AND p.proacl::text='{postgres=X/postgres,service_role=X/postgres,anon=X/postgres,authenticated=X/postgres}' FROM pg_proc p WHERE p.oid=identity),false)
 OR NOT private.collection_piece_status_contract_valid_v1()
 OR NOT private.collection_piece_details_contract_valid_v1() THEN
  RAISE EXCEPTION 'READABLE_LOT_SCOPE_CONTRACT_CHANGED';
 END IF;
 IF md5(source)='c3ccb7a03b2c37fcc7976a3212c7f944' THEN RETURN;END IF;
 IF md5(source)<>'689cc27ef530c43a6e8554e9e81a4183' THEN RAISE EXCEPTION 'READABLE_LOT_SCOPE_SOURCE_CHANGED';END IF;
 -- Verify the sealed status source before changing the function or its fingerprint.
 FOREACH journal IN ARRAY ARRAY['private.collection_piece_status_scope_contract_v1'::regclass] LOOP
  EXECUTE format('SELECT contract,envelope FROM %s WHERE singleton',journal) INTO saved;
  SELECT count(*),min(value::text)::jsonb INTO n,item FROM jsonb_array_elements(saved.contract->'functions') WHERE value->>'signature'='public.current_profile_readable_lot_ids()';
  IF n<>1 OR item->>'body_md5'<>'689cc27ef530c43a6e8554e9e81a4183' THEN RAISE EXCEPTION 'READABLE_LOT_SCOPE_ENTRY_CHANGED';END IF;
 END LOOP;
 revised:=replace(source,$before$SELECT item.lot_id FROM sector_workspace.production_lot_items item JOIN allowed ON allowed.name=item.current_cell$before$,$after$SELECT item.lot_id FROM sector_workspace.production_lot_items item JOIN allowed ON allowed.name=item.current_cell
      WHERE item.current_cell=ANY($1::text[])$after$);
 IF revised=source THEN RAISE EXCEPTION 'READABLE_LOT_SCOPE_BINDING_MISSING';END IF;
 EXECUTE revised;
 IF md5(pg_get_functiondef(identity))<>'c3ccb7a03b2c37fcc7976a3212c7f944' OR
 (SELECT jsonb_build_object('owner',p.proowner,'acl',p.proacl,'config',p.proconfig,'definer',p.prosecdef,'volatility',p.provolatile) FROM pg_proc p WHERE p.oid=identity) IS DISTINCT FROM metadata THEN
  RAISE EXCEPTION 'READABLE_LOT_SCOPE_METADATA_CHANGED';
 END IF;
 FOREACH journal IN ARRAY ARRAY['private.collection_piece_status_scope_contract_v1'::regclass] LOOP
  EXECUTE format('SELECT contract,envelope FROM %s WHERE singleton',journal) INTO saved;
  SELECT jsonb_agg(CASE WHEN value->>'signature'='public.current_profile_readable_lot_ids()' THEN jsonb_set(value,'{body_md5}',to_jsonb('c3ccb7a03b2c37fcc7976a3212c7f944'::text)) ELSE value END ORDER BY ordinal)
   INTO functions FROM jsonb_array_elements(saved.contract->'functions') WITH ORDINALITY AS entries(value,ordinal);
  EXECUTE format('UPDATE %s SET contract=jsonb_set(contract,''{functions}'',$1) WHERE singleton AND contract=$2 AND envelope=$3',journal)
   USING functions,saved.contract,saved.envelope;
  GET DIAGNOSTICS n=ROW_COUNT;
  IF n<>1 THEN RAISE EXCEPTION 'READABLE_LOT_SCOPE_CONCURRENT_CHANGE';END IF;
 END LOOP;
 IF NOT private.collection_piece_status_contract_valid_v1() OR NOT private.collection_piece_details_contract_valid_v1() THEN
  RAISE EXCEPTION 'READABLE_LOT_SCOPE_POSTFLIGHT_FAILED';
 END IF;
END;$patch$;
