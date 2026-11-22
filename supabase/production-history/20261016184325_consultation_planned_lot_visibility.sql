-- Migration aplicada em produção (ac-prod) sem arquivo no repositório.
-- Exportada de supabase_migrations.schema_migrations.statements em 2026-11-22.
-- Versão 20261016184325 / nome consultation_planned_lot_visibility. Registro histórico: NÃO reaplicar.

-- Read planned lots through an active piece route, page permission and existing sector/cell scope.
-- No user grants, workflow state, row policies, public ACLs or production records are changed.
SET LOCAL search_path=pg_catalog,public;
SET LOCAL lock_timeout='2s';
SET LOCAL statement_timeout='30s';
DO $patch$
DECLARE identity regprocedure:='public.current_profile_readable_lot_ids()'::regprocedure;
 source text; metadata jsonb; saved record; functions jsonb; n integer;
BEGIN
 SELECT pg_get_functiondef(p.oid),jsonb_build_object('owner',p.proowner,'acl',p.proacl,'config',p.proconfig,'definer',p.prosecdef,'volatility',p.provolatile) INTO source,metadata FROM pg_proc p WHERE p.oid=identity;
 IF NOT private.collection_piece_status_contract_valid_v1() OR NOT private.collection_piece_details_contract_valid_v1() THEN
  RAISE EXCEPTION 'PLANNED_LOT_CONTRACT_CHANGED';
 END IF;
 IF md5(source)='44dea268d17c6c1ea445da5cd3e93c06' THEN RETURN; END IF;
 IF md5(source)<>'c3ccb7a03b2c37fcc7976a3212c7f944' OR NOT coalesce((SELECT pg_get_userbyid(p.proowner)='postgres' AND p.prosecdef AND p.provolatile='s' AND p.proconfig=ARRAY['search_path=pg_catalog, public']::text[] AND p.proacl::text='{postgres=X/postgres,service_role=X/postgres,anon=X/postgres,authenticated=X/postgres}' FROM pg_proc p WHERE p.oid=identity),false) THEN
  RAISE EXCEPTION 'PLANNED_LOT_SOURCE_CHANGED';
 END IF;
 IF md5(pg_get_functiondef('public.can_view_order_consultation()'::regprocedure))<>'81747225a5165a66104b9216bb07a6b5'
 OR md5(pg_get_functiondef('public.canonical_production_stage_name(text)'::regprocedure))<>'97b4732534778afe17b216fc33236695'
 OR md5(pg_get_functiondef('public.normalize_production_name(text)'::regprocedure))<>'a224a5075cc82844f4f357351788bcf9' THEN
  RAISE EXCEPTION 'PLANNED_LOT_DEPENDENCY_CHANGED';
 END IF;
 SELECT contract,envelope INTO saved FROM private.collection_piece_status_scope_contract_v1 WHERE singleton;
 SELECT count(*) INTO n FROM jsonb_array_elements(saved.contract->'functions') WHERE value->>'signature'='public.current_profile_readable_lot_ids()' AND value->>'body_md5'='c3ccb7a03b2c37fcc7976a3212c7f944';
 IF n<>1 THEN RAISE EXCEPTION 'PLANNED_LOT_SCOPE_ENTRY_CHANGED'; END IF;
 EXECUTE $definition$CREATE OR REPLACE FUNCTION public.current_profile_readable_lot_ids()
 RETURNS SETOF uuid
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE allowed_cells text[]; allowed_stages text[];
BEGIN
  IF (SELECT auth.uid()) IS NULL THEN RETURN; END IF;
  IF public.current_profile_has_global_cell_access() THEN
    RETURN QUERY SELECT id FROM sector_workspace.production_lots;
    RETURN;
  END IF;
  allowed_cells := ARRAY(SELECT private.current_profile_authorized_cells());
  allowed_stages := CASE WHEN public.can_view_order_consultation() THEN
    ARRAY(SELECT DISTINCT public.canonical_production_stage_name(name)
      FROM unnest(allowed_cells) AS cells(name)
      WHERE public.canonical_production_stage_name(name) IS NOT NULL)
    ELSE ARRAY[]::text[] END;
  -- Bind the real scope so the planner can choose indexed lookups for one
  -- physical cell instead of a generic plan that scans every station.
  RETURN QUERY EXECUTE $scope$
    WITH allowed AS MATERIALIZED (SELECT unnest($1::text[]) AS name),
    accessible AS (
      SELECT lot.id FROM sector_workspace.production_lots lot JOIN allowed ON allowed.name=lot.current_cell
      UNION
      SELECT item.lot_id FROM sector_workspace.production_lot_items item JOIN allowed ON allowed.name=item.current_cell
      WHERE item.current_cell=ANY($1::text[])
      UNION
      SELECT piece.lot_id FROM sector_workspace.production_pieces piece
      WHERE piece.lot_id IS NOT NULL AND piece.is_active IS TRUE
        AND (piece.status IS NULL OR lower(btrim(piece.status)) NOT IN ('cancelled','canceled','replaced'))
        AND piece.current_stage=ANY($2::text[])
        AND piece.current_stage=ANY(coalesce(piece.route_steps,ARRAY[]::text[]))
      UNION
      SELECT route.lot_id FROM sector_workspace.production_routes route JOIN allowed ON allowed.name=route.cell_name
      UNION
      SELECT reading.lot_id FROM sector_workspace.production_stage_readings reading JOIN allowed ON allowed.name=reading.cell_name
      UNION
      SELECT event.lot_id FROM sector_workspace.production_collection_events event JOIN allowed ON allowed.name=event.cell_name
      UNION
      SELECT lot.id FROM sector_workspace.production_entries entry JOIN allowed ON allowed.name=entry.cell
      JOIN sector_workspace.production_lots lot ON coalesce(lot.production_order_id,lot.order_id)=entry.production_order_id
    )
    SELECT lot.id FROM sector_workspace.production_lots lot JOIN accessible ON accessible.id=lot.id
  $scope$ USING allowed_cells,allowed_stages;
END;
$function$
$definition$;
 IF md5(pg_get_functiondef(identity))<>'44dea268d17c6c1ea445da5cd3e93c06' OR (SELECT jsonb_build_object('owner',p.proowner,'acl',p.proacl,'config',p.proconfig,'definer',p.prosecdef,'volatility',p.provolatile) FROM pg_proc p WHERE p.oid=identity) IS DISTINCT FROM metadata THEN
  RAISE EXCEPTION 'PLANNED_LOT_METADATA_CHANGED';
 END IF;
 SELECT jsonb_agg(CASE WHEN value->>'signature'='public.current_profile_readable_lot_ids()' THEN jsonb_set(value,'{body_md5}',to_jsonb('44dea268d17c6c1ea445da5cd3e93c06'::text)) ELSE value END)
 INTO functions FROM jsonb_array_elements(saved.contract->'functions') ;

  IF EXISTS(SELECT 1 FROM jsonb_array_elements(saved.contract->'functions') x WHERE x->>'signature' IN ('public.can_view_order_consultation()','public.canonical_production_stage_name(text)','public.normalize_production_name(text)')) THEN
   RAISE EXCEPTION 'PLANNED_LOT_DEPENDENCY_ALREADY_SEALED';
  END IF;
  SELECT functions||jsonb_agg(jsonb_build_object('signature',v.signature,'body_md5',md5(pg_get_functiondef(p.oid)),'owner',pg_get_userbyid(p.proowner),'acl',p.proacl,'config',p.proconfig,'definer',p.prosecdef,'volatility',p.provolatile)) INTO functions
  FROM (VALUES ('public.can_view_order_consultation()'),('public.canonical_production_stage_name(text)'),('public.normalize_production_name(text)')) v(signature) JOIN pg_proc p ON p.oid=to_regprocedure(v.signature);

 SELECT jsonb_agg(value ORDER BY value->>'signature') INTO functions FROM jsonb_array_elements(functions);
 UPDATE private.collection_piece_status_scope_contract_v1 SET contract=jsonb_set(contract,'{functions}',functions)
 WHERE singleton AND contract=saved.contract AND envelope=saved.envelope;
 GET DIAGNOSTICS n=ROW_COUNT;
 IF n<>1 THEN RAISE EXCEPTION 'PLANNED_LOT_CONCURRENT_CHANGE'; END IF;
 IF NOT private.collection_piece_status_contract_valid_v1() OR NOT private.collection_piece_details_contract_valid_v1() THEN
  RAISE EXCEPTION 'PLANNED_LOT_POSTFLIGHT_FAILED';
 END IF;
END;$patch$;
