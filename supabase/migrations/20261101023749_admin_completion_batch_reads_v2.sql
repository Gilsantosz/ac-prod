BEGIN;
SET LOCAL lock_timeout='3s';
SET LOCAL statement_timeout='20s';
-- Audited administrative declarations are a distinct source; CSV-only JSON and the live authorization/cache boundary are preserved.
DO $candidate_guard$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM pg_proc WHERE oid=to_regprocedure('private.dashboard_external_completion_metrics_v1(date,date)')
  AND md5(prosrc)='922d2731ecb1823d871bf0a59d3bb6cf' AND prosecdef AND provolatile='s'
  AND pg_get_userbyid(proowner)='postgres' AND proconfig=ARRAY['search_path=pg_catalog','statement_timeout=20s','plan_cache_mode=force_generic_plan']::text[]
  AND proacl::text='{postgres=X/postgres,authenticated=X/postgres}')
 THEN RAISE EXCEPTION 'DASHBOARD_BATCH_V2_RPC_SOURCE_CHANGED'; END IF;
END $candidate_guard$;
DO $installed$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM pg_proc WHERE oid=to_regprocedure('private.external_completion_audit_projection_v1(uuid,text[],jsonb,jsonb)')
  AND md5(prosrc)='e35642feeae5f4cede589f58abe64427' AND NOT prosecdef AND provolatile='i' AND NOT proisstrict AND proparallel='s'
  AND prorows=1 AND proretset AND pg_get_userbyid(proowner)='postgres' AND proconfig=ARRAY['search_path=pg_catalog']::text[]
  AND proacl::text='{postgres=X/postgres}')
  OR NOT EXISTS(SELECT 1 FROM pg_proc WHERE oid=to_regprocedure('private.refresh_external_completion_decision_projection_v1()')
   AND md5(prosrc)='0731f6581b6bb22e8beab4692416f5fa' AND prosecdef AND provolatile='v' AND pg_get_userbyid(proowner)='postgres'
   AND proconfig=ARRAY['search_path=pg_catalog']::text[] AND proacl::text='{postgres=X/postgres}')
 THEN RAISE EXCEPTION 'DASHBOARD_BATCH_V2_INSTALLATION_CHANGED'; END IF;
END $installed$;
DO $candidate_relation$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM pg_class cache WHERE cache.oid=to_regclass('private.external_completion_decision_projections')
  AND cache.relrowsecurity AND pg_get_userbyid(cache.relowner)='postgres'
  AND NOT EXISTS(SELECT 1 FROM aclexplode(coalesce(cache.relacl,acldefault('r',cache.relowner))) grant_row WHERE grant_row.grantee<>cache.relowner))
 THEN RAISE EXCEPTION 'DASHBOARD_BATCH_V2_PRIVACY_CHANGED'; END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_trigger WHERE tgrelid=to_regclass('private.external_packaging_decisions')
  AND tgname='external_completion_decision_projection_refresh' AND tgenabled='O' AND tgtype=21
  AND cardinality(tgattr::smallint[])=0 AND tgqual IS NULL AND tgnargs=0
  AND tgfoid=to_regprocedure('private.refresh_external_completion_decision_projection_v1()'))
  OR NOT EXISTS(SELECT 1 FROM pg_constraint WHERE conrelid=to_regclass('private.external_completion_decision_projections')
   AND contype='p' AND conkey=ARRAY[(SELECT attnum FROM pg_attribute WHERE attrelid=conrelid AND attname='decision_id')]::smallint[])
  OR NOT EXISTS(SELECT 1 FROM pg_constraint WHERE conrelid=to_regclass('private.external_completion_decision_projections')
   AND contype='f' AND confrelid=to_regclass('private.external_packaging_decisions') AND confdeltype='c' AND confupdtype='a'
   AND convalidated AND NOT condeferrable
   AND conkey=ARRAY[(SELECT attnum FROM pg_attribute WHERE attrelid=conrelid AND attname='decision_id')]::smallint[]
   AND confkey=ARRAY[(SELECT attnum FROM pg_attribute WHERE attrelid=confrelid AND attname='id')]::smallint[])
 THEN RAISE EXCEPTION 'DASHBOARD_BATCH_V2_RELATION_CHANGED'; END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_proc WHERE oid=to_regprocedure('private.external_completion_snapshot_projection_v1(jsonb,boolean)')
  AND md5(prosrc)='eaade13ed0c5e3be1730d91025f62fb0' AND NOT prosecdef AND provolatile='i'
  AND pg_get_userbyid(proowner)='postgres' AND proconfig=ARRAY['search_path=pg_catalog']::text[]
  AND proacl::text='{postgres=X/postgres}')
 THEN RAISE EXCEPTION 'DASHBOARD_BATCH_V2_SNAPSHOT_HELPER_CHANGED'; END IF;
 IF EXISTS(SELECT 1 FROM (VALUES('import_id','uuid'),('piece_id','uuid'),('root_piece_id','uuid'),('route_prefix','text[]'),('match_context','jsonb'),('metadata_ready','boolean')) expected(name,type)
  WHERE NOT EXISTS(SELECT 1 FROM pg_attribute WHERE attrelid=to_regclass('private.external_completion_decision_projections')
   AND attname=expected.name AND atttypid=to_regtype(expected.type) AND attnum>0 AND NOT attisdropped))
  OR EXISTS(SELECT 1 FROM pg_policy WHERE polrelid=to_regclass('private.external_completion_decision_projections'))
  OR EXISTS(SELECT 1 FROM pg_attribute column_row CROSS JOIN LATERAL aclexplode(column_row.attacl) grant_row
   WHERE column_row.attrelid=to_regclass('private.external_completion_decision_projections')
    AND grant_row.grantee<>(SELECT relowner FROM pg_class WHERE oid=column_row.attrelid))
 THEN RAISE EXCEPTION 'DASHBOARD_BATCH_V2_CACHE_CHANGED'; END IF;
 IF EXISTS(SELECT 1 FROM (VALUES('audit_ready','boolean'),('audit_valid','boolean'),('audit_before_lot_text','text'),('audit_after_lot_text','text'),('audit_before_batch_text','text'),('audit_after_batch_text','text'),('audit_before_steps','text[]'),('audit_after_steps','text[]')) expected(name,type)
  WHERE NOT EXISTS(SELECT 1 FROM pg_attribute WHERE attrelid=to_regclass('private.external_completion_decision_projections')
   AND attname=expected.name AND atttypid=to_regtype(expected.type) AND attnum>0 AND NOT attisdropped))
 THEN RAISE EXCEPTION 'DASHBOARD_BATCH_V2_SHAPE_CHANGED'; END IF;
END $candidate_relation$;

DO $provenance_guard$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM pg_attribute WHERE attrelid=to_regclass('private.external_packaging_imports')
   AND attname='source_kind' AND atttypid='text'::regtype AND attnotnull AND NOT attisdropped)
  OR NOT EXISTS(SELECT 1 FROM pg_attrdef defaults JOIN pg_attribute attribute
   ON attribute.attrelid=defaults.adrelid AND attribute.attnum=defaults.adnum
   WHERE defaults.adrelid=to_regclass('private.external_packaging_imports') AND attribute.attname='source_kind'
    AND pg_get_expr(defaults.adbin,defaults.adrelid)=$default$'official_csv'::text$default$)
  OR NOT EXISTS(SELECT 1 FROM pg_constraint WHERE conrelid=to_regclass('private.external_packaging_imports')
   AND contype='c' AND convalidated AND pg_get_constraintdef(oid)=$check$CHECK ((source_kind = ANY (ARRAY['official_csv'::text, 'admin_confirmation'::text])))$check$)
 THEN RAISE EXCEPTION 'DASHBOARD_BATCH_V2_PROVENANCE_CHANGED'; END IF;
END $provenance_guard$;
DO $wrapper_guard$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM pg_proc WHERE oid=to_regprocedure('public.get_dashboard_external_completion_metrics_v1(date,date)')
  AND md5(prosrc)='3120cbcdd9f6b80fdc6869b258b6a95b' AND NOT prosecdef AND provolatile='s' AND NOT proisstrict AND NOT proretset
  AND prokind='f' AND proparallel='u' AND NOT proleakproof AND prorettype='jsonb'::regtype
  AND pg_get_userbyid(proowner)='postgres' AND proconfig=ARRAY['search_path=pg_catalog']::text[]
  AND proacl::text='{postgres=X/postgres,authenticated=X/postgres}')
 THEN RAISE EXCEPTION 'DASHBOARD_BATCH_V2_WRAPPER_CHANGED'; END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_proc WHERE oid=to_regprocedure('private.dashboard_external_completion_metrics_v1(date,date)')
  AND NOT proisstrict AND NOT proretset AND prokind='f' AND proparallel='u' AND NOT proleakproof
  AND prorettype='jsonb'::regtype AND prolang=(SELECT oid FROM pg_language WHERE lanname='plpgsql'))
 THEN RAISE EXCEPTION 'DASHBOARD_BATCH_V2_ENVELOPE_CHANGED'; END IF;
END $wrapper_guard$;
DO $additive_guard$
BEGIN
 IF EXISTS(SELECT 1 FROM unnest(ARRAY['private.dashboard_external_completion_batch_v2(date,date,uuid)','private.dashboard_external_completion_manifest_v2(date,date)','public.get_dashboard_external_completion_batch_v2(date,date,uuid)','public.get_dashboard_external_completion_manifest_v2(date,date)','public.get_dashboard_external_completion_release_v2()']) signature WHERE to_regprocedure(signature) IS NOT NULL)
 THEN RAISE EXCEPTION 'DASHBOARD_BATCH_V2_ALREADY_EXISTS';END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_index i WHERE i.indexrelid=to_regclass('private.external_packaging_history_piece') AND i.indisvalid AND i.indisready
  AND md5(pg_get_indexdef(i.indexrelid))='dc49a478de870ac6a946317933296038')
 THEN RAISE EXCEPTION 'DASHBOARD_BATCH_V2_HISTORY_INDEX_CHANGED';END IF;
 IF EXISTS(SELECT 1 FROM pg_class WHERE oid=to_regclass('private.external_completion_decision_projections') AND relforcerowsecurity)
 THEN RAISE EXCEPTION 'DASHBOARD_BATCH_V2_PRIVACY_CHANGED';END IF;
END $additive_guard$;
-- Additive read APIs only. Existing v1 calculation, facts, flags and RLS remain untouched.
CREATE OR REPLACE FUNCTION private.dashboard_external_completion_batch_v2(p_from date, p_to date, p_batch_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog'
 SET statement_timeout TO '20s'
 SET plan_cache_mode TO 'force_generic_plan'
AS $function$
-- external_completion_metrics_v1: read-only audited operational volume, never operator productivity.
DECLARE selected uuid; result jsonb; actor public.profiles;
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
 IF p_from IS NULL OR p_to IS NULL OR p_to<p_from OR p_to-p_from>3660 THEN
  RAISE EXCEPTION 'Informe um período válido de até dez anos.' USING errcode='22023'; END IF;
 WITH readable_lots AS MATERIALIZED (
  SELECT public.current_profile_readable_lot_ids() id
 ), actor_scope AS MATERIALIZED (
  SELECT public.current_profile_has_global_cell_access() global_cells
 ), cell_map AS MATERIALIZED (
  SELECT public.normalize_route_step_code(route.code) step_code,
    CASE WHEN count(DISTINCT cell.name)=1 THEN min(cell.name) END cell_name
  FROM public.routing_steps route JOIN public.cells cell ON cell.id=route.cell_id
  WHERE route.active IS TRUE AND public.profile_can_access_cell(cell.name)
  GROUP BY public.normalize_route_step_code(route.code)
 ), period_batches AS MATERIALIZED (
  -- Prune batches without completions in this period, but keep earlier imports
  -- of the selected batches below: first-completion deduplication needs them.
  SELECT DISTINCT batch_id FROM private.external_packaging_imports
  WHERE sector_id=selected AND batch_id=p_batch_id AND (
   (source_kind='official_csv' AND state='completed' AND completed_at >= (p_from::timestamp AT TIME ZONE 'America/Sao_Paulo')
    AND completed_at < ((p_to+1)::timestamp AT TIME ZONE 'America/Sao_Paulo'))
   OR (source_kind='admin_confirmation' AND confirmed_at IS NOT NULL AND state IN('applying','stopped','completed')
    AND EXISTS(SELECT 1 FROM private.external_packaging_decisions applied
     WHERE applied.import_id=external_packaging_imports.id AND applied.processed AND applied.action='complete'
      AND applied.result='externally_completed' AND applied.processed_at >= (p_from::timestamp AT TIME ZONE 'America/Sao_Paulo')
      AND applied.processed_at < ((p_to+1)::timestamp AT TIME ZONE 'America/Sao_Paulo'))))
 ), scoped_imports AS MATERIALIZED (
  SELECT imported.id import_id,imported.batch_id,imported.completed_at,imported.sector_id,batch.general_lot_code,imported.source_kind,imported.state
  FROM private.external_packaging_imports imported JOIN period_batches period ON period.batch_id=imported.batch_id
  JOIN public.promob_import_batches batch ON batch.id=imported.batch_id
  WHERE imported.sector_id=selected AND (
   (imported.source_kind='official_csv' AND imported.state='completed' AND imported.completed_at IS NOT NULL
    AND imported.completed_at < ((p_to+1)::timestamp AT TIME ZONE 'America/Sao_Paulo'))
   OR (imported.source_kind='admin_confirmation' AND imported.confirmed_at IS NOT NULL AND imported.state IN('applying','stopped','completed')
    AND EXISTS(SELECT 1 FROM private.external_packaging_decisions applied WHERE applied.import_id=imported.id
     AND applied.processed AND applied.action='complete' AND applied.result='externally_completed'
     AND applied.processed_at < ((p_to+1)::timestamp AT TIME ZONE 'America/Sao_Paulo'))))
   AND private.ws_matches_in_sector(selected,'promob_import_batches',to_jsonb(batch))
 ), scoped_lots AS MATERIALIZED (
  SELECT lot.id,lot.pcp_import_batch_id,lot.order_number,lot.production_order_id,lot.order_id
  FROM public.production_lots lot JOIN readable_lots readable ON readable.id=lot.id
  WHERE EXISTS(SELECT 1 FROM scoped_imports imported WHERE imported.batch_id=lot.pcp_import_batch_id)
   AND private.ws_matches_in_sector(selected,'production_lots',to_jsonb(lot))
 ), scoped_pieces AS MATERIALIZED (
  -- Resolve workspace ownership once per piece, before joining decisions and roots.
  -- Both aliases retain the same lot, batch, and sector authorization boundary.
  SELECT piece.id,piece.lot_id,piece.pcp_import_batch_id,piece.legacy_production_lot_item_id,piece.traceability_code
  FROM public.production_pieces piece
  JOIN scoped_lots lot ON lot.id=piece.lot_id AND lot.pcp_import_batch_id=piece.pcp_import_batch_id
  -- Actor activity, selected sector and sector grant were already checked above.
  -- Canonical assigned ownership uses the same decision as ws_matches_in_sector;
  -- legacy pieces without an assignment still use its lineage inference.
  LEFT JOIN private.ws_ownership owner ON owner.relation_name='production_pieces' AND owner.resource_id=piece.id::text
  WHERE CASE WHEN owner.sector_id IS NOT NULL THEN owner.sector_id=selected
    ELSE private.ws_matches_in_sector(selected,'production_pieces',to_jsonb(piece)) END
 ), scope_context AS MATERIALIZED (
 SELECT jsonb_build_object('contract','dashboard-external-completion/2/batch/922d2731ecb1823d871bf0a59d3bb6cf','from',p_from,'to',p_to,'sector',selected,
  'actor',(SELECT jsonb_build_object('id',p.id,'active',p.active,'role',p.role,'permissions',p.permissions,'permission_version',to_jsonb(p)->'permission_version') FROM public.profiles p WHERE p.id=auth.uid()),
  'global',(SELECT global_cells FROM actor_scope),
  'cells',coalesce((SELECT jsonb_agg(to_jsonb(c) ORDER BY step_code) FROM cell_map c),'[]'::jsonb)) value
 ), scope_import_groups AS MATERIALIZED (
 SELECT batch_id,jsonb_agg(to_jsonb(i) ORDER BY import_id) items FROM scoped_imports i GROUP BY batch_id
 ), scope_lot_groups AS MATERIALIZED (
 SELECT pcp_import_batch_id batch_id,jsonb_agg(to_jsonb(l) ORDER BY id) items FROM scoped_lots l GROUP BY pcp_import_batch_id
 ), scope_piece_groups AS MATERIALIZED (
 SELECT pcp_import_batch_id batch_id,jsonb_agg(to_jsonb(p) ORDER BY id) items FROM scoped_pieces p GROUP BY pcp_import_batch_id
 ), batch_scopes AS MATERIALIZED (
 SELECT i.batch_id,encode(sha256(convert_to((context.value||jsonb_build_object('imports',i.items,'lots',l.items,'pieces',coalesce(p.items,'[]'::jsonb)))::text,'UTF8')),'hex') scope_token
 FROM scope_import_groups i JOIN scope_lot_groups l ON l.batch_id=i.batch_id
 LEFT JOIN scope_piece_groups p ON p.batch_id=i.batch_id CROSS JOIN scope_context context
 ), scoped_decisions AS MATERIALIZED (
  -- Audit snapshots contain full production rows. Keep only the fields read
  -- by this projection before materializing and sorting the audited stages.
  SELECT decision.id decision_id,decision.import_id,decision.piece_id,partial_application.processed_at applied_at,
   CASE WHEN cached.metadata_ready THEN cached.root_piece_id ELSE source_body.root_piece_id END root_piece_id,
   CASE WHEN cached.metadata_ready THEN cached.route_prefix ELSE source_body.route_prefix END route_prefix,
   CASE WHEN cached.metadata_ready THEN cached.match_context ELSE source_body.match_context END match_context,
   CASE WHEN cached.audit_ready AND cached.metadata_ready THEN NULL::jsonb ELSE jsonb_build_object('id',snapshot_before.value->'id','lot_id',snapshot_before.value->'lot_id',
    'pcp_import_batch_id',snapshot_before.value->'pcp_import_batch_id',
    'route_steps',snapshot_before.value->'route_steps','completed_steps',snapshot_before.value->'completed_steps') END apply_before_state,
   CASE WHEN cached.audit_ready AND cached.metadata_ready THEN NULL::jsonb ELSE jsonb_build_object('id',snapshot_after.value->'id','lot_id',snapshot_after.value->'lot_id',
    'pcp_import_batch_id',snapshot_after.value->'pcp_import_batch_id',
    'route_steps',snapshot_after.value->'route_steps','completed_steps',snapshot_after.value->'completed_steps') END after_state,
   (cached.audit_ready AND cached.metadata_ready) audit_ready,cached.audit_valid,
   cached.audit_before_lot_text,cached.audit_after_lot_text,cached.audit_before_batch_text,cached.audit_after_batch_text,
   cached.audit_before_steps,cached.audit_after_steps,
   -- Admin declarations cover the whole raw programmed route. The existing snapshot guard
   -- proves prefix equality; matching its total cardinality prevents partial admin evidence.
   CASE WHEN imported.source_kind='admin_confirmation' THEN
    cardinality(CASE WHEN cached.metadata_ready THEN cached.route_prefix ELSE source_body.route_prefix END)=
     jsonb_array_length(CASE WHEN jsonb_typeof(snapshot_before.value->'route_steps')='array'
      THEN snapshot_before.value->'route_steps' ELSE '[]'::jsonb END)
    ELSE true END admin_route_complete,
   admin_fallback.id IS NOT NULL admin_fallback_requested,
   -- JSON boolean true is required: strings, missing flags and NULL never imply a stage.
   (jsonb_typeof(fallback_before.value->'completed_steps')='array'
    AND jsonb_typeof(fallback_after.value->'completed_steps')='array'
    AND fallback_before.value->>'id'=decision.piece_id::text
    AND fallback_after.value->>'id'=decision.piece_id::text
    AND fallback_before.value->'route_steps' IN('null'::jsonb,'[]'::jsonb)
    AND fallback_before.value->'route_steps'=fallback_after.value->'route_steps'
    AND cardinality(CASE WHEN cached.metadata_ready THEN cached.route_prefix ELSE source_body.route_prefix END)>0
    AND (CASE WHEN cached.metadata_ready THEN cached.route_prefix ELSE source_body.route_prefix END)=array_remove(ARRAY[
     CASE WHEN fallback_before.value->'requires_cut'='true'::jsonb THEN 'cut' END,
     CASE WHEN fallback_before.value->'requires_edge'='true'::jsonb THEN 'edge' END,
     CASE WHEN fallback_before.value->'requires_cnc'='true'::jsonb THEN 'cnc' END,
     CASE WHEN fallback_before.value->'requires_joinery'='true'::jsonb OR fallback_before.value->'manual_joinery'='true'::jsonb THEN 'joinery' END,
     CASE WHEN fallback_before.value->'requires_separation'='true'::jsonb THEN 'separation' END,
     CASE WHEN fallback_before.value->'requires_packaging'='true'::jsonb THEN 'packaging' END
    ]::text[],NULL)
    AND (fallback_before.value->'requires_cut') IS NOT DISTINCT FROM (fallback_after.value->'requires_cut')
    AND (fallback_before.value->'requires_edge') IS NOT DISTINCT FROM (fallback_after.value->'requires_edge')
    AND (fallback_before.value->'requires_cnc') IS NOT DISTINCT FROM (fallback_after.value->'requires_cnc')
    AND (fallback_before.value->'requires_joinery') IS NOT DISTINCT FROM (fallback_after.value->'requires_joinery')
    AND (fallback_before.value->'manual_joinery') IS NOT DISTINCT FROM (fallback_after.value->'manual_joinery')
    AND (fallback_before.value->'requires_separation') IS NOT DISTINCT FROM (fallback_after.value->'requires_separation')
    AND (fallback_before.value->'requires_packaging') IS NOT DISTINCT FROM (fallback_after.value->'requires_packaging')) admin_fallback_valid
  FROM private.external_packaging_decisions decision
  JOIN scoped_imports imported ON imported.import_id=decision.import_id
  -- The private derived projection stores no authorization. All request-scoped gates remain above and below.
  -- COALESCE evaluates the original source only while this decision has no derived projection yet.
  LEFT JOIN private.external_completion_decision_projections cached ON cached.decision_id=decision.id
  -- Only id/import/piece and the eligibility predicate are read from this covering source scan.
  LEFT JOIN LATERAL (
   SELECT original.root_piece_id,original.route_prefix,original.match_context,original.apply_before_state,original.after_state
   FROM private.external_packaging_decisions original
   WHERE original.id=decision.id AND NOT coalesce(cached.metadata_ready,false) OFFSET 0
  ) source_body ON true
  CROSS JOIN LATERAL (SELECT coalesce(cached.before_projection,source_body.apply_before_state || '{}'::jsonb) value OFFSET 0) snapshot_before
  CROSS JOIN LATERAL (SELECT coalesce(cached.after_projection,source_body.after_state || '{}'::jsonb) value OFFSET 0) snapshot_after
  -- No raw snapshot read is added for CSV or a normal admin route.
  LEFT JOIN LATERAL (
   SELECT original.id,original.apply_before_state,original.after_state
   FROM private.external_packaging_decisions original
   WHERE original.id=decision.id AND imported.source_kind='admin_confirmation'
    AND (CASE WHEN cached.metadata_ready THEN cached.match_context ELSE source_body.match_context END)->>'admin_fallback_route'='true'
   OFFSET 0
  ) admin_fallback ON true
  CROSS JOIN LATERAL (SELECT admin_fallback.apply_before_state || '{}'::jsonb value OFFSET 0) fallback_before
  CROSS JOIN LATERAL (SELECT admin_fallback.after_state || '{}'::jsonb value OFFSET 0) fallback_after
  -- Keep the CSV covering path intact. Only eligible administrative
  -- decisions read their stable per-piece application timestamp by primary key.
  LEFT JOIN LATERAL (
   SELECT original.processed_at FROM private.external_packaging_decisions original
   WHERE original.id=decision.id AND imported.source_kind='admin_confirmation'
    AND imported.state IN('applying','stopped','completed') OFFSET 0
  ) partial_application ON true
  WHERE decision.processed AND decision.action='complete' AND decision.result='externally_completed'
   AND (imported.source_kind='official_csv' OR (partial_application.processed_at IS NOT NULL
    AND partial_application.processed_at < ((p_to+1)::timestamp AT TIME ZONE 'America/Sao_Paulo')))
 ), decision_bindings AS MATERIALIZED (
  -- Authorize and validate one physical decision before expanding its stage evidence.
  SELECT imported.import_id,imported.batch_id,imported.sector_id,imported.general_lot_code,imported.source_kind,
   CASE WHEN imported.source_kind='admin_confirmation' AND imported.state IN('applying','stopped','completed')
    THEN decision.applied_at ELSE imported.completed_at END completed_at,
   CASE WHEN imported.source_kind='admin_confirmation' AND imported.state IN('applying','stopped','completed')
    THEN 'administrative_piece_processed_at' ELSE 'reconciliation_completed_at' END admin_date_basis,
   piece.id piece_id,piece.lot_id,lot.order_number,lot.production_order_id,lot.order_id,
   piece.legacy_production_lot_item_id,decision.decision_id,decision.root_piece_id,
   CASE WHEN decision.audit_ready THEN decision.audit_before_steps ELSE ARRAY(SELECT step FROM jsonb_array_elements_text(CASE WHEN jsonb_typeof(decision.apply_before_state->'completed_steps')='array' THEN decision.apply_before_state->'completed_steps' ELSE '[]'::jsonb END) WITH ORDINALITY completed(step,ord) ORDER BY ord) END before_steps,
   CASE WHEN decision.audit_ready THEN decision.audit_after_steps ELSE ARRAY(SELECT step FROM jsonb_array_elements_text(CASE WHEN jsonb_typeof(decision.after_state->'completed_steps')='array' THEN decision.after_state->'completed_steps' ELSE '[]'::jsonb END) WITH ORDINALITY completed(step,ord) ORDER BY ord) END after_steps,
   decision.route_prefix,decision.match_context,
   CASE WHEN decision.admin_fallback_requested THEN decision.admin_fallback_valid
    AND CASE WHEN decision.audit_ready THEN
     decision.audit_before_lot_text=piece.lot_id::text AND decision.audit_after_lot_text=piece.lot_id::text
     AND decision.audit_before_batch_text=imported.batch_id::text AND decision.audit_after_batch_text=imported.batch_id::text
    ELSE decision.apply_before_state->>'lot_id'=piece.lot_id::text AND decision.after_state->>'lot_id'=piece.lot_id::text
     AND decision.apply_before_state->>'pcp_import_batch_id'=imported.batch_id::text AND decision.after_state->>'pcp_import_batch_id'=imported.batch_id::text END
   ELSE CASE WHEN decision.audit_ready THEN decision.audit_valid
    AND decision.audit_before_lot_text=piece.lot_id::text AND decision.audit_after_lot_text=piece.lot_id::text
    AND decision.audit_before_batch_text=imported.batch_id::text AND decision.audit_after_batch_text=imported.batch_id::text
   ELSE (jsonb_typeof(decision.apply_before_state->'completed_steps')='array'
   AND jsonb_typeof(decision.after_state->'completed_steps')='array'
   AND decision.apply_before_state->>'id'=piece.id::text AND decision.after_state->>'id'=piece.id::text
   AND decision.apply_before_state->>'lot_id'=piece.lot_id::text AND decision.after_state->>'lot_id'=piece.lot_id::text
   AND decision.apply_before_state->>'pcp_import_batch_id'=imported.batch_id::text AND decision.after_state->>'pcp_import_batch_id'=imported.batch_id::text
   AND jsonb_typeof(decision.apply_before_state->'route_steps')='array'
   AND decision.apply_before_state->'route_steps'=decision.after_state->'route_steps'
   AND cardinality(decision.route_prefix)>0
   AND decision.route_prefix=ARRAY(SELECT step FROM jsonb_array_elements_text(CASE WHEN jsonb_typeof(decision.apply_before_state->'route_steps')='array' THEN decision.apply_before_state->'route_steps' ELSE '[]'::jsonb END) WITH ORDINALITY route(step,ord) WHERE ord<=cardinality(decision.route_prefix) ORDER BY ord) ) END AND decision.admin_route_complete END snapshot_valid
  FROM scoped_imports imported
  JOIN scoped_decisions decision ON decision.import_id=imported.import_id
  JOIN scoped_pieces piece ON piece.id=decision.piece_id AND piece.pcp_import_batch_id=imported.batch_id
  JOIN scoped_lots lot ON lot.id=piece.lot_id AND lot.pcp_import_batch_id=imported.batch_id
 ), decision_pieces AS MATERIALIZED (
  -- The ready derived guard or the exact original fallback ran before these typed arrays are consumed.
  SELECT bound.import_id,bound.batch_id,bound.completed_at,bound.sector_id,bound.general_lot_code,bound.source_kind,bound.admin_date_basis,
   bound.piece_id,bound.lot_id,bound.order_number,bound.production_order_id,bound.order_id,
   bound.legacy_production_lot_item_id,bound.decision_id,bound.root_piece_id,bound.route_prefix,bound.match_context,
   bound.before_steps,bound.after_steps
  FROM decision_bindings bound
  WHERE bound.snapshot_valid
 ), candidates AS MATERIALIZED (
  -- Bind the decision to its physical piece before resolving the original root.
  -- This prevents a lot-wide root cross join and repeated JSON validation.
  SELECT candidate.*,root.traceability_code root_barcode FROM decision_pieces candidate
  JOIN scoped_pieces root ON root.id=candidate.root_piece_id
   AND root.pcp_import_batch_id=candidate.batch_id AND root.lot_id=candidate.lot_id
 ), evidence_rows AS MATERIALIZED (
  SELECT evidence.import_id,evidence.piece_id,evidence.step_code,evidence.proven
  FROM private.external_packaging_evidence evidence
  WHERE EXISTS(SELECT 1 FROM candidates candidate WHERE candidate.import_id=evidence.import_id AND candidate.piece_id=evidence.piece_id)
 ), actual_readings AS MATERIALIZED (
  SELECT DISTINCT reading.piece_id,reading.step_name FROM public.production_stage_readings reading
  WHERE reading.status='approved' AND EXISTS(SELECT 1 FROM candidates candidate WHERE candidate.piece_id=reading.piece_id)
 ), manual_lot_events AS MATERIALIZED (
  SELECT DISTINCT manual.lot_id,manual.step_code FROM public.lot_step_events manual
  WHERE manual.event_type='finish' AND manual.quantity>0 AND EXISTS(SELECT 1 FROM candidates candidate WHERE candidate.lot_id=manual.lot_id)
 ), manual_entries AS MATERIALIZED (
  SELECT DISTINCT manual.lot_id,manual.production_order_id,manual.pcp_import_batch_id,
    coalesce(nullif(manual.step_code,''),nullif(manual.process_step,''),manual.cell) step_value
  FROM public.production_entries manual
  WHERE coalesce(manual.approval_status,'valid') IN('valid','approved')
   AND (coalesce(manual.is_manual,false) OR coalesce(manual.entry_mode,'manual') IN('manual','manual_entry','aggregate','manual_lot')
     OR manual.source IN('manual','manual_entry'))
   AND greatest(coalesce(manual.produced,0),coalesce(manual.realized_quantity,0),coalesce(manual.edge_meters,0),coalesce(manual.sheet_count,0))>0
   AND EXISTS(SELECT 1 FROM candidates candidate WHERE manual.lot_id=candidate.lot_id
     OR manual.production_order_id=coalesce(candidate.production_order_id,candidate.order_id)
     OR (manual.pcp_import_batch_id=candidate.batch_id AND manual.lot_id IS NULL AND manual.production_order_id IS NULL))
 ), stage_values AS MATERIALIZED (
  SELECT step_code value FROM evidence_rows
  UNION SELECT unnest(route_prefix) FROM candidates
  UNION SELECT unnest(before_steps) FROM candidates
  UNION SELECT unnest(after_steps) FROM candidates
  UNION SELECT step_name FROM actual_readings
  UNION SELECT step_code FROM manual_lot_events
  UNION SELECT step_value FROM manual_entries
 ), stage_map AS MATERIALIZED (
  -- normalize_route_step_code reads the routing catalog; evaluate once per distinct input.
  SELECT value,public.normalize_route_step_code(value) code FROM stage_values
 ), canonical_decisions AS MATERIALIZED (
  -- Snapshot objects are no longer needed after the canonical arrays below.
  SELECT candidate.import_id,candidate.batch_id,candidate.completed_at,candidate.sector_id,candidate.general_lot_code,candidate.source_kind,candidate.admin_date_basis,
   candidate.piece_id,candidate.lot_id,candidate.order_number,candidate.production_order_id,candidate.order_id,
   candidate.legacy_production_lot_item_id,candidate.root_barcode,candidate.decision_id,candidate.match_context,
   ARRAY(SELECT mapped.code FROM unnest(candidate.route_prefix) WITH ORDINALITY item(value,ord)
     LEFT JOIN stage_map mapped ON mapped.value=item.value ORDER BY ord) prefix_codes,
   ARRAY(SELECT mapped.code FROM unnest(candidate.before_steps) item(value)
     JOIN stage_map mapped ON mapped.value=item.value) before_codes,
   ARRAY(SELECT mapped.code FROM unnest(candidate.after_steps) item(value)
     JOIN stage_map mapped ON mapped.value=item.value) after_codes,
   ARRAY(SELECT mapped.code FROM private.external_packaging_evidence item JOIN stage_map mapped ON mapped.value=item.step_code
     WHERE item.import_id=candidate.import_id AND item.piece_id=candidate.piece_id) evidence_codes
  FROM candidates candidate
 ), audit AS MATERIALIZED (
  SELECT candidate.import_id,candidate.batch_id,candidate.completed_at,candidate.sector_id,candidate.general_lot_code,candidate.source_kind,candidate.admin_date_basis,
   candidate.piece_id,candidate.lot_id,candidate.order_number,candidate.production_order_id,candidate.order_id,
   candidate.legacy_production_lot_item_id,candidate.root_barcode,candidate.decision_id,evidence.proven,mapped.code stage_code,cells.cell_name,
   coalesce(mapped.code=ANY(candidate.before_codes),false) baseline_overlap,
   EXISTS(SELECT 1 FROM actual_readings reading JOIN stage_map actual ON actual.value=reading.step_name
     WHERE reading.piece_id=candidate.piece_id AND actual.code=mapped.code) real_overlap
  FROM canonical_decisions candidate JOIN private.external_packaging_evidence evidence ON evidence.import_id=candidate.import_id AND evidence.piece_id=candidate.piece_id
  JOIN stage_map mapped ON mapped.value=evidence.step_code
  LEFT JOIN cell_map cells ON cells.step_code=mapped.code CROSS JOIN actor_scope scope_ctx
  WHERE (cells.cell_name IS NOT NULL OR scope_ctx.global_cells)
   AND array_position(candidate.prefix_codes,NULL) IS NULL
   AND candidate.prefix_codes <@ candidate.after_codes AND candidate.prefix_codes <@ candidate.evidence_codes
   AND ((candidate.source_kind='official_csv'
     AND candidate.prefix_codes[cardinality(candidate.prefix_codes)]='packaging'
     AND NOT ('shipping'=ANY(candidate.prefix_codes))
     AND evidence.proven=(mapped.code='packaging' AND coalesce(candidate.match_context->>'unit_identity_proven','true')<>'false')
     AND mapped.code<>'shipping')
    OR (candidate.source_kind='admin_confirmation'
     AND candidate.match_context->>'admin_metric_eligible'='true'
     AND candidate.match_context->>'source_kind'='admin_confirmation'
     AND evidence.proven IS FALSE))
   AND mapped.code=ANY(candidate.prefix_codes) AND mapped.code=ANY(candidate.after_codes)
 ), classified AS MATERIALIZED (
  SELECT audit.*,
   EXISTS(SELECT 1 FROM manual_lot_events manual JOIN stage_map mapped ON mapped.value=manual.step_code
      WHERE manual.lot_id=audit.lot_id AND mapped.code=audit.stage_code)
   OR EXISTS(SELECT 1 FROM manual_entries manual JOIN stage_map mapped ON mapped.value=manual.step_value
      WHERE (manual.lot_id=audit.lot_id OR manual.production_order_id=coalesce(audit.production_order_id,audit.order_id)
         OR (manual.pcp_import_batch_id=audit.batch_id AND manual.lot_id IS NULL AND manual.production_order_id IS NULL))
       AND mapped.code=audit.stage_code) manual_overlap
  FROM audit
 ), ranked AS MATERIALIZED (
  SELECT classified.import_id,classified.batch_id,classified.completed_at,classified.sector_id,classified.general_lot_code,classified.source_kind,classified.admin_date_basis,classified.piece_id,classified.lot_id,classified.order_number,classified.legacy_production_lot_item_id,classified.root_barcode,classified.decision_id,classified.proven,classified.stage_code,classified.cell_name,
   row_number() OVER(PARTITION BY piece_id,stage_code ORDER BY completed_at,import_id) occurrence
  FROM classified WHERE NOT baseline_overlap AND NOT real_overlap AND NOT manual_overlap AND cell_name IS NOT NULL
 ), selected_events AS MATERIALIZED (
  SELECT * FROM ranked WHERE occurrence=1 AND completed_at >= (p_from::timestamp AT TIME ZONE 'America/Sao_Paulo')
 ), measured AS MATERIALIZED (
  SELECT event.import_id,event.batch_id,event.sector_id,event.completed_at,event.general_lot_code,event.source_kind,event.admin_date_basis,event.piece_id,event.lot_id,event.order_number,
   event.stage_evidence,(event.completed_at AT TIME ZONE 'America/Sao_Paulo')::date metric_day,
   to_char(event.completed_at AT TIME ZONE 'America/Sao_Paulo','HH24:00') metric_hour,
   nullif(btrim(physical_snapshot.value->>'material'),'') material,
   (CASE WHEN btrim(physical_snapshot.value->>'width') ~ '^[0-9]{1,8}([.,][0-9]{1,30})?$' THEN replace(btrim(physical_snapshot.value->>'width'),',','.')::numeric ELSE NULL END) width_mm,
   coalesce(nullif((CASE WHEN btrim(physical_snapshot.value->>'length') ~ '^[0-9]{1,8}([.,][0-9]{1,30})?$' THEN replace(btrim(physical_snapshot.value->>'length'),',','.')::numeric ELSE NULL END),0),
    (CASE WHEN btrim(physical_snapshot.value->>'height') ~ '^[0-9]{1,8}([.,][0-9]{1,30})?$' THEN replace(btrim(physical_snapshot.value->>'height'),',','.')::numeric ELSE NULL END)) height_mm,
   (CASE WHEN btrim(physical_snapshot.value->>'thickness') ~ '^[0-9]{1,8}([.,][0-9]{1,30})?$' THEN replace(btrim(physical_snapshot.value->>'thickness'),',','.')::numeric ELSE NULL END) thickness_mm,
   origin.origin_count,asset.diagram_analysis analysis,item.edge_meters,
   (CASE WHEN btrim(origin.payload->>'thickness') ~ '^[0-9]{1,8}([.,][0-9]{1,30})?$' THEN replace(btrim(origin.payload->>'thickness'),',','.')::numeric ELSE NULL END) raw_thickness,
   (CASE WHEN btrim(origin.payload->>'width') ~ '^[0-9]{1,8}([.,][0-9]{1,30})?$' THEN replace(btrim(origin.payload->>'width'),',','.')::numeric ELSE NULL END) raw_width,
   (CASE WHEN btrim(origin.payload->>'height') ~ '^[0-9]{1,8}([.,][0-9]{1,30})?$' THEN replace(btrim(origin.payload->>'height'),',','.')::numeric ELSE NULL END) raw_height
  FROM (SELECT DISTINCT ON(piece_id,import_id) selected_events.import_id,selected_events.batch_id,selected_events.completed_at,selected_events.sector_id,selected_events.general_lot_code,selected_events.source_kind,selected_events.admin_date_basis,selected_events.piece_id,selected_events.lot_id,selected_events.order_number,selected_events.legacy_production_lot_item_id,selected_events.root_barcode,selected_events.decision_id,
    jsonb_agg(jsonb_build_object('stage_code',stage_code,'cell_name',cell_name,'proven',proven))
      OVER(PARTITION BY piece_id,import_id) stage_evidence
    FROM selected_events ORDER BY piece_id,import_id) event
  LEFT JOIN private.external_completion_decision_projections physical_cached ON physical_cached.decision_id=event.decision_id
  LEFT JOIN LATERAL (
   SELECT original.id,original.apply_before_state FROM private.external_packaging_decisions original
   WHERE original.id=event.decision_id AND physical_cached.decision_id IS NULL OFFSET 0
  ) physical ON true
  CROSS JOIN LATERAL (SELECT coalesce(physical_cached.before_projection,physical.apply_before_state || '{}'::jsonb) value OFFSET 0) physical_snapshot
  LEFT JOIN public.production_lot_items item ON item.id=event.legacy_production_lot_item_id AND item.lot_id=event.lot_id
  LEFT JOIN LATERAL (
   SELECT count(*) origin_count,(jsonb_agg(origin_row.normalized_payload ORDER BY origin_row.row_number)->0) payload
   FROM public.pcp_import_rows origin_row WHERE origin_row.batch_id=event.batch_id
    AND origin_row.barcode_normalized=event.root_barcode AND nullif(event.root_barcode,'') IS NOT NULL
  ) origin ON true
  LEFT JOIN public.pcp_piece_images asset ON asset.batch_id=event.batch_id AND asset.file_key=
   upper(btrim(regexp_replace(replace(coalesce(origin.payload->>'imageFileName',origin.payload->'raw_cells'->>23,''),chr(92),'/'),'^.*/','')))
  WHERE physical_cached.decision_id IS NOT NULL OR physical.id IS NOT NULL
 ), dimensions AS MATERIALIZED (
  SELECT measured.*,
   CASE WHEN width_mm>0 AND width_mm<=100000 AND height_mm>0 AND height_mm<=100000 AND thickness_mm>0 AND material IS NOT NULL
     THEN width_mm*height_mm/1000000 END area_m2,
   CASE WHEN analysis->>'horizontal_axis'='0' THEN raw_width WHEN analysis->>'horizontal_axis'='1' THEN raw_height END expected_horizontal,
   CASE WHEN analysis->>'horizontal_axis'='0' THEN raw_height WHEN analysis->>'horizontal_axis'='1' THEN raw_width END expected_vertical,
   regexp_match(upper(material),'([0-9]+(?:[.,][0-9]+)?)[[:space:]]*[X×][[:space:]]*([0-9]+(?:[.,][0-9]+)?)[[:space:]]*[X×][[:space:]]*([0-9]+(?:[.,][0-9]+)?)[[:space:]]*MM') stock
  FROM measured
 ), validated AS MATERIALIZED (
  SELECT dimensions.*,
   CASE WHEN expected_horizontal>0 AND expected_vertical>0 THEN
     (CASE WHEN analysis->'sides' ? 'top' THEN expected_horizontal ELSE 0 END
     +CASE WHEN analysis->'sides' ? 'bottom' THEN expected_horizontal ELSE 0 END
     +CASE WHEN analysis->'sides' ? 'left' THEN expected_vertical ELSE 0 END
     +CASE WHEN analysis->'sides' ? 'right' THEN expected_vertical ELSE 0 END)/1000 END expected_meters,
   (CASE WHEN btrim(stock[1]) ~ '^[0-9]{1,8}([.,][0-9]{1,30})?$' THEN replace(btrim(stock[1]),',','.')::numeric ELSE NULL END) sheet_width_mm,
   (CASE WHEN btrim(stock[2]) ~ '^[0-9]{1,8}([.,][0-9]{1,30})?$' THEN replace(btrim(stock[2]),',','.')::numeric ELSE NULL END) sheet_height_mm,
   (CASE WHEN btrim(stock[3]) ~ '^[0-9]{1,8}([.,][0-9]{1,30})?$' THEN replace(btrim(stock[3]),',','.')::numeric ELSE NULL END) sheet_thickness_mm
  FROM dimensions
 ), piece_quantities AS MATERIALIZED (
  SELECT validated.*,
   CASE WHEN origin_count=1 AND analysis->>'status' IN('detected','reviewed') AND jsonb_typeof(analysis->'sides')='array'
    AND analysis->'sides' <@ '["top","bottom","left","right"]'::jsonb
    AND (analysis->>'status'='reviewed' OR jsonb_array_length(CASE WHEN jsonb_typeof(analysis->'sides')='array' THEN analysis->'sides' ELSE '[]'::jsonb END)>0)
    AND raw_width=width_mm AND raw_height=height_mm
    AND raw_thickness=thickness_mm
    AND (CASE WHEN btrim(analysis->>'horizontal_mm') ~ '^[0-9]{1,8}([.,][0-9]{1,30})?$' THEN replace(btrim(analysis->>'horizontal_mm'),',','.')::numeric ELSE NULL END)=expected_horizontal
    AND (CASE WHEN btrim(analysis->>'vertical_mm') ~ '^[0-9]{1,8}([.,][0-9]{1,30})?$' THEN replace(btrim(analysis->>'vertical_mm'),',','.')::numeric ELSE NULL END)=expected_vertical
    AND abs((CASE WHEN btrim(analysis->>'meters_per_piece') ~ '^[0-9]{1,8}([.,][0-9]{1,30})?$' THEN replace(btrim(analysis->>'meters_per_piece'),',','.')::numeric ELSE NULL END)-expected_meters)<0.00001
    AND edge_meters>=0 AND abs(edge_meters-expected_meters)<0.00001 THEN edge_meters END known_edge_meters,
   CASE WHEN area_m2 IS NOT NULL AND sheet_width_mm>0 AND sheet_height_mm>0 AND sheet_width_mm<=100000 AND sheet_height_mm<=100000
    AND abs(sheet_thickness_mm-thickness_mm)<0.02
    AND ((width_mm<=sheet_width_mm AND height_mm<=sheet_height_mm) OR (height_mm<=sheet_width_mm AND width_mm<=sheet_height_mm))
    AND (SELECT count(*) FROM regexp_matches(upper(material),'[0-9]+(?:[.,][0-9]+)?[[:space:]]*[X×][[:space:]]*[0-9]+(?:[.,][0-9]+)?[[:space:]]*[X×][[:space:]]*[0-9]+(?:[.,][0-9]+)?[[:space:]]*MM','g'))=1
    THEN area_m2/(sheet_width_mm*sheet_height_mm/1000000) END sheet_equivalents
  FROM validated
 ), quantities AS MATERIALIZED (
  SELECT measurement.import_id,measurement.batch_id,measurement.sector_id,measurement.completed_at,
   measurement.general_lot_code,measurement.source_kind,measurement.admin_date_basis,measurement.piece_id,measurement.lot_id,measurement.order_number,
   measurement.metric_day,measurement.metric_hour,measurement.known_edge_meters,measurement.material,
   measurement.thickness_mm,measurement.sheet_width_mm,measurement.sheet_height_mm,measurement.area_m2,
   measurement.sheet_equivalents,stage.stage_code,stage.cell_name,stage.proven
  FROM piece_quantities measurement
  CROSS JOIN LATERAL jsonb_to_recordset(measurement.stage_evidence) stage(stage_code text,cell_name text,proven boolean)
 ), grouped AS MATERIALIZED (
  SELECT sector_id,batch_id,general_lot_code,source_kind,admin_date_basis,lot_id,order_number,metric_day,metric_hour,stage_code,cell_name,
    min(completed_at) recorded_at,count(*) pieces_quantity,count(DISTINCT import_id) source_import_count,
    sum(known_edge_meters) edge_meters,count(known_edge_meters) edge_known_pieces,
    material,thickness_mm,sheet_width_mm,sheet_height_mm,sum(area_m2) area_m2,count(area_m2) area_known_pieces,
    sum(sheet_equivalents) sheet_equivalents,count(sheet_equivalents) sheet_known_pieces
  FROM quantities GROUP BY sector_id,batch_id,general_lot_code,source_kind,admin_date_basis,lot_id,order_number,metric_day,metric_hour,stage_code,cell_name,material,thickness_mm,sheet_width_mm,sheet_height_mm
 ), entries AS (
  SELECT jsonb_build_object('id',CASE WHEN source_kind='admin_confirmation' THEN 'external/admin/' ELSE 'external/' END||md5(concat_ws('/',batch_id,lot_id,metric_day,metric_hour,stage_code,material,thickness_mm,sheet_width_mm,sheet_height_mm))||'/pieces',
   'sector_id',sector_id,'batch_id',batch_id,'general_lot_code',general_lot_code,'lot_id',lot_id,'order_number',order_number,
   'date',metric_day,'hour',metric_hour,'cell',cell_name,'process_step',stage_code,'source',CASE WHEN source_kind='admin_confirmation' THEN 'admin_production_confirmation' ELSE 'official_missing_csv' END,'entry_mode','external_completion',
   'shift',NULL,'recorded_at',recorded_at,'metric_unit','pieces','produced',pieces_quantity,'pieces_quantity',pieces_quantity,
   'edge_meters',CASE WHEN stage_code='edge' THEN edge_meters END,'edge_known_pieces',edge_known_pieces,
   'measurement_complete',true,'unmeasured_pieces',0,'source_import_count',source_import_count,'is_additive',true) || CASE WHEN source_kind='admin_confirmation' THEN jsonb_build_object('source_kind','admin_confirmation','date_basis',admin_date_basis) ELSE '{}'::jsonb END entry FROM grouped
  UNION ALL
  SELECT jsonb_build_object('id',CASE WHEN source_kind='admin_confirmation' THEN 'external/admin/' ELSE 'external/' END||md5(concat_ws('/',batch_id,lot_id,metric_day,metric_hour,stage_code,material,thickness_mm,sheet_width_mm,sheet_height_mm))||'/meters',
   'sector_id',sector_id,'batch_id',batch_id,'general_lot_code',general_lot_code,'lot_id',lot_id,'order_number',order_number,
   'date',metric_day,'hour',metric_hour,'cell',cell_name,'process_step',stage_code,'source',CASE WHEN source_kind='admin_confirmation' THEN 'admin_production_confirmation' ELSE 'official_missing_csv' END,'entry_mode','external_completion',
   'shift',NULL,'recorded_at',recorded_at,'metric_unit','meters','produced',edge_meters,'pieces_quantity',pieces_quantity,'edge_meters',edge_meters,
   'edge_known_pieces',edge_known_pieces,'measurement_complete',edge_known_pieces=pieces_quantity,
   'unmeasured_pieces',pieces_quantity-edge_known_pieces,'source_import_count',source_import_count,'is_additive',true) || CASE WHEN source_kind='admin_confirmation' THEN jsonb_build_object('source_kind','admin_confirmation','date_basis',admin_date_basis) ELSE '{}'::jsonb END
  FROM grouped WHERE stage_code='edge' AND edge_known_pieces>0
 ), origin_presence AS MATERIALIZED (
  SELECT source_kind FROM classified
  WHERE completed_at >= (p_from::timestamp AT TIME ZONE 'America/Sao_Paulo')
  GROUP BY source_kind
 ), origin_totals AS (
  SELECT source_kind,count(*) operations,count(DISTINCT piece_id) pieces,count(DISTINCT import_id) imports,
   count(*) FILTER(WHERE proven) proven_operations,count(*) FILTER(WHERE NOT proven) inferred_operations
  FROM quantities GROUP BY source_kind
 ), coverage AS (
  SELECT jsonb_build_object('additive_piece_stage_operations',(SELECT count(*) FROM quantities),
   'distinct_physical_pieces',(SELECT count(DISTINCT piece_id) FROM quantities),
   'inferred_piece_stage_operations',(SELECT count(*) FROM quantities WHERE NOT proven),
   'proven_piece_stage_operations',(SELECT count(*) FROM quantities WHERE proven),
   'source_import_count',(SELECT count(DISTINCT import_id) FROM quantities),
   'excluded_overlap_pieces',count(*) FILTER(WHERE baseline_overlap OR real_overlap),
   'ambiguous_manual_pieces',count(*) FILTER(WHERE NOT baseline_overlap AND NOT real_overlap AND manual_overlap),
   'unmapped_stage_operations',count(*) FILTER(WHERE cell_name IS NULL),
   'edge_pieces',(SELECT count(*) FROM quantities WHERE stage_code='edge'),
   'edge_known_pieces',(SELECT count(known_edge_meters) FROM quantities WHERE stage_code='edge'),
   'edge_unmeasured_pieces',(SELECT count(*)-count(known_edge_meters) FROM quantities WHERE stage_code='edge'),
   'edge_meters',(SELECT sum(known_edge_meters) FROM quantities WHERE stage_code='edge'),
   'cut_pieces',(SELECT count(*) FROM quantities WHERE stage_code='cut'),
   'area_known_pieces',(SELECT count(area_m2) FROM quantities WHERE stage_code='cut'),
   'sheet_known_pieces',(SELECT count(sheet_equivalents) FROM quantities WHERE stage_code='cut'),
   'actual_sheet_count',NULL) value
  FROM classified WHERE completed_at >= (p_from::timestamp AT TIME ZONE 'America/Sao_Paulo')
 )
 SELECT jsonb_build_object('version',2,'contract','dashboard-external-completion/2/batch/922d2731ecb1823d871bf0a59d3bb6cf','batch_id',p_batch_id,'from',p_from,'to',p_to,'sector_id',selected,
  'scope_token',(SELECT scope_token FROM batch_scopes WHERE batch_id=p_batch_id),
  'observed_sources',coalesce((SELECT jsonb_agg(source_kind ORDER BY source_kind) FROM origin_presence),'[]'::jsonb),
  'edge_meters_decimal',coverage.value->>'edge_meters','metrics',jsonb_build_object('version',1,'source',CASE
    WHEN EXISTS(SELECT 1 FROM origin_presence WHERE source_kind='admin_confirmation') THEN
     CASE WHEN EXISTS(SELECT 1 FROM origin_presence WHERE source_kind='official_csv') THEN 'mixed_external_completion'
      ELSE 'admin_production_confirmation' END ELSE 'official_missing_csv' END,
  'date_basis',CASE WHEN EXISTS(SELECT 1 FROM origin_presence WHERE source_kind='admin_confirmation') THEN
    CASE WHEN EXISTS(SELECT 1 FROM origin_presence WHERE source_kind='official_csv') THEN 'audited_external_event_time'
     ELSE 'administrative_piece_processed_at' END ELSE 'reconciliation_completed_at' END,
  'timezone','America/Sao_Paulo','shift_basis','not_in_source','from',p_from,'to',p_to,
  'entries',coalesce((SELECT jsonb_agg(entry ORDER BY entry->>'date',entry->>'hour',entry->>'id') FROM entries),'[]'::jsonb),
  'cutting',coalesce((SELECT jsonb_agg(jsonb_build_object('date',metric_day,'hour',metric_hour,'cell',cell_name,'batch_id',batch_id,'general_lot_code',general_lot_code,
    'lot_id',lot_id,'order_number',order_number,'material',material,'thickness_mm',thickness_mm,'sheet_width_mm',sheet_width_mm,'sheet_height_mm',sheet_height_mm,
    'pieces_quantity',pieces_quantity,'area_m2',area_m2,'area_known_pieces',area_known_pieces,'sheet_equivalents',sheet_equivalents,'sheet_known_pieces',sheet_known_pieces,
    'unmeasured_pieces',pieces_quantity-area_known_pieces,'sheet_unmeasured_pieces',pieces_quantity-sheet_known_pieces,'actual_sheet_count',NULL,
    'source',CASE WHEN source_kind='admin_confirmation' THEN 'admin_production_confirmation' ELSE 'official_missing_csv' END,'measurement_complete',area_known_pieces=pieces_quantity,'sheet_measurement_complete',sheet_known_pieces=pieces_quantity) || CASE WHEN source_kind='admin_confirmation' THEN jsonb_build_object('source_kind','admin_confirmation','date_basis',admin_date_basis) ELSE '{}'::jsonb END
    ORDER BY metric_day,metric_hour,batch_id,lot_id,material,thickness_mm,sheet_width_mm,sheet_height_mm,source_kind,admin_date_basis) FROM grouped WHERE stage_code='cut'),'[]'::jsonb),
  'coverage',coverage.value,'warnings',to_jsonb(array_remove(ARRAY[
    CASE WHEN EXISTS(SELECT 1 FROM origin_presence WHERE source_kind='admin_confirmation') THEN
     'Confirmações administrativas usam a data e hora auditadas de aplicação de cada peça, inclusive quando a declaração é interrompida. Esses registros não informam fabricação, turno ou duração produtiva e não representam coleta ou OEE.'
     ELSE 'Data e hora representam a conclusão da conciliação; o arquivo não informa turno nem duração produtiva.' END,
    'Chapas equivalentes representam área líquida/formato; consumo real, perdas e otimização de corte não são conhecidos.',
    CASE WHEN (coverage.value->>'edge_unmeasured_pieces')::bigint>0 THEN 'Há peças de Bordo sem B1 comprovado; sua metragem permanece desconhecida.' END,
    CASE WHEN (coverage.value->>'ambiguous_manual_pieces')::bigint>0 THEN 'Volumes manuais possivelmente sobrepostos foram excluídos da soma aditiva.' END,
    CASE WHEN (coverage.value->>'unmapped_stage_operations')::bigint>0 THEN 'Etapas sem célula inequívoca foram excluídas da soma aditiva.' END
   ],NULL))) || CASE WHEN EXISTS(SELECT 1 FROM origin_presence WHERE source_kind='admin_confirmation') THEN
    jsonb_build_object('source_breakdown',coalesce((SELECT jsonb_agg(jsonb_build_object(
     'source',CASE WHEN presence.source_kind='admin_confirmation' THEN 'admin_production_confirmation' ELSE 'official_missing_csv' END,
     'source_kind',presence.source_kind,'date_basis',CASE WHEN presence.source_kind='admin_confirmation' THEN 'administrative_piece_processed_at' ELSE 'reconciliation_completed_at' END,'additive_piece_stage_operations',coalesce(totals.operations,0),
     'distinct_physical_pieces',coalesce(totals.pieces,0),'source_import_count',coalesce(totals.imports,0),
     'proven_piece_stage_operations',coalesce(totals.proven_operations,0),'inferred_piece_stage_operations',coalesce(totals.inferred_operations,0))
     ORDER BY presence.source_kind) FROM origin_presence presence LEFT JOIN origin_totals totals USING(source_kind)),'[]'::jsonb))
    ELSE '{}'::jsonb END) INTO result FROM coverage;
 RETURN result;
END
$function$;
CREATE OR REPLACE FUNCTION private.dashboard_external_completion_manifest_v2(p_from date, p_to date)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog'
 SET statement_timeout TO '20s'
 SET plan_cache_mode TO 'force_generic_plan'
AS $function$
-- external_completion_metrics_v1: read-only audited operational volume, never operator productivity.
DECLARE selected uuid; result jsonb; actor public.profiles;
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
 IF p_from IS NULL OR p_to IS NULL OR p_to<p_from OR p_to-p_from>3660 THEN
  RAISE EXCEPTION 'Informe um período válido de até dez anos.' USING errcode='22023'; END IF;
 WITH readable_lots AS MATERIALIZED (
  SELECT public.current_profile_readable_lot_ids() id
 ), actor_scope AS MATERIALIZED (
  SELECT public.current_profile_has_global_cell_access() global_cells
 ), cell_map AS MATERIALIZED (
  SELECT public.normalize_route_step_code(route.code) step_code,
    CASE WHEN count(DISTINCT cell.name)=1 THEN min(cell.name) END cell_name
  FROM public.routing_steps route JOIN public.cells cell ON cell.id=route.cell_id
  WHERE route.active IS TRUE AND public.profile_can_access_cell(cell.name)
  GROUP BY public.normalize_route_step_code(route.code)
 ), period_batches AS MATERIALIZED (
  -- Prune batches without completions in this period, but keep earlier imports
  -- of the selected batches below: first-completion deduplication needs them.
  SELECT DISTINCT batch_id FROM private.external_packaging_imports
  WHERE sector_id=selected AND (
   (source_kind='official_csv' AND state='completed' AND completed_at >= (p_from::timestamp AT TIME ZONE 'America/Sao_Paulo')
    AND completed_at < ((p_to+1)::timestamp AT TIME ZONE 'America/Sao_Paulo'))
   OR (source_kind='admin_confirmation' AND confirmed_at IS NOT NULL AND state IN('applying','stopped','completed')
    AND EXISTS(SELECT 1 FROM private.external_packaging_decisions applied
     WHERE applied.import_id=external_packaging_imports.id AND applied.processed AND applied.action='complete'
      AND applied.result='externally_completed' AND applied.processed_at >= (p_from::timestamp AT TIME ZONE 'America/Sao_Paulo')
      AND applied.processed_at < ((p_to+1)::timestamp AT TIME ZONE 'America/Sao_Paulo'))))
 ), scoped_imports AS MATERIALIZED (
  SELECT imported.id import_id,imported.batch_id,imported.completed_at,imported.sector_id,batch.general_lot_code,imported.source_kind,imported.state
  FROM private.external_packaging_imports imported JOIN period_batches period ON period.batch_id=imported.batch_id
  JOIN public.promob_import_batches batch ON batch.id=imported.batch_id
  WHERE imported.sector_id=selected AND (
   (imported.source_kind='official_csv' AND imported.state='completed' AND imported.completed_at IS NOT NULL
    AND imported.completed_at < ((p_to+1)::timestamp AT TIME ZONE 'America/Sao_Paulo'))
   OR (imported.source_kind='admin_confirmation' AND imported.confirmed_at IS NOT NULL AND imported.state IN('applying','stopped','completed')
    AND EXISTS(SELECT 1 FROM private.external_packaging_decisions applied WHERE applied.import_id=imported.id
     AND applied.processed AND applied.action='complete' AND applied.result='externally_completed'
     AND applied.processed_at < ((p_to+1)::timestamp AT TIME ZONE 'America/Sao_Paulo'))))
   AND private.ws_matches_in_sector(selected,'promob_import_batches',to_jsonb(batch))
 ), scoped_lots AS MATERIALIZED (
  SELECT lot.id,lot.pcp_import_batch_id,lot.order_number,lot.production_order_id,lot.order_id
  FROM public.production_lots lot JOIN readable_lots readable ON readable.id=lot.id
  WHERE EXISTS(SELECT 1 FROM scoped_imports imported WHERE imported.batch_id=lot.pcp_import_batch_id)
   AND private.ws_matches_in_sector(selected,'production_lots',to_jsonb(lot))
 ), scoped_pieces AS MATERIALIZED (
  -- Resolve workspace ownership once per piece, before joining decisions and roots.
  -- Both aliases retain the same lot, batch, and sector authorization boundary.
  SELECT piece.id,piece.lot_id,piece.pcp_import_batch_id,piece.legacy_production_lot_item_id,piece.traceability_code
  FROM public.production_pieces piece
  JOIN scoped_lots lot ON lot.id=piece.lot_id AND lot.pcp_import_batch_id=piece.pcp_import_batch_id
  -- Actor activity, selected sector and sector grant were already checked above.
  -- Canonical assigned ownership uses the same decision as ws_matches_in_sector;
  -- legacy pieces without an assignment still use its lineage inference.
  LEFT JOIN private.ws_ownership owner ON owner.relation_name='production_pieces' AND owner.resource_id=piece.id::text
  WHERE CASE WHEN owner.sector_id IS NOT NULL THEN owner.sector_id=selected
    ELSE private.ws_matches_in_sector(selected,'production_pieces',to_jsonb(piece)) END
 ), scope_context AS MATERIALIZED (
 SELECT jsonb_build_object('contract','dashboard-external-completion/2/batch/922d2731ecb1823d871bf0a59d3bb6cf','from',p_from,'to',p_to,'sector',selected,
  'actor',(SELECT jsonb_build_object('id',p.id,'active',p.active,'role',p.role,'permissions',p.permissions,'permission_version',to_jsonb(p)->'permission_version') FROM public.profiles p WHERE p.id=auth.uid()),
  'global',(SELECT global_cells FROM actor_scope),
  'cells',coalesce((SELECT jsonb_agg(to_jsonb(c) ORDER BY step_code) FROM cell_map c),'[]'::jsonb)) value
 ), scope_import_groups AS MATERIALIZED (
 SELECT batch_id,jsonb_agg(to_jsonb(i) ORDER BY import_id) items FROM scoped_imports i GROUP BY batch_id
 ), scope_lot_groups AS MATERIALIZED (
 SELECT pcp_import_batch_id batch_id,jsonb_agg(to_jsonb(l) ORDER BY id) items FROM scoped_lots l GROUP BY pcp_import_batch_id
 ), scope_piece_groups AS MATERIALIZED (
 SELECT pcp_import_batch_id batch_id,jsonb_agg(to_jsonb(p) ORDER BY id) items FROM scoped_pieces p GROUP BY pcp_import_batch_id
 ), batch_scopes AS MATERIALIZED (
 SELECT i.batch_id,encode(sha256(convert_to((context.value||jsonb_build_object('imports',i.items,'lots',l.items,'pieces',coalesce(p.items,'[]'::jsonb)))::text,'UTF8')),'hex') scope_token
 FROM scope_import_groups i JOIN scope_lot_groups l ON l.batch_id=i.batch_id
 LEFT JOIN scope_piece_groups p ON p.batch_id=i.batch_id CROSS JOIN scope_context context
 ), eligible_keys AS MATERIALIZED (
 SELECT d.id,d.import_id,d.piece_id FROM scoped_imports i JOIN private.external_packaging_decisions d ON d.import_id=i.import_id
 WHERE d.processed AND d.action='complete' AND d.result='externally_completed' AND i.batch_id IN(SELECT batch_id FROM batch_scopes)
 AND coalesce((i.batch_id,d.piece_id) IN(SELECT pcp_import_batch_id,id FROM scoped_pieces),false)
 ), source_headers AS MATERIALIZED (
 SELECT CASE WHEN EXISTS(SELECT 1 FROM batch_scopes) THEN jsonb_build_object(
 'imports',encode(sha256(convert_to(coalesce((SELECT string_agg(r.xmin::text||':'||r.ctid::text,'/' ORDER BY r.ctid) FROM private.external_packaging_imports r WHERE coalesce((r.id IN(SELECT import_id FROM scoped_imports WHERE batch_id IN(SELECT batch_id FROM batch_scopes))),false)),''),'UTF8')),'hex'),
 'projections',encode(sha256(convert_to(coalesce((SELECT string_agg(r.xmin::text||':'||r.ctid::text,'/' ORDER BY r.ctid) FROM private.external_completion_decision_projections r WHERE coalesce((r.decision_id IN(SELECT id FROM eligible_keys)),false)),''),'UTF8')),'hex'),
 'decision_times',encode(sha256(convert_to(coalesce((SELECT string_agg(CASE WHEN r.id IN(SELECT id FROM eligible_keys) THEN r.id::text||':'||coalesce(extract(epoch FROM r.processed_at)::text,'null') END,'/' ORDER BY r.id)
  FROM private.external_packaging_decisions r WHERE r.processed AND r.action IN('complete','missing')),''),'UTF8')),'hex'),
 'evidence',encode(sha256(convert_to(coalesce((SELECT string_agg(r.xmin::text||':'||r.ctid::text,'/' ORDER BY r.ctid) FROM private.external_packaging_evidence r WHERE coalesce((coalesce((r.import_id,r.piece_id) IN(SELECT import_id,piece_id FROM eligible_keys),false)),false)),''),'UTF8')),'hex'),
 'origin',encode(sha256(convert_to(coalesce((SELECT string_agg(r.xmin::text||':'||r.ctid::text,'/' ORDER BY r.ctid) FROM public.pcp_import_rows r WHERE coalesce((r.batch_id IN(SELECT batch_id FROM batch_scopes)),false)),''),'UTF8')),'hex'),
 'images',encode(sha256(convert_to(coalesce((SELECT string_agg(r.xmin::text||':'||r.ctid::text,'/' ORDER BY r.ctid) FROM public.pcp_piece_images r WHERE coalesce((r.batch_id IN(SELECT batch_id FROM batch_scopes)),false)),''),'UTF8')),'hex'),
 'items',encode(sha256(convert_to(coalesce((SELECT string_agg(r.xmin::text||':'||r.ctid::text,'/' ORDER BY r.ctid) FROM public.production_lot_items r WHERE coalesce((r.id IN(SELECT legacy_production_lot_item_id FROM scoped_pieces) AND r.lot_id IN(SELECT id FROM scoped_lots)),false)),''),'UTF8')),'hex'),
 'readings',encode(sha256(convert_to(coalesce((SELECT string_agg(r.xmin::text||':'||r.ctid::text,'/' ORDER BY r.ctid) FROM public.production_stage_readings r WHERE coalesce((r.status='approved' AND r.piece_id IN(SELECT piece_id FROM eligible_keys)),false)),''),'UTF8')),'hex'),
 'lot_events',encode(sha256(convert_to(coalesce((SELECT string_agg(r.xmin::text||':'||r.ctid::text,'/' ORDER BY r.ctid) FROM public.lot_step_events r WHERE coalesce((r.event_type='finish' AND r.quantity>0 AND r.lot_id IN(SELECT id FROM scoped_lots)),false)),''),'UTF8')),'hex'),
 'manual',encode(sha256(convert_to(coalesce((SELECT string_agg(r.xmin::text||':'||r.ctid::text,'/' ORDER BY r.ctid) FROM public.production_entries r WHERE coalesce((coalesce(r.approval_status,'valid') IN('valid','approved')
 AND (coalesce(r.is_manual,false) OR coalesce(r.entry_mode,'manual') IN('manual','manual_entry','aggregate','manual_lot') OR r.source IN('manual','manual_entry'))
 AND greatest(coalesce(r.produced,0),coalesce(r.realized_quantity,0),coalesce(r.edge_meters,0),coalesce(r.sheet_count,0))>0
 AND EXISTS(SELECT 1 FROM scoped_lots l WHERE r.lot_id=l.id OR r.production_order_id=coalesce(l.production_order_id,l.order_id)
  OR (r.pcp_import_batch_id=l.pcp_import_batch_id AND r.lot_id IS NULL AND r.production_order_id IS NULL))),false)),''),'UTF8')),'hex'),
 'routing',encode(sha256(convert_to(coalesce((SELECT string_agg(r.xmin::text||':'||r.ctid::text,'/' ORDER BY r.ctid) FROM public.routing_steps r WHERE coalesce((true),false)),''),'UTF8')),'hex'),'cells',encode(sha256(convert_to(coalesce((SELECT string_agg(r.xmin::text||':'||r.ctid::text,'/' ORDER BY r.ctid) FROM public.cells r WHERE coalesce((true),false)),''),'UTF8')),'hex'),
 'code',(SELECT string_agg(oid::text||':'||xmin::text,'/' ORDER BY oid) FROM pg_proc WHERE oid IN(to_regprocedure('private.dashboard_external_completion_metrics_v1(date,date)'),to_regprocedure('public.get_dashboard_external_completion_metrics_v1(date,date)'),to_regprocedure('public.normalize_route_step_code(text)'),to_regprocedure('private.external_completion_snapshot_projection_v1(jsonb,boolean)'),to_regprocedure('private.external_completion_audit_projection_v1(uuid,text[],jsonb,jsonb)'),to_regprocedure('private.refresh_external_completion_decision_projection_v1()'),to_regprocedure('public.current_profile_readable_lot_ids()'),to_regprocedure('public.current_profile_has_global_cell_access()'),to_regprocedure('public.profile_can_access_cell(text)'),to_regprocedure('public.has_permission(text)'),to_regprocedure('private.ws_requested_sector()'),to_regprocedure('private.sector_can_read(uuid)'),to_regprocedure('private.ws_matches_in_sector(uuid,text,jsonb)'),to_regprocedure('private.dashboard_external_completion_batch_v2(date,date,uuid)'),to_regprocedure('private.dashboard_external_completion_manifest_v2(date,date)'),to_regprocedure('public.get_dashboard_external_completion_batch_v2(date,date,uuid)'),to_regprocedure('public.get_dashboard_external_completion_manifest_v2(date,date)')))
 ) ELSE '{}'::jsonb END value
 ), source_snapshot AS MATERIALIZED (
 SELECT encode(sha256(convert_to(jsonb_build_object('contract','dashboard-external-completion/2/batch/922d2731ecb1823d871bf0a59d3bb6cf','headers',value,
  'batches',coalesce((SELECT jsonb_agg(to_jsonb(s) ORDER BY batch_id) FROM batch_scopes s),'[]'::jsonb))::text,'UTF8')),'hex') value FROM source_headers
 )
 SELECT jsonb_build_object('version',2,'contract','dashboard-external-completion/2/batch/922d2731ecb1823d871bf0a59d3bb6cf','ordering','unicode-codepoint/1','from',p_from,'to',p_to,'sector_id',selected,
  'source_snapshot',(SELECT value FROM source_snapshot),
  'batches',coalesce((SELECT jsonb_agg(jsonb_build_object('id',batch_id,'scope',scope_token) ORDER BY batch_id) FROM batch_scopes),'[]'::jsonb),
  'empty',$empty_metrics${"source":"official_missing_csv","cutting":[],"entries":[],"version":1,"coverage":{"cut_pieces":0,"edge_meters":null,"edge_pieces":0,"area_known_pieces":0,"edge_known_pieces":0,"actual_sheet_count":null,"sheet_known_pieces":0,"source_import_count":0,"edge_unmeasured_pieces":0,"ambiguous_manual_pieces":0,"excluded_overlap_pieces":0,"distinct_physical_pieces":0,"unmapped_stage_operations":0,"proven_piece_stage_operations":0,"additive_piece_stage_operations":0,"inferred_piece_stage_operations":0},"timezone":"America/Sao_Paulo","warnings":["Data e hora representam a conclusão da conciliação; o arquivo não informa turno nem duração produtiva.","Chapas equivalentes representam área líquida/formato; consumo real, perdas e otimização de corte não são conhecidos."],"date_basis":"reconciliation_completed_at","shift_basis":"not_in_source"}$empty_metrics$::jsonb||jsonb_build_object('from',p_from,'to',p_to)) INTO result;
 RETURN result;
END
$function$;

CREATE FUNCTION public.get_dashboard_external_completion_batch_v2(p_from date,p_to date,p_batch_id uuid) RETURNS jsonb LANGUAGE sql STABLE SET search_path=pg_catalog AS $wrapper$SELECT private.dashboard_external_completion_batch_v2(p_from,p_to,p_batch_id)$wrapper$;
CREATE FUNCTION public.get_dashboard_external_completion_manifest_v2(p_from date,p_to date) RETURNS jsonb LANGUAGE sql STABLE SET search_path=pg_catalog AS $wrapper$SELECT private.dashboard_external_completion_manifest_v2(p_from,p_to)$wrapper$;
ALTER FUNCTION private.dashboard_external_completion_batch_v2(date,date,uuid) OWNER TO postgres;REVOKE ALL ON FUNCTION private.dashboard_external_completion_batch_v2(date,date,uuid) FROM PUBLIC,anon,authenticated,service_role;GRANT EXECUTE ON FUNCTION private.dashboard_external_completion_batch_v2(date,date,uuid) TO authenticated;
ALTER FUNCTION private.dashboard_external_completion_manifest_v2(date,date) OWNER TO postgres;REVOKE ALL ON FUNCTION private.dashboard_external_completion_manifest_v2(date,date) FROM PUBLIC,anon,authenticated,service_role;GRANT EXECUTE ON FUNCTION private.dashboard_external_completion_manifest_v2(date,date) TO authenticated;
ALTER FUNCTION public.get_dashboard_external_completion_batch_v2(date,date,uuid) OWNER TO postgres;REVOKE ALL ON FUNCTION public.get_dashboard_external_completion_batch_v2(date,date,uuid) FROM PUBLIC,anon,authenticated,service_role;GRANT EXECUTE ON FUNCTION public.get_dashboard_external_completion_batch_v2(date,date,uuid) TO authenticated;
ALTER FUNCTION public.get_dashboard_external_completion_manifest_v2(date,date) OWNER TO postgres;REVOKE ALL ON FUNCTION public.get_dashboard_external_completion_manifest_v2(date,date) FROM PUBLIC,anon,authenticated,service_role;GRANT EXECUTE ON FUNCTION public.get_dashboard_external_completion_manifest_v2(date,date) TO authenticated;
CREATE FUNCTION public.get_dashboard_external_completion_release_v2() RETURNS jsonb LANGUAGE sql STABLE SET search_path=pg_catalog AS $release$
WITH expected AS (
 SELECT * FROM jsonb_to_recordset($release_metadata$[{"signature":"private.dashboard_external_completion_metrics_v1(date,date)","body_md5":"922d2731ecb1823d871bf0a59d3bb6cf","language":"plpgsql","prosecdef":true,"provolatile":"s","proisstrict":false,"proretset":false,"proparallel":"u","proconfig":["search_path=pg_catalog","statement_timeout=20s","plan_cache_mode=force_generic_plan"],"owner":"postgres","acl":"{postgres=X/postgres,authenticated=X/postgres}","returns":"jsonb","schema":"private","name":"dashboard_external_completion_metrics_v1","arguments":"date, date"},{"signature":"get_dashboard_external_completion_metrics_v1(date,date)","body_md5":"3120cbcdd9f6b80fdc6869b258b6a95b","language":"sql","prosecdef":false,"provolatile":"s","proisstrict":false,"proretset":false,"proparallel":"u","proconfig":["search_path=pg_catalog"],"owner":"postgres","acl":"{postgres=X/postgres,authenticated=X/postgres}","returns":"jsonb","schema":"public","name":"get_dashboard_external_completion_metrics_v1","arguments":"date, date"},{"signature":"private.external_completion_snapshot_projection_v1(jsonb,boolean)","body_md5":"eaade13ed0c5e3be1730d91025f62fb0","language":"sql","prosecdef":false,"provolatile":"i","proisstrict":false,"proretset":false,"proparallel":"s","proconfig":["search_path=pg_catalog"],"owner":"postgres","acl":"{postgres=X/postgres}","returns":"jsonb","schema":"private","name":"external_completion_snapshot_projection_v1","arguments":"jsonb, boolean"},{"signature":"private.refresh_external_completion_decision_projection_v1()","body_md5":"0731f6581b6bb22e8beab4692416f5fa","language":"plpgsql","prosecdef":true,"provolatile":"v","proisstrict":false,"proretset":false,"proparallel":"u","proconfig":["search_path=pg_catalog"],"owner":"postgres","acl":"{postgres=X/postgres}","returns":"trigger","schema":"private","name":"refresh_external_completion_decision_projection_v1","arguments":""},{"signature":"private.external_completion_audit_projection_v1(uuid,text[],jsonb,jsonb)","body_md5":"e35642feeae5f4cede589f58abe64427","language":"sql","prosecdef":false,"provolatile":"i","proisstrict":false,"proretset":true,"proparallel":"s","proconfig":["search_path=pg_catalog"],"owner":"postgres","acl":"{postgres=X/postgres}","returns":"record","schema":"private","name":"external_completion_audit_projection_v1","arguments":"uuid, text[], jsonb, jsonb"},{"signature":"private.dashboard_external_completion_batch_v2(date,date,uuid)","schema":"private","name":"dashboard_external_completion_batch_v2","arguments":"date, date, uuid","body_md5":"73a99e862fe0209c43d51a2604fa944a","language":"plpgsql","prosecdef":true,"provolatile":"s","proisstrict":false,"proretset":false,"proparallel":"u","proconfig":["search_path=pg_catalog","statement_timeout=20s","plan_cache_mode=force_generic_plan"],"owner":"postgres","acl":"{postgres=X/postgres,authenticated=X/postgres}","returns":"jsonb"},{"signature":"private.dashboard_external_completion_manifest_v2(date,date)","schema":"private","name":"dashboard_external_completion_manifest_v2","arguments":"date, date","body_md5":"5c29ab36909832c1396a9f6295838a6d","language":"plpgsql","prosecdef":true,"provolatile":"s","proisstrict":false,"proretset":false,"proparallel":"u","proconfig":["search_path=pg_catalog","statement_timeout=20s","plan_cache_mode=force_generic_plan"],"owner":"postgres","acl":"{postgres=X/postgres,authenticated=X/postgres}","returns":"jsonb"},{"signature":"public.get_dashboard_external_completion_batch_v2(date,date,uuid)","schema":"public","name":"get_dashboard_external_completion_batch_v2","arguments":"date, date, uuid","body_md5":"e3c523e2d09e10f15beed92ff83653bc","language":"sql","prosecdef":false,"provolatile":"s","proisstrict":false,"proretset":false,"proparallel":"u","proconfig":["search_path=pg_catalog"],"owner":"postgres","acl":"{postgres=X/postgres,authenticated=X/postgres}","returns":"jsonb"},{"signature":"public.get_dashboard_external_completion_manifest_v2(date,date)","schema":"public","name":"get_dashboard_external_completion_manifest_v2","arguments":"date, date","body_md5":"b2442c268399a4f4121f6ef44d96ecf2","language":"sql","prosecdef":false,"provolatile":"s","proisstrict":false,"proretset":false,"proparallel":"u","proconfig":["search_path=pg_catalog"],"owner":"postgres","acl":"{postgres=X/postgres,authenticated=X/postgres}","returns":"jsonb"}]$release_metadata$::jsonb)
 AS x(schema text,name text,arguments text,body_md5 text,language text,prosecdef boolean,provolatile text,proisstrict boolean,proretset boolean,proparallel text,proconfig text[],owner text,acl text,returns text)
), functions_ready AS (
 SELECT NOT EXISTS(SELECT 1 FROM expected e WHERE NOT EXISTS(
 SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace JOIN pg_language l ON l.oid=p.prolang
 WHERE n.nspname=e.schema AND p.proname=e.name AND oidvectortypes(p.proargtypes)=e.arguments
 AND md5(p.prosrc)=e.body_md5 AND l.lanname=e.language AND p.prosecdef=e.prosecdef AND p.provolatile::text=e.provolatile
 AND p.proisstrict=e.proisstrict AND p.proretset=e.proretset AND p.proparallel::text=e.proparallel
 AND p.prokind='f' AND NOT p.proleakproof AND p.prorettype::regtype::text=e.returns
 AND p.proconfig=e.proconfig AND pg_get_userbyid(p.proowner)=e.owner AND p.proacl::text=e.acl)) ready
), cache_ready AS (
 SELECT EXISTS(SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
 WHERE n.nspname='private' AND c.relname='external_completion_decision_projections' AND c.relrowsecurity AND NOT c.relforcerowsecurity
 AND pg_get_userbyid(c.relowner)='postgres'
 AND NOT EXISTS(SELECT 1 FROM aclexplode(coalesce(c.relacl,acldefault('r',c.relowner))) a WHERE a.grantee<>c.relowner)
 AND NOT EXISTS(SELECT 1 FROM pg_policy p WHERE p.polrelid=c.oid)
 AND NOT EXISTS(SELECT 1 FROM pg_attribute col CROSS JOIN LATERAL aclexplode(col.attacl) a WHERE col.attrelid=c.oid AND a.grantee<>c.relowner)) ready
), trigger_ready AS (
 SELECT EXISTS(SELECT 1 FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid JOIN pg_namespace n ON n.oid=c.relnamespace
 JOIN pg_proc p ON p.oid=t.tgfoid JOIN pg_namespace pn ON pn.oid=p.pronamespace
 WHERE n.nspname='private' AND c.relname='external_packaging_decisions' AND t.tgname='external_completion_decision_projection_refresh'
 AND t.tgenabled='O' AND t.tgtype=21 AND cardinality(t.tgattr::smallint[])=0 AND t.tgqual IS NULL AND t.tgnargs=0
 AND pn.nspname='private' AND p.proname='refresh_external_completion_decision_projection_v1' AND p.pronargs=0) ready
), index_ready AS (
 SELECT EXISTS(SELECT 1 FROM pg_index i JOIN pg_class c ON c.oid=i.indexrelid JOIN pg_namespace n ON n.oid=c.relnamespace
 WHERE n.nspname='private' AND c.relname='external_packaging_history_piece' AND i.indisvalid AND i.indisready
 AND md5(pg_get_indexdef(c.oid))='dc49a478de870ac6a946317933296038') ready
), marker AS (
 SELECT p.* FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
 WHERE n.nspname='public' AND p.proname='get_dashboard_external_completion_release_v2' AND p.pronargs=0
)
SELECT jsonb_build_object('ready',f.ready AND c.ready AND t.ready AND i.ready AND
 pg_get_userbyid(m.proowner)='postgres' AND NOT m.prosecdef AND m.provolatile='s' AND NOT m.proretset AND NOT m.proisstrict
 AND m.prokind='f' AND m.proparallel='u' AND NOT m.proleakproof AND m.prorettype='jsonb'::regtype
 AND m.prolang=(SELECT oid FROM pg_language WHERE lanname='sql') AND m.proconfig=ARRAY['search_path=pg_catalog']::text[]
 AND m.proacl::text='{postgres=X/postgres,anon=X/postgres,authenticated=X/postgres}',
 'release_version','20261101_dashboard_external_completion_batch_v2','migration_version','20261101023749',
 'contract','dashboard-external-completion/2/batch/922d2731ecb1823d871bf0a59d3bb6cf','marker_body_md5',md5(m.prosrc)) FROM functions_ready f,cache_ready c,trigger_ready t,index_ready i,marker m
$release$;
ALTER FUNCTION public.get_dashboard_external_completion_release_v2() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.get_dashboard_external_completion_release_v2() FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.get_dashboard_external_completion_release_v2() TO anon,authenticated;
DO $release_guard$
DECLARE marker jsonb;
BEGIN
 marker:=public.get_dashboard_external_completion_release_v2();
 IF marker->'ready' IS DISTINCT FROM 'true'::jsonb OR marker->>'marker_body_md5'<>'dad937f53e80b5aa50c7e12c2e73534f'
 THEN RAISE EXCEPTION 'DASHBOARD_BATCH_V2_RELEASE_CONTRACT_CHANGED';END IF;
END $release_guard$;
NOTIFY pgrst,'reload schema';
COMMIT;
