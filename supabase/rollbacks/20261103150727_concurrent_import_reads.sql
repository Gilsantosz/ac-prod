BEGIN;
SET LOCAL lock_timeout='1s';
SET LOCAL statement_timeout='30s';
DO $rollback$
DECLARE fingerprint text;
BEGIN
 SELECT md5(pg_get_functiondef('private.dashboard_external_completion_manifest_v2(date,date)'::regprocedure)) INTO fingerprint;
 IF fingerprint='2fcfc591199238c23c0a91649fc052cc' THEN RETURN; END IF;
 IF fingerprint<>'cdac629eb09dbb4f2c944706d0487cdf' THEN RAISE EXCEPTION 'IMPORT_READ_ROLLBACK_BASELINE_CHANGED'; END IF;
 EXECUTE 'CREATE OR REPLACE FUNCTION private.dashboard_external_completion_manifest_v2(p_from date, p_to date)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''pg_catalog''
 SET statement_timeout TO ''20s''
 SET plan_cache_mode TO ''force_generic_plan''
AS $function$
-- external_completion_metrics_v1: read-only audited operational volume, never operator productivity.
DECLARE selected uuid; result jsonb; actor public.profiles;
BEGIN
 SELECT * INTO actor FROM public.profiles WHERE id=auth.uid() AND active IS TRUE;
 IF actor.id IS NULL OR auth.role() IS DISTINCT FROM ''authenticated'' THEN
  RAISE EXCEPTION ''Sem permissão para consultar os indicadores do painel.'' USING errcode=''42501''; END IF;
 IF actor.permissions ? ''view_dashboards'' AND actor.permissions->''view_dashboards'' IS DISTINCT FROM ''true''::jsonb THEN
  RAISE EXCEPTION ''A página Painel está desautorizada para este perfil.'' USING errcode=''42501''; END IF;
 IF NOT coalesce(public.has_permission(''view_dashboards''),false) THEN
  RAISE EXCEPTION ''Sem permissão para consultar os indicadores do painel.'' USING errcode=''42501''; END IF;
 selected:=private.ws_requested_sector();
 IF selected IS NULL OR NOT coalesce(private.sector_can_read(selected),false) THEN
  RAISE EXCEPTION ''Setor inválido ou sem autorização.'' USING errcode=''42501''; END IF;
 IF p_from IS NULL OR p_to IS NULL OR p_to<p_from OR p_to-p_from>3660 THEN
  RAISE EXCEPTION ''Informe um período válido de até dez anos.'' USING errcode=''22023''; END IF;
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
   (source_kind=''official_csv'' AND state=''completed'' AND completed_at >= (p_from::timestamp AT TIME ZONE ''America/Sao_Paulo'')
    AND completed_at < ((p_to+1)::timestamp AT TIME ZONE ''America/Sao_Paulo''))
   OR (source_kind=''admin_confirmation'' AND confirmed_at IS NOT NULL AND state IN(''applying'',''stopped'',''completed'')
    AND EXISTS(SELECT 1 FROM private.external_packaging_decisions applied
     WHERE applied.import_id=external_packaging_imports.id AND applied.processed AND applied.action=''complete''
      AND applied.result=''externally_completed'' AND applied.processed_at >= (p_from::timestamp AT TIME ZONE ''America/Sao_Paulo'')
      AND applied.processed_at < ((p_to+1)::timestamp AT TIME ZONE ''America/Sao_Paulo''))))
 ), scoped_imports AS MATERIALIZED (
  SELECT imported.id import_id,imported.batch_id,imported.completed_at,imported.sector_id,batch.general_lot_code,imported.source_kind,imported.state
  FROM private.external_packaging_imports imported JOIN period_batches period ON period.batch_id=imported.batch_id
  JOIN public.promob_import_batches batch ON batch.id=imported.batch_id
  WHERE imported.sector_id=selected AND (
   (imported.source_kind=''official_csv'' AND imported.state=''completed'' AND imported.completed_at IS NOT NULL
    AND imported.completed_at < ((p_to+1)::timestamp AT TIME ZONE ''America/Sao_Paulo''))
   OR (imported.source_kind=''admin_confirmation'' AND imported.confirmed_at IS NOT NULL AND imported.state IN(''applying'',''stopped'',''completed'')
    AND EXISTS(SELECT 1 FROM private.external_packaging_decisions applied WHERE applied.import_id=imported.id
     AND applied.processed AND applied.action=''complete'' AND applied.result=''externally_completed''
     AND applied.processed_at < ((p_to+1)::timestamp AT TIME ZONE ''America/Sao_Paulo''))))
   AND private.ws_matches_in_sector(selected,''promob_import_batches'',to_jsonb(batch))
 ), scoped_lots AS MATERIALIZED (
  SELECT lot.id,lot.pcp_import_batch_id,lot.order_number,lot.production_order_id,lot.order_id
  FROM public.production_lots lot JOIN readable_lots readable ON readable.id=lot.id
  WHERE EXISTS(SELECT 1 FROM scoped_imports imported WHERE imported.batch_id=lot.pcp_import_batch_id)
   AND private.ws_matches_in_sector(selected,''production_lots'',to_jsonb(lot))
 ), scoped_pieces AS MATERIALIZED (
  -- Resolve workspace ownership once per piece, before joining decisions and roots.
  -- Both aliases retain the same lot, batch, and sector authorization boundary.
  SELECT piece.id,piece.lot_id,piece.pcp_import_batch_id,piece.legacy_production_lot_item_id,piece.traceability_code
  FROM public.production_pieces piece
  JOIN scoped_lots lot ON lot.id=piece.lot_id AND lot.pcp_import_batch_id=piece.pcp_import_batch_id
  -- Actor activity, selected sector and sector grant were already checked above.
  -- Canonical assigned ownership uses the same decision as ws_matches_in_sector;
  -- legacy pieces without an assignment still use its lineage inference.
  LEFT JOIN private.ws_ownership owner ON owner.relation_name=''production_pieces'' AND owner.resource_id=piece.id::text
  WHERE CASE WHEN owner.sector_id IS NOT NULL THEN owner.sector_id=selected
    ELSE private.ws_matches_in_sector(selected,''production_pieces'',to_jsonb(piece)) END
 ), scope_context AS MATERIALIZED (
 SELECT jsonb_build_object(''contract'',''dashboard-external-completion/2/batch/922d2731ecb1823d871bf0a59d3bb6cf'',''from'',p_from,''to'',p_to,''sector'',selected,
  ''actor'',(SELECT jsonb_build_object(''id'',p.id,''active'',p.active,''role'',p.role,''permissions'',p.permissions,''permission_version'',to_jsonb(p)->''permission_version'') FROM public.profiles p WHERE p.id=auth.uid()),
  ''global'',(SELECT global_cells FROM actor_scope),
  ''cells'',coalesce((SELECT jsonb_agg(to_jsonb(c) ORDER BY step_code) FROM cell_map c),''[]''::jsonb)) value
 ), scope_import_groups AS MATERIALIZED (
 SELECT batch_id,jsonb_agg(to_jsonb(i) ORDER BY import_id) items FROM scoped_imports i GROUP BY batch_id
 ), scope_lot_groups AS MATERIALIZED (
 SELECT pcp_import_batch_id batch_id,jsonb_agg(to_jsonb(l) ORDER BY id) items FROM scoped_lots l GROUP BY pcp_import_batch_id
 ), scope_piece_groups AS MATERIALIZED (
 SELECT pcp_import_batch_id batch_id,jsonb_agg(to_jsonb(p) ORDER BY id) items FROM scoped_pieces p GROUP BY pcp_import_batch_id
 ), batch_scopes AS MATERIALIZED (
 SELECT i.batch_id,encode(sha256(convert_to((context.value||jsonb_build_object(''imports'',i.items,''lots'',l.items,''pieces'',coalesce(p.items,''[]''::jsonb)))::text,''UTF8'')),''hex'') scope_token
 FROM scope_import_groups i JOIN scope_lot_groups l ON l.batch_id=i.batch_id
 LEFT JOIN scope_piece_groups p ON p.batch_id=i.batch_id CROSS JOIN scope_context context
 ), eligible_keys AS MATERIALIZED (
 SELECT d.id,d.import_id,d.piece_id FROM scoped_imports i JOIN private.external_packaging_decisions d ON d.import_id=i.import_id
 WHERE d.processed AND d.action=''complete'' AND d.result=''externally_completed'' AND i.batch_id IN(SELECT batch_id FROM batch_scopes)
 AND coalesce((i.batch_id,d.piece_id) IN(SELECT pcp_import_batch_id,id FROM scoped_pieces),false)
 ), source_headers AS MATERIALIZED (
 SELECT CASE WHEN EXISTS(SELECT 1 FROM batch_scopes) THEN jsonb_build_object(
 ''imports'',encode(sha256(convert_to(coalesce((SELECT string_agg(r.xmin::text||'':''||r.ctid::text,''/'' ORDER BY r.ctid) FROM private.external_packaging_imports r WHERE coalesce((r.id IN(SELECT import_id FROM scoped_imports WHERE batch_id IN(SELECT batch_id FROM batch_scopes))),false)),''''),''UTF8'')),''hex''),
 ''projections'',encode(sha256(convert_to(coalesce((SELECT string_agg(r.xmin::text||'':''||r.ctid::text,''/'' ORDER BY r.ctid) FROM private.external_completion_decision_projections r WHERE coalesce((r.decision_id IN(SELECT id FROM eligible_keys)),false)),''''),''UTF8'')),''hex''),
 ''decision_times'',encode(sha256(convert_to(coalesce((SELECT string_agg(CASE WHEN r.id IN(SELECT id FROM eligible_keys) THEN r.id::text||'':''||coalesce(extract(epoch FROM r.processed_at)::text,''null'') END,''/'' ORDER BY r.id)
  FROM private.external_packaging_decisions r WHERE r.processed AND r.action IN(''complete'',''missing'')),''''),''UTF8'')),''hex''),
 ''evidence'',encode(sha256(convert_to(coalesce((SELECT string_agg(r.xmin::text||'':''||r.ctid::text,''/'' ORDER BY r.ctid) FROM private.external_packaging_evidence r WHERE coalesce((coalesce((r.import_id,r.piece_id) IN(SELECT import_id,piece_id FROM eligible_keys),false)),false)),''''),''UTF8'')),''hex''),
 ''origin'',encode(sha256(convert_to(coalesce((SELECT string_agg(r.xmin::text||'':''||r.ctid::text,''/'' ORDER BY r.ctid) FROM public.pcp_import_rows r WHERE coalesce((r.batch_id IN(SELECT batch_id FROM batch_scopes)),false)),''''),''UTF8'')),''hex''),
 ''images'',encode(sha256(convert_to(coalesce((SELECT string_agg(r.xmin::text||'':''||r.ctid::text,''/'' ORDER BY r.ctid) FROM public.pcp_piece_images r WHERE coalesce((r.batch_id IN(SELECT batch_id FROM batch_scopes)),false)),''''),''UTF8'')),''hex''),
 ''items'',encode(sha256(convert_to(coalesce((SELECT string_agg(r.xmin::text||'':''||r.ctid::text,''/'' ORDER BY r.ctid) FROM public.production_lot_items r WHERE coalesce((r.id IN(SELECT legacy_production_lot_item_id FROM scoped_pieces) AND r.lot_id IN(SELECT id FROM scoped_lots)),false)),''''),''UTF8'')),''hex''),
 ''readings'',encode(sha256(convert_to(coalesce((SELECT string_agg(r.xmin::text||'':''||r.ctid::text,''/'' ORDER BY r.ctid) FROM public.production_stage_readings r WHERE coalesce((r.status=''approved'' AND r.piece_id IN(SELECT piece_id FROM eligible_keys)),false)),''''),''UTF8'')),''hex''),
 ''lot_events'',encode(sha256(convert_to(coalesce((SELECT string_agg(r.xmin::text||'':''||r.ctid::text,''/'' ORDER BY r.ctid) FROM public.lot_step_events r WHERE coalesce((r.event_type=''finish'' AND r.quantity>0 AND r.lot_id IN(SELECT id FROM scoped_lots)),false)),''''),''UTF8'')),''hex''),
 ''manual'',encode(sha256(convert_to(coalesce((SELECT string_agg(r.xmin::text||'':''||r.ctid::text,''/'' ORDER BY r.ctid) FROM public.production_entries r WHERE coalesce((coalesce(r.approval_status,''valid'') IN(''valid'',''approved'')
 AND (coalesce(r.is_manual,false) OR coalesce(r.entry_mode,''manual'') IN(''manual'',''manual_entry'',''aggregate'',''manual_lot'') OR r.source IN(''manual'',''manual_entry''))
 AND greatest(coalesce(r.produced,0),coalesce(r.realized_quantity,0),coalesce(r.edge_meters,0),coalesce(r.sheet_count,0))>0
 AND EXISTS(SELECT 1 FROM scoped_lots l WHERE r.lot_id=l.id OR r.production_order_id=coalesce(l.production_order_id,l.order_id)
  OR (r.pcp_import_batch_id=l.pcp_import_batch_id AND r.lot_id IS NULL AND r.production_order_id IS NULL))),false)),''''),''UTF8'')),''hex''),
 ''routing'',encode(sha256(convert_to(coalesce((SELECT string_agg(r.xmin::text||'':''||r.ctid::text,''/'' ORDER BY r.ctid) FROM public.routing_steps r WHERE coalesce((true),false)),''''),''UTF8'')),''hex''),''cells'',encode(sha256(convert_to(coalesce((SELECT string_agg(r.xmin::text||'':''||r.ctid::text,''/'' ORDER BY r.ctid) FROM public.cells r WHERE coalesce((true),false)),''''),''UTF8'')),''hex''),
 ''code'',(SELECT string_agg(oid::text||'':''||xmin::text,''/'' ORDER BY oid) FROM pg_proc WHERE oid IN(to_regprocedure(''private.dashboard_external_completion_metrics_v1(date,date)''),to_regprocedure(''public.get_dashboard_external_completion_metrics_v1(date,date)''),to_regprocedure(''public.normalize_route_step_code(text)''),to_regprocedure(''private.external_completion_snapshot_projection_v1(jsonb,boolean)''),to_regprocedure(''private.external_completion_audit_projection_v1(uuid,text[],jsonb,jsonb)''),to_regprocedure(''private.refresh_external_completion_decision_projection_v1()''),to_regprocedure(''public.current_profile_readable_lot_ids()''),to_regprocedure(''public.current_profile_has_global_cell_access()''),to_regprocedure(''public.profile_can_access_cell(text)''),to_regprocedure(''public.has_permission(text)''),to_regprocedure(''private.ws_requested_sector()''),to_regprocedure(''private.sector_can_read(uuid)''),to_regprocedure(''private.ws_matches_in_sector(uuid,text,jsonb)''),to_regprocedure(''private.dashboard_external_completion_batch_v2(date,date,uuid)''),to_regprocedure(''private.dashboard_external_completion_manifest_v2(date,date)''),to_regprocedure(''public.get_dashboard_external_completion_batch_v2(date,date,uuid)''),to_regprocedure(''public.get_dashboard_external_completion_manifest_v2(date,date)'')))
 ) ELSE ''{}''::jsonb END value
 ), source_snapshot AS MATERIALIZED (
 SELECT encode(sha256(convert_to(jsonb_build_object(''contract'',''dashboard-external-completion/2/batch/922d2731ecb1823d871bf0a59d3bb6cf'',''headers'',value,
  ''batches'',coalesce((SELECT jsonb_agg(to_jsonb(s) ORDER BY batch_id) FROM batch_scopes s),''[]''::jsonb))::text,''UTF8'')),''hex'') value FROM source_headers
 )
 SELECT jsonb_build_object(''version'',2,''contract'',''dashboard-external-completion/2/batch/922d2731ecb1823d871bf0a59d3bb6cf'',''ordering'',''unicode-codepoint/1'',''from'',p_from,''to'',p_to,''sector_id'',selected,
  ''source_snapshot'',(SELECT value FROM source_snapshot),
  ''batches'',coalesce((SELECT jsonb_agg(jsonb_build_object(''id'',batch_id,''scope'',scope_token) ORDER BY batch_id) FROM batch_scopes),''[]''::jsonb),
  ''empty'',$empty_metrics${"source":"official_missing_csv","cutting":[],"entries":[],"version":1,"coverage":{"cut_pieces":0,"edge_meters":null,"edge_pieces":0,"area_known_pieces":0,"edge_known_pieces":0,"actual_sheet_count":null,"sheet_known_pieces":0,"source_import_count":0,"edge_unmeasured_pieces":0,"ambiguous_manual_pieces":0,"excluded_overlap_pieces":0,"distinct_physical_pieces":0,"unmapped_stage_operations":0,"proven_piece_stage_operations":0,"additive_piece_stage_operations":0,"inferred_piece_stage_operations":0},"timezone":"America/Sao_Paulo","warnings":["Data e hora representam a conclusão da conciliação; o arquivo não informa turno nem duração produtiva.","Chapas equivalentes representam área líquida/formato; consumo real, perdas e otimização de corte não são conhecidos."],"date_basis":"reconciliation_completed_at","shift_basis":"not_in_source"}$empty_metrics$::jsonb||jsonb_build_object(''from'',p_from,''to'',p_to)) INTO result;
 RETURN result;
END
$function$

';
END $rollback$;
DROP INDEX IF EXISTS private.external_packaging_completed_time_v1;
COMMIT;
