-- Itens de lote e reposições: regra de setor com busca indexada (14/11/2026).
--
-- Medido em produção com a sessão de um administrador (transação desfeita):
-- para o mesmo lote geral de 3.033 peças,
--   production_pieces       (política pela view de posse)        62 ms
--   production_lot_items    (ws_matches_in_sector linha a linha) 263 ms
--   replacement_orders      (ws_matches_in_sector, 3.242 linhas) 331 ms
-- A política RESTRICTIVE "workspace_selected_read" dessas duas tabelas chamava
-- private.ws_matches_in_sector(setor, tabela, to_jsonb(linha)) para cada linha:
-- função PL/pgSQL, conversão da linha inteira em JSON e consultas internas.
-- As outras seis tabelas do setor já usam, desde 20261012013020, a forma
-- indexada: EXISTS na view de posses autorizadas OU na view de linhas sem posse.
-- Isolada, essa forma levou 45 ms (itens) e 50 ms (reposições).
--
-- Esta migração aplica a mesma forma às duas tabelas:
--  * acrescenta production_lot_items e replacement_orders às duas views, sem
--    mudar mais nada nelas (mesmas CTEs, mesmas condições, mesmo dono, ACL e
--    opções);
--  * troca a expressão das duas políticas, mantendo nome, tipo (RESTRICTIVE),
--    comando (SELECT) e papel (authenticated);
--  * atualiza na prova private.consultation_piece_workspace_proven_v2() só as
--    duas constantes de md5 das views, para a prova continuar valendo.
-- Linhas sem posse continuam passando por ws_matches_in_sector (inferência de
-- setor), exatamente como antes. Equivalência provada em
-- tests/sectors/workspace-indexed-read-lot-items-replacements.test.mjs.
-- Reversão: supabase/rollbacks/20261114230000_workspace_indexed_read_lot_items_replacements_v1.sql
BEGIN;
SET LOCAL search_path = pg_catalog;
SET LOCAL lock_timeout = '3s';

DO $guard$
DECLARE v record; policy record;
BEGIN
 FOR v IN SELECT c.* FROM pg_class c WHERE c.oid IN ('private.ws_authorized_ownership_v2'::regclass, 'private.ws_authorized_unowned_v2'::regclass) LOOP
  IF v.relkind <> 'v' OR pg_get_userbyid(v.relowner) <> 'postgres'
     OR v.reloptions IS DISTINCT FROM ARRAY['security_barrier=true','security_invoker=false']::text[]
     OR (SELECT array_agg(x::text ORDER BY x::text) FROM unnest(v.relacl) x)
        IS DISTINCT FROM ARRAY['authenticated=r/postgres','postgres=arwdDxtm/postgres','service_role=r/postgres']::text[] THEN
   RAISE EXCEPTION 'WORKSPACE_INDEXED_READ_METADATA_DRIFT: %', v.relname;
  END IF;
 END LOOP;
 FOR policy IN SELECT c.relname, p.* FROM pg_policy p JOIN pg_class c ON c.oid = p.polrelid
   WHERE p.polname = 'workspace_selected_read' AND c.oid IN ('public.production_lot_items'::regclass, 'public.replacement_orders'::regclass) LOOP
  IF policy.polpermissive OR policy.polcmd <> 'r' OR policy.polwithcheck IS NOT NULL
     OR policy.polroles <> ARRAY[(SELECT oid FROM pg_roles WHERE rolname = 'authenticated')]::oid[] THEN
   RAISE EXCEPTION 'WORKSPACE_INDEXED_READ_POLICY_SHAPE_DRIFT: %', policy.relname;
  END IF;
 END LOOP;
 IF (SELECT count(*) FROM pg_policy WHERE polname = 'workspace_selected_read'
     AND polrelid IN ('public.production_lot_items'::regclass, 'public.replacement_orders'::regclass)) <> 2 THEN
  RAISE EXCEPTION 'WORKSPACE_INDEXED_READ_POLICY_MISSING';
 END IF;
 PERFORM set_config('migration.old_owned_md5', md5(pg_get_viewdef('private.ws_authorized_ownership_v2'::regclass)), true);
 PERFORM set_config('migration.old_unowned_md5', md5(pg_get_viewdef('private.ws_authorized_unowned_v2'::regclass)), true);
END $guard$;

-- Reaplicação: se as políticas já usam as views, nada a fazer.
DO $applied$
BEGIN
 IF (SELECT bool_and(pg_get_expr(polqual, polrelid) LIKE '%ws_authorized_ownership_v2%') FROM pg_policy
   WHERE polname = 'workspace_selected_read' AND polrelid IN ('public.production_lot_items'::regclass, 'public.replacement_orders'::regclass)) THEN
  PERFORM set_config('migration.already_applied', 'on', true);
 ELSE
  PERFORM set_config('migration.already_applied', 'off', true);
 END IF;
END $applied$;

DO $state$
DECLARE owned text := md5(pg_get_viewdef('private.ws_authorized_ownership_v2'::regclass));
 unowned text := md5(pg_get_viewdef('private.ws_authorized_unowned_v2'::regclass));
 li text := (SELECT md5(pg_get_expr(polqual, polrelid)) FROM pg_policy WHERE polname = 'workspace_selected_read' AND polrelid = 'public.production_lot_items'::regclass);
 ro text := (SELECT md5(pg_get_expr(polqual, polrelid)) FROM pg_policy WHERE polname = 'workspace_selected_read' AND polrelid = 'public.replacement_orders'::regclass);
BEGIN
 IF current_setting('migration.already_applied') = 'on' THEN RETURN; END IF;
 IF owned <> '8efa08ac8e8859a4cfe16c69e08c3bd7' OR unowned <> '6f3e3c496d3cd6bf1d89d2953c283bf7' OR li <> '1baad9fd81516864766210fc727e849f' OR ro <> '6b3fe6267dfef082db8a16734c88bf6e' THEN
  RAISE EXCEPTION 'WORKSPACE_INDEXED_READ_SOURCE_DRIFT: owned=% unowned=% lot_items=% replacements=%', owned, unowned, li, ro;
 END IF;
END $state$;

CREATE OR REPLACE VIEW private.ws_authorized_ownership_v2
 WITH (security_barrier=true, security_invoker=false) AS
 WITH context AS MATERIALIZED (
         SELECT private.ws_requested_sector() AS selected,
            private.file_job_actor_v1() AS actor,
            auth.role() AS request_role,
            (EXISTS ( SELECT 1
                   FROM public.profiles p
                  WHERE p.id = private.file_job_actor_v1() AND p.active IS TRUE)) AS actor_active,
            private.sector_is_admin() AS is_admin
        ), readable_sectors AS MATERIALIZED (
         SELECT s.id
           FROM public.sectors s
          WHERE private.sector_can_read(s.id)
        )
 SELECT w.relation_name,
    w.resource_id
   FROM context c
     JOIN private.ws_ownership w ON w.sector_id = c.selected
  WHERE c.selected IS NOT NULL AND (w.relation_name = ANY (ARRAY['production_entries'::text, 'production_pieces'::text, 'production_stage_readings'::text, 'production_collection_events'::text, 'production_lots'::text, 'alert_logs'::text, 'production_lot_items'::text, 'replacement_orders'::text])) AND (c.request_role = 'service_role'::text OR c.request_role IS NULL AND c.actor IS NULL AND c.selected IS NULL OR c.actor IS NOT NULL AND c.actor_active AND (c.is_admin OR (w.sector_id IN ( SELECT readable_sectors.id
           FROM readable_sectors))))
UNION ALL
 SELECT w.relation_name,
    w.resource_id
   FROM context c
     CROSS JOIN private.ws_ownership w
  WHERE c.selected IS NULL AND (w.relation_name = ANY (ARRAY['production_entries'::text, 'production_pieces'::text, 'production_stage_readings'::text, 'production_collection_events'::text, 'production_lots'::text, 'alert_logs'::text, 'production_lot_items'::text, 'replacement_orders'::text])) AND (c.request_role = 'service_role'::text OR c.request_role IS NULL AND c.actor IS NULL AND c.selected IS NULL OR c.actor IS NOT NULL AND c.actor_active AND (c.is_admin OR (w.sector_id IN ( SELECT readable_sectors.id
           FROM readable_sectors))));

CREATE OR REPLACE VIEW private.ws_authorized_unowned_v2
 WITH (security_barrier=true, security_invoker=false) AS
 SELECT 'production_entries'::text AS relation_name,
    r.id AS resource_id
   FROM public.production_entries r
  WHERE
        CASE
            WHEN (EXISTS ( SELECT 1
               FROM private.ws_ownership w
              WHERE w.relation_name = 'production_entries'::text AND w.resource_id = r.id::text)) THEN false
            ELSE private.ws_matches_in_sector(( SELECT private.ws_requested_sector() AS ws_requested_sector), 'production_entries'::text, to_jsonb(r.*))
        END
UNION ALL
 SELECT 'production_pieces'::text AS relation_name,
    r.id AS resource_id
   FROM public.production_pieces r
  WHERE
        CASE
            WHEN (EXISTS ( SELECT 1
               FROM private.ws_ownership w
              WHERE w.relation_name = 'production_pieces'::text AND w.resource_id = r.id::text)) THEN false
            ELSE private.ws_matches_in_sector(( SELECT private.ws_requested_sector() AS ws_requested_sector), 'production_pieces'::text, to_jsonb(r.*))
        END
UNION ALL
 SELECT 'production_stage_readings'::text AS relation_name,
    r.id AS resource_id
   FROM public.production_stage_readings r
  WHERE
        CASE
            WHEN (EXISTS ( SELECT 1
               FROM private.ws_ownership w
              WHERE w.relation_name = 'production_stage_readings'::text AND w.resource_id = r.id::text)) THEN false
            ELSE private.ws_matches_in_sector(( SELECT private.ws_requested_sector() AS ws_requested_sector), 'production_stage_readings'::text, to_jsonb(r.*))
        END
UNION ALL
 SELECT 'production_collection_events'::text AS relation_name,
    r.id AS resource_id
   FROM public.production_collection_events r
  WHERE
        CASE
            WHEN (EXISTS ( SELECT 1
               FROM private.ws_ownership w
              WHERE w.relation_name = 'production_collection_events'::text AND w.resource_id = r.id::text)) THEN false
            ELSE private.ws_matches_in_sector(( SELECT private.ws_requested_sector() AS ws_requested_sector), 'production_collection_events'::text, to_jsonb(r.*))
        END
UNION ALL
 SELECT 'production_lots'::text AS relation_name,
    r.id AS resource_id
   FROM public.production_lots r
  WHERE
        CASE
            WHEN (EXISTS ( SELECT 1
               FROM private.ws_ownership w
              WHERE w.relation_name = 'production_lots'::text AND w.resource_id = r.id::text)) THEN false
            ELSE private.ws_matches_in_sector(( SELECT private.ws_requested_sector() AS ws_requested_sector), 'production_lots'::text, to_jsonb(r.*))
        END
UNION ALL
 SELECT 'alert_logs'::text AS relation_name,
    r.id AS resource_id
   FROM public.alert_logs r
  WHERE
        CASE
            WHEN (EXISTS ( SELECT 1
               FROM private.ws_ownership w
              WHERE w.relation_name = 'alert_logs'::text AND w.resource_id = r.id::text)) THEN false
            ELSE private.ws_matches_in_sector(( SELECT private.ws_requested_sector() AS ws_requested_sector), 'alert_logs'::text, to_jsonb(r.*))
        END
UNION ALL
 SELECT 'production_lot_items'::text AS relation_name,
    r.id AS resource_id
   FROM public.production_lot_items r
  WHERE
        CASE
            WHEN (EXISTS ( SELECT 1
               FROM private.ws_ownership w
              WHERE w.relation_name = 'production_lot_items'::text AND w.resource_id = r.id::text)) THEN false
            ELSE private.ws_matches_in_sector(( SELECT private.ws_requested_sector() AS ws_requested_sector), 'production_lot_items'::text, to_jsonb(r.*))
        END
UNION ALL
 SELECT 'replacement_orders'::text AS relation_name,
    r.id AS resource_id
   FROM public.replacement_orders r
  WHERE
        CASE
            WHEN (EXISTS ( SELECT 1
               FROM private.ws_ownership w
              WHERE w.relation_name = 'replacement_orders'::text AND w.resource_id = r.id::text)) THEN false
            ELSE private.ws_matches_in_sector(( SELECT private.ws_requested_sector() AS ws_requested_sector), 'replacement_orders'::text, to_jsonb(r.*))
        END;

ALTER POLICY workspace_selected_read ON public.production_lot_items USING (
((EXISTS ( SELECT 1 FROM private.ws_authorized_ownership_v2 a
  WHERE ((a.relation_name = 'production_lot_items'::text) AND (a.resource_id = (production_lot_items.id)::text))))
 OR (EXISTS ( SELECT 1 FROM private.ws_authorized_unowned_v2 u
  WHERE ((u.relation_name = 'production_lot_items'::text) AND (u.resource_id = production_lot_items.id))))));

ALTER POLICY workspace_selected_read ON public.replacement_orders USING (
((EXISTS ( SELECT 1 FROM private.ws_authorized_ownership_v2 a
  WHERE ((a.relation_name = 'replacement_orders'::text) AND (a.resource_id = (replacement_orders.id)::text))))
 OR (EXISTS ( SELECT 1 FROM private.ws_authorized_unowned_v2 u
  WHERE ((u.relation_name = 'replacement_orders'::text) AND (u.resource_id = replacement_orders.id))))));

DO $proof$
DECLARE pairs text[] := ARRAY[
  'private.ws_authorized_ownership_v2', current_setting('migration.old_owned_md5'),
  'private.ws_authorized_unowned_v2', current_setting('migration.old_unowned_md5')];
 proof text; definition text; old_md5 text; new_md5 text; i integer;
BEGIN
 SELECT prosrc INTO proof FROM pg_proc WHERE oid = to_regprocedure('private.consultation_piece_workspace_proven_v2()');
 IF proof IS NULL THEN RETURN; END IF;
 definition := pg_get_functiondef('private.consultation_piece_workspace_proven_v2()'::regprocedure);
 FOR i IN 1..2 LOOP
  old_md5 := pairs[i*2];
  new_md5 := md5(pg_get_viewdef(pairs[i*2-1]::regclass));
  CONTINUE WHEN old_md5 = new_md5 OR strpos(proof, new_md5) > 0;
  IF (length(proof) - length(replace(proof, old_md5, ''))) / 32 <> 1 THEN
   RAISE EXCEPTION 'WORKSPACE_INDEXED_READ_PROOF_DRIFT: %', pairs[i*2-1];
  END IF;
  definition := replace(definition, old_md5, new_md5);
  proof := replace(proof, old_md5, new_md5);
 END LOOP;
 IF definition <> pg_get_functiondef('private.consultation_piece_workspace_proven_v2()'::regprocedure) THEN
  EXECUTE definition;
 END IF;
END $proof$;

DO $after$
DECLARE owned text := md5(pg_get_viewdef('private.ws_authorized_ownership_v2'::regclass));
 unowned text := md5(pg_get_viewdef('private.ws_authorized_unowned_v2'::regclass));
 li text := (SELECT md5(pg_get_expr(polqual, polrelid)) FROM pg_policy WHERE polname = 'workspace_selected_read' AND polrelid = 'public.production_lot_items'::regclass);
 ro text := (SELECT md5(pg_get_expr(polqual, polrelid)) FROM pg_policy WHERE polname = 'workspace_selected_read' AND polrelid = 'public.replacement_orders'::regclass);
 proof text := (SELECT prosrc FROM pg_proc WHERE oid = to_regprocedure('private.consultation_piece_workspace_proven_v2()'));
BEGIN
 -- md5 do deparse com search_path=pg_catalog, conferido no teste de equivalência.
 IF owned <> 'a405b4322ea849c19644037548419fe6' OR unowned <> '923c41076b1f5871fc771674076b1524'
    OR li <> '744d1b7097dbf35ac9c0845f93719691' OR ro <> 'dc24fde8789c0d0b5eb69af0d5c6498d'
    OR (proof IS NOT NULL AND (strpos(proof, owned) = 0 OR strpos(proof, unowned) = 0)) THEN
  RAISE EXCEPTION 'WORKSPACE_INDEXED_READ_PATCH_INCOMPLETE: owned=% unowned=% lot_items=% replacements=%', owned, unowned, li, ro;
 END IF;
END $after$;

COMMIT;
