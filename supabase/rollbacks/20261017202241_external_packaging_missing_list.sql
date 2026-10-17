BEGIN;
SET LOCAL lock_timeout='2s';
-- This rollback is intentionally refused after any operational effect.
-- CSV originals, previews and audit data remain retained in private tables.
LOCK TABLE private.external_packaging_imports,private.external_packaging_decisions,private.external_packaging_evidence IN ACCESS EXCLUSIVE MODE;
DO $guard$
BEGIN
 IF EXISTS(SELECT 1 FROM private.external_packaging_imports WHERE state='applying')
 OR EXISTS(SELECT 1 FROM private.external_packaging_decisions WHERE processed)
 OR EXISTS(SELECT 1 FROM private.external_packaging_evidence) THEN
  RAISE EXCEPTION 'EXTERNAL_PACKAGING_ROLLBACK_HAS_EFFECTS: stop any run and reconcile operational evidence before reverting canonical rules';
 END IF;
END $guard$;
DO $restore$
DECLARE item record; source_hash text;
BEGIN
 FOR item IN SELECT * FROM (VALUES
 ('public.enforce_piece_route_state()','4da1909b9e1964d5ab10a22461e39827','9dce01638590c228f847d84fabf18782',$enforce_piece_route_state_baseline$CREATE OR REPLACE FUNCTION public.enforce_piece_route_state()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE
  v_completed text[] := '{}'::text[]; v_next_step text;
  v_route_size integer := cardinality(COALESCE(NEW.route_steps,'{}'::text[])); v_special_status boolean;
BEGIN
  IF v_route_size=0 THEN RETURN NEW; END IF;
  IF TG_OP='UPDATE' AND NEW.completed_steps IS NOT DISTINCT FROM OLD.completed_steps
     AND COALESCE(NEW.current_stage,'') NOT IN ('Concluída','completed')
     AND COALESCE(NEW.status,'') <> 'completed' THEN RETURN NEW; END IF;
  SELECT COALESCE(array_agg(route_step ORDER BY ord),'{}'::text[]) INTO v_completed
  FROM unnest(NEW.route_steps) WITH ORDINALITY route(route_step,ord)
  WHERE EXISTS (SELECT 1 FROM sector_workspace.production_stage_readings reading
    WHERE reading.piece_id=NEW.id AND reading.status='approved'
      AND public.normalize_route_step_code(reading.step_name)=route_step);
  IF COALESCE(NEW.is_replacement,false)=false AND NEW.status='replaced' AND NEW.replacement_status='replaced' THEN v_completed:=NEW.route_steps; END IF;
  NEW.completed_steps:=v_completed;
  SELECT route_step INTO v_next_step FROM unnest(NEW.route_steps) WITH ORDINALITY route(route_step,ord)
  WHERE NOT (route_step=ANY(v_completed)) ORDER BY ord LIMIT 1;
  v_special_status:=COALESCE(NEW.status,'') IN ('rejected','blocked','replaced','replacement_requested','replacement_in_production','rework_pending','rework_in_progress','cancelled');
  IF v_next_step IS NULL THEN NEW.current_stage:='Concluída'; IF NOT v_special_status THEN NEW.status:='completed'; END IF;
  ELSE NEW.current_stage:=v_next_step; IF NOT v_special_status AND NEW.status<>'planned' THEN NEW.status:='in_progress'; END IF; END IF;
  RETURN NEW;
END; $function$$enforce_piece_route_state_baseline$),
 ('public.sync_pcp_batch_progress_from_piece()','8706873317b0d09c9e7778bb901f21dc','b52b845037d5ddeaa98548f32ba0eb92',$sync_pcp_batch_progress_from_piece_baseline$CREATE OR REPLACE FUNCTION public.sync_pcp_batch_progress_from_piece()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
BEGIN
  IF current_setting('acprod.collection_v3_decision', true) = 'on'
     AND (coalesce(auth.role(), '') = 'service_role' OR private.collection_immediate_context_active_v3()) THEN
    -- The decision writes its durable projection outbox in the same transaction.
    -- No shared import-batch row is updated while the piece locks are held.
    RETURN NEW;
  END IF;
  -- Preserve production's existing import guard: the import RPC performs
  -- one authoritative batch refresh after attaching its new pieces.
  IF OLD.pcp_import_batch_id IS NULL AND NEW.pcp_import_batch_id IS NOT NULL THEN
    RETURN NEW;
  END IF;
  IF OLD.pcp_import_batch_id IS DISTINCT FROM NEW.pcp_import_batch_id
     AND OLD.pcp_import_batch_id IS NOT NULL THEN
    PERFORM public.refresh_pcp_batch_progress(OLD.pcp_import_batch_id);
  END IF;
  IF NEW.pcp_import_batch_id IS NOT NULL THEN
    PERFORM public.refresh_pcp_batch_progress(NEW.pcp_import_batch_id);
  END IF;
  RETURN NEW;
END;
$function$$sync_pcp_batch_progress_from_piece_baseline$),
 ('public.request_piece_replacement_impl(jsonb)','b3b01b1031f307ffaf5165564debb857','0565efc1cc6f3b2555e6e32dd3db6585',$request_piece_replacement_impl_baseline$CREATE OR REPLACE FUNCTION public.request_piece_replacement_impl(p_payload jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE
  v_user_id uuid := auth.uid();
  v_original_piece_id uuid;
  v_piece record;
  v_reason text;
  v_priority text;
  v_notes text;
  v_replacement_code text;
  v_order_id uuid;
  v_existing_id uuid;
  v_route text[];
BEGIN
  v_original_piece_id := (p_payload->>'original_piece_id')::uuid;
  v_reason := COALESCE(p_payload->>'reason', 'Solicitação de reposição');
  v_priority := COALESCE(p_payload->>'priority', 'high');
  v_notes := p_payload->>'notes';

  IF v_original_piece_id IS NULL THEN
    RAISE EXCEPTION 'original_piece_id é obrigatório';
  END IF;

  SELECT * INTO v_piece FROM sector_workspace.production_pieces WHERE id = v_original_piece_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Peça não encontrada: %', v_original_piece_id; END IF;

  SELECT id INTO v_existing_id FROM sector_workspace.replacement_orders
  WHERE original_piece_id = v_original_piece_id AND status NOT IN ('completed','cancelled') LIMIT 1;

  IF v_existing_id IS NOT NULL THEN
    SELECT replacement_code INTO v_replacement_code FROM sector_workspace.replacement_orders WHERE id = v_existing_id;
    RETURN jsonb_build_object('success',true,'idempotent',true,'replacement_order_id',v_existing_id,'replacement_code',v_replacement_code);
  END IF;

  -- Definir rota completa para a nova peça de reposição (sequência lógica completa)
  IF v_piece.route_steps IS NOT NULL AND array_length(v_piece.route_steps, 1) > 0 THEN
    v_route := v_piece.route_steps;
  ELSE
    v_route := ARRAY['Corte', 'Borda', 'Furação', 'Separação', 'Embalagem'];
  END IF;

  -- Marcar status da peça original como reposição solicitada
  UPDATE public.production_pieces
  SET status = 'replacement_requested',
      replacement_status = 'requested',
      updated_at = now()
  WHERE id = v_original_piece_id;

  v_replacement_code := 'REP-' || to_char(now(),'YYYYMMDD') || '-' || lpad(floor(random()*8999+1000)::text,4,'0');

  INSERT INTO public.replacement_orders (
    replacement_code, original_piece_id, reason, priority, lot_id, production_order_id,
    status, created_by, lot_code, order_number, customer_name, environment_name, requester_id, notes, route_steps
  ) VALUES (
    v_replacement_code, v_original_piece_id, v_reason, v_priority, v_piece.lot_id,
    v_piece.production_order_id, 'requested', v_user_id, v_piece.lot_code, v_piece.order_number,
    v_piece.customer_name, v_piece.environment_name, v_user_id, v_notes, v_route
  ) RETURNING id INTO v_order_id;

  RETURN jsonb_build_object('success',true,'replacement_order_id',v_order_id,'replacement_code',v_replacement_code);
END;
$function$$request_piece_replacement_impl_baseline$)
 ) baseline(identity,before_hash,installed_hash,definition) LOOP
  SELECT md5(pg_get_functiondef(item.identity::regprocedure)) INTO source_hash;
  IF source_hash=item.before_hash THEN CONTINUE; END IF;
  IF source_hash<>item.installed_hash THEN RAISE EXCEPTION 'EXTERNAL_PACKAGING_ROLLBACK_SOURCE_DRIFT: %',item.identity; END IF;
  EXECUTE item.definition;
  IF md5(pg_get_functiondef(item.identity::regprocedure))<>item.before_hash THEN RAISE EXCEPTION 'EXTERNAL_PACKAGING_ROLLBACK_RESTORE_FAILED: %',item.identity; END IF;
 END LOOP;
END $restore$;
DO $disable$
DECLARE item record;
BEGIN
 FOR item IN SELECT oid::regprocedure identity FROM pg_proc
 WHERE (pronamespace='private'::regnamespace AND proname LIKE 'external_packaging_%')
 OR (pronamespace='public'::regnamespace AND proname IN('get_external_packaging_v1','preview_external_packaging_v1','confirm_external_packaging_v1','apply_external_packaging_chunk_v1','get_external_packaging_file_v1','stop_external_packaging_v1')) LOOP
  EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC,anon,authenticated,service_role',item.identity);
 END LOOP;
END $disable$;
NOTIFY pgrst,'reload schema';
COMMIT;
