-- Keep collection usable for explicitly authorized sectors without exposing
-- whole-stage progress from the shared cache. The deployed dataset has no
-- production_routes allocation by cell; unknown plan/backlog stays NULL.
BEGIN;
SET LOCAL lock_timeout='2s';
SET LOCAL statement_timeout='30s';

CREATE INDEX IF NOT EXISTS idx_sector_collection_readings_cell_lot
 ON public.production_stage_readings(lower(regexp_replace(btrim(cell_name),'\s+',' ','g')),lot_id,machine_id);

CREATE FUNCTION private.get_sector_collection_snapshot_v1(
 p_cell_name text,p_workstation_id uuid,p_batch_id uuid,p_lot_id uuid,p_reference_time timestamptz
) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $fn$
DECLARE
 v_cell public.cells%ROWTYPE;
 v_context public.production_cell_active_contexts%ROWTYPE;
 v_lot_id uuid:=p_lot_id; v_batch_id uuid:=p_batch_id;
 v_approved bigint; v_rejected bigint; v_blocked bigint; v_kpis jsonb; v_context_json jsonb;
BEGIN
 PERFORM private.assert_collection_read_scope(NULL,p_cell_name);
 SELECT c.* INTO v_cell FROM public.cells c
 WHERE lower(regexp_replace(btrim(c.name),'\s+',' ','g'))=lower(regexp_replace(btrim(p_cell_name),'\s+',' ','g'));
 IF v_cell.id IS NULL THEN RAISE EXCEPTION 'COLLECTION_CELL_NOT_FOUND' USING errcode='22023'; END IF;
 IF p_workstation_id IS NOT NULL AND NOT EXISTS(
   SELECT 1 FROM public.production_machines m WHERE m.id=p_workstation_id
   AND lower(regexp_replace(btrim(m.cell_name),'\s+',' ','g'))=lower(regexp_replace(btrim(v_cell.name),'\s+',' ','g'))
 ) THEN RAISE EXCEPTION 'COLLECTION_MACHINE_OUTSIDE_CELL_SCOPE' USING errcode='42501'; END IF;

 SELECT context.* INTO v_context FROM public.production_cell_active_contexts context
 WHERE lower(regexp_replace(btrim(context.cell_name),'\s+',' ','g'))=lower(regexp_replace(btrim(v_cell.name),'\s+',' ','g'))
 AND (p_workstation_id IS NULL OR context.machine_id=p_workstation_id)
 ORDER BY context.last_event_occurred_at DESC NULLS LAST,context.updated_at DESC LIMIT 1;
 IF v_lot_id IS NULL AND v_batch_id IS NULL THEN
   v_batch_id:=v_context.active_pcp_import_batch_id;
   IF v_batch_id IS NULL THEN v_lot_id:=v_context.active_lot_id; END IF;
 END IF;
 -- Arbitrary UUIDs cannot be used to discover another cell's lot or batch.
 IF v_lot_id IS NOT NULL OR v_batch_id IS NOT NULL THEN
   IF NOT EXISTS(
     SELECT 1 FROM public.production_stage_readings r JOIN public.production_lots l ON l.id=r.lot_id
     WHERE lower(regexp_replace(btrim(r.cell_name),'\s+',' ','g'))=lower(regexp_replace(btrim(v_cell.name),'\s+',' ','g'))
       AND (v_lot_id IS NULL OR r.lot_id=v_lot_id)
       AND (v_batch_id IS NULL OR l.pcp_import_batch_id=v_batch_id)
   ) AND NOT coalesce((
     v_context.id IS NOT NULL
     AND (v_lot_id IS NULL OR v_context.active_lot_id=v_lot_id)
     AND (v_batch_id IS NULL OR v_context.active_pcp_import_batch_id=v_batch_id)
   ),false) THEN RAISE EXCEPTION 'COLLECTION_LOT_OUTSIDE_CELL_SCOPE' USING errcode='42501'; END IF;
   SELECT coalesce(sum(r.quantity) FILTER(WHERE r.status='approved'),0),
          coalesce(sum(r.quantity) FILTER(WHERE r.status='rejected'),0),
          coalesce(sum(r.quantity) FILTER(WHERE r.status='blocked'),0)
   INTO v_approved,v_rejected,v_blocked
   FROM public.production_stage_readings r JOIN public.production_lots l ON l.id=r.lot_id
   WHERE lower(regexp_replace(btrim(r.cell_name),'\s+',' ','g'))=lower(regexp_replace(btrim(v_cell.name),'\s+',' ','g'))
     AND (p_workstation_id IS NULL OR r.machine_id=p_workstation_id)
     AND (v_lot_id IS NULL OR r.lot_id=v_lot_id)
     AND (v_batch_id IS NULL OR l.pcp_import_batch_id=v_batch_id);
 END IF;
 v_kpis:=jsonb_build_object('expected',NULL,'approved',v_approved,'rejected',v_rejected,
   'blocked',v_blocked,'pending',NULL,'rework',NULL,'replacement',NULL);
 v_context_json:=CASE WHEN v_context.id IS NULL THEN NULL ELSE jsonb_build_object(
   'id',v_context.id,'cell_id',v_context.cell_id,'cell_name',v_context.cell_name,'machine_id',v_context.machine_id,
   'active_lot_id',v_context.active_lot_id,'active_lot_code',v_context.active_lot_code,
   'active_pcp_import_batch_id',v_context.active_pcp_import_batch_id,'active_general_lot_code',v_context.active_general_lot_code,
   'last_event_occurred_at',v_context.last_event_occurred_at,'source_client_event_id',v_context.source_client_event_id,
   'state_version',v_context.state_version) END;
 RETURN v_kpis||jsonb_build_object('lot_kpis',v_kpis,'total',NULL,
   'metrics_scope','cell_recorded_volume_v1','metrics_source','sector_authorized_readings',
   'planning_status','no_cell_allocation','server_time',clock_timestamp(),'reference_time',p_reference_time,
   'state_version',coalesce(v_context.state_version,0),'step_code',v_context.step_code,'active_context',v_context_json,
   'active_general_lots',CASE WHEN v_context.id IS NULL THEN '[]'::jsonb ELSE jsonb_build_array(jsonb_build_object(
     'id',v_context.active_pcp_import_batch_id,'general_lot_code',v_context.active_general_lot_code,
     'lot_id',v_context.active_lot_id,'lot_code',v_context.active_lot_code,'state_version',v_context.state_version)) END);
END;
$fn$;
REVOKE ALL ON FUNCTION private.get_sector_collection_snapshot_v1(text,uuid,uuid,uuid,timestamptz) FROM PUBLIC,anon,authenticated;

CREATE FUNCTION private.get_sector_collection_shift_v1(p_cell_name text,p_operator_session_token text,p_reference_time timestamptz)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $fn$
DECLARE v_session public.operator_sessions%ROWTYPE; v_window jsonb;
 v_approved bigint:=0; v_rejected bigint:=0; v_blocked bigint:=0;
BEGIN
 PERFORM private.assert_collection_read_scope(NULL,p_cell_name);
 IF nullif(btrim(p_operator_session_token),'') IS NULL THEN
   RETURN jsonb_build_object('success',true,'approved',0,'produced_this_shift',0,'rejected',0,'blocked',0,'is_inside_shift',false);
 END IF;
 SELECT session.* INTO v_session FROM public.operator_sessions session
 WHERE session.token_hash=encode(extensions.digest(p_operator_session_token,'sha256'),'hex')
 AND session.auth_user_id=auth.uid() AND session.ended_at IS NULL AND session.revoked_at IS NULL
 AND session.sync_grace_until>clock_timestamp();
 IF v_session.id IS NULL THEN
   RETURN jsonb_build_object('success',false,'reason_code','OPERATOR_SESSION_INVALID','approved',NULL,'produced_this_shift',NULL,'rejected',NULL,'blocked',NULL,'is_inside_shift',false);
 END IF;
 v_window:=public.resolve_operator_shift_window(v_session.operator_id,p_reference_time);
 IF coalesce((v_window->>'is_inside_shift')::boolean,false) THEN
   SELECT count(DISTINCT coalesce(e.client_event_id,e.id::text)) FILTER(WHERE e.result_status='approved'),
     count(DISTINCT coalesce(e.client_event_id,e.id::text)) FILTER(WHERE e.result_status='rejected'),
     count(DISTINCT coalesce(e.client_event_id,e.id::text)) FILTER(WHERE e.result_status IN ('blocked','duplicated'))
   INTO v_approved,v_rejected,v_blocked FROM public.production_collection_events e
   WHERE e.operator_id=v_session.operator_id
     AND lower(regexp_replace(btrim(e.cell_name),'\s+',' ','g'))=lower(regexp_replace(btrim(p_cell_name),'\s+',' ','g'))
     AND e.occurred_at>=(v_window->>'shift_started_at')::timestamptz AND e.occurred_at<(v_window->>'shift_ends_at')::timestamptz;
 END IF;
 RETURN jsonb_build_object('success',true,'operator_id',v_session.operator_id,'shift_work_date',v_window->>'shift_work_date',
   'shift_started_at',v_window->>'shift_started_at','shift_ends_at',v_window->>'shift_ends_at',
   'is_inside_shift',coalesce((v_window->>'is_inside_shift')::boolean,false),
   'approved',v_approved,'produced_this_shift',v_approved,'rejected',v_rejected,'blocked',v_blocked,'server_time',clock_timestamp());
END;
$fn$;
REVOKE ALL ON FUNCTION private.get_sector_collection_shift_v1(text,text,timestamptz) FROM PUBLIC,anon,authenticated;

-- Insert the scoped return ahead of the global guard in all three signatures.
-- Admin/service keep the exact audited cache implementation and its DTO.
DO $snapshots$
DECLARE f record; definition text; body text; branch text; matched integer:=0;
BEGIN
 FOR f IN SELECT p.oid,p.proname,p.prosrc FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
   WHERE n.nspname='public' AND p.proname IN ('get_collection_dashboard_snapshot_v2','get_collection_dashboard_snapshot_v3')
 LOOP
   IF position('PERFORM private.assert_sector_global_read();' IN f.prosrc)=0 THEN
     RAISE EXCEPTION 'SECTOR_COLLECTION_SNAPSHOT_SOURCE_MISMATCH: %',f.oid::regprocedure; END IF;
   branch:=E'IF private.sector_access_is_enforced() AND coalesce(auth.role(),'''')<>''service_role'' AND NOT private.sector_is_admin() THEN\n'
     || ' RETURN private.get_sector_collection_snapshot_v1(p_cell_name,p_workstation_id,p_pcp_import_batch_id,p_lot_id,p_reference_time)'
     || CASE WHEN position('p_operator_session_token' IN pg_get_function_identity_arguments(f.oid))>0
       THEN E' || jsonb_build_object(''shift_kpis'',private.get_sector_collection_shift_v1(p_cell_name,p_operator_session_token,p_reference_time))' ELSE '' END
     || E';\nEND IF;\n';
   body:=replace(f.prosrc,'PERFORM private.assert_sector_global_read();',branch||'PERFORM private.assert_sector_global_read();');
   definition:=pg_get_functiondef(f.oid);
   EXECUTE replace(definition,f.prosrc,body);
   matched:=matched+1;
 END LOOP;
 IF matched<>3 THEN RAISE EXCEPTION 'SECTOR_COLLECTION_SNAPSHOT_SIGNATURE_MISMATCH: %',matched; END IF;
END;
$snapshots$;

CREATE FUNCTION private.get_sector_collection_context_v1(p_lot_id uuid,p_order_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $fn$
DECLARE v_lot public.production_lots%ROWTYPE; v_order public.production_orders%ROWTYPE;
 v_approved bigint:=0; v_rejected bigint:=0; v_blocked bigint:=0; v_progress jsonb;
BEGIN
 IF auth.uid() IS NULL OR NOT (public.has_permission('view_collection') OR public.has_permission('register_production') OR public.has_permission('view_traceability'))
   OR NOT EXISTS(SELECT 1 FROM public.sectors s WHERE private.sector_can_read(s.id)) THEN
   RAISE EXCEPTION 'COLLECTION_CONTEXT_PERMISSION_REQUIRED' USING errcode='42501'; END IF;
 SELECT l.* INTO v_lot FROM public.production_lots l
 WHERE (p_lot_id IS NOT NULL AND l.id=p_lot_id OR p_lot_id IS NULL AND p_order_id IS NOT NULL AND coalesce(l.production_order_id,l.order_id)=p_order_id)
   AND (p_order_id IS NULL OR coalesce(l.production_order_id,l.order_id)=p_order_id)
   AND (EXISTS(SELECT 1 FROM public.production_stage_readings r WHERE r.lot_id=l.id AND private.sector_can_read_cell(r.cell_name))
     OR EXISTS(SELECT 1 FROM public.production_cell_active_contexts c WHERE c.active_lot_id=l.id AND private.sector_can_read_cell(c.cell_name)))
 ORDER BY l.created_at DESC LIMIT 1;
 IF v_lot.id IS NULL THEN
   IF p_lot_id IS NOT NULL OR p_order_id IS NOT NULL THEN RAISE EXCEPTION 'COLLECTION_LOT_OUTSIDE_CELL_SCOPE' USING errcode='42501'; END IF;
   RETURN jsonb_build_object('contextFound',false,'metrics_scope','authorized_cells_recorded_volume_v1','lot',NULL,'order',NULL);
 END IF;
 SELECT o.* INTO v_order FROM public.production_orders o WHERE o.id=coalesce(v_lot.production_order_id,v_lot.order_id);
 SELECT coalesce(sum(r.quantity) FILTER(WHERE r.status='approved'),0),
   coalesce(sum(r.quantity) FILTER(WHERE r.status='rejected'),0),
   coalesce(sum(r.quantity) FILTER(WHERE r.status='blocked'),0)
 INTO v_approved,v_rejected,v_blocked FROM public.production_stage_readings r
 WHERE r.lot_id=v_lot.id AND private.sector_can_read_cell(r.cell_name);
 v_progress:=jsonb_build_object('total',NULL,'completed',v_approved,'pending',NULL,'blocked',v_blocked,
   'inProgress',NULL,'approvedReadings',v_approved,'rejectedReadings',v_rejected,'percent',NULL);
 RETURN jsonb_build_object('contextFound',true,'metrics_scope','authorized_cells_recorded_volume_v1',
   'lot',jsonb_build_object('id',v_lot.id,'lot_code',v_lot.lot_code,'production_order_id',coalesce(v_lot.production_order_id,v_lot.order_id),
     'product_name',v_lot.product_name,'product_code',v_lot.product_code,'planned_quantity',NULL,
     'approved_quantity',v_approved,'rejected_quantity',v_rejected,'pending_quantity',NULL,'progress_percent',NULL),
   'order',CASE WHEN v_order.id IS NULL THEN NULL ELSE jsonb_build_object('id',v_order.id,
     'order_number',coalesce(v_order.order_number,v_order.order_code),'customer_trade_name',coalesce(v_order.customer_trade_name,v_order.customer_name)) END,
   'lotProgress',v_progress,'orderProgress',jsonb_build_object('total',NULL,'completed',NULL,'pending',NULL,'blocked',NULL,
     'inProgress',NULL,'approvedReadings',NULL,'rejectedReadings',NULL,'percent',NULL),
   'warnings',jsonb_build_array('Volumes registrados nas células autorizadas. A programação e o progresso global do pedido não fazem parte deste recorte.'));
END;
$fn$;
REVOKE ALL ON FUNCTION private.get_sector_collection_context_v1(uuid,uuid) FROM PUBLIC,anon,authenticated;
DO $context$
DECLARE original text; definition text;
BEGIN
 SELECT p.prosrc,pg_get_functiondef(p.oid) INTO original,definition FROM pg_proc p
 WHERE p.oid='public.get_collection_context_summary(uuid,uuid)'::regprocedure;
 IF position('PERFORM private.assert_sector_global_read();' IN original)=0 THEN RAISE EXCEPTION 'SECTOR_COLLECTION_CONTEXT_SOURCE_MISMATCH'; END IF;
 EXECUTE replace(definition,original,replace(original,'PERFORM private.assert_sector_global_read();',
   E'IF private.sector_access_is_enforced() AND coalesce(auth.role(),'''')<>''service_role'' AND NOT private.sector_is_admin() THEN\n RETURN private.get_sector_collection_context_v1(p_lot_id,p_order_id);\nEND IF;\n PERFORM private.assert_sector_global_read();'));
END;
$context$;
-- The collection also calls shift KPIs directly. Preserve session validation,
-- but do not count a valid operator's historical events in unauthorized cells.
DO $operator_shift$
DECLARE f record; definition text; body text; matched integer:=0;
BEGIN
 FOR f IN SELECT p.oid,p.prosrc FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
   WHERE n.nspname='public' AND p.proname='get_operator_shift_kpis_v2'
 LOOP
   IF position('AND event.occurred_at < v_end;' IN f.prosrc)=0 OR f.prosrc !~* '\mBEGIN\M' THEN
     RAISE EXCEPTION 'SECTOR_OPERATOR_SHIFT_SOURCE_MISMATCH: %',f.oid::regprocedure; END IF;
   body:=replace(f.prosrc,'AND event.occurred_at < v_end;',
     'AND event.occurred_at < v_end AND (NOT private.sector_access_is_enforced() OR auth.role()=''service_role'' OR private.sector_can_read_cell(event.cell_name));');
   body:=regexp_replace(body,'\mBEGIN\M',E'BEGIN\n IF private.sector_access_is_enforced() AND coalesce(auth.role(),'''')<>''service_role'' AND NOT private.sector_is_admin() AND NOT EXISTS(SELECT 1 FROM public.sectors s WHERE private.sector_can_read(s.id)) THEN\n RAISE EXCEPTION ''COLLECTION_SECTOR_REQUIRED'' USING errcode=''42501'';\n END IF;','i');
   definition:=pg_get_functiondef(f.oid);
   EXECUTE replace(definition,f.prosrc,body);
   matched:=matched+1;
 END LOOP;
 IF matched<>2 THEN RAISE EXCEPTION 'SECTOR_OPERATOR_SHIFT_SIGNATURE_MISMATCH: %',matched; END IF;
END;
$operator_shift$;
-- Public deployment readiness signal only; no production or identity data.
-- Created at the end so the frontend gate cannot pass after a partial rollout.
CREATE FUNCTION public.get_dashboard_sector_release_v1() RETURNS jsonb
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog AS $fn$
 SELECT jsonb_build_object('release_version','20260927_dashboard_sectors_v1','ready',true);
$fn$;
REVOKE ALL ON FUNCTION public.get_dashboard_sector_release_v1() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_dashboard_sector_release_v1() TO anon,authenticated,service_role;
NOTIFY pgrst,'reload schema';
COMMIT;
