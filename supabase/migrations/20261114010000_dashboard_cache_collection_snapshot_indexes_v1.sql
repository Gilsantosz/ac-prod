-- Lentidão geral (14/11/2026): três causas medidas no banco de produção.
--
-- 1) Painel / Central do Turno: o resumo das conclusões externas assinava, a cada
--    chamada, o xmin/ctid de TODAS as linhas de origem (decisões, evidências,
--    projeções, linhas do PCP, imagens...). Para 30 dias isso levava ~46 s e
--    estourava o limite de 20 s; o cliente ainda chama o resumo duas vezes e um
--    detalhe por lote (~2,6 s cada). Agora:
--    a) a assinatura usa as revisões por lote geral já mantidas por gatilhos
--       (mais gatilhos nas tabelas que ainda não tinham);
--    b) resumo e detalhe ficam em cache por usuário/setor/período, válidos
--       enquanto a revisão dos lotes, do perfil e do código não mudar (teto 15 min).
-- 2) Tela de coleta: o cache do lote geral quase nunca estava válido (o carimbo do
--    lote muda em qualquer atualização da linha), então cada consulta recalculava
--    tudo (~5,6 s). Um agendador renova os lotes abertos que ficaram desatualizados.
-- 3) Índices: chaves estrangeiras usadas em exclusões em cascata/joins sem índice e
--    três índices duplicados que só custavam escrita.
--
-- Reversão: supabase/rollbacks/20261114010000_dashboard_cache_collection_snapshot_indexes_v1.sql

-- --------------------------------------------------------------- backups
CREATE TABLE IF NOT EXISTS private.function_definition_backups_v1 (
  name text NOT NULL,
  migration text NOT NULL,
  definition text NOT NULL,
  saved_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (name, migration)
);
REVOKE ALL ON private.function_definition_backups_v1 FROM PUBLIC, anon, authenticated;
INSERT INTO private.function_definition_backups_v1(name, migration, definition)
SELECT f, '20261114010000', pg_get_functiondef(f::regprocedure)
FROM unnest(ARRAY[
  'private.dashboard_external_completion_manifest_v2(date,date)',
  'public.get_dashboard_external_completion_manifest_v2(date,date)',
  'public.get_dashboard_external_completion_batch_v2(date,date,uuid)'
]) f
ON CONFLICT DO NOTHING;

-- ------------------------------------------------- revisão das fontes do Painel
CREATE OR REPLACE FUNCTION private.dashboard_external_completion_revision_v1(p_batches uuid[])
 RETURNS text
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
 SELECT md5(concat_ws('|',
   private.consultation_revision_value_v2('authority','00000000-0000-0000-0000-000000000000'),
   private.consultation_projection_generation_v2(),
   (SELECT string_agg(p.oid::text||':'||p.xmin::text,'/' ORDER BY p.oid) FROM pg_proc p WHERE p.oid IN (
     to_regprocedure('private.dashboard_external_completion_manifest_v2(date,date)'),
     to_regprocedure('private.dashboard_external_completion_batch_v2(date,date,uuid)'),
     to_regprocedure('private.dashboard_external_completion_cached_v1(text,date,date,uuid)'),
     to_regprocedure('public.normalize_route_step_code(text)'),
     to_regprocedure('public.current_profile_readable_lot_ids()'),
     to_regprocedure('public.current_profile_has_global_cell_access()'),
     to_regprocedure('public.profile_can_access_cell(text)'),
     to_regprocedure('public.has_permission(text)'),
     to_regprocedure('private.sector_can_read(uuid)'),
     to_regprocedure('private.ws_matches_in_sector(uuid,text,jsonb)'),
     to_regprocedure('private.external_completion_snapshot_projection_v1(jsonb,boolean)'),
     to_regprocedure('private.refresh_external_completion_decision_projection_v1()'))),
   (SELECT string_agg(b::text||':'||private.consultation_revision_value_v2('general_lot',b)::text,'/' ORDER BY b)
      FROM unnest(coalesce(p_batches,'{}'::uuid[])) b)))
$function$;
REVOKE ALL ON FUNCTION private.dashboard_external_completion_revision_v1(uuid[]) FROM PUBLIC;

-- Tabelas lidas pelo Painel que ainda não marcavam revisão do lote geral.
CREATE OR REPLACE FUNCTION private.bump_external_completion_sources_v1()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE rows_sql text; batch_sql text; target uuid;
BEGIN
 IF TG_TABLE_NAME='routing_steps' THEN
   PERFORM private.bump_consultation_revision_v2('authority','00000000-0000-0000-0000-000000000000');
   RETURN NULL;
 END IF;
 rows_sql:=CASE TG_OP WHEN 'INSERT' THEN 'SELECT * FROM consultation_new_rows'
   WHEN 'DELETE' THEN 'SELECT * FROM consultation_old_rows'
   ELSE 'SELECT * FROM consultation_old_rows UNION ALL SELECT * FROM consultation_new_rows' END;
 batch_sql:=CASE TG_TABLE_NAME
   WHEN 'external_packaging_evidence' THEN 'SELECT DISTINCT i.batch_id FROM ('||rows_sql||') r JOIN private.external_packaging_imports i ON i.id=r.import_id'
   WHEN 'external_completion_decision_projections' THEN 'SELECT DISTINCT i.batch_id FROM ('||rows_sql||') r JOIN private.external_packaging_imports i ON i.id=r.import_id'
   WHEN 'pcp_import_rows' THEN 'SELECT DISTINCT r.batch_id FROM ('||rows_sql||') r'
   WHEN 'pcp_piece_images' THEN 'SELECT DISTINCT r.batch_id FROM ('||rows_sql||') r'
   WHEN 'lot_step_events' THEN 'SELECT DISTINCT l.pcp_import_batch_id FROM ('||rows_sql||') r JOIN public.production_lots l ON l.id=r.lot_id'
 END;
 IF batch_sql IS NULL THEN RETURN NULL; END IF;
 FOR target IN EXECUTE 'SELECT b FROM ('||batch_sql||') x(b) WHERE b IS NOT NULL ORDER BY b' LOOP
   PERFORM private.bump_consultation_revision_v2('general_lot',target);
 END LOOP;
 RETURN NULL;
END
$function$;
REVOKE ALL ON FUNCTION private.bump_external_completion_sources_v1() FROM PUBLIC;

DO $triggers$
DECLARE t text;
BEGIN
 FOREACH t IN ARRAY ARRAY['private.external_packaging_evidence','private.external_completion_decision_projections',
   'public.pcp_import_rows','public.pcp_piece_images','public.lot_step_events','public.routing_steps'] LOOP
   EXECUTE format('DROP TRIGGER IF EXISTS external_completion_revision_insert_v1 ON %s', t);
   EXECUTE format('DROP TRIGGER IF EXISTS external_completion_revision_update_v1 ON %s', t);
   EXECUTE format('DROP TRIGGER IF EXISTS external_completion_revision_delete_v1 ON %s', t);
   EXECUTE format('CREATE TRIGGER external_completion_revision_insert_v1 AFTER INSERT ON %s REFERENCING NEW TABLE AS consultation_new_rows FOR EACH STATEMENT EXECUTE FUNCTION private.bump_external_completion_sources_v1()', t);
   EXECUTE format('CREATE TRIGGER external_completion_revision_update_v1 AFTER UPDATE ON %s REFERENCING OLD TABLE AS consultation_old_rows NEW TABLE AS consultation_new_rows FOR EACH STATEMENT EXECUTE FUNCTION private.bump_external_completion_sources_v1()', t);
   EXECUTE format('CREATE TRIGGER external_completion_revision_delete_v1 AFTER DELETE ON %s REFERENCING OLD TABLE AS consultation_old_rows FOR EACH STATEMENT EXECUTE FUNCTION private.bump_external_completion_sources_v1()', t);
 END LOOP;
END
$triggers$;

-- Assinatura do resumo: revisões por lote geral no lugar de ler cada linha de origem.
DO $patch$
DECLARE src text; a integer; b integer;
BEGIN
 src:=pg_get_functiondef('private.dashboard_external_completion_manifest_v2(date,date)'::regprocedure);
 IF position('dashboard_external_completion_revision_v1' in src)>0 THEN RETURN; END IF;
 a:=position('), source_headers AS MATERIALIZED (' in src);
 b:=position('), source_snapshot AS MATERIALIZED (' in src);
 IF a=0 OR b=0 OR b<a THEN RAISE EXCEPTION 'DASHBOARD_MANIFEST_SHAPE_CHANGED'; END IF;
 src:=substr(src,1,a-1)||'), source_headers AS MATERIALIZED (
 -- Revisão por lote geral mantida por gatilhos (consulta, decisões, evidências, PCP,
 -- imagens, eventos de lote, roteiro e células) e versão do código: O(lotes), não O(linhas).
 SELECT CASE WHEN EXISTS(SELECT 1 FROM batch_scopes) THEN jsonb_build_object(''revision'',
   private.dashboard_external_completion_revision_v1(ARRAY(SELECT batch_id FROM batch_scopes ORDER BY batch_id)))
  ELSE ''{}''::jsonb END value
 '||substr(src,b);
 EXECUTE src;
END
$patch$;

-- ------------------------------------------------------------- cache do Painel
CREATE TABLE IF NOT EXISTS private.dashboard_external_completion_cache_v1 (
  cache_key text PRIMARY KEY,
  token text NOT NULL,
  payload jsonb NOT NULL,
  computed_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
REVOKE ALL ON private.dashboard_external_completion_cache_v1 FROM PUBLIC, anon, authenticated;

-- Mesmas verificações de acesso das funções originais (antes de qualquer leitura do cache).
CREATE OR REPLACE FUNCTION private.dashboard_external_completion_selected_v1()
 RETURNS uuid
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE selected uuid; actor public.profiles;
BEGIN
 SELECT * INTO actor FROM public.profiles WHERE id=auth.uid() AND active IS TRUE;
 IF actor.id IS NULL OR auth.role() IS DISTINCT FROM 'authenticated' THEN
  RAISE EXCEPTION 'Sem permissão para consultar os indicadores do painel.' USING errcode='42501'; END IF;
 IF actor.permissions ? 'view_dashboards' AND actor.permissions->'view_dashboards' IS DISTINCT FROM 'true'::jsonb THEN
  RAISE EXCEPTION 'A página Painel está desautorizada para este perfil.' USING errcode='42501'; END IF;
 IF NOT coalesce(public.has_permission('view_dashboards'),false) THEN
  RAISE EXCEPTION 'Sem permissão para consultar os indicadores do painel.' USING errcode='42501'; END IF;
 selected:=private.ws_requested_sector();
 IF selected IS NULL OR NOT coalesce(private.sector_can_read(selected),false) THEN
  RAISE EXCEPTION 'Setor inválido ou sem autorização.' USING errcode='42501'; END IF;
 RETURN selected;
END
$function$;
REVOKE ALL ON FUNCTION private.dashboard_external_completion_selected_v1() FROM PUBLIC;

CREATE OR REPLACE FUNCTION private.dashboard_external_completion_cached_v1(p_kind text, p_from date, p_to date, p_batch_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 VOLATILE SECURITY DEFINER
 SET search_path TO 'pg_catalog'
 SET statement_timeout TO '20s'
AS $function$
DECLARE selected uuid; batches uuid[]; actor text; tok text; k text; hit jsonb; result jsonb;
BEGIN
 IF p_kind NOT IN ('manifest','batch') THEN RAISE EXCEPTION 'DASHBOARD_CACHE_KIND_INVALID' USING errcode='22023'; END IF;
 selected:=private.dashboard_external_completion_selected_v1();
 -- Período inválido ou revisões desligadas: comportamento original, sem cache.
 IF p_from IS NULL OR p_to IS NULL OR p_to<p_from OR p_to-p_from>3660
    OR NOT coalesce(private.consultation_paging_enabled_v2(),false) THEN
  RETURN CASE p_kind WHEN 'manifest' THEN private.dashboard_external_completion_manifest_v2(p_from,p_to)
    ELSE private.dashboard_external_completion_batch_v2(p_from,p_to,p_batch_id) END;
 END IF;
 IF p_kind='manifest' THEN
  batches:=ARRAY(SELECT DISTINCT imported.batch_id FROM private.external_packaging_imports imported
   WHERE imported.sector_id=selected AND (
    (imported.source_kind='official_csv' AND imported.state='completed'
     AND imported.completed_at >= (p_from::timestamp AT TIME ZONE 'America/Sao_Paulo')
     AND imported.completed_at < ((p_to+1)::timestamp AT TIME ZONE 'America/Sao_Paulo'))
    OR (imported.source_kind='admin_confirmation' AND imported.confirmed_at IS NOT NULL
     AND imported.state IN('applying','stopped','completed')
     AND EXISTS(SELECT 1 FROM private.external_packaging_decisions applied
      WHERE applied.import_id=imported.id AND applied.processed AND applied.action='complete'
       AND applied.result='externally_completed'
       AND applied.processed_at >= (p_from::timestamp AT TIME ZONE 'America/Sao_Paulo')
       AND applied.processed_at < ((p_to+1)::timestamp AT TIME ZONE 'America/Sao_Paulo'))))
   ORDER BY 1);
 ELSE
  batches:=ARRAY[p_batch_id];
 END IF;
 SELECT jsonb_build_object('id',p.id,'active',p.active,'role',p.role,'permissions',p.permissions,
   'permission_version',to_jsonb(p)->'permission_version')::text INTO actor
 FROM public.profiles p WHERE p.id=auth.uid();
 tok:=md5(concat_ws('|',actor,private.dashboard_external_completion_revision_v1(batches)));
 k:=md5(concat_ws('|',p_kind,selected,auth.uid(),p_from,p_to,p_batch_id));
 SELECT cached.payload INTO hit FROM private.dashboard_external_completion_cache_v1 cached
 WHERE cached.cache_key=k AND cached.token=tok AND cached.computed_at > clock_timestamp()-interval '15 minutes';
 IF hit IS NOT NULL THEN RETURN hit; END IF;
 result:=CASE p_kind WHEN 'manifest' THEN private.dashboard_external_completion_manifest_v2(p_from,p_to)
   ELSE private.dashboard_external_completion_batch_v2(p_from,p_to,p_batch_id) END;
 IF result IS NOT NULL THEN
  INSERT INTO private.dashboard_external_completion_cache_v1 AS cached(cache_key,token,payload,computed_at)
  VALUES(k,tok,result,clock_timestamp())
  ON CONFLICT(cache_key) DO UPDATE SET token=excluded.token,payload=excluded.payload,computed_at=excluded.computed_at;
  DELETE FROM private.dashboard_external_completion_cache_v1 old
  WHERE old.ctid IN (SELECT x.ctid FROM private.dashboard_external_completion_cache_v1 x
    WHERE x.computed_at < clock_timestamp()-interval '2 days' LIMIT 200);
 END IF;
 RETURN result;
END
$function$;
REVOKE ALL ON FUNCTION private.dashboard_external_completion_cached_v1(text,date,date,uuid) FROM PUBLIC;

CREATE OR REPLACE FUNCTION public.get_dashboard_external_completion_manifest_v2(p_from date, p_to date)
 RETURNS jsonb
 LANGUAGE plpgsql
 VOLATILE
 SET search_path TO 'pg_catalog'
 SET statement_timeout TO '20s'
AS $function$BEGIN RETURN private.dashboard_external_completion_cached_v1('manifest',p_from,p_to,NULL); END$function$;

CREATE OR REPLACE FUNCTION public.get_dashboard_external_completion_batch_v2(p_from date, p_to date, p_batch_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 VOLATILE
 SET search_path TO 'pg_catalog'
 SET statement_timeout TO '20s'
AS $function$BEGIN RETURN private.dashboard_external_completion_cached_v1('batch',p_from,p_to,p_batch_id); END$function$;

GRANT EXECUTE ON FUNCTION private.dashboard_external_completion_cached_v1(text,date,date,uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_dashboard_external_completion_manifest_v2(date,date) TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_dashboard_external_completion_batch_v2(date,date,uuid) TO authenticated;
REVOKE EXECUTE ON FUNCTION public.get_dashboard_external_completion_manifest_v2(date,date) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.get_dashboard_external_completion_batch_v2(date,date,uuid) FROM PUBLIC, anon;

-- ------------------------------------------------- cache da tela de coleta
-- Renova o resumo dos lotes gerais abertos (ou com posto ativo) que ficaram
-- desatualizados; durante a coleta a própria projeção já o mantém em dia.
CREATE OR REPLACE FUNCTION private.refresh_stale_collection_batch_snapshots_v1(p_limit integer DEFAULT 4)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE target uuid; refreshed integer:=0;
BEGIN
 IF NOT pg_try_advisory_xact_lock(hashtextextended('refresh_stale_collection_batch_snapshots_v1',0)) THEN RETURN 0; END IF;
 PERFORM set_config('request.jwt.claims','{"role":"service_role"}',true);
 PERFORM set_config('lock_timeout','1s',true);
 FOR target IN
  SELECT batch.id FROM public.promob_import_batches batch
  WHERE (coalesce(batch.progress_percent,0)<100
     OR EXISTS(SELECT 1 FROM public.production_cell_active_contexts context
       WHERE context.active_pcp_import_batch_id=batch.id))
   AND NOT EXISTS(SELECT 1 FROM private.collection_shared_batch_stage_snapshots cached
       WHERE cached.pcp_import_batch_id=batch.id
         AND cached.source_batch_updated_at IS NOT DISTINCT FROM batch.collection_snapshot_updated_at)
  ORDER BY EXISTS(SELECT 1 FROM public.production_cell_active_contexts context
       WHERE context.active_pcp_import_batch_id=batch.id) DESC, batch.collection_snapshot_updated_at DESC NULLS LAST
  LIMIT greatest(1,least(coalesce(p_limit,4),20))
 LOOP
  BEGIN
   PERFORM private.refresh_shared_collection_batch_snapshot(target);
   refreshed:=refreshed+1;
  EXCEPTION WHEN OTHERS THEN
   RAISE LOG 'collection batch snapshot refresh skipped for %: %',target,SQLSTATE;
  END;
 END LOOP;
 RETURN refreshed;
END
$function$;
REVOKE ALL ON FUNCTION private.refresh_stale_collection_batch_snapshots_v1(integer) FROM PUBLIC;

DO $cron$
BEGIN
 PERFORM cron.unschedule(jobid) FROM cron.job WHERE jobname='refresh-stale-collection-snapshots-v1';
 PERFORM cron.schedule('refresh-stale-collection-snapshots-v1','20 seconds',
   $$SET statement_timeout='15s'; SELECT private.refresh_stale_collection_batch_snapshots_v1(4);$$);
END
$cron$;

-- ---------------------------------------------------------------- índices
-- Chaves estrangeiras sem índice em tabelas grandes: cada exclusão de lote, peça,
-- pedido ou etiqueta varria a tabela filha inteira.
CREATE INDEX IF NOT EXISTS idx_production_tags_item_id ON public.production_tags (item_id) WHERE item_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_stage_readings_tag_id ON public.production_stage_readings (tag_id) WHERE tag_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_stage_readings_production_order_id ON public.production_stage_readings (production_order_id) WHERE production_order_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_projection_outbox_piece_id ON public.collection_projection_outbox (piece_id) WHERE piece_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_projection_outbox_lot_id ON public.collection_projection_outbox (lot_id) WHERE lot_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_replacement_orders_lot_id ON public.replacement_orders (lot_id) WHERE lot_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_replacement_orders_production_order_id ON public.replacement_orders (production_order_id) WHERE production_order_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_production_events_production_order_id ON public.production_events (production_order_id) WHERE production_order_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_production_events_operator_id ON public.production_events (operator_id) WHERE operator_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_production_entries_production_order_id ON public.production_entries (production_order_id) WHERE production_order_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_production_entries_pcp_import_batch_id ON public.production_entries (pcp_import_batch_id) WHERE pcp_import_batch_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_production_entries_operator_id ON public.production_entries (operator_id) WHERE operator_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_coletas_producao_operator_id ON public.coletas_producao (operator_id) WHERE operator_id IS NOT NULL;

-- Duplicados exatos de índices únicos (mesmas colunas e predicado).
DROP INDEX IF EXISTS public.idx_prod_tags_lookup;
DROP INDEX IF EXISTS public.idx_production_pieces_piece_uid;
DROP INDEX IF EXISTS public.idx_production_pieces_traceability_code;

-- --------------------------------------- diagnóstico de alertas: um por setor
CREATE TABLE IF NOT EXISTS private.mes_alert_diagnostic_claims_v1 (
  sector_key uuid PRIMARY KEY,
  claimed_at timestamptz NOT NULL,
  claimed_by uuid
);
REVOKE ALL ON private.mes_alert_diagnostic_claims_v1 FROM PUBLIC, anon, authenticated;

-- Cada aba aberta rodava o diagnóstico completo a cada 5 min. Quem tem acesso
-- global ao setor reserva a vez; as demais abas só leem os alertas já gravados.
CREATE OR REPLACE FUNCTION public.claim_mes_alert_diagnostic_v1(p_min_interval_seconds integer DEFAULT 240)
 RETURNS boolean
 LANGUAGE plpgsql
 VOLATILE SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE claimed boolean:=false; interval_s integer:=greatest(30,least(coalesce(p_min_interval_seconds,240),900));
BEGIN
 IF auth.uid() IS NULL OR auth.role() IS DISTINCT FROM 'authenticated' THEN
   RAISE EXCEPTION 'Sem permissão.' USING errcode='42501';
 END IF;
 INSERT INTO private.mes_alert_diagnostic_claims_v1 AS c(sector_key,claimed_at,claimed_by)
 VALUES(coalesce(private.ws_requested_sector(),'00000000-0000-0000-0000-000000000000'::uuid),clock_timestamp(),auth.uid())
 ON CONFLICT(sector_key) DO UPDATE SET claimed_at=excluded.claimed_at,claimed_by=excluded.claimed_by
 WHERE c.claimed_at < clock_timestamp()-make_interval(secs=>interval_s)
 RETURNING true INTO claimed;
 RETURN coalesce(claimed,false);
END
$function$;
REVOKE ALL ON FUNCTION public.claim_mes_alert_diagnostic_v1(integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.claim_mes_alert_diagnostic_v1(integer) TO authenticated;
