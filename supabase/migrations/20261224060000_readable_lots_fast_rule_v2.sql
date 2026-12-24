-- Lotes visíveis por perfil: a mesma regra, com menos trabalho por pedido (24/12/2026).
--
-- Medido na produção em 23/12: para quem não é administrador, cada pedido que passa pela
-- tabela de lotes gasta de 283 a 340 ms e toca 107.674 páginas de memória só para montar a
-- lista de lotes que o perfil pode ver. O resultado não muda aqui; muda o caminho:
--
-- 1. "Peça ainda numa etapa atendida pelo perfil": a consulta lia todas as peças de cada lote
--    (141 ms, 65 mil páginas). Passa a buscar por (lote, etapa) no índice que já existe para
--    isso, consultation_planned_stage_lookup_v3, uma busca isolada por etapa atendida.
-- 2. "Tipos de rota das peças concluídas": lia todas as peças concluídas (67 ms) para achar
--    umas dezenas de rotas distintas. Passa a andar aos saltos num índice novo, pequeno, um
--    salto por rota distinta. O conjunto vira o de todos os setores, o que não altera nada:
--    ele só serve de dicionário (prefixo de rota -> códigos e etapas), e um prefixo só é
--    procurado quando é o começo da rota de uma peça concluída e embalada do próprio lote.
-- 3. "Acesso direto pela célula": sai a junção com a lista de células, que repetia a
--    condição "= ANY(allowed_cells)" da mesma linha.
-- 4. Perfil sem nenhuma etapa atendida: as duas conferências por peça não podem ser
--    verdadeiras e deixam de ser feitas.
--
-- O trecho da conclusão pela embalagem externa fica com o texto original.
-- A regra original continua instalada, sem alteração, como
-- private.current_profile_readable_lot_ids_reference_v1(): responde no lugar da nova se o
-- índice novo não estiver válido e serve de comparação (tests/database/readable-lots-fast-rule.test.mjs
-- compara as duas em casos montados e em cenários sorteados).
-- A função pública, o cache por transação e a cópia usada pela coleta
-- (current_profile_readable_lot_ids_among_v1) não mudam. No contrato de leitura de peças muda só
-- a impressão digital desta função.
-- Revertível por supabase/rollbacks/20261224060000_readable_lots_fast_rule_v2.sql
BEGIN;
SET LOCAL lock_timeout='3s';
SET LOCAL statement_timeout='60s';

-- Mesmo filtro do índice consultation_completed_piece_lookup_v3, que já guarda route_steps:
-- nenhuma peça que cabe lá deixa de caber aqui.
CREATE INDEX IF NOT EXISTS production_pieces_completed_route_types_v1
  ON public.production_pieces USING btree (route_steps)
  WHERE is_active IS TRUE AND status='completed' AND packaging_status='packed';

DO $preflight$
DECLARE
 rule_oid constant regprocedure:='private.current_profile_readable_lot_ids_uncached_v1()'::regprocedure;
 rule_def text; reference_def text; sealed_md5 text;
BEGIN
 IF current_user<>'postgres' OR NOT coalesce(private.file_job_context_trusted_v1(),false) THEN
  RAISE EXCEPTION 'READABLE_LOTS_FAST_RULE_AUTHORITY_DRIFT'; END IF;
 rule_def:=pg_get_functiondef(rule_oid);
 SELECT e->>'body_md5' INTO sealed_md5 FROM private.collection_piece_status_scope_contract_v1 s
  CROSS JOIN LATERAL jsonb_array_elements(s.contract->'functions') e
  WHERE s.singleton AND e->>'signature'='private.current_profile_readable_lot_ids_uncached_v1()';
 IF md5(rule_def)='0a84c88f828cf5f0ce91c9ce98b68652' THEN
  -- Já aplicada: a regra original tem de estar guardada.
  IF to_regprocedure('private.current_profile_readable_lot_ids_reference_v1()') IS NULL THEN
   RAISE EXCEPTION 'READABLE_LOTS_FAST_RULE_REFERENCE_MISSING'; END IF;
  RETURN;
 END IF;
 -- Só a versão lida e medida; qualquer outra cancela.
 IF md5(rule_def) IS DISTINCT FROM '75fecd5fd1c60d6a927dce38164708f7'
 OR sealed_md5 IS DISTINCT FROM '75fecd5fd1c60d6a927dce38164708f7' THEN
  RAISE EXCEPTION 'READABLE_LOTS_FAST_RULE_SOURCE_DRIFT'; END IF;
 IF to_regprocedure('private.current_profile_readable_lot_ids_reference_v1()') IS NOT NULL THEN
  RAISE EXCEPTION 'READABLE_LOTS_FAST_RULE_REFERENCE_ALREADY_EXISTS'; END IF;
 -- A regra original, com outro nome e o mesmo texto.
 reference_def:=replace(rule_def,'private.current_profile_readable_lot_ids_uncached_v1()','private.current_profile_readable_lot_ids_reference_v1()');
 IF (length(rule_def)-length(replace(rule_def,'private.current_profile_readable_lot_ids_uncached_v1()','')))
    <>length('private.current_profile_readable_lot_ids_uncached_v1()') THEN
  RAISE EXCEPTION 'READABLE_LOTS_FAST_RULE_FRAGMENT_DRIFT'; END IF;
 EXECUTE reference_def;
 REVOKE ALL ON FUNCTION private.current_profile_readable_lot_ids_reference_v1() FROM PUBLIC,anon,authenticated,service_role;
 IF (SELECT md5(p.prosrc) FROM pg_proc p WHERE p.oid='private.current_profile_readable_lot_ids_reference_v1()'::regprocedure)
    IS DISTINCT FROM '25f405b92db3202ba507f5623bc53255' THEN
  RAISE EXCEPTION 'READABLE_LOTS_FAST_RULE_REFERENCE_DRIFT'; END IF;
 INSERT INTO private.file_job_contract_journal_v1(name,before_snapshot)
 VALUES('readable_lots_fast_rule_v2',jsonb_build_object('definition',rule_def,'definition_md5',md5(rule_def),
  'status_contract_valid',coalesce(private.collection_piece_status_contract_valid_v1(),false)))
 ON CONFLICT (name) DO UPDATE SET before_snapshot=excluded.before_snapshot,after_snapshot=NULL;
END $preflight$;

CREATE OR REPLACE FUNCTION private.current_profile_readable_lot_ids_uncached_v1()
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
  -- A lista de tipos de rota abaixo anda pelo índice aos saltos. Sem ele, cada salto
  -- varreria as peças concluídas: nesse caso responde a regra original, guardada sem alteração.
  IF NOT EXISTS (SELECT 1 FROM pg_index marker
      WHERE marker.indexrelid=to_regclass('public.production_pieces_completed_route_types_v1')
        AND marker.indisvalid AND marker.indisready AND marker.indislive) THEN
    RETURN QUERY SELECT private.current_profile_readable_lot_ids_reference_v1();
    RETURN;
  END IF;
  allowed_cells := ARRAY(SELECT private.current_profile_authorized_cells());
  allowed_stages := CASE WHEN public.can_view_order_consultation() THEN
    ARRAY(SELECT DISTINCT public.canonical_production_stage_name(name)
      FROM unnest(allowed_cells) AS cells(name)
      WHERE public.canonical_production_stage_name(name) IS NOT NULL)
    ELSE ARRAY[]::text[] END;
  RETURN QUERY 
WITH scoped_lots AS MATERIALIZED (SELECT id,current_cell,pcp_import_batch_id,production_order_id,order_id FROM sector_workspace.production_lots),
 allowed_entries AS MATERIALIZED (SELECT DISTINCT production_order_id FROM sector_workspace.production_entries WHERE cell=ANY(allowed_cells)),
route_types AS MATERIALIZED (
  -- Serve só de dicionário (prefixo de rota -> códigos e etapas). Ler os tipos de todos os
  -- setores dá um dicionário maior com os mesmos verbetes: um prefixo só é procurado quando
  -- é o começo da rota de uma peça concluída e embalada do próprio lote.
  WITH RECURSIVE walk(route_steps) AS (
    (SELECT piece.route_steps FROM public.production_pieces piece
      WHERE piece.is_active IS TRUE AND piece.status='completed' AND piece.packaging_status='packed'
        AND piece.route_steps IS NOT NULL
      ORDER BY piece.route_steps LIMIT 1)
    UNION ALL
    SELECT (SELECT piece.route_steps FROM public.production_pieces piece
      WHERE piece.is_active IS TRUE AND piece.status='completed' AND piece.packaging_status='packed'
        AND piece.route_steps>walk.route_steps
      ORDER BY piece.route_steps LIMIT 1)
    FROM walk WHERE walk.route_steps IS NOT NULL)
  SELECT walk.route_steps FROM walk WHERE walk.route_steps IS NOT NULL),
prefix_types AS MATERIALIZED (SELECT DISTINCT route_steps[1:position] route_prefix FROM route_types CROSS JOIN LATERAL generate_series(1,cardinality(route_steps)) n(position)),
prefixes AS MATERIALIZED (SELECT route_prefix,ARRAY(SELECT public.normalize_route_step_code(step) FROM unnest(route_prefix) step) codes,ARRAY(SELECT public.canonical_production_stage_name(step) FROM unnest(route_prefix) step) stages FROM prefix_types),
 direct_access AS MATERIALIZED (
      SELECT lot.id FROM scoped_lots lot WHERE lot.current_cell=ANY(allowed_cells)
      UNION
      SELECT item.lot_id FROM sector_workspace.production_lot_items item
      WHERE item.current_cell=ANY(allowed_cells)
UNION
SELECT route.lot_id FROM sector_workspace.production_routes route WHERE route.cell_name=ANY(allowed_cells)
      UNION
      SELECT reading.lot_id FROM sector_workspace.production_stage_readings reading WHERE reading.cell_name=ANY(allowed_cells)
      UNION
      SELECT event.lot_id FROM sector_workspace.production_collection_events event WHERE event.cell_name=ANY(allowed_cells)
      UNION
      SELECT lot.id FROM scoped_lots lot JOIN allowed_entries entry ON coalesce(lot.production_order_id,lot.order_id)=entry.production_order_id
)
SELECT planned.id FROM scoped_lots planned
LEFT JOIN private.ws_ownership parent_scope ON parent_scope.relation_name='production_lots' AND parent_scope.resource_id=planned.id::text
WHERE planned.id IN(SELECT id FROM direct_access)
 OR (parent_scope.sector_id IS NOT NULL AND nullif(btrim(planned.current_cell),'') IS NULL
  AND cardinality(allowed_stages)>0 AND (EXISTS (
          -- Uma busca por (lote, etapa) para cada etapa atendida, no índice feito para isso
          -- (consultation_planned_stage_lookup_v3). O OFFSET 0 mantém a busca isolada: sem ele o
          -- planejador pode ler todas as peças do lote e só depois conferir a etapa.
          SELECT 1 FROM unnest(allowed_stages) AS wanted(stage)
          CROSS JOIN LATERAL (
            SELECT candidate.id FROM public.production_pieces candidate
            WHERE candidate.lot_id=planned.id AND candidate.current_stage=wanted.stage AND candidate.is_active IS TRUE
              AND (candidate.status IS NULL OR lower(btrim(candidate.status)) NOT IN ('cancelled','canceled','replaced'))
              AND candidate.current_stage=ANY(coalesce(candidate.route_steps,ARRAY[]::text[]))
            OFFSET 0) piece
          JOIN private.ws_ownership piece_scope
            ON piece_scope.relation_name='production_pieces' AND piece_scope.resource_id=piece.id::text
            AND piece_scope.sector_id=parent_scope.sector_id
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
REVOKE ALL ON FUNCTION private.current_profile_readable_lot_ids_uncached_v1() FROM PUBLIC,anon,authenticated,service_role;

DO $seal$
DECLARE
 rule_signature constant text:='private.current_profile_readable_lot_ids_uncached_v1()';
 rule_def text; saved private.file_job_contract_journal_v1; was_valid boolean;
BEGIN
 rule_def:=pg_get_functiondef(rule_signature::regprocedure);
 IF md5(rule_def) IS DISTINCT FROM '0a84c88f828cf5f0ce91c9ce98b68652' THEN RAISE EXCEPTION 'READABLE_LOTS_FAST_RULE_POSTFLIGHT_DRIFT'; END IF;
 SELECT * INTO STRICT saved FROM private.file_job_contract_journal_v1 WHERE name='readable_lots_fast_rule_v2' FOR UPDATE;
 was_valid:=coalesce((saved.before_snapshot->>'status_contract_valid')::boolean,false);
 -- No contrato muda só a impressão digital desta função; a ordem das entradas fica como está.
 UPDATE private.collection_piece_status_scope_contract_v1 s SET contract=jsonb_set(s.contract,'{functions}',(
  SELECT jsonb_agg(CASE WHEN e->>'signature'=rule_signature THEN jsonb_set(e,'{body_md5}',to_jsonb(md5(rule_def))) ELSE e END ORDER BY n)
  FROM jsonb_array_elements(s.contract->'functions') WITH ORDINALITY x(e,n))) WHERE s.singleton;
 IF was_valid AND NOT coalesce(private.collection_piece_status_contract_valid_v1(),false) THEN
  RAISE EXCEPTION 'READABLE_LOTS_FAST_RULE_CONTRACT_STILL_INVALID'; END IF;
 IF NOT coalesce(private.file_job_context_trusted_v1(),false) THEN RAISE EXCEPTION 'READABLE_LOTS_FAST_RULE_CONTEXT_DRIFT'; END IF;
 UPDATE private.file_job_contract_journal_v1 SET after_snapshot=jsonb_build_object('definition_md5',md5(rule_def),
  'reference_body_md5','25f405b92db3202ba507f5623bc53255','status_contract_valid',coalesce(private.collection_piece_status_contract_valid_v1(),false))
 WHERE name='readable_lots_fast_rule_v2';
END $seal$;
COMMIT;
