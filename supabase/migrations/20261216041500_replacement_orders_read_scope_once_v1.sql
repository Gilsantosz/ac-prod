-- Reposição: as conferências de acesso deixam de ser refeitas para cada uma das ~22 mil ordens.
-- Duas regras da tabela custavam ~1 s por consulta (lista, indicadores e total do ano), e com a fábrica cheia
-- passavam do limite de 10 s: 288 das 352 falhas do ensaio de 15/12 vieram daqui.
--   1. sector_read_boundary chamava ws_matches_in_sector(linha inteira) por ordem. Passa a usar a mesma posse
--      indexada que a workspace_selected_read desta tabela já usa. As duas são restritivas e valem juntas, então
--      nenhuma ordem passa a aparecer nem some.
--   2. replacement_orders_scoped_select perguntava a mesma permissão do usuário por ordem; passa a perguntar uma vez.
-- Fórmulas, papéis, regras de escrita e as demais políticas ficam como estão.
BEGIN;
SET LOCAL lock_timeout='3s';
SET LOCAL statement_timeout='20s';
DO $replacement_scope$
DECLARE boundary text; scoped text; others jsonb; tab jsonb;
BEGIN
 IF current_user<>'postgres' THEN RAISE EXCEPTION 'REPLACEMENT_SCOPE_AUTHORITY_DRIFT'; END IF;
 LOCK TABLE public.replacement_orders IN SHARE ROW EXCLUSIVE MODE;
 SELECT pg_get_expr(polqual,polrelid) INTO STRICT boundary FROM pg_policy WHERE polrelid='public.replacement_orders'::regclass
  AND polname='sector_read_boundary' AND polcmd='r' AND NOT polpermissive AND polwithcheck IS NULL AND polroles=ARRAY['authenticated'::regrole::oid];
 SELECT pg_get_expr(polqual,polrelid) INTO STRICT scoped FROM pg_policy WHERE polrelid='public.replacement_orders'::regclass
  AND polname='replacement_orders_scoped_select' AND polcmd='r' AND polpermissive AND polwithcheck IS NULL AND polroles=ARRAY['authenticated'::regrole::oid];
 IF md5(boundary)='bd65d0a031b6ceb71c7ff64af9634ff9' AND md5(scoped)='5c45643ae5a9787793344ff2be2aa1ab' THEN RETURN; END IF;
 -- A posse indexada só pode entrar se a regra que já a exige estiver valendo, na versão revisada.
 IF md5(boundary) IS DISTINCT FROM 'd74701ae63c475982d84f2661b6a4f4a' OR md5(scoped) IS DISTINCT FROM 'db58d2151b996129d055afd26e5965ad'
 OR NOT EXISTS(SELECT 1 FROM pg_policy WHERE polrelid='public.replacement_orders'::regclass AND polname='workspace_selected_read'
  AND polcmd='r' AND NOT polpermissive AND polroles=ARRAY['authenticated'::regrole::oid] AND md5(pg_get_expr(polqual,polrelid))='dc24fde8789c0d0b5eb69af0d5c6498d')
 OR (SELECT count(*) FROM pg_policy WHERE polrelid='public.replacement_orders'::regclass AND polcmd IN('r','*'))<>3
 THEN RAISE EXCEPTION 'REPLACEMENT_SCOPE_POLICY_DRIFT'; END IF;
 SELECT jsonb_agg(to_jsonb(p) ORDER BY polname) INTO others FROM pg_policy p WHERE polrelid='public.replacement_orders'::regclass
  AND polname NOT IN('sector_read_boundary','replacement_orders_scoped_select');
 SELECT jsonb_build_object('owner',relowner,'acl',relacl,'rls',relrowsecurity,'forced',relforcerowsecurity) INTO tab FROM pg_class WHERE oid='public.replacement_orders'::regclass;
 IF tab->>'rls'<>'true' THEN RAISE EXCEPTION 'REPLACEMENT_SCOPE_TABLE_DRIFT'; END IF;

 ALTER POLICY sector_read_boundary ON public.replacement_orders USING (
  (NOT (SELECT private.sector_access_is_enforced())) OR (SELECT private.sector_is_admin())
  OR lower(regexp_replace(btrim(origin_cell_name),'\s+',' ','g')) IN (SELECT private.sector_readable_cell_keys())
  OR (nullif(btrim(origin_cell_name),'') IS NULL AND (
   EXISTS(SELECT 1 FROM private.ws_authorized_ownership_v2 a WHERE a.relation_name='replacement_orders' AND a.resource_id=replacement_orders.id::text)
   OR EXISTS(SELECT 1 FROM private.ws_authorized_unowned_v2 u WHERE u.relation_name='replacement_orders' AND u.resource_id=replacement_orders.id))));
 ALTER POLICY replacement_orders_scoped_select ON public.replacement_orders USING (
  ((SELECT public.has_permission('view_replacements')) OR (SELECT public.has_permission('manage_replacements'))
   OR (SELECT public.has_permission('approve_replacements')) OR (SELECT public.has_permission('view_quality'))
   OR (SELECT public.has_permission('manage_quality')))
  AND (origin_cell_name IS NULL OR public.profile_can_access_cell(origin_cell_name)));

 IF (SELECT md5(pg_get_expr(polqual,polrelid)) FROM pg_policy WHERE polrelid='public.replacement_orders'::regclass AND polname='sector_read_boundary') IS DISTINCT FROM 'bd65d0a031b6ceb71c7ff64af9634ff9'
 OR (SELECT md5(pg_get_expr(polqual,polrelid)) FROM pg_policy WHERE polrelid='public.replacement_orders'::regclass AND polname='replacement_orders_scoped_select') IS DISTINCT FROM '5c45643ae5a9787793344ff2be2aa1ab'
 OR others IS DISTINCT FROM (SELECT jsonb_agg(to_jsonb(p) ORDER BY polname) FROM pg_policy p WHERE polrelid='public.replacement_orders'::regclass
  AND polname NOT IN('sector_read_boundary','replacement_orders_scoped_select'))
 OR tab IS DISTINCT FROM (SELECT jsonb_build_object('owner',relowner,'acl',relacl,'rls',relrowsecurity,'forced',relforcerowsecurity) FROM pg_class WHERE oid='public.replacement_orders'::regclass)
 THEN RAISE EXCEPTION 'REPLACEMENT_SCOPE_POSTFLIGHT_DRIFT'; END IF;
END $replacement_scope$;
COMMIT;
