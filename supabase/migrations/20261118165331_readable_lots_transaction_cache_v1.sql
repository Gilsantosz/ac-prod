-- Lotes visíveis por perfil: a regra de leitura de peças, lotes e pedidos chama
-- public.current_profile_readable_lot_ids() uma vez por comando. Uma consulta
-- de lote executa vários comandos na mesma requisição e recalculava o mesmo
-- conjunto (~300 ms para perfis sem acesso global) em cada um deles, chegando ao
-- limite de 8 s durante a aplicação de CSVs. O cálculo original fica intacto em
-- uma função interna; a função pública reutiliza o resultado dentro da mesma
-- transação enquanto ela não gravou nada (gravações podem mover lotes de célula).
SET LOCAL lock_timeout='1s';
SET LOCAL statement_timeout='20s';
DO $preflight$
DECLARE d text;
BEGIN
 SELECT pg_get_functiondef(oid) INTO d FROM pg_proc WHERE oid='public.current_profile_readable_lot_ids()'::regprocedure;
 IF md5(d)<>'73f7e7bb6016d47b0d343ce9291c1be5' OR NOT private.file_job_context_trusted_v1()
 THEN RAISE EXCEPTION 'READABLE_LOTS_CACHE_V1_BASELINE_DRIFT'; END IF;
 IF to_regprocedure('private.current_profile_readable_lot_ids_uncached_v1()') IS NOT NULL
 THEN RAISE EXCEPTION 'READABLE_LOTS_CACHE_V1_ALREADY_APPLIED'; END IF;
 IF NOT EXISTS(SELECT 1 FROM private.file_job_function_journal_v1 WHERE identity='public.current_profile_readable_lot_ids()' AND after_hash=md5(d))
 OR NOT EXISTS(SELECT 1 FROM private.collection_piece_status_scope_contract_v1 s CROSS JOIN LATERAL jsonb_array_elements(s.contract->'functions') e
  WHERE s.singleton AND e->>'signature'='public.current_profile_readable_lot_ids()' AND e->>'body_md5'=md5(d))
 THEN RAISE EXCEPTION 'READABLE_LOTS_CACHE_V1_SEAL_DRIFT'; END IF;
 INSERT INTO private.file_job_contract_journal_v1(name,before_snapshot)
 VALUES('readable_lots_transaction_cache_v1',jsonb_build_object('definition',d,'definition_md5',md5(d)));
END $preflight$;

-- Cálculo original, sem nenhuma alteração de regra.
CREATE FUNCTION private.current_profile_readable_lot_ids_uncached_v1()
 RETURNS SETOF uuid
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
 SET plan_cache_mode TO 'force_generic_plan'
AS $function$
DECLARE allowed_cells text[]; allowed_stages text[];
BEGIN
  IF (SELECT private.file_job_actor_v1()) IS NULL THEN RETURN; END IF;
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
  RETURN QUERY 
WITH scoped_lots AS MATERIALIZED (SELECT id,current_cell,pcp_import_batch_id,production_order_id,order_id FROM sector_workspace.production_lots),
 allowed AS MATERIALIZED (SELECT unnest(allowed_cells) AS name),
 allowed_entries AS MATERIALIZED (SELECT DISTINCT production_order_id FROM sector_workspace.production_entries WHERE cell=ANY(allowed_cells)),
route_types AS MATERIALIZED (SELECT DISTINCT piece.route_steps FROM public.production_pieces piece JOIN scoped_lots lot ON lot.id=piece.lot_id WHERE piece.is_active IS TRUE AND piece.status='completed' AND piece.packaging_status='packed'),
prefix_types AS MATERIALIZED (SELECT DISTINCT route_steps[1:position] route_prefix FROM route_types CROSS JOIN LATERAL generate_series(1,cardinality(route_steps)) n(position)),
prefixes AS MATERIALIZED (SELECT route_prefix,ARRAY(SELECT public.normalize_route_step_code(step) FROM unnest(route_prefix) step) codes,ARRAY(SELECT public.canonical_production_stage_name(step) FROM unnest(route_prefix) step) stages FROM prefix_types),
 direct_access AS MATERIALIZED (
      SELECT lot.id FROM scoped_lots lot JOIN allowed ON allowed.name=lot.current_cell WHERE lot.current_cell=ANY(allowed_cells)
      UNION
      SELECT item.lot_id FROM sector_workspace.production_lot_items item JOIN allowed ON allowed.name=item.current_cell
      WHERE item.current_cell=ANY(allowed_cells)
UNION
SELECT route.lot_id FROM sector_workspace.production_routes route JOIN allowed ON allowed.name=route.cell_name WHERE route.cell_name=ANY(allowed_cells)
      UNION
      SELECT reading.lot_id FROM sector_workspace.production_stage_readings reading JOIN allowed ON allowed.name=reading.cell_name WHERE reading.cell_name=ANY(allowed_cells)
      UNION
      SELECT event.lot_id FROM sector_workspace.production_collection_events event JOIN allowed ON allowed.name=event.cell_name WHERE event.cell_name=ANY(allowed_cells)
      UNION
      SELECT lot.id FROM scoped_lots lot JOIN allowed_entries entry ON coalesce(lot.production_order_id,lot.order_id)=entry.production_order_id
)
SELECT planned.id FROM scoped_lots planned
LEFT JOIN private.ws_ownership parent_scope ON parent_scope.relation_name='production_lots' AND parent_scope.resource_id=planned.id::text
WHERE planned.id IN(SELECT id FROM direct_access)
 OR (parent_scope.sector_id IS NOT NULL AND nullif(btrim(planned.current_cell),'') IS NULL AND (EXISTS (
          SELECT 1 FROM public.production_pieces piece
          JOIN private.ws_ownership piece_scope
            ON piece_scope.relation_name='production_pieces' AND piece_scope.resource_id=piece.id::text
            AND piece_scope.sector_id=parent_scope.sector_id
          WHERE piece.lot_id=planned.id AND piece.is_active IS TRUE
            AND (piece.status IS NULL OR lower(btrim(piece.status)) NOT IN ('cancelled','canceled','replaced'))
            AND piece.current_stage=ANY(allowed_stages)
            AND piece.current_stage=ANY(coalesce(piece.route_steps,ARRAY[]::text[]))
        ) OR EXISTS (
          SELECT 1 FROM public.production_pieces piece
          JOIN private.ws_ownership piece_scope
            ON piece_scope.relation_name='production_pieces' AND piece_scope.resource_id=piece.id::text
            AND piece_scope.sector_id=parent_scope.sector_id
          JOIN private.external_packaging_decisions decision
            ON decision.piece_id=piece.id AND decision.processed AND decision.action='complete' AND decision.result='externally_completed'
          JOIN LATERAL (SELECT codes,stages FROM prefixes WHERE route_prefix=decision.route_prefix OFFSET 0) normalized ON true
          JOIN private.external_packaging_imports imported
            ON imported.id=decision.import_id AND imported.state='completed'
            AND imported.batch_id=piece.pcp_import_batch_id AND imported.batch_id=planned.pcp_import_batch_id
            AND imported.sector_id=parent_scope.sector_id
          JOIN public.production_pieces original ON original.id=decision.root_piece_id
            AND original.pcp_import_batch_id=imported.batch_id AND original.lot_id=planned.id
          JOIN private.ws_ownership original_scope
            ON original_scope.relation_name='production_pieces' AND original_scope.resource_id=original.id::text
            AND original_scope.sector_id=parent_scope.sector_id
          WHERE piece.lot_id=planned.id AND piece.is_active IS TRUE
            AND piece.status='completed' AND piece.packaging_status='packed'
            AND cardinality(decision.route_prefix)>0
            AND piece.route_steps[1:cardinality(decision.route_prefix)]=decision.route_prefix
            AND normalized.codes[cardinality(decision.route_prefix)]='packaging'
            AND NOT EXISTS (
              SELECT 1 FROM unnest(decision.route_prefix) WITH ORDINALITY prefix(step,position)
              WHERE normalized.codes[prefix.position]='shipping'
                OR NOT (prefix.step=ANY(coalesce(piece.completed_steps,ARRAY[]::text[])))
                OR NOT EXISTS (
                  SELECT 1 FROM private.external_packaging_evidence evidence
                  WHERE evidence.import_id=imported.id AND evidence.piece_id=piece.id
                    AND evidence.step_code=normalized.codes[prefix.position]
                )
            )
            AND EXISTS (
              SELECT 1 FROM unnest(coalesce(original.route_steps,ARRAY[]::text[])) route(step)
              WHERE public.canonical_production_stage_name(route.step)=ANY(allowed_stages)
                AND public.canonical_production_stage_name(route.step)=ANY(normalized.stages)
            )
        )))
  ;
END;
$function$
;
REVOKE ALL ON FUNCTION private.current_profile_readable_lot_ids_uncached_v1() FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.current_profile_readable_lot_ids()
 RETURNS SETOF uuid
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
 SET plan_cache_mode TO 'force_generic_plan'
AS $function$
DECLARE actor uuid; scope_key text; cached text; ids uuid[];
BEGIN
  actor := (SELECT private.file_job_actor_v1());
  IF actor IS NULL THEN RETURN; END IF;
  -- Uma transação que já gravou pode ter mudado células ou permissões: recalcula.
  IF pg_current_xact_id_if_assigned() IS NOT NULL THEN
    RETURN QUERY SELECT private.current_profile_readable_lot_ids_uncached_v1();
    RETURN;
  END IF;
  -- A chave amarra o resultado ao usuário, ao setor pedido e a esta transação.
  scope_key := concat_ws('|', actor, coalesce((SELECT private.ws_requested_sector())::text, '-'),
    pg_backend_pid(), (extract(epoch FROM transaction_timestamp()) * 1000000)::bigint);
  cached := current_setting('leoflow.readable_lot_ids_v1', true);
  IF cached IS NOT NULL AND starts_with(cached, scope_key || '=') THEN
    RETURN QUERY SELECT unnest(string_to_array(substr(cached, length(scope_key) + 2), ',')::uuid[]);
    RETURN;
  END IF;
  ids := ARRAY(SELECT private.current_profile_readable_lot_ids_uncached_v1());
  PERFORM set_config('leoflow.readable_lot_ids_v1', scope_key || '=' || array_to_string(ids, ','), true);
  RETURN QUERY SELECT unnest(ids);
END;
$function$
;

DO $seal$
DECLARE d text; inner_def text; entries jsonb;
BEGIN
 SELECT pg_get_functiondef(oid) INTO d FROM pg_proc WHERE oid='public.current_profile_readable_lot_ids()'::regprocedure;
 SELECT pg_get_functiondef(oid) INTO inner_def FROM pg_proc WHERE oid='private.current_profile_readable_lot_ids_uncached_v1()'::regprocedure;
 UPDATE private.file_job_function_journal_v1 SET after_hash=md5(d) WHERE identity='public.current_profile_readable_lot_ids()';
 -- Atualiza somente a entrada desta função e acrescenta a função interna no
 -- contrato de leitura de peças, na ordem e no formato do validador.
 SELECT jsonb_agg(entry ORDER BY entry->>'signature') INTO entries FROM (
  SELECT CASE WHEN e->>'signature'='public.current_profile_readable_lot_ids()'
   THEN jsonb_set(e,'{body_md5}',to_jsonb(md5(d))) ELSE e END entry
  FROM private.collection_piece_status_scope_contract_v1 s CROSS JOIN LATERAL jsonb_array_elements(s.contract->'functions') e WHERE s.singleton
  UNION ALL
  SELECT jsonb_build_object('signature','private.current_profile_readable_lot_ids_uncached_v1()','body_md5',md5(inner_def),
   'owner',pg_get_userbyid(p.proowner),'acl',p.proacl,'config',p.proconfig,'definer',p.prosecdef,'volatility',p.provolatile)
  FROM pg_proc p WHERE p.oid='private.current_profile_readable_lot_ids_uncached_v1()'::regprocedure) items;
 UPDATE private.collection_piece_status_scope_contract_v1 SET contract=jsonb_set(contract,'{functions}',entries) WHERE singleton;
 UPDATE private.file_job_contract_journal_v1 SET after_snapshot=jsonb_build_object('definition',d,'definition_md5',md5(d),
  'inner_definition_md5',md5(inner_def)) WHERE name='readable_lots_transaction_cache_v1';
 IF NOT private.file_job_context_trusted_v1() THEN RAISE EXCEPTION 'READABLE_LOTS_CACHE_V1_CONTEXT_DRIFT'; END IF;
END $seal$;
