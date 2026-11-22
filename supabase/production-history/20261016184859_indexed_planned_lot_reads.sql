-- Migration aplicada em produção (ac-prod) sem arquivo no repositório.
-- Exportada de supabase_migrations.schema_migrations.statements em 2026-11-22.
-- Versão 20261016184859 / nome indexed_planned_lot_reads. Registro histórico: NÃO reaplicar.

-- Consult only explicitly owned planned pieces of an already authorized parent lot.
-- Avoid scanning the sector's unowned-piece inference branch for each permission check.
-- No user grants, public ACLs, policies or production workflow records are changed.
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
 IF md5(source)='cbeccbbf968b7e613273d0025243004b' THEN RETURN;END IF;
 IF md5(source)<>'44dea268d17c6c1ea445da5cd3e93c06' THEN RAISE EXCEPTION 'READABLE_LOT_SCOPE_SOURCE_CHANGED';END IF;
 -- Verify the sealed status source before changing the function or its fingerprint.
 FOREACH journal IN ARRAY ARRAY['private.collection_piece_status_scope_contract_v1'::regclass] LOOP
  EXECUTE format('SELECT contract,envelope FROM %s WHERE singleton',journal) INTO saved;
  SELECT count(*),min(value::text)::jsonb INTO n,item FROM jsonb_array_elements(saved.contract->'functions') WHERE value->>'signature'='public.current_profile_readable_lot_ids()';
  IF n<>1 OR item->>'body_md5'<>'44dea268d17c6c1ea445da5cd3e93c06' THEN RAISE EXCEPTION 'READABLE_LOT_SCOPE_ENTRY_CHANGED';END IF;
 END LOOP;
 revised:=replace(source,$before$      SELECT piece.lot_id FROM sector_workspace.production_pieces piece
      WHERE piece.lot_id IS NOT NULL AND piece.is_active IS TRUE
        AND (piece.status IS NULL OR lower(btrim(piece.status)) NOT IN ('cancelled','canceled','replaced'))
        AND piece.current_stage=ANY($2::text[])
        AND piece.current_stage=ANY(coalesce(piece.route_steps,ARRAY[]::text[]))$before$,$after$      SELECT planned.id FROM sector_workspace.production_lots planned
      JOIN private.ws_ownership parent_scope
        ON parent_scope.relation_name='production_lots' AND parent_scope.resource_id=planned.id::text
      WHERE nullif(btrim(planned.current_cell),'') IS NULL
        AND EXISTS (
          SELECT 1 FROM public.production_pieces piece
          JOIN private.ws_ownership piece_scope
            ON piece_scope.relation_name='production_pieces' AND piece_scope.resource_id=piece.id::text
            AND piece_scope.sector_id=parent_scope.sector_id
          WHERE piece.lot_id=planned.id AND piece.is_active IS TRUE
            AND (piece.status IS NULL OR lower(btrim(piece.status)) NOT IN ('cancelled','canceled','replaced'))
            AND piece.current_stage=ANY($2::text[])
            AND piece.current_stage=ANY(coalesce(piece.route_steps,ARRAY[]::text[]))
        )$after$);
 IF revised=source THEN RAISE EXCEPTION 'READABLE_LOT_SCOPE_BINDING_MISSING';END IF;
 EXECUTE revised;
 IF md5(pg_get_functiondef(identity))<>'cbeccbbf968b7e613273d0025243004b' OR
 (SELECT jsonb_build_object('owner',p.proowner,'acl',p.proacl,'config',p.proconfig,'definer',p.prosecdef,'volatility',p.provolatile) FROM pg_proc p WHERE p.oid=identity) IS DISTINCT FROM metadata THEN
  RAISE EXCEPTION 'READABLE_LOT_SCOPE_METADATA_CHANGED';
 END IF;
 FOREACH journal IN ARRAY ARRAY['private.collection_piece_status_scope_contract_v1'::regclass] LOOP
  EXECUTE format('SELECT contract,envelope FROM %s WHERE singleton',journal) INTO saved;
  SELECT jsonb_agg(CASE WHEN value->>'signature'='public.current_profile_readable_lot_ids()' THEN jsonb_set(value,'{body_md5}',to_jsonb('cbeccbbf968b7e613273d0025243004b'::text)) ELSE value END ORDER BY ordinal)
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
