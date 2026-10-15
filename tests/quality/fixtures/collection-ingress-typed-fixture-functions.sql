SET check_function_bodies=false;
CREATE OR REPLACE FUNCTION private.assert_sector_global_read()
 RETURNS void
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
BEGIN IF private.ws_requested_sector() IS NOT NULL THEN RETURN; END IF; IF NOT private.sector_access_is_enforced() OR auth.role()='service_role' OR private.sector_is_admin() THEN RETURN; END IF; RAISE EXCEPTION 'SECTOR_GLOBAL_AGGREGATE_FORBIDDEN' USING errcode='42501'; END; $function$;
CREATE OR REPLACE FUNCTION private.collection_attempts_are_append_only_v3()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
BEGIN
  IF OLD.processing_finished_at IS NOT NULL THEN
    RAISE EXCEPTION 'COLLECTION_ATTEMPT_IS_IMMUTABLE'
      USING ERRCODE = '55000';
  END IF;

  IF NEW.client_event_id IS DISTINCT FROM OLD.client_event_id
     OR NEW.attempt_number IS DISTINCT FROM OLD.attempt_number
     OR NEW.worker_id IS DISTINCT FROM OLD.worker_id
     OR NEW.queue_name IS DISTINCT FROM OLD.queue_name
     OR NEW.claimed_at IS DISTINCT FROM OLD.claimed_at
     OR (
       OLD.processing_started_at IS NOT NULL
       AND NEW.processing_started_at IS DISTINCT FROM OLD.processing_started_at
     )
     OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'COLLECTION_ATTEMPT_IDENTITY_IS_IMMUTABLE'
      USING ERRCODE = '55000';
  END IF;

  RETURN NEW;
END;
$function$;
CREATE OR REPLACE FUNCTION private.collection_immediate_context_active_v3()
 RETURNS boolean
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'private', 'pg_temp'
AS $function$
 SELECT auth.uid() IS NOT NULL AND EXISTS(
  SELECT 1 FROM private.collection_immediate_context_v3 c
  WHERE c.backend_pid=pg_backend_pid() AND c.transaction_id=pg_current_xact_id()
   AND c.auth_user_id=auth.uid()
 );
$function$;
CREATE OR REPLACE FUNCTION private.collection_v3_backoff_ms(p_client_event_id text, p_attempt integer)
 RETURNS integer
 LANGUAGE sql
 IMMUTABLE PARALLEL SAFE
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
  SELECT least(
    60000,
    (power(2::numeric, greatest(coalesce(p_attempt, 1) - 1, 0)) * 1000)::integer
      + abs(hashtextextended(coalesce(p_client_event_id, ''), 0) % 1000)::integer
  );
$function$;
CREATE OR REPLACE FUNCTION private.collection_v3_is_retryable_sqlstate(p_sqlstate text)
 RETURNS boolean
 LANGUAGE sql
 IMMUTABLE PARALLEL SAFE
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
  SELECT left(coalesce(p_sqlstate, ''), 2) = '08'
      OR p_sqlstate IN ('40001', '40P01', '55P03', '57014', '57P01', '53300');
$function$;
CREATE OR REPLACE FUNCTION private.enqueue_collection_projection_correction_v3()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'private', 'pgmq', 'pg_temp'
AS $function$
DECLARE
  v_pending public.collection_projection_outbox%ROWTYPE;
  v_template public.collection_projection_outbox%ROWTYPE;
  v_previous_decision text;
  v_revision integer;
  v_outbox_id uuid;
  v_message_id bigint;
  v_now timestamptz := clock_timestamp();
  v_correction_payload jsonb;
BEGIN
  IF coalesce(NEW.pipeline_version, OLD.pipeline_version, 2) <> 3
     OR NEW.status IS NOT DISTINCT FROM OLD.status
     OR NEW.status IS NULL
     OR NEW.status NOT IN (
       'approved', 'rejected', 'blocked', 'duplicated', 'pending_review'
     ) THEN
    RETURN NEW;
  END IF;

  IF NEW.status = 'approved' AND OLD.status <> 'approved' THEN
    RAISE EXCEPTION 'COLLECTION_V3_REAPPROVAL_REQUIRES_NEW_READING'
      USING ERRCODE = '55000';
  END IF;

  SELECT outbox.*
  INTO v_template
  FROM public.collection_projection_outbox outbox
  WHERE outbox.reading_id = NEW.id
  ORDER BY outbox.projection_revision DESC
  LIMIT 1
  FOR UPDATE;

  IF v_template.id IS NULL THEN
    RAISE EXCEPTION 'COLLECTION_V3_CORRECTION_OUTBOX_NOT_FOUND'
      USING ERRCODE = 'P0002';
  END IF;

  v_correction_payload := jsonb_strip_nulls(
    coalesce(v_template.payload, '{}'::jsonb)
    || jsonb_build_object(
      'projection_kind', 'correction',
      'previous_decision', OLD.status,
      'decision', NEW.status,
      'corrected_at', v_now,
      'reason_code', coalesce(nullif(NEW.rework_reason, ''), 'STATUS_CORRECTED')
    )
  );

  SELECT outbox.*
  INTO v_pending
  FROM public.collection_projection_outbox outbox
  WHERE outbox.reading_id = NEW.id
    AND outbox.projected_at IS NULL
    AND outbox.dead_lettered_at IS NULL
  ORDER BY outbox.projection_revision DESC
  LIMIT 1
  FOR UPDATE;

  IF v_pending.id IS NOT NULL THEN
    -- Se nenhuma projeção foi aplicada para esta revisão, colapsar mudanças
    -- sucessivas preserva como base a última decisão efetivamente projetada.
    UPDATE public.collection_projection_outbox
    SET decision = NEW.status,
        projection_kind = 'correction',
        payload = v_correction_payload,
        available_at = least(available_at, v_now),
        last_error_code = NULL
    WHERE id = v_pending.id;
    v_outbox_id := v_pending.id;
  ELSE
    SELECT outbox.decision
    INTO v_previous_decision
    FROM public.collection_projection_outbox outbox
    WHERE outbox.reading_id = NEW.id
      AND outbox.projected_at IS NOT NULL
    ORDER BY outbox.projection_revision DESC
    LIMIT 1;

    SELECT coalesce(max(outbox.projection_revision), -1) + 1
    INTO v_revision
    FROM public.collection_projection_outbox outbox
    WHERE outbox.client_event_id = v_template.client_event_id;

    INSERT INTO public.collection_projection_outbox (
      client_event_id, projection_revision, projection_kind, previous_decision,
      reading_id, piece_id, lot_id, cell_id, machine_id, operator_id,
      shift_id, shift_snapshot, step_code, decision, quantity, payload,
      created_at, available_at
    ) VALUES (
      v_template.client_event_id, v_revision, 'correction', v_previous_decision,
      v_template.reading_id, v_template.piece_id, v_template.lot_id,
      v_template.cell_id, v_template.machine_id, v_template.operator_id,
      v_template.shift_id, v_template.shift_snapshot, v_template.step_code,
      NEW.status, greatest(coalesce(NEW.quantity, v_template.quantity, 1), 1),
      v_correction_payload, v_now, v_now
    )
    RETURNING id INTO v_outbox_id;

    SELECT pgmq.send(
      'collection_projection_v3',
      jsonb_build_object(
        'outbox_id', v_outbox_id,
        'client_event_id', v_template.client_event_id,
        'projection_revision', v_revision,
        'pipeline_version', 3
      )
    ) INTO v_message_id;

    UPDATE public.collection_projection_outbox
    SET queue_message_id = v_message_id
    WHERE id = v_outbox_id;
  END IF;

  UPDATE public.production_collection_events
  SET status = CASE WHEN NEW.status = 'approved' THEN 'synced' ELSE 'ignored' END,
      result_status = NEW.status,
      final_reason_code = coalesce(nullif(NEW.rework_reason, ''), 'STATUS_CORRECTED'),
      result_payload = coalesce(result_payload, '{}'::jsonb) || jsonb_build_object(
        'success', NEW.status = 'approved',
        'status', NEW.status,
        'decision', NEW.status,
        'collection_state', upper(NEW.status),
        'reason_code', coalesce(nullif(NEW.rework_reason, ''), 'STATUS_CORRECTED'),
        'corrected_at', v_now
      ),
      updated_at = v_now
  WHERE client_event_id = v_template.client_event_id
    AND pipeline_version = 3;

  UPDATE public.coletas_producao
  SET resultado = coalesce(resultado, '{}'::jsonb) || jsonb_build_object(
        'success', NEW.status = 'approved',
        'status', NEW.status,
        'decision', NEW.status,
        'collection_state', upper(NEW.status),
        'reason_code', coalesce(nullif(NEW.rework_reason, ''), 'STATUS_CORRECTED'),
        'corrected_at', v_now
      ),
      final_reason_code = coalesce(nullif(NEW.rework_reason, ''), 'STATUS_CORRECTED'),
      projected_at = NULL,
      updated_at = v_now
  WHERE client_event_id = v_template.client_event_id
    AND pipeline_version = 3;

  RETURN NEW;
END;
$function$;
CREATE OR REPLACE FUNCTION private.enqueue_collection_projection_v3(p_client_event_id text, p_reading_id uuid, p_piece_id uuid, p_lot_id uuid, p_cell_id uuid, p_machine_id uuid, p_operator_id uuid, p_shift_snapshot text, p_step_code text, p_decision text, p_quantity integer, p_payload jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pgmq', 'pg_temp'
AS $function$
DECLARE
  v_outbox_id uuid;
  v_message_id bigint;
  v_existing_message_id bigint;
BEGIN
  INSERT INTO public.collection_projection_outbox (
    client_event_id, projection_revision, projection_kind, previous_decision,
    reading_id, piece_id, lot_id, cell_id, machine_id,
    operator_id, shift_snapshot, step_code, decision, quantity, payload
  ) VALUES (
    p_client_event_id, 0, 'decision', NULL,
    p_reading_id, p_piece_id, p_lot_id, p_cell_id, p_machine_id,
    p_operator_id, p_shift_snapshot, p_step_code, p_decision,
    greatest(coalesce(p_quantity, 1), 1), coalesce(p_payload, '{}'::jsonb)
  )
  ON CONFLICT (client_event_id, projection_revision) DO UPDATE
  SET client_event_id = excluded.client_event_id
  RETURNING id, queue_message_id
  INTO v_outbox_id, v_existing_message_id;

  IF v_existing_message_id IS NOT NULL THEN
    RETURN v_outbox_id;
  END IF;

  SELECT pgmq.send(
    'collection_projection_v3',
    jsonb_build_object(
      'outbox_id', v_outbox_id,
      'client_event_id', p_client_event_id,
      'pipeline_version', 3
    )
  ) INTO v_message_id;

  UPDATE public.collection_projection_outbox
  SET queue_message_id = coalesce(queue_message_id, v_message_id)
  WHERE id = v_outbox_id;

  RETURN v_outbox_id;
END;
$function$;
CREATE OR REPLACE FUNCTION private.enqueue_production_refresh_v1()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE row_data jsonb;assigned uuid;active boolean;
BEGIN
 IF current_setting('acprod.collection_v3_decision',true)='on'
  OR current_setting('acprod.collection_v3_projection_cache',true)='on'
  OR to_regclass('pg_temp.collection_v3_projection_input') IS NOT NULL THEN RETURN NULL; END IF;
 SELECT enabled INTO active FROM private.production_refresh_config_v1 WHERE id;
 IF active IS DISTINCT FROM true THEN RETURN NULL; END IF;
 row_data:=CASE WHEN TG_OP='DELETE' THEN to_jsonb(OLD) ELSE to_jsonb(NEW) END;
 SELECT sector_id INTO assigned FROM private.ws_ownership WHERE relation_name=TG_TABLE_NAME::text AND resource_id=row_data->>'id';
 assigned:=coalesce(assigned,private.ws_infer_sector(TG_TABLE_NAME,row_data));
 INSERT INTO private.production_refresh_dirty_v1(sector_id,relation_name) VALUES(assigned,TG_TABLE_NAME);
 RETURN NULL;
END; $function$;
CREATE OR REPLACE FUNCTION private.get_lot_route_stage_progress_cached_capacity(p_batch_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'private', 'pg_temp'
AS $function$
DECLARE v_result jsonb;
BEGIN
  IF coalesce(auth.role(), '') <> 'service_role'
     OR coalesce(current_setting('acprod.collection_v3_projection_cache', true), '') <> 'on' THEN
    RAISE EXCEPTION 'COLLECTION_V3_PROJECTION_CACHE_CONTEXT_REQUIRED' USING ERRCODE = '42501';
  END IF;
  IF p_batch_id IS NULL THEN
    RETURN private.get_lot_route_stage_progress_uncached_capacity(p_batch_id);
  END IF;
  IF coalesce(current_setting('acprod.collection_route_precedence_v1',true),'') <> 'on' THEN
    DELETE FROM pg_temp.collection_v3_route_progress_cache WHERE batch_id IS NOT NULL;
    PERFORM set_config('acprod.collection_route_precedence_v1','on',true);
  END IF;
  SELECT progress INTO v_result FROM pg_temp.collection_v3_route_progress_cache
  WHERE batch_id = p_batch_id;
  IF FOUND THEN RETURN v_result; END IF;
  v_result := private.get_lot_route_stage_progress_uncached_capacity(p_batch_id);
  INSERT INTO pg_temp.collection_v3_route_progress_cache(batch_id, progress)
    VALUES(p_batch_id, v_result);
  RETURN v_result;
END;
$function$;
CREATE OR REPLACE FUNCTION private.get_lot_route_stage_progress_uncached_capacity(p_batch_id uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
with
stage_catalog(stage_code, stage_label, stage_order) as (
  values
    ('cut'::text, 'Corte'::text, 1),
    ('edge'::text, 'Borda'::text, 2),
    ('drill'::text, 'Furação'::text, 3),
    ('cnc'::text, 'Usinagem CNC'::text, 4),
    ('joinery'::text, 'Marcenaria'::text, 5),
    ('separation'::text, 'Separação'::text, 6),
    ('packaging'::text, 'Embalagem'::text, 7)
),
pieces as materialized (
  select
    root.id,
    root.lot_id,
    root.pcp_import_batch_id,
    root.requires_cut,
    root.requires_edge,
    root.requires_cnc,
    root.requires_joinery,
    root.requires_separation,
    root.requires_packaging,
    root.manual_joinery,
    cardinality(coalesce(root.route_steps, '{}'::text[])) > 0 as has_explicit_route,
    accounting.replacement_pending,
    public.canonicalize_production_route(root.route_steps) as canonical_route_steps,
    case
      when accounting.replacement_pending then '{}'::text[]
      else public.canonicalize_production_route(effective.completed_steps)
    end as canonical_completed_steps
  from public.production_piece_accounting accounting
  join public.production_pieces root
    on root.id = accounting.root_piece_id
  left join public.production_pieces effective
    on effective.id = accounting.effective_piece_id
  where root.pcp_import_batch_id = p_batch_id
    and coalesce(root.is_active, true) is true
    and lower(coalesce(root.status, '')) not in ('cancelled', 'canceled')
),
piece_stage as (
  select
    piece.lot_id,
    piece.id as piece_id,
    stage.stage_code,
    stage.stage_label,
    stage.stage_order,
    -- collection_route_precedence_v1: explicit routes beat stale requires flags.
    case when piece.has_explicit_route then
      stage.stage_code = any(piece.canonical_route_steps)
    else public.piece_requires_routing_step(
      stage.stage_code, NULL::text[], piece.requires_cut, piece.requires_edge,
      piece.requires_cnc,
      coalesce(piece.requires_joinery,false) or coalesce(piece.manual_joinery,false),
      piece.requires_separation, piece.requires_packaging
    ) end as is_required,
    not piece.replacement_pending
      and stage.stage_code = any(piece.canonical_completed_steps) as is_completed,
    piece.replacement_pending
  from pieces piece
  cross join stage_catalog stage
),
lot_stage as (
  select
    progress.lot_id,
    progress.stage_code,
    progress.stage_label,
    progress.stage_order,
    count(*) filter (where progress.is_required)::integer as required_pieces,
    count(*) filter (
      where progress.is_required and progress.is_completed
    )::integer as traceable_completed_pieces,
    count(*) filter (
      where progress.is_required and progress.replacement_pending
    )::integer as replacement_pending_pieces
  from piece_stage progress
  group by progress.lot_id, progress.stage_code, progress.stage_label, progress.stage_order
),
batch_stage as (
  select
    progress.stage_code,
    progress.stage_label,
    progress.stage_order,
    count(*) filter (where progress.is_required)::integer as required_pieces,
    count(*) filter (
      where progress.is_required and progress.is_completed
    )::integer as traceable_completed_pieces,
    count(*) filter (
      where progress.is_required and progress.replacement_pending
    )::integer as replacement_pending_pieces
  from piece_stage progress
  group by progress.stage_code, progress.stage_label, progress.stage_order
),
manual_stage as (
  select
    record.stage_code,
    coalesce(sum(record.quantity), 0)::integer as recorded_manual_quantity,
    count(*)::integer as manual_entry_count
  from public.manual_production_records record
  where record.pcp_import_batch_id = p_batch_id
    and record.traceability_type = 'aggregate_untraceable'
    and coalesce(record.status, 'approved') = 'approved'
  group by record.stage_code
),
lot_remaining as (
  select
    stage.*,
    lot.created_at as lot_created_at,
    greatest(
      stage.required_pieces
        - stage.replacement_pending_pieces
        - stage.traceable_completed_pieces,
      0
    )::integer as traceable_remaining,
    coalesce(manual.recorded_manual_quantity, 0)::integer as batch_manual_quantity
  from lot_stage stage
  left join public.production_lots lot on lot.id = stage.lot_id
  left join manual_stage manual on manual.stage_code = stage.stage_code
),
lot_allocated as (
  select
    remaining.*,
    greatest(
      least(
        remaining.traceable_remaining,
        remaining.batch_manual_quantity - coalesce(
          sum(remaining.traceable_remaining) over (
            partition by remaining.stage_code
            order by remaining.lot_created_at nulls last, remaining.lot_id
            rows between unbounded preceding and 1 preceding
          ),
          0
        )
      ),
      0
    )::integer as manual_quantity
  from lot_remaining remaining
),
lot_effective as (
  select
    allocated.*,
    least(
      greatest(allocated.required_pieces - allocated.replacement_pending_pieces, 0),
      allocated.traceable_completed_pieces + allocated.manual_quantity
    )::integer as effective_completed_pieces
  from lot_allocated allocated
),
batch_effective as (
  select
    batch.*,
    coalesce(manual.recorded_manual_quantity, 0)::integer as recorded_manual_quantity,
    least(
      greatest(
        batch.required_pieces
          - batch.replacement_pending_pieces
          - batch.traceable_completed_pieces,
        0
      ),
      coalesce(manual.recorded_manual_quantity, 0)
    )::integer as manual_quantity,
    coalesce(manual.manual_entry_count, 0)::integer as manual_entry_count
  from batch_stage batch
  left join manual_stage manual on manual.stage_code = batch.stage_code
)
select jsonb_build_object(
  'batch_id', p_batch_id,
  'batch_completed', not exists (
    select 1
    from batch_effective stage
    where stage.required_pieces > 0
      and least(
        greatest(stage.required_pieces - stage.replacement_pending_pieces, 0),
        stage.traceable_completed_pieces + stage.manual_quantity
      ) < stage.required_pieces
  ),
  'batch_stages', coalesce((
    select jsonb_agg(
      jsonb_build_object(
        'stage_code', batch.stage_code,
        'stage_label', batch.stage_label,
        'stage_order', batch.stage_order,
        'required_pieces', batch.required_pieces,
        'traceable_completed_pieces', batch.traceable_completed_pieces,
        'replacement_pending_pieces', batch.replacement_pending_pieces,
        'manual_quantity', batch.manual_quantity,
        'recorded_manual_quantity', batch.recorded_manual_quantity,
        'completed_pieces', least(
          greatest(batch.required_pieces - batch.replacement_pending_pieces, 0),
          batch.traceable_completed_pieces + batch.manual_quantity
        ),
        'effective_completed_pieces', least(
          greatest(batch.required_pieces - batch.replacement_pending_pieces, 0),
          batch.traceable_completed_pieces + batch.manual_quantity
        ),
        'remaining_pieces', greatest(
          batch.required_pieces
            - batch.traceable_completed_pieces
            - batch.manual_quantity,
          batch.replacement_pending_pieces
        ),
        'progress_percent', case when batch.required_pieces > 0
          then round((
            100.0 * least(
              greatest(batch.required_pieces - batch.replacement_pending_pieces, 0),
              batch.traceable_completed_pieces + batch.manual_quantity
            ) / batch.required_pieces
          )::numeric, 2)
          else 100.0::numeric
        end,
        'traceable_collection_required', coalesce(policy.traceable_collection_required, true),
        'manual_quantity_allowed', coalesce(policy.manual_quantity_allowed, false),
        'manual_entry_count', batch.manual_entry_count
      )
      order by batch.stage_order
    )
    from batch_effective batch
    left join public.production_stage_policies policy
      on policy.stage_code = batch.stage_code
  ), '[]'::jsonb),
  'lot_stages', coalesce((
    select jsonb_object_agg(lot.lot_id::text, lot.stages)
    from (
      select
        stage.lot_id,
        jsonb_agg(
          jsonb_build_object(
            'stage_code', stage.stage_code,
            'stage_label', stage.stage_label,
            'stage_order', stage.stage_order,
            'required_pieces', stage.required_pieces,
            'traceable_completed_pieces', stage.traceable_completed_pieces,
            'replacement_pending_pieces', stage.replacement_pending_pieces,
            'manual_quantity', stage.manual_quantity,
            'completed_pieces', stage.effective_completed_pieces,
            'effective_completed_pieces', stage.effective_completed_pieces,
            'remaining_pieces', greatest(
              stage.required_pieces - stage.effective_completed_pieces,
              stage.replacement_pending_pieces
            ),
            'progress_percent', case when stage.required_pieces > 0
              then round((100.0 * stage.effective_completed_pieces / stage.required_pieces)::numeric, 2)
              else 100.0::numeric
            end,
            'traceable_collection_required', coalesce(policy.traceable_collection_required, true),
            'manual_quantity_allowed', coalesce(policy.manual_quantity_allowed, false)
          )
          order by stage.stage_order
        ) as stages
      from lot_effective stage
      left join public.production_stage_policies policy
        on policy.stage_code = stage.stage_code
      group by stage.lot_id
    ) lot
  ), '{}'::jsonb)
);
$function$;
CREATE OR REPLACE FUNCTION private.notify_collection_inbox_worker()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'private', 'pg_temp'
AS $function$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM new_collection_rows row
    WHERE row.status_sincronizacao = 'recebida'
      AND coalesce(row.pipeline_version,2)=2
  ) THEN
    PERFORM private.wake_collection_inbox_worker('insert-trigger', 60);
  END IF;
  RETURN NULL;
END;
$function$;
CREATE OR REPLACE FUNCTION private.notify_collection_v3_decision_worker()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'private', 'pg_temp'
AS $function$
BEGIN
  IF NEW.pipeline_version = 3
     AND NEW.status_sincronizacao = 'recebida'
     AND NEW.queue_message_id IS NOT NULL THEN
    PERFORM private.wake_collection_v3_worker('decision', 'ingress-trigger', 25);
  END IF;
  RETURN NEW;
END;
$function$;
CREATE OR REPLACE FUNCTION private.notify_collection_v3_projection_worker()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'private', 'pg_temp'
AS $function$
BEGIN
  PERFORM private.wake_collection_v3_worker('projection', 'outbox-trigger', 25);
  RETURN NULL;
END;
$function$;
CREATE OR REPLACE FUNCTION private.process_collection_batch_v3(p_worker_id text, p_items jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'private', 'extensions', 'pgmq', 'realtime', 'pg_temp'
 SET "TimeZone" TO 'America/Sao_Paulo'
AS $function$
DECLARE
  v_worker_id text := left(coalesce(nullif(btrim(p_worker_id), ''), ''), 160);
  v_item record;
  v_piece public.production_pieces%ROWTYPE;
  v_lot public.production_lots%ROWTYPE;
  v_order public.production_orders%ROWTYPE;
  v_existing_event public.production_collection_events%ROWTYPE;
  v_existing_reading public.production_stage_readings%ROWTYPE;
  v_validation jsonb;
  v_result jsonb;
  v_results jsonb := '[]'::jsonb;
  v_decision text;
  v_reason_code text;
  v_message text;
  v_step_code text;
  v_reading_id uuid;
  v_outbox_id uuid;
  v_finished_at timestamptz;
  v_started_at timestamptz;
  v_next_step text;
  v_completed_steps text[];
  v_found_current boolean;
  v_broadcast_enabled boolean := false;
  v_defer_final_broadcast boolean := false;
  v_retryable boolean;
  v_backoff_ms integer;
  v_sqlstate text;
  v_error_message text;
  v_error_context text;
  v_dead_letter_message_id bigint;
  v_finalized_count integer := 0;
  v_input_count integer;
  v_lock_timeout_ms integer := 500;
  v_statement_timeout_ms integer := 5000;
  v_lock_started_at timestamptz;
  v_lock_wait_ms numeric(14,3) := 0;
  i integer;
BEGIN
  IF coalesce(auth.role(), '') <> 'service_role' THEN
    IF NOT private.collection_immediate_context_active_v3() THEN
      RAISE EXCEPTION 'SERVICE_ROLE_REQUIRED' USING ERRCODE='42501';
    END IF;
    IF jsonb_typeof(p_items) IS DISTINCT FROM 'array' THEN
      RAISE EXCEPTION 'COLLECTION_IMMEDIATE_ITEMS_INVALID' USING ERRCODE='22023';
    END IF;
    IF jsonb_array_length(p_items)<1 OR jsonb_array_length(p_items)>5
       OR EXISTS(SELECT 1 FROM jsonb_array_elements(p_items) input(value)
         WHERE NOT EXISTS(SELECT 1 FROM private.collection_immediate_context_v3 c
           WHERE c.backend_pid=pg_backend_pid() AND c.transaction_id=pg_current_xact_id()
             AND c.auth_user_id=auth.uid()
             AND c.receipt_id=private.try_collection_uuid_v3(input.value->'message'->>'receipt_id'))) THEN
      RAISE EXCEPTION 'COLLECTION_IMMEDIATE_RECEIPT_SCOPE_INVALID' USING ERRCODE='42501';
    END IF;
  END IF;

  IF v_worker_id = '' THEN
    RAISE EXCEPTION 'COLLECTION_WORKER_ID_REQUIRED'
      USING ERRCODE = '22023';
  END IF;

  IF jsonb_typeof(p_items) <> 'array' THEN
    RAISE EXCEPTION 'COLLECTION_BATCH_ITEMS_INVALID'
      USING ERRCODE = '22023';
  END IF;

  v_input_count := jsonb_array_length(p_items);
  IF v_input_count < 1 OR v_input_count > 25 THEN
    RAISE EXCEPTION 'COLLECTION_PROCESSING_BATCH_SIZE_INVALID'
      USING ERRCODE = '22023';
  END IF;

  SELECT
    greatest(100, least(coalesce(
      private.try_collection_bigint_v3(flag.rollout_scope ->> 'lock_timeout_ms'), 500
    ), 2000))::integer,
    greatest(1000, least(coalesce(
      private.try_collection_bigint_v3(flag.rollout_scope ->> 'statement_timeout_ms'), 5000
    ), 15000))::integer
  INTO v_lock_timeout_ms, v_statement_timeout_ms
  FROM private.collection_pipeline_flags flag
  WHERE flag.flag_name = 'collection_pipeline_v3_worker'
    AND flag.enabled IS TRUE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'COLLECTION_PIPELINE_V3_WORKER_DISABLED'
      USING ERRCODE = '55000';
  END IF;

  PERFORM set_config('lock_timeout', v_lock_timeout_ms::text || 'ms', true);
  PERFORM set_config('statement_timeout', v_statement_timeout_ms::text || 'ms', true);

  SELECT coalesce(flag.enabled, false)
  INTO v_broadcast_enabled
  FROM private.collection_pipeline_flags flag
  WHERE flag.flag_name = 'collection_pipeline_v3_broadcast';

  -- Eligibility is captured with the canonical decision; it is not a grant.
  v_defer_final_broadcast := coalesce(v_broadcast_enabled, false)
    AND private.collection_immediate_context_active_v3()
    AND to_regprocedure('realtime.send(jsonb,text,text,boolean)') IS NOT NULL;

  -- Toda resolução de recibo, peça, lote, pedido e etapa ocorre antes da
  -- primeira escrita do mini-lote. O lock posterior relê somente a peça.
  FOR v_item IN
    WITH decision_input AS MATERIALIZED (
  WITH messages AS MATERIALIZED (
    SELECT
      item.ordinality::integer AS ordinal,
      item.value ->> 'queue_name' AS queue_name,
      private.try_collection_bigint_v3(item.value ->> 'msg_id') AS msg_id,
      greatest(1, coalesce(private.try_collection_bigint_v3(item.value ->> 'read_ct'), 1))::integer AS read_ct,
      private.try_collection_timestamptz_v3(item.value ->> 'enqueued_at') AS queue_enqueued_at,
      private.try_collection_uuid_v3(item.value -> 'message' ->> 'receipt_id') AS receipt_id_from_message,
      item.value -> 'message' ->> 'client_event_id' AS client_event_id_from_message
    FROM jsonb_array_elements(p_items) WITH ORDINALITY item(value, ordinality)
  )
  SELECT
    messages.*,
    receipt.id AS receipt_id,
    receipt.client_event_id,
    receipt.tag_lida AS raw_value,
    receipt.reader_type,
    receipt.timestamp_leitura AS captured_at_client,
    receipt.received_at_db,
    receipt.device_id,
    receipt.operator_session_id,
    receipt.operator_id,
    receipt.cell_id,
    cell.name AS cell_name,
    receipt.machine_id,
    machine.name AS machine_name,
    session.shift_snapshot,
    receipt.source_mode,
    greatest(1, least(coalesce(
      private.try_collection_bigint_v3(receipt.payload ->> 'quantity'), 1
    ), 100))::integer AS quantity,
    resolution.match_count,
    resolution.piece_id,
    piece.lot_id,
    coalesce(piece.production_order_id, lot.production_order_id, lot.order_id) AS production_order_id,
    public.resolve_production_stage_for_cell(receipt.cell_id, cell.name) AS step_code,
    operator_row.name AS operator_name,
    piece.pcp_import_batch_id,
    piece.current_stage AS prelock_current_stage,
    piece.route_steps AS prelock_route_steps,
    piece.completed_steps AS prelock_completed_steps,
    lot.lot_code,
    coalesce(production_order.order_number, production_order.order_code) AS order_number,
    production_order.load_number,
    production_order.customer_name
  FROM messages
  LEFT JOIN LATERAL (SELECT scoped.* FROM sector_workspace.coletas_producao scoped WHERE scoped.id = messages.receipt_id_from_message AND scoped.client_event_id = messages.client_event_id_from_message AND scoped.pipeline_version = 3 OFFSET 0) receipt ON true
  LEFT JOIN LATERAL (SELECT scoped.* FROM sector_workspace.cells scoped WHERE scoped.id = receipt.cell_id OFFSET 0) cell ON true
  LEFT JOIN LATERAL (SELECT scoped.* FROM sector_workspace.production_machines scoped WHERE scoped.id = receipt.machine_id OFFSET 0) machine ON true
  LEFT JOIN LATERAL (SELECT scoped.* FROM sector_workspace.operator_sessions scoped WHERE scoped.id = receipt.operator_session_id OFFSET 0) session ON true
  LEFT JOIN LATERAL (SELECT scoped.* FROM sector_workspace.operators scoped WHERE scoped.id = receipt.operator_id OFFSET 0) operator_row ON true
  LEFT JOIN LATERAL (
    SELECT
      count(*)::integer AS match_count,
      (array_agg(candidate.id ORDER BY candidate.id))[1] AS piece_id
    FROM (
      SELECT direct_piece.id
      FROM public.production_pieces direct_piece
      WHERE (upper(direct_piece.piece_uid) = upper(receipt.tag_lida)
         OR upper(direct_piece.traceability_code) = upper(receipt.tag_lida))
        AND private.ws_matches('production_pieces', to_jsonb(direct_piece))
      UNION
      SELECT tag.piece_id
      FROM (SELECT private.ws_requested_sector() AS selected_sector OFFSET 0) request_scope
      CROSS JOIN LATERAL (
        SELECT scoped_tag.piece_id FROM public.production_tags scoped_tag
        WHERE scoped_tag.active IS TRUE AND scoped_tag.piece_id IS NOT NULL
          AND upper(scoped_tag.tag_value) = upper(receipt.tag_lida)
          AND private.ws_matches_in_sector(request_scope.selected_sector, 'production_tags', to_jsonb(scoped_tag))
        OFFSET 0
      ) tag
    ) candidate
  ) resolution ON true
  -- Keep the scoped view and force a lookup only for this resolved candidate.
  -- OFFSET 0 preserves the correlated access path for one-to-five-event batches.
  LEFT JOIN LATERAL (
    SELECT scoped_piece.* FROM sector_workspace.production_pieces scoped_piece
    WHERE scoped_piece.id = resolution.piece_id OFFSET 0
  ) piece ON true
  LEFT JOIN LATERAL (SELECT scoped.* FROM sector_workspace.production_lots scoped WHERE scoped.id = piece.lot_id OFFSET 0) lot ON true
  LEFT JOIN LATERAL (SELECT coalesce(piece.production_order_id, lot.production_order_id, lot.order_id) AS id OFFSET 0) order_key ON true
  LEFT JOIN LATERAL (SELECT scoped.* FROM sector_workspace.production_orders scoped WHERE scoped.id = order_key.id OFFSET 0) production_order ON true
    )
    SELECT *
    FROM decision_input
    ORDER BY piece_id NULLS LAST,
       CASE WHEN private.collection_immediate_context_active_v3() THEN ordinal END,
       client_event_id NULLS LAST, ordinal
  LOOP
    v_started_at := clock_timestamp();
    v_sqlstate := NULL;
    v_error_message := NULL;
    v_error_context := NULL;
    v_reading_id := NULL;
    v_outbox_id := NULL;
    v_decision := NULL;
    v_reason_code := NULL;
    v_message := NULL;
    v_step_code := NULL;
    v_validation := NULL;
    v_lock_started_at := NULL;
    v_lock_wait_ms := 0;
    v_existing_event := NULL;
    v_existing_reading := NULL;
    v_piece := NULL;
    v_lot := NULL;
    v_order := NULL;

    UPDATE public.collection_processing_attempts
    SET processing_started_at = v_started_at
    WHERE client_event_id = v_item.client_event_id
      AND attempt_number = v_item.read_ct
      AND processing_started_at IS NULL
      AND processing_finished_at IS NULL;

    BEGIN
      IF v_item.queue_name NOT IN ('collection_live_v3', 'collection_replay_v3')
         OR v_item.msg_id IS NULL THEN
        RAISE EXCEPTION 'COLLECTION_QUEUE_MESSAGE_INVALID'
          USING ERRCODE = '22023';
      END IF;

      IF v_item.receipt_id IS NULL THEN
        RAISE EXCEPTION 'COLLECTION_RECEIPT_NOT_FOUND'
          USING ERRCODE = 'P0002';
      END IF;

      IF v_item.client_event_id IS DISTINCT FROM v_item.client_event_id_from_message THEN
        RAISE EXCEPTION 'COLLECTION_QUEUE_RECEIPT_MISMATCH'
          USING ERRCODE = '22023';
      END IF;

      IF NOT EXISTS (
        SELECT 1
        FROM sector_workspace.coletas_producao receipt
        WHERE receipt.id = v_item.receipt_id
          AND receipt.worker_id = v_worker_id
          AND receipt.status_sincronizacao = 'processando'
      ) THEN
        RAISE EXCEPTION 'COLLECTION_RECEIPT_LEASE_MISMATCH'
          USING ERRCODE = '55P03';
      END IF;

      UPDATE public.coletas_producao
      SET processing_started_at = v_started_at,
          updated_at = v_started_at
      WHERE id = v_item.receipt_id;

      SELECT event.*
      INTO v_existing_event
      FROM sector_workspace.production_collection_events event
      WHERE event.client_event_id = v_item.client_event_id
        AND event.pipeline_version = 3;

      IF v_existing_event.id IS NOT NULL
         AND v_existing_event.result_status IN (
           'approved', 'rejected', 'blocked', 'duplicated', 'pending_review'
         ) THEN
        v_finished_at := clock_timestamp();
        v_result := coalesce(v_existing_event.result_payload, '{}'::jsonb)
          || jsonb_build_object(
            'client_event_id', v_item.client_event_id,
            'decision', v_existing_event.result_status,
            'reason_code', coalesce(v_existing_event.final_reason_code, 'IDEMPOTENT_REPLAY'),
            'reading_id', v_existing_event.reading_id,
            'piece_id', v_existing_event.piece_id,
            'lot_id', v_existing_event.lot_id,
            'step_code', v_existing_event.operation_name,
            'committed_at', v_existing_event.decision_committed_at,
            'idempotent_replay', true
          );

        UPDATE public.coletas_producao
        SET status_sincronizacao = 'sincronizada',
            resultado = v_result,
            erro = NULL,
            retryable = false,
            processado_em = coalesce(v_existing_event.decision_committed_at, v_finished_at),
            decision_committed_at = coalesce(v_existing_event.decision_committed_at, v_finished_at),
            processing_duration_ms = extract(epoch FROM (v_finished_at - v_started_at)) * 1000,
            lease_expires_at = NULL,
            worker_id = NULL,
            updated_at = v_finished_at
        WHERE id = v_item.receipt_id;

        PERFORM pgmq.archive(v_item.queue_name, v_item.msg_id);

        UPDATE public.collection_processing_attempts
        SET processing_finished_at = v_finished_at,
            processing_duration_ms = extract(epoch FROM (v_finished_at - v_started_at)) * 1000,
            reason_code = 'IDEMPOTENT_REPLAY',
            retryable = false,
            lock_wait_ms = v_lock_wait_ms
        WHERE client_event_id = v_item.client_event_id
          AND attempt_number = v_item.read_ct
          AND processing_finished_at IS NULL;

        v_results := v_results || jsonb_build_array(v_result);
        v_finalized_count := v_finalized_count + 1;
        CONTINUE;
      END IF;

      IF coalesce(v_item.match_count, 0) = 0 THEN
        v_decision := 'rejected';
        v_reason_code := 'PIECE_NOT_FOUND';
        v_message := 'Peça não localizada para o código informado.';
        v_step_code := v_item.step_code;
      ELSIF v_item.match_count > 1 THEN
        v_decision := 'pending_review';
        v_reason_code := 'PIECE_IDENTIFIER_AMBIGUOUS';
        v_message := 'O código corresponde a mais de uma peça e requer revisão.';
        v_step_code := v_item.step_code;
      ELSE
        -- Lock estritamente por peça e em ordem estável do mini-lote.
        v_lock_started_at := clock_timestamp();
        PERFORM pg_advisory_xact_lock(hashtextextended(v_item.piece_id::text, 0));
        v_lock_wait_ms := extract(
          epoch FROM (clock_timestamp() - v_lock_started_at)
        ) * 1000;

        SELECT piece.*
        INTO v_piece
        FROM sector_workspace.production_pieces piece
        WHERE piece.id = v_item.piece_id
        FOR NO KEY UPDATE;

        IF v_piece.id IS NULL THEN
          RAISE EXCEPTION 'COLLECTION_PIECE_DISAPPEARED'
            USING ERRCODE = 'P0002';
        END IF;

        -- Rechecagem após o lock fecha a corrida de duas entregas idênticas.
        SELECT event.*
        INTO v_existing_event
        FROM sector_workspace.production_collection_events event
        WHERE event.client_event_id = v_item.client_event_id
          AND event.pipeline_version = 3;

        IF v_existing_event.id IS NOT NULL THEN
          v_finished_at := clock_timestamp();
          v_result := coalesce(v_existing_event.result_payload, '{}'::jsonb)
            || jsonb_build_object('idempotent_replay', true);

          UPDATE public.coletas_producao
          SET status_sincronizacao = 'sincronizada',
              resultado = v_result,
              retryable = false,
              processado_em = coalesce(v_existing_event.decision_committed_at, v_finished_at),
              decision_committed_at = coalesce(v_existing_event.decision_committed_at, v_finished_at),
              lease_expires_at = NULL,
              worker_id = NULL,
              updated_at = v_finished_at
          WHERE id = v_item.receipt_id;

          PERFORM pgmq.archive(v_item.queue_name, v_item.msg_id);
          UPDATE public.collection_processing_attempts
          SET processing_finished_at = v_finished_at,
              processing_duration_ms = extract(epoch FROM (v_finished_at - v_started_at)) * 1000,
              reason_code = 'IDEMPOTENT_REPLAY',
              retryable = false,
              lock_wait_ms = v_lock_wait_ms
          WHERE client_event_id = v_item.client_event_id
            AND attempt_number = v_item.read_ct
            AND processing_finished_at IS NULL;
          v_results := v_results || jsonb_build_array(v_result);
          v_finalized_count := v_finalized_count + 1;
          CONTINUE;
        END IF;

        SELECT lot.* INTO v_lot
        FROM sector_workspace.production_lots lot
        WHERE lot.id = v_piece.lot_id;

        SELECT production_order.* INTO v_order
        FROM sector_workspace.production_orders production_order
        WHERE production_order.id = coalesce(
          v_piece.production_order_id,
          v_lot.production_order_id,
          v_lot.order_id
        );

        v_step_code := public.resolve_production_stage_for_cell(v_item.cell_id, v_item.cell_name);
        IF v_step_code IS NULL THEN
          v_decision := 'blocked';
          v_reason_code := 'TARGET_STEP_UNRESOLVED';
          v_message := 'A célula autenticada não possui etapa produtiva resolvida.';
        ELSE
          v_validation := public.validar_fluxo_da_peca(v_piece.id, v_step_code);

          IF coalesce((v_validation ->> 'success')::boolean, false)
             AND coalesce(v_validation ->> 'status', 'approved') <> 'duplicated' THEN
            SELECT reading.*
            INTO v_existing_reading
            FROM sector_workspace.production_stage_readings reading
            WHERE reading.piece_id = v_piece.id
              AND reading.step_name = v_step_code
              AND reading.production_cycle = 1
              AND reading.status = 'approved'
            ORDER BY reading.created_at, reading.id
            LIMIT 1;

            IF v_existing_reading.id IS NOT NULL THEN
              v_decision := 'duplicated';
              v_reason_code := 'PIECE_STAGE_ALREADY_APPROVED';
              v_message := 'Peça já aprovada nesta etapa; nenhum efeito produtivo foi duplicado.';
            ELSE
              v_decision := 'approved';
              v_reason_code := 'APPROVED';
              v_message := coalesce(v_validation ->> 'message', 'Peça aprovada para a etapa.');
            END IF;
          ELSIF v_validation ->> 'status' = 'duplicated' THEN
            v_decision := 'duplicated';
            v_reason_code := 'PIECE_STAGE_ALREADY_APPROVED';
            v_message := coalesce(v_validation ->> 'message', 'Peça já aprovada nesta etapa.');
          ELSE
            v_decision := 'blocked';
            v_reason_code := 'PRODUCTION_FLOW_BLOCKED';
            v_message := coalesce(v_validation ->> 'message', 'Fluxo produtivo bloqueado.');
          END IF;
        END IF;
      END IF;

      IF v_piece.id IS NOT NULL AND v_piece.lot_id IS NOT NULL THEN
        INSERT INTO public.production_stage_readings (
          client_event_id, tag_value, tag_type, reader_type, station_name, cell_name,
          operator, shift, date, hour, item_id, piece_id, lot_id, production_order_id,
          step_name, quantity, status, event_type, operator_id, machine_id, machine_name,
          lot_code, load_number, order_number, customer_name, environment_name,
          operation_name, piece_code, production_cycle, pipeline_version
        ) VALUES (
          v_item.client_event_id, v_piece.piece_uid,
          CASE WHEN v_item.reader_type = 'manual' THEN 'manual' ELSE 'barcode' END,
          v_item.reader_type, v_item.machine_name, v_item.cell_name,
          v_item.operator_name, v_item.shift_snapshot,
          v_item.captured_at_client::date,
          to_char(v_item.captured_at_client, 'HH24:MI'),
          v_piece.legacy_production_lot_item_id, v_piece.id, v_piece.lot_id,
          v_piece.production_order_id, v_step_code, v_item.quantity,
          v_decision,
          CASE v_decision
            WHEN 'approved' THEN 'approved_scan'
            WHEN 'duplicated' THEN 'duplicated_scan'
            ELSE 'wrong_step'
          END,
          v_item.operator_id, v_item.machine_id, v_item.machine_name,
          v_lot.lot_code, v_order.load_number,
          coalesce(v_order.order_number, v_order.order_code), v_order.customer_name,
          v_piece.environment, v_step_code, v_piece.traceability_code, 1, 3
        )
        RETURNING id INTO v_reading_id;
      END IF;

      IF v_decision = 'approved' THEN
        v_completed_steps := coalesce(v_piece.completed_steps, '{}'::text[]);
        IF NOT (v_step_code = ANY(v_completed_steps)) THEN
          v_completed_steps := array_append(v_completed_steps, v_step_code);
        END IF;

        v_next_step := NULL;
        v_found_current := false;
        IF array_length(v_piece.route_steps, 1) IS NOT NULL THEN
          FOR i IN 1..array_length(v_piece.route_steps, 1) LOOP
            IF v_found_current THEN
              v_next_step := v_piece.route_steps[i];
              EXIT;
            END IF;
            IF lower(v_piece.route_steps[i]) = lower(v_step_code) THEN
              v_found_current := true;
            END IF;
          END LOOP;
        END IF;

        UPDATE public.production_pieces
        SET completed_steps = v_completed_steps,
            current_stage = coalesce(v_next_step, 'Concluída'),
            status = CASE WHEN v_next_step IS NULL THEN 'completed' ELSE 'in_progress' END,
            updated_at = clock_timestamp()
        WHERE id = v_piece.id;
      END IF;

      v_finished_at := clock_timestamp();
      v_result := jsonb_strip_nulls(jsonb_build_object(
        'success', v_decision = 'approved',
        'client_event_id', v_item.client_event_id,
        'decision', v_decision,
        'status', v_decision,
        'reason_code', v_reason_code,
        'message', v_message,
        'reading_id', v_reading_id,
        'piece_id', v_piece.id,
        'lot_id', v_piece.lot_id,
        'step_code', v_step_code,
        'committed_at', v_finished_at
      ));

      INSERT INTO public.production_collection_events (
        client_event_id, raw_value, normalized_value, reader_type,
        operator_id, operator_name, cell_name, shift, date, hour,
        status, result_status, reading_id, lot_id, production_order_id,
        error_message, payload, created_at_client, processed_at,
        machine_id, machine_name, piece_id, device_id, pcp_import_batch_id,
        result_payload, attempt_count, last_attempt_at, operator_session_id,
        cell_id, shift_snapshot, server_received_at, pipeline_version,
        decision_committed_at, final_reason_code, operation_name
      ) VALUES (
        v_item.client_event_id, v_item.raw_value, v_item.raw_value, v_item.reader_type,
        v_item.operator_id, v_item.operator_name, v_item.cell_name, v_item.shift_snapshot,
        v_item.captured_at_client::date, to_char(v_item.captured_at_client, 'HH24:MI'),
        CASE WHEN v_decision = 'approved' THEN 'synced' ELSE 'ignored' END,
        v_decision, v_reading_id, v_piece.lot_id, v_piece.production_order_id,
        CASE WHEN v_decision = 'approved' THEN NULL ELSE v_message END,
        '{}'::jsonb, v_item.captured_at_client, v_finished_at,
        v_item.machine_id, v_item.machine_name, v_piece.id, v_item.device_id,
        v_piece.pcp_import_batch_id, v_result, v_item.read_ct, v_finished_at,
        v_item.operator_session_id, v_item.cell_id, v_item.shift_snapshot,
        v_item.received_at_db, 3, v_finished_at, v_reason_code, v_step_code
      )
      ON CONFLICT (client_event_id) DO NOTHING;

      v_outbox_id := private.enqueue_collection_projection_v3(
        v_item.client_event_id,
        v_reading_id,
        v_piece.id,
        v_piece.lot_id,
        v_item.cell_id,
        v_item.machine_id,
        v_item.operator_id,
        v_item.shift_snapshot,
        v_step_code,
        v_decision,
        v_item.quantity,
        jsonb_strip_nulls(jsonb_build_object(
          'device_id', v_item.device_id,
          'source_mode', v_item.source_mode,
          'reason_code', v_reason_code,
          'committed_at', v_finished_at
        )) || CASE WHEN v_defer_final_broadcast
          THEN jsonb_build_object('deferred_final_broadcast', true)
          ELSE '{}'::jsonb END
      );

      UPDATE public.coletas_producao
      SET status_sincronizacao = 'sincronizada',
          resultado = v_result,
          erro = NULL,
          retryable = false,
          final_reason_code = v_reason_code,
          processado_em = v_finished_at,
          decision_committed_at = v_finished_at,
          processing_duration_ms = extract(epoch FROM (v_finished_at - v_started_at)) * 1000,
          lease_expires_at = NULL,
          worker_id = NULL,
          last_error_code = NULL,
          last_error_at = NULL,
          updated_at = v_finished_at
      WHERE id = v_item.receipt_id;

      PERFORM pgmq.archive(v_item.queue_name, v_item.msg_id);

      UPDATE public.collection_processing_attempts
      SET processing_finished_at = v_finished_at,
          processing_duration_ms = extract(epoch FROM (v_finished_at - v_started_at)) * 1000,
          reason_code = v_reason_code,
          retryable = false,
          lock_wait_ms = v_lock_wait_ms
      WHERE client_event_id = v_item.client_event_id
        AND attempt_number = v_item.read_ct
        AND processing_finished_at IS NULL;

      IF v_broadcast_enabled
         AND NOT v_defer_final_broadcast
         AND to_regprocedure('realtime.send(jsonb,text,text,boolean)') IS NOT NULL THEN
        PERFORM realtime.send(
          jsonb_build_object(
            'client_event_id', v_item.client_event_id,
            'state', upper(v_decision),
            'decision', v_decision,
            'reason_code', v_reason_code,
            'reading_id', v_reading_id,
            'committed_at', v_finished_at
          ),
          'collection.finalized',
          'collection:device:' || v_item.device_id,
          true
        );

        PERFORM realtime.send(
          jsonb_build_object(
            'client_event_id', v_item.client_event_id,
            'state', upper(v_decision),
            'decision', v_decision,
            'reason_code', v_reason_code,
            'reading_id', v_reading_id,
            'committed_at', v_finished_at
          ),
          'collection.finalized',
          'collection:event:' || v_item.client_event_id,
          true
        );

        UPDATE public.coletas_producao
        SET broadcasted_at = v_finished_at,
            updated_at = v_finished_at
        WHERE id = v_item.receipt_id;
      END IF;

      v_results := v_results || jsonb_build_array(v_result);
      v_finalized_count := v_finalized_count + 1;

    EXCEPTION WHEN OTHERS THEN
      GET STACKED DIAGNOSTICS
        v_sqlstate = RETURNED_SQLSTATE,
        v_error_message = MESSAGE_TEXT,
        v_error_context = PG_EXCEPTION_CONTEXT;

      v_finished_at := clock_timestamp();
      IF v_lock_started_at IS NOT NULL AND v_lock_wait_ms = 0 THEN
        v_lock_wait_ms := extract(
          epoch FROM (v_finished_at - v_lock_started_at)
        ) * 1000;
      END IF;
      v_retryable := private.collection_v3_is_retryable_sqlstate(v_sqlstate);

      IF v_retryable AND coalesce(v_item.read_ct, 1) < 5 THEN
        v_backoff_ms := private.collection_v3_backoff_ms(
          coalesce(v_item.client_event_id, v_item.client_event_id_from_message),
          v_item.read_ct
        );

        PERFORM pgmq.set_vt(
          v_item.queue_name,
          v_item.msg_id,
          greatest(1, ceil(v_backoff_ms / 1000.0)::integer)
        );

        UPDATE public.coletas_producao
        SET status_sincronizacao = 'recebida',
            retryable = true,
            erro = left(v_error_message, 500),
            last_error_code = v_sqlstate,
            last_error_at = v_finished_at,
            next_attempt_at = v_finished_at + make_interval(secs => v_backoff_ms / 1000.0),
            lease_expires_at = NULL,
            worker_id = NULL,
            updated_at = v_finished_at
        WHERE id = v_item.receipt_id;

        UPDATE public.collection_processing_attempts
        SET processing_finished_at = v_finished_at,
            processing_duration_ms = extract(epoch FROM (v_finished_at - v_started_at)) * 1000,
            sqlstate = v_sqlstate,
            reason_code = 'RETRY_SCHEDULED',
            retryable = true,
            backoff_ms = v_backoff_ms,
            lock_wait_ms = v_lock_wait_ms,
            error_message = left(v_error_message, 500)
        WHERE client_event_id = v_item.client_event_id
          AND attempt_number = v_item.read_ct
          AND processing_finished_at IS NULL;

        v_result := jsonb_build_object(
          'client_event_id', coalesce(v_item.client_event_id, v_item.client_event_id_from_message),
          'decision', 'retrying',
          'reason_code', v_sqlstate,
          'message', 'Falha transitória; nova tentativa agendada.',
          'retry_in_ms', v_backoff_ms
        );
      ELSE
        SELECT pgmq.send(
          'collection_dead_letter_v3',
          jsonb_strip_nulls(jsonb_build_object(
            'kind', 'decision',
            'source_queue', v_item.queue_name,
            'source_message_id', v_item.msg_id,
            'receipt_id', v_item.receipt_id,
            'client_event_id', coalesce(v_item.client_event_id, v_item.client_event_id_from_message),
            'attempts', coalesce(v_item.read_ct, 1),
            'sqlstate', v_sqlstate,
            'reason_code', CASE WHEN v_retryable THEN 'RETRY_EXHAUSTED' ELSE 'PERMANENT_PROCESSING_ERROR' END,
            'failed_at', v_finished_at
          ))
        ) INTO v_dead_letter_message_id;

        PERFORM pgmq.archive(v_item.queue_name, v_item.msg_id);

        v_result := jsonb_build_object(
          'success', false,
          'client_event_id', coalesce(v_item.client_event_id, v_item.client_event_id_from_message),
          'decision', 'dead_lettered',
          'status', 'dead_lettered',
          'reason_code', CASE WHEN v_retryable THEN 'RETRY_EXHAUSTED' ELSE v_sqlstate END,
          'message', 'A leitura foi preservada para revisão operacional.',
          'committed_at', v_finished_at
        );

        UPDATE public.coletas_producao
        SET status_sincronizacao = 'erro',
            retryable = false,
            erro = left(v_error_message, 500),
            resultado = v_result,
            final_reason_code = CASE WHEN v_retryable THEN 'RETRY_EXHAUSTED' ELSE v_sqlstate END,
            last_error_code = v_sqlstate,
            last_error_at = v_finished_at,
            processado_em = v_finished_at,
            dead_lettered_at = v_finished_at,
            processing_duration_ms = extract(epoch FROM (v_finished_at - v_started_at)) * 1000,
            lease_expires_at = NULL,
            worker_id = NULL,
            updated_at = v_finished_at
        WHERE id = v_item.receipt_id;

        UPDATE public.collection_processing_attempts
        SET processing_finished_at = v_finished_at,
            processing_duration_ms = extract(epoch FROM (v_finished_at - v_started_at)) * 1000,
            sqlstate = v_sqlstate,
            reason_code = CASE WHEN v_retryable THEN 'RETRY_EXHAUSTED' ELSE 'PERMANENT_PROCESSING_ERROR' END,
            retryable = false,
            lock_wait_ms = v_lock_wait_ms,
            error_message = left(v_error_message, 500)
        WHERE client_event_id = v_item.client_event_id
          AND attempt_number = v_item.read_ct
          AND processing_finished_at IS NULL;

        IF v_broadcast_enabled
           AND v_item.device_id IS NOT NULL
           AND to_regprocedure('realtime.send(jsonb,text,text,boolean)') IS NOT NULL THEN
          PERFORM realtime.send(
            jsonb_build_object(
              'client_event_id', coalesce(v_item.client_event_id, v_item.client_event_id_from_message),
              'state', 'DEAD_LETTERED',
              'reason_code', CASE WHEN v_retryable THEN 'RETRY_EXHAUSTED' ELSE v_sqlstate END,
              'committed_at', v_finished_at
            ),
            'collection.dead_lettered',
            'collection:device:' || v_item.device_id,
            true
          );
        END IF;

        v_finalized_count := v_finalized_count + 1;
      END IF;

      v_results := v_results || jsonb_build_array(v_result);
    END;
  END LOOP;

  UPDATE private.collection_worker_heartbeats
  SET heartbeat_at = clock_timestamp(),
      finished_at = clock_timestamp(),
      finalized_count = v_finalized_count,
      last_error_code = NULL
  WHERE worker_id = v_worker_id;

  RETURN v_results;
END;
$function$;
CREATE OR REPLACE FUNCTION private.release_collection_worker_slot_v3(p_worker_kind text, p_lease_owner text)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'private', 'pg_temp'
AS $function$
DECLARE
  v_owner text := left(btrim(coalesce(p_lease_owner, '')), 160);
  v_slot smallint;
  v_rows integer;
BEGIN
  -- Same order as acquire: owner then slot. A duplicate/release request never
  -- waits on an in-flight worker; its lease will be released later or expire.
  IF NOT pg_try_advisory_xact_lock(hashtextextended(
    'acprod:v3:worker-owner:' || p_worker_kind || ':' || v_owner, 0
  )) THEN RETURN false; END IF;
  SELECT slot_number INTO v_slot FROM private.collection_worker_slots_v3
  WHERE worker_kind = p_worker_kind AND lease_owner = v_owner;
  IF NOT FOUND THEN RETURN false; END IF;
  IF NOT pg_try_advisory_xact_lock(hashtextextended(
    'acprod:v3:worker-slot:' || p_worker_kind || ':' || v_slot::text, 0
  )) THEN RETURN false; END IF;
  DELETE FROM private.collection_worker_slots_v3
  WHERE worker_kind = p_worker_kind AND slot_number = v_slot AND lease_owner = v_owner;
  GET DIAGNOSTICS v_rows = ROW_COUNT;
  RETURN v_rows = 1;
END;
$function$;
CREATE OR REPLACE FUNCTION private.sanitize_collection_event_payload()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public', 'private', 'pg_temp'
AS $function$
BEGIN
  NEW.payload := coalesce(NEW.payload, '{}'::jsonb)
    - 'operatorSessionToken'
    - 'operator_session_token'
    - 'session_token';
  NEW.result_payload := coalesce(NEW.result_payload, '{}'::jsonb)
    - 'operatorSessionToken'
    - 'operator_session_token'
    - 'session_token';
  RETURN NEW;
END;
$function$;
CREATE OR REPLACE FUNCTION private.sector_access_is_enforced()
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
 SELECT coalesce((SELECT enforced FROM private.sector_access_control WHERE singleton),false);
$function$;
CREATE OR REPLACE FUNCTION private.sector_can_read(p_sector_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
  WITH actor AS MATERIALIZED (
    SELECT p.id,p.active,p.role FROM public.profiles p
    WHERE p.id=(SELECT auth.uid())
  )
  SELECT coalesce((SELECT a.active IS TRUE AND a.role='admin' FROM actor a),false)
    OR EXISTS (
      SELECT 1 FROM public.sector_profiles grant_row
      JOIN public.sectors s ON s.id=grant_row.sector_id AND s.active
      JOIN actor a ON a.id=grant_row.profile_id AND a.active IS TRUE
      WHERE s.id=p_sector_id
    );
$function$;
CREATE OR REPLACE FUNCTION private.sector_is_admin()
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
  SELECT coalesce((SELECT p.active IS TRUE AND p.role='admin'
    FROM public.profiles p WHERE p.id=(SELECT auth.uid())),false);
$function$;
CREATE OR REPLACE FUNCTION private.try_acquire_collection_worker_slot_v3(p_worker_kind text, p_lease_owner text, p_ttl_seconds integer DEFAULT 45, p_max_slots integer DEFAULT 4)
 RETURNS smallint
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'private', 'pg_temp'
AS $function$
DECLARE
  v_now timestamptz := clock_timestamp();
  v_owner text := left(btrim(coalesce(p_lease_owner, '')), 160);
  v_max_slots integer := greatest(1, least(coalesce(p_max_slots, 4), 16));
  v_slot smallint;
  v_candidate integer;
BEGIN
  IF p_worker_kind NOT IN ('decision', 'projection') OR v_owner = '' THEN
    RAISE EXCEPTION 'COLLECTION_WORKER_SLOT_INPUT_INVALID' USING ERRCODE = '22023';
  END IF;

  -- One lease owner cannot claim two slots through concurrent retries.
  IF NOT pg_try_advisory_xact_lock(hashtextextended(
    'acprod:v3:worker-owner:' || p_worker_kind || ':' || v_owner, 0
  )) THEN
    RETURN NULL;
  END IF;

  SELECT slot_number INTO v_slot FROM private.collection_worker_slots_v3
  WHERE worker_kind = p_worker_kind AND lease_owner = v_owner;
  IF FOUND THEN
    IF NOT pg_try_advisory_xact_lock(hashtextextended(
      'acprod:v3:worker-slot:' || p_worker_kind || ':' || v_slot::text, 0
    )) THEN
      RETURN NULL;
    END IF;
    UPDATE private.collection_worker_slots_v3
    SET heartbeat_at = v_now,
        expires_at = v_now + make_interval(secs => greatest(15, least(coalesce(p_ttl_seconds, 45), 120))),
        updated_at = v_now
    WHERE worker_kind = p_worker_kind AND slot_number = v_slot AND lease_owner = v_owner
    RETURNING slot_number INTO v_slot;
    IF FOUND THEN RETURN v_slot; END IF;
  END IF;

  FOR v_candidate IN 1..v_max_slots LOOP
    -- Do not even acquire a lock on a healthy lease owned by another worker.
    IF EXISTS (SELECT 1 FROM private.collection_worker_slots_v3
      WHERE worker_kind = p_worker_kind AND slot_number = v_candidate
        AND expires_at > v_now) THEN
      CONTINUE;
    END IF;
    BEGIN
      IF NOT pg_try_advisory_xact_lock(hashtextextended(
        'acprod:v3:worker-slot:' || p_worker_kind || ':' || v_candidate::text, 0
      )) THEN
        CONTINUE;
      END IF;
      v_slot := NULL;
      INSERT INTO private.collection_worker_slots_v3 (
        worker_kind, slot_number, lease_owner,
        acquired_at, heartbeat_at, expires_at, updated_at
      ) VALUES (
        p_worker_kind, v_candidate, v_owner, v_now, v_now,
        v_now + make_interval(secs => greatest(15, least(coalesce(p_ttl_seconds, 45), 120))), v_now
      )
      ON CONFLICT (worker_kind, slot_number) DO UPDATE
      SET lease_owner = excluded.lease_owner,
          acquired_at = excluded.acquired_at,
          heartbeat_at = excluded.heartbeat_at,
          expires_at = excluded.expires_at,
          updated_at = excluded.updated_at
      WHERE private.collection_worker_slots_v3.expires_at <= v_now
      RETURNING slot_number INTO v_slot;
      IF v_slot IS NOT NULL THEN RETURN v_slot; END IF;

      -- A lease may have renewed between the initial read and try-lock. Roll
      -- back this candidate subtransaction to release its unused lock before
      -- processing another slot for a potentially long worker transaction.
      RAISE EXCEPTION 'COLLECTION_WORKER_SLOT_RACED' USING ERRCODE = 'ZV301';
    EXCEPTION WHEN SQLSTATE 'ZV301' THEN
      CONTINUE;
    END;
  END LOOP;
  RETURN NULL;
END;
$function$;
CREATE OR REPLACE FUNCTION private.try_collection_bigint_v3(p_value text)
 RETURNS bigint
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
BEGIN
  RETURN nullif(btrim(p_value), '')::bigint;
EXCEPTION WHEN invalid_text_representation OR numeric_value_out_of_range THEN
  RETURN NULL;
END;
$function$;
CREATE OR REPLACE FUNCTION private.try_collection_timestamptz_v3(p_value text)
 RETURNS timestamp with time zone
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
BEGIN
  RETURN nullif(btrim(p_value), '')::timestamptz;
EXCEPTION WHEN invalid_datetime_format OR datetime_field_overflow THEN
  RETURN NULL;
END;
$function$;
CREATE OR REPLACE FUNCTION private.try_collection_uuid_v3(p_value text)
 RETURNS uuid
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
BEGIN
  RETURN nullif(btrim(p_value), '')::uuid;
EXCEPTION WHEN invalid_text_representation THEN
  RETURN NULL;
END;
$function$;
CREATE OR REPLACE FUNCTION private.wake_collection_inbox_worker(p_source text DEFAULT 'database'::text, p_limit integer DEFAULT 60)
 RETURNS bigint
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'private', 'vault', 'net', 'pg_temp'
AS $function$
DECLARE
  v_url text;
  v_secret text;
  v_request_id bigint;
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM public.coletas_producao inbox
    WHERE inbox.pipeline_version = 2
      AND (
        (
          inbox.status_sincronizacao = 'recebida'
          AND coalesce(inbox.next_attempt_at, '-infinity'::timestamptz)
              <= clock_timestamp()
        ) OR (
          inbox.status_sincronizacao = 'processando'
          AND coalesce(inbox.lease_expires_at, '-infinity'::timestamptz)
              <= clock_timestamp()
        )
      )
  ) THEN
    RETURN NULL;
  END IF;

  SELECT decrypted_secret INTO v_url
  FROM vault.decrypted_secrets
  WHERE name = 'acprod_collection_worker_url'
  LIMIT 1;

  SELECT decrypted_secret INTO v_secret
  FROM vault.decrypted_secrets
  WHERE name = 'acprod_collection_worker_secret'
  LIMIT 1;

  IF v_url IS NULL OR v_secret IS NULL THEN
    RETURN NULL;
  END IF;

  SELECT net.http_post(
    url := v_url,
    body := jsonb_build_object(
      'source', coalesce(nullif(btrim(p_source), ''), 'database'),
      'limit', greatest(1, least(coalesce(p_limit, 60), 100)),
      'concurrency', 8,
      'max_rounds', 5
    ),
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-cron-secret', v_secret
    ),
    timeout_milliseconds := 30000
  ) INTO v_request_id;

  RETURN v_request_id;
END;
$function$;
CREATE OR REPLACE FUNCTION private.wake_collection_v3_worker(p_worker_kind text, p_source text DEFAULT 'database'::text, p_limit integer DEFAULT 25)
 RETURNS bigint
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'private', 'vault', 'net', 'pgmq', 'pg_temp'
AS $function$
DECLARE
  v_url_name text;
  v_flag_name text;
  v_default_slots integer;
  v_max_slots integer;
  v_url text;
  v_secret text;
  v_request_id bigint;
  v_has_work boolean := false;
  v_lease_owner text := 'wake:' || gen_random_uuid()::text;
  v_slot smallint;
BEGIN
  IF p_worker_kind = 'decision' THEN
    v_url_name := 'acprod_collection_v3_decision_url';
    v_flag_name := 'collection_pipeline_v3_worker';
    v_default_slots := 8;
    SELECT EXISTS (
      SELECT 1 FROM pgmq.q_collection_live_v3 queue WHERE queue.vt <= clock_timestamp()
      UNION ALL
      SELECT 1 FROM pgmq.q_collection_replay_v3 queue WHERE queue.vt <= clock_timestamp()
    ) INTO v_has_work;
  ELSIF p_worker_kind = 'projection' THEN
    v_url_name := 'acprod_collection_v3_projection_url';
    v_flag_name := 'collection_pipeline_v3_projection';
    v_default_slots := 4;
    SELECT EXISTS (
      SELECT 1 FROM pgmq.q_collection_projection_v3 queue
      WHERE queue.vt <= clock_timestamp()
    ) INTO v_has_work;
  ELSE
    RAISE EXCEPTION 'COLLECTION_V3_WORKER_KIND_INVALID' USING ERRCODE = '22023';
  END IF;

  IF NOT v_has_work THEN
    RETURN NULL;
  END IF;

  SELECT greatest(1, least(coalesce(
    private.try_collection_bigint_v3(flag.rollout_scope ->> 'max_workers'),
    v_default_slots
  ), 16))::integer
  INTO v_max_slots
  FROM private.collection_pipeline_flags flag
  WHERE flag.flag_name = v_flag_name
    AND flag.enabled IS TRUE;

  IF NOT FOUND THEN
    RETURN NULL;
  END IF;

  -- Um ingresso gera no máximo um HTTP por tipo nesta transação; transações
  -- concorrentes podem ocupar slots distintos até o limite configurado.
  IF current_setting('acprod.collection_v3_wake_' || p_worker_kind, true) = 'sent' THEN
    RETURN NULL;
  END IF;
  PERFORM set_config('acprod.collection_v3_wake_' || p_worker_kind, 'sent', true);

  v_slot := private.try_acquire_collection_worker_slot_v3(
    p_worker_kind, v_lease_owner, 45, v_max_slots
  );
  IF v_slot IS NULL THEN
    RETURN NULL;
  END IF;

  SELECT decrypted_secret INTO v_url
  FROM vault.decrypted_secrets WHERE name = v_url_name LIMIT 1;
  SELECT decrypted_secret INTO v_secret
  FROM vault.decrypted_secrets
  WHERE name = 'acprod_collection_worker_secret' LIMIT 1;

  IF v_url IS NULL OR v_secret IS NULL THEN
    PERFORM private.release_collection_worker_slot_v3(p_worker_kind, v_lease_owner);
    RETURN NULL;
  END IF;

  SELECT net.http_post(
    url := v_url,
    body := jsonb_build_object(
      'source', coalesce(nullif(btrim(p_source), ''), 'database'),
      'limit', greatest(5, least(coalesce(p_limit, 25), 25)),
      'max_rounds', 5,
      'lease_owner', v_lease_owner,
      'lease_slot', v_slot
    ),
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-cron-secret', v_secret
    ),
    timeout_milliseconds := 30000
  ) INTO v_request_id;

  RETURN v_request_id;
END;
$function$;
CREATE OR REPLACE FUNCTION private.ws_candidate_sectors(p_relation text, p_row jsonb)
 RETURNS uuid[]
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE choices uuid[]:='{}'; candidate uuid; edge record; label text; field text; primary_id text;
BEGIN
primary_id:=p_row->>'id'; SELECT id INTO candidate FROM public.sectors WHERE id::text=p_row->>'sector_id'; IF candidate IS NOT NULL THEN choices:=array_append(choices,candidate); END IF;
IF p_relation='cells' THEN SELECT sector_id INTO candidate FROM public.sector_cells WHERE cell_id::text=primary_id; RETURN array_remove(ARRAY[candidate],NULL);
ELSIF p_relation='operators' THEN SELECT CASE WHEN count(DISTINCT sector_id)=1 THEN min(sector_id::text)::uuid END INTO candidate FROM public.sector_operators WHERE operator_id::text=primary_id; RETURN array_remove(ARRAY[candidate],NULL); END IF;
FOREACH field IN ARRAY ARRAY['cell_name','cell','origin_cell_name','cell_name_snapshot','current_cell'] LOOP
label:=nullif(btrim(p_row->>field),''); IF label IS NOT NULL THEN choices:=choices || ARRAY(SELECT DISTINCT sc.sector_id FROM public.sector_cells sc JOIN public.cells c ON c.id=sc.cell_id WHERE lower(regexp_replace(btrim(c.name),'\s+',' ','g'))=lower(regexp_replace(label,'\s+',' ','g'))); END IF; END LOOP;
FOREACH field IN ARRAY ARRAY['cell_id','origin_cell_id','primary_cell_id'] LOOP SELECT sector_id INTO candidate FROM public.sector_cells WHERE cell_id::text=p_row->>field; IF candidate IS NOT NULL THEN choices:=array_append(choices,candidate); END IF; END LOOP;
FOR edge IN SELECT * FROM private.ws_edges WHERE relation_name=p_relation LOOP
IF nullif(p_row->>edge.column_name,'') IS NOT NULL THEN SELECT sector_id INTO candidate FROM private.ws_ownership WHERE relation_name=edge.parent_relation AND resource_id=p_row->>edge.column_name; IF candidate IS NOT NULL THEN choices:=array_append(choices,candidate); END IF; END IF; END LOOP;
RETURN ARRAY(SELECT DISTINCT x FROM unnest(choices) x WHERE x IS NOT NULL); END; $function$;
CREATE OR REPLACE FUNCTION private.ws_guard_write()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE selected uuid:=private.ws_requested_sector(); body jsonb; assigned uuid; inferred uuid; edge record; parent_sector uuid; candidate_sectors uuid[];
BEGIN
 IF TG_TABLE_NAME='profiles' THEN RETURN CASE WHEN TG_OP='DELETE' THEN OLD ELSE NEW END; END IF;
 body:=CASE WHEN TG_OP='DELETE' THEN to_jsonb(OLD) ELSE to_jsonb(NEW) END;
 SELECT sector_id INTO assigned FROM private.ws_ownership WHERE relation_name=TG_TABLE_NAME::text AND resource_id=body->>'id';
 IF TG_OP='DELETE' THEN
   IF NOT private.ws_matches(TG_TABLE_NAME,body) THEN RAISE EXCEPTION 'WORKSPACE_WRITE_DENIED' USING errcode='42501'; END IF;
   -- Root metadata is retained for audit/history instead of cascading industrial facts.
   RETURN OLD;
 END IF;
 candidate_sectors:=private.ws_candidate_sectors(TG_TABLE_NAME,body);
 inferred:=CASE WHEN cardinality(candidate_sectors)=1 THEN candidate_sectors[1] END;
 IF auth.role()='authenticated' THEN
   IF NOT EXISTS(SELECT 1 FROM public.profiles WHERE id=auth.uid() AND active IS TRUE)
      OR NOT (selected IS NULL AND private.sector_is_admin()
        OR selected IS NULL AND TG_TABLE_NAME IN('cells','operators') AND private.ws_matches(TG_TABLE_NAME,body)
        OR TG_TABLE_NAME='workday_calendar' AND assigned IS NULL AND nullif(btrim(body->>'cell'),'') IS NULL AND private.ws_matches(TG_TABLE_NAME,body)
        OR coalesce(assigned,inferred,selected) IS NOT NULL AND private.sector_can_read(coalesce(assigned,inferred,selected))) THEN
     RAISE EXCEPTION 'WORKSPACE_WRITE_DENIED' USING errcode='42501';
   END IF;
   IF TG_OP='UPDATE' AND NOT private.ws_matches(TG_TABLE_NAME,to_jsonb(OLD)) THEN
     RAISE EXCEPTION 'WORKSPACE_WRITE_DENIED' USING errcode='42501';
   END IF;
   IF EXISTS(SELECT 1 FROM unnest(candidate_sectors) x WHERE NOT private.sector_can_read(x)) THEN
     RAISE EXCEPTION 'WORKSPACE_PARENT_DENIED' USING errcode='42501';
   END IF;
   IF cardinality(candidate_sectors)>1
      OR assigned IS NOT NULL AND EXISTS(SELECT 1 FROM unnest(candidate_sectors) x WHERE x<>assigned) THEN
     RAISE EXCEPTION 'WORKSPACE_CONFLICTING_LINEAGE' USING errcode='42501';
   END IF;
   IF selected IS NULL AND NOT private.sector_is_admin() THEN
     FOR edge IN SELECT * FROM private.ws_edges WHERE relation_name=TG_TABLE_NAME::text LOOP
       SELECT sector_id INTO parent_sector FROM private.ws_ownership
         WHERE relation_name=edge.parent_relation AND resource_id=body->>edge.column_name;
       IF parent_sector IS NULL AND nullif(body->>edge.column_name,'') IS NOT NULL AND edge.parent_relation NOT IN('cells','production_machines') THEN
         RAISE EXCEPTION 'WORKSPACE_PARENT_UNASSIGNED' USING errcode='42501';
       END IF;
     END LOOP;
   END IF;
 END IF;
 IF selected IS NOT NULL THEN
   IF EXISTS(SELECT 1 FROM unnest(candidate_sectors) x WHERE x<>selected) THEN
     RAISE EXCEPTION 'WORKSPACE_CONFLICTING_LINEAGE' USING errcode='42501';
   END IF;
   IF assigned IS NOT NULL AND assigned<>selected OR inferred IS NOT NULL AND inferred<>selected THEN
     RAISE EXCEPTION 'WORKSPACE_WRITE_DENIED' USING errcode='42501';
   END IF;
   -- Check each known parent individually; conflicting parents cannot collapse to NULL then pass.
   FOR edge IN SELECT * FROM private.ws_edges WHERE relation_name=TG_TABLE_NAME::text LOOP
     SELECT sector_id INTO parent_sector FROM private.ws_ownership
       WHERE relation_name=edge.parent_relation AND resource_id=body->>edge.column_name;
     IF parent_sector IS NOT NULL AND parent_sector<>selected THEN RAISE EXCEPTION 'WORKSPACE_PARENT_DENIED' USING errcode='42501'; END IF;
     IF parent_sector IS NULL AND nullif(body->>edge.column_name,'') IS NOT NULL AND edge.parent_relation NOT IN('cells','production_machines') THEN
       RAISE EXCEPTION 'WORKSPACE_PARENT_UNASSIGNED' USING errcode='42501';
     END IF;
   END LOOP;
   IF TG_OP='UPDATE' AND NOT private.ws_matches(TG_TABLE_NAME,to_jsonb(OLD)) THEN
     RAISE EXCEPTION 'WORKSPACE_WRITE_DENIED' USING errcode='42501';
   END IF;
 END IF;
 IF TG_TABLE_NAME='production_stage_readings' AND auth.uid() IS NOT NULL AND auth.role()<>'service_role'
     AND (inferred IS NULL OR NOT private.sector_can_read(inferred)) THEN
   RAISE EXCEPTION 'WORKSPACE_READING_SCOPE_REQUIRED' USING errcode='42501';
 END IF;
 IF body->>'id' IS NOT NULL AND coalesce(assigned,inferred,selected) IS NOT NULL AND TG_TABLE_NAME NOT IN('cells','operators')
    AND NOT (TG_TABLE_NAME='workday_calendar' AND assigned IS NULL AND nullif(btrim(body->>'cell'),'') IS NULL AND nullif(body->>'sector_id','') IS NULL) THEN
   INSERT INTO private.ws_ownership(relation_name,resource_id,sector_id,source)
   VALUES(TG_TABLE_NAME,body->>'id',coalesce(assigned,inferred,selected),CASE WHEN selected IS NULL THEN 'linked' ELSE 'request' END)
   ON CONFLICT DO NOTHING;
 END IF;
 RETURN NEW;
END; $function$;
CREATE OR REPLACE FUNCTION private.ws_infer_sector(p_relation text, p_row jsonb)
 RETURNS uuid
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$ SELECT CASE WHEN cardinality(choices)=1 THEN choices[1] END FROM (SELECT private.ws_candidate_sectors(p_relation,p_row) choices) v; $function$;
CREATE OR REPLACE FUNCTION private.ws_matches(p_relation text, p_row jsonb)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$ SELECT private.ws_matches_in_sector(private.ws_requested_sector(),p_relation,p_row); $function$;
CREATE OR REPLACE FUNCTION private.ws_matches_in_sector(selected uuid, p_relation text, p_row jsonb)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE assigned uuid;
BEGIN
 -- Selection is an additional restriction, never the authorization boundary.
 -- Headerless trusted maintenance retains its established service contract.
 IF selected IS NULL AND (auth.role()='service_role' OR auth.role() IS NULL AND auth.uid() IS NULL) THEN RETURN true; END IF;
 IF auth.role() IS DISTINCT FROM 'service_role' THEN
   IF auth.uid() IS NULL OR NOT EXISTS(SELECT 1 FROM public.profiles WHERE id=auth.uid() AND active IS TRUE) THEN RETURN false; END IF;
   IF selected IS NULL AND private.sector_is_admin() THEN RETURN true; END IF;
 END IF;
 IF p_relation='profiles' THEN
   RETURN p_row->>'id'=auth.uid()::text OR p_row->>'role'='admin' OR EXISTS(
     SELECT 1 FROM public.sector_profiles WHERE profile_id::text=p_row->>'id'
       AND (selected IS NULL OR sector_id=selected) AND (auth.role()='service_role' OR private.sector_can_read(sector_id)));
 ELSIF p_relation='cells' THEN
   RETURN EXISTS(SELECT 1 FROM public.sector_cells WHERE cell_id::text=p_row->>'id'
     AND (selected IS NULL OR sector_id=selected) AND (auth.role()='service_role' OR private.sector_can_read(sector_id)));
 ELSIF p_relation='operators' THEN
   RETURN EXISTS(SELECT 1 FROM public.sector_operators WHERE operator_id::text=p_row->>'id'
     AND (selected IS NULL OR sector_id=selected) AND (auth.role()='service_role' OR private.sector_can_read(sector_id)));
 END IF;
 SELECT sector_id INTO assigned FROM private.ws_ownership WHERE relation_name=p_relation AND resource_id=p_row->>'id';
 -- Scan enrollment assigns only complete, nonconflicting parent lineage.
 -- Never infer a partially assigned scan into an authorized sector.
 IF p_relation='shipment_scans' AND assigned IS NULL THEN RETURN false; END IF;
 -- Company-wide holidays have an explicit shared-calendar contract in the
 -- existing RLS boundary; they must remain available to OEE in each sector.
 IF p_relation='workday_calendar' AND assigned IS NULL AND nullif(btrim(p_row->>'cell'),'') IS NULL
    AND nullif(p_row->>'sector_id','') IS NULL THEN
   RETURN auth.role()='service_role' OR EXISTS(SELECT 1 FROM public.sectors s WHERE private.sector_can_read(s.id));
 END IF;
 assigned:=coalesce(assigned,private.ws_infer_sector(p_relation,p_row));
 RETURN assigned IS NOT NULL AND (selected IS NULL OR assigned=selected)
   AND (auth.role()='service_role' OR private.sector_can_read(assigned));
END; $function$;
CREATE OR REPLACE FUNCTION private.ws_requested_sector()
 RETURNS uuid
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE headers jsonb; marker text; result uuid; actor uuid; actor_active boolean; actor_role text;
BEGIN
headers:=coalesce(nullif(current_setting('request.headers',true),''),'{}')::jsonb;
marker:=coalesce(headers->>'x-client-info','');
IF marker NOT LIKE 'acprod-workspace/%' THEN RETURN NULL; END IF;
IF marker !~ '^acprod-workspace/1/[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$' THEN RAISE EXCEPTION 'WORKSPACE_INVALID_CONTEXT' USING errcode='42501'; END IF;
result:=substring(marker FROM 20)::uuid;
IF NOT EXISTS(SELECT 1 FROM public.sectors WHERE id=result AND active IS TRUE) THEN RAISE EXCEPTION 'WORKSPACE_ACCESS_DENIED' USING errcode='42501'; END IF;
IF auth.role()='service_role' THEN RETURN result; END IF;
-- Keep the original dependency behavior when its source/metadata or owner
-- privileges change. This is a point metadata check, never an actor cache.
IF NOT coalesce((SELECT md5(pg_get_functiondef(p.oid))='baddc672517c00eacdc9c56a76ba7582'
 AND pg_get_userbyid(p.proowner)='postgres' AND p.prosecdef AND p.provolatile='s'
 AND p.proconfig=ARRAY['search_path=pg_catalog']::text[]
 AND p.proacl::text='{postgres=X/postgres,authenticated=X/postgres,service_role=X/postgres}'
 FROM pg_proc p WHERE p.oid=to_regprocedure('private.sector_can_read(uuid)')),false)
 OR NOT coalesce(has_function_privilege(current_user,to_regprocedure('private.sector_can_read(uuid)'),'EXECUTE'),false)
 OR NOT coalesce(has_table_privilege(current_user,to_regclass('public.profiles'),'SELECT'),false)
 OR NOT coalesce(has_table_privilege(current_user,to_regclass('public.sectors'),'SELECT'),false)
 OR NOT coalesce(has_table_privilege(current_user,to_regclass('public.sector_profiles'),'SELECT'),false) THEN
 IF auth.uid() IS NULL OR NOT EXISTS(SELECT 1 FROM public.profiles WHERE id=auth.uid() AND active IS TRUE) OR NOT private.sector_can_read(result) THEN RAISE EXCEPTION 'WORKSPACE_ACCESS_DENIED' USING errcode='42501'; END IF;
 RETURN result;
END IF;
actor:=auth.uid();
IF actor IS NULL THEN RAISE EXCEPTION 'WORKSPACE_ACCESS_DENIED' USING errcode='42501'; END IF;
SELECT p.active,p.role INTO actor_active,actor_role FROM public.profiles p WHERE p.id=actor;
IF actor_active IS DISTINCT FROM true THEN RAISE EXCEPTION 'WORKSPACE_ACCESS_DENIED' USING errcode='42501'; END IF;
IF coalesce(actor_role='admin',false) THEN RETURN result; END IF;
IF NOT EXISTS(SELECT 1 FROM public.sector_profiles grant_row
 JOIN public.sectors s ON s.id=grant_row.sector_id AND s.active
 WHERE grant_row.profile_id=actor AND s.id=result) THEN RAISE EXCEPTION 'WORKSPACE_ACCESS_DENIED' USING errcode='42501'; END IF;
RETURN result; END; $function$;
CREATE OR REPLACE FUNCTION public.adjust_production_realtime_counter(p_date date, p_lot_id uuid, p_lot_code text, p_load_number text, p_order_number text, p_customer_name text, p_environment_name text, p_cell_name text, p_machine_id uuid, p_machine_name text, p_metric_unit text, p_metric_unit_label text, p_planned_delta numeric DEFAULT 0, p_approved_delta numeric DEFAULT 0, p_rejected_delta numeric DEFAULT 0, p_blocked_delta numeric DEFAULT 0, p_pending_delta numeric DEFAULT 0)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_zero uuid := '00000000-0000-0000-0000-000000000000'::uuid;
  v_cell text := NULLIF(TRIM(p_cell_name), '');
  v_unit text := COALESCE(NULLIF(p_metric_unit, ''), public.production_metric_unit_for_cell(p_cell_name, NULL, NULL), 'pieces');
  v_label text := COALESCE(NULLIF(p_metric_unit_label, ''), public.production_metric_unit_label(v_unit));
BEGIN
  IF p_date IS NULL OR v_cell IS NULL THEN
    RETURN;
  END IF;

  IF COALESCE(p_planned_delta, 0) = 0
     AND COALESCE(p_approved_delta, 0) = 0
     AND COALESCE(p_rejected_delta, 0) = 0
     AND COALESCE(p_blocked_delta, 0) = 0
     AND COALESCE(p_pending_delta, 0) = 0 THEN
    RETURN;
  END IF;

  INSERT INTO public.production_realtime_counters (
    date, lot_id, lot_code, load_number, order_number, customer_name, environment_name,
    cell_name, machine_id, machine_name, metric_unit, metric_unit_label,
    planned_quantity, approved_quantity, rejected_quantity, blocked_quantity, pending_quantity,
    updated_at
  ) VALUES (
    p_date, p_lot_id, p_lot_code, p_load_number, p_order_number, p_customer_name, p_environment_name,
    v_cell, p_machine_id, p_machine_name, v_unit, v_label,
    COALESCE(p_planned_delta, 0),
    COALESCE(p_approved_delta, 0),
    COALESCE(p_rejected_delta, 0),
    COALESCE(p_blocked_delta, 0),
    COALESCE(p_pending_delta, 0),
    now()
  )
  ON CONFLICT (
    date,
    (COALESCE(lot_id, '00000000-0000-0000-0000-000000000000'::uuid)),
    (COALESCE(load_number, '')),
    (COALESCE(order_number, '')),
    (COALESCE(environment_name, '')),
    cell_name,
    (COALESCE(machine_id, '00000000-0000-0000-0000-000000000000'::uuid))
  )
  DO UPDATE SET
    lot_code = COALESCE(EXCLUDED.lot_code, public.production_realtime_counters.lot_code),
    customer_name = COALESCE(EXCLUDED.customer_name, public.production_realtime_counters.customer_name),
    machine_name = COALESCE(EXCLUDED.machine_name, public.production_realtime_counters.machine_name),
    metric_unit = COALESCE(EXCLUDED.metric_unit, public.production_realtime_counters.metric_unit),
    metric_unit_label = COALESCE(EXCLUDED.metric_unit_label, public.production_realtime_counters.metric_unit_label),
    planned_quantity = GREATEST(public.production_realtime_counters.planned_quantity + EXCLUDED.planned_quantity, 0),
    approved_quantity = GREATEST(public.production_realtime_counters.approved_quantity + EXCLUDED.approved_quantity, 0),
    rejected_quantity = GREATEST(public.production_realtime_counters.rejected_quantity + EXCLUDED.rejected_quantity, 0),
    blocked_quantity = GREATEST(public.production_realtime_counters.blocked_quantity + EXCLUDED.blocked_quantity, 0),
    pending_quantity = GREATEST(public.production_realtime_counters.pending_quantity + EXCLUDED.pending_quantity, 0),
    updated_at = now();

  DELETE FROM public.production_realtime_counters
  WHERE date = p_date
    AND COALESCE(lot_id, v_zero) = COALESCE(p_lot_id, v_zero)
    AND COALESCE(load_number, '') = COALESCE(p_load_number, '')
    AND COALESCE(order_number, '') = COALESCE(p_order_number, '')
    AND COALESCE(environment_name, '') = COALESCE(p_environment_name, '')
    AND cell_name = v_cell
    AND COALESCE(machine_id, v_zero) = COALESCE(p_machine_id, v_zero)
    AND COALESCE(planned_quantity, 0) <= 0
    AND COALESCE(approved_quantity, 0) <= 0
    AND COALESCE(rejected_quantity, 0) <= 0
    AND COALESCE(blocked_quantity, 0) <= 0
    AND COALESCE(pending_quantity, 0) <= 0;
END;
$function$;
CREATE OR REPLACE FUNCTION public.canonical_production_stage_name(p_value text)
 RETURNS text
 LANGUAGE plpgsql
 IMMUTABLE PARALLEL SAFE
 SET search_path TO ''
AS $function$
declare
  v_normalized text := public.normalize_production_name(p_value);
begin
  return case
    when v_normalized in ('corte', 'cut', 'cutting') then 'cut'
    when v_normalized in ('borda', 'bordo', 'edge', 'edging') then 'edge'
    when v_normalized in ('fura', 'furacao', 'furadeira', 'drill', 'drilling') then 'drill'
    when v_normalized in ('usinagem', 'usinagemcnc', 'cnc') then 'cnc'
    when v_normalized in ('marcenaria', 'joinery') then 'joinery'
    when v_normalized in ('separacao', 'separation') then 'separation'
    when v_normalized in ('embalagem', 'packaging') then 'packaging'
    when v_normalized in ('expedicao', 'shipping') then 'shipping'
    else null
  end;
end;
$function$;
CREATE OR REPLACE FUNCTION public.canonicalize_production_route(p_steps text[])
 RETURNS text[]
 LANGUAGE sql
 IMMUTABLE PARALLEL SAFE
 SET search_path TO ''
AS $function$
  select coalesce(
    array_agg(distinct public.canonical_production_stage_name(source.step))
      filter (where public.canonical_production_stage_name(source.step) is not null),
    '{}'::text[]
  )
  from unnest(coalesce(p_steps, '{}'::text[])) source(step);
$function$;
CREATE OR REPLACE FUNCTION public.canonicalize_rejection_context()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_stage text;
  v_reading record;
begin
  if tg_table_name = 'production_stage_readings' then
    if new.status in ('rejected', 'pending_review') then
      v_stage := public.resolve_production_stage_for_cell(null, new.cell_name);
      if v_stage is not null then
        new.step_name := v_stage;
        new.operation_name := v_stage;
      end if;
    end if;
    return new;
  end if;

  if tg_table_name = 'quality_nonconformities' then
    v_stage := public.resolve_production_stage_for_cell(new.cell_id, new.cell_name);
    if v_stage is not null then
      new.stage_name := v_stage;
    end if;
    return new;
  end if;

  v_stage := public.resolve_production_stage_for_cell(new.origin_cell_id, new.origin_cell_name);

  if v_stage is null and new.original_piece_id is not null then
    select reading.step_name, reading.cell_name
      into v_reading
    from sector_workspace.production_stage_readings reading
    where reading.piece_id = new.original_piece_id
      and reading.status in ('rejected', 'pending_review')
    order by reading.created_at desc, reading.id desc
    limit 1;

    v_stage := public.resolve_production_stage_for_cell(null, v_reading.cell_name);
    v_stage := coalesce(v_stage, public.normalize_replacement_step_code(v_reading.step_name));
    new.origin_cell_name := coalesce(nullif(new.origin_cell_name, ''), v_reading.cell_name);
  end if;

  if new.origin_cell_id is null and nullif(new.origin_cell_name, '') is not null then
    select cell.id into new.origin_cell_id
    from sector_workspace.cells cell
    where public.normalize_production_name(cell.name)
      = public.normalize_production_name(new.origin_cell_name)
    order by coalesce(cell.active, true) desc, cell.created_at
    limit 1;
  end if;

  if v_stage is not null then
    new.rejection_stage := v_stage;
  end if;
  return new;
end;
$function$;
CREATE OR REPLACE FUNCTION public.enforce_piece_route_state()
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
END; $function$;
CREATE OR REPLACE FUNCTION public.enrich_rejected_reading_context()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_piece public.production_pieces%ROWTYPE;
  v_lot public.production_lots%ROWTYPE;
  v_order public.production_orders%ROWTYPE;
  v_event public.production_collection_events%ROWTYPE;
BEGIN
  IF NEW.status <> 'rejected' OR NEW.piece_id IS NULL THEN RETURN NEW; END IF;
  SELECT * INTO v_piece FROM sector_workspace.production_pieces WHERE id = NEW.piece_id;
  SELECT * INTO v_lot FROM sector_workspace.production_lots WHERE id = v_piece.lot_id;
  SELECT * INTO v_order FROM sector_workspace.production_orders
  WHERE id = COALESCE(v_piece.production_order_id, v_lot.production_order_id, v_lot.order_id);
  SELECT * INTO v_event FROM sector_workspace.production_collection_events
  WHERE piece_id = v_piece.id ORDER BY created_at DESC LIMIT 1;
  NEW.event_type := 'rejected_scan';
  NEW.tag_value := COALESCE(NULLIF(NEW.tag_value, ''), v_piece.traceability_code, v_piece.piece_uid);
  NEW.piece_code := COALESCE(NULLIF(NEW.piece_code, ''), v_piece.piece_code,
                             v_piece.traceability_code, v_piece.piece_uid);
  NEW.lot_id := COALESCE(NEW.lot_id, v_piece.lot_id);
  NEW.production_order_id := COALESCE(NEW.production_order_id, v_piece.production_order_id,
                                      v_lot.production_order_id, v_lot.order_id);
  NEW.lot_code := COALESCE(NULLIF(NEW.lot_code, ''), NULLIF(v_piece.lot_code, ''),
                           NULLIF(v_event.lot_code, ''), v_lot.lot_code);
  NEW.order_number := COALESCE(NULLIF(NEW.order_number, ''), NULLIF(v_piece.order_number, ''),
                                NULLIF(v_event.order_number, ''), v_order.order_number, v_order.order_code);
  NEW.customer_name := COALESCE(NULLIF(NEW.customer_name, ''), NULLIF(v_piece.customer_name, ''),
                                 NULLIF(v_event.customer_name, ''), v_order.customer_name);
  NEW.environment_name := COALESCE(NULLIF(NEW.environment_name, ''),
                                    NULLIF(v_piece.environment_name, ''),
                                    NULLIF(v_piece.environment, ''),
                                    NULLIF(v_event.environment_name, ''), 'Geral / Produção');
  NEW.step_name := COALESCE(NULLIF(NEW.step_name, ''), NULLIF(v_event.operation_name, ''),
                            NULLIF(v_piece.current_stage, ''), 'Coleta');
  NEW.operation_name := COALESCE(NULLIF(NEW.operation_name, ''), NEW.step_name);
  RETURN NEW;
END;
$function$;
CREATE OR REPLACE FUNCTION public.enrich_stage_reading_context()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
BEGIN
  SELECT COALESCE(production_order_id, order_id) INTO NEW.production_order_id FROM sector_workspace.production_lots WHERE id = NEW.lot_id;
  IF NEW.order_item_id IS NULL THEN
    SELECT poi.id INTO NEW.order_item_id FROM sector_workspace.production_order_items poi
    LEFT JOIN sector_workspace.production_lot_items pli ON pli.id = NEW.item_id
    WHERE poi.lot_id = NEW.lot_id AND (pli.id IS NULL OR poi.product_code = pli.product_code OR poi.product_name = pli.product_name)
    ORDER BY poi.created_at LIMIT 1;
  END IF;
  RETURN NEW;
END;
$function$;
CREATE OR REPLACE FUNCTION public.get_lot_route_stage_progress(p_batch_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
      DECLARE v_result jsonb;
      BEGIN
        IF coalesce(auth.role(), '') = 'service_role'
           AND current_setting('acprod.collection_v3_projection_cache', true) = 'on' THEN
          -- Dynamic resolution keeps private-schema privileges out of normal
          -- API calls; no SECURITY DEFINER/RLS bypass is introduced.
          EXECUTE 'SELECT private.get_lot_route_stage_progress_cached_capacity($1)'
            INTO v_result USING p_batch_id;
          RETURN v_result;
        END IF;
        RETURN (
with
stage_catalog(stage_code, stage_label, stage_order) as (
  values
    ('cut'::text, 'Corte'::text, 1),
    ('edge'::text, 'Borda'::text, 2),
    ('drill'::text, 'Furação'::text, 3),
    ('cnc'::text, 'Usinagem CNC'::text, 4),
    ('joinery'::text, 'Marcenaria'::text, 5),
    ('separation'::text, 'Separação'::text, 6),
    ('packaging'::text, 'Embalagem'::text, 7)
),
pieces as materialized (
  select
    root.id,
    root.lot_id,
    root.pcp_import_batch_id,
    root.requires_cut,
    root.requires_edge,
    root.requires_cnc,
    root.requires_joinery,
    root.requires_separation,
    root.requires_packaging,
    root.manual_joinery,
    cardinality(coalesce(root.route_steps, '{}'::text[])) > 0 as has_explicit_route,
    accounting.replacement_pending,
    public.canonicalize_production_route(root.route_steps) as canonical_route_steps,
    case
      when accounting.replacement_pending then '{}'::text[]
      else public.canonicalize_production_route(effective.completed_steps)
    end as canonical_completed_steps
  from public.production_piece_accounting accounting
  join public.production_pieces root
    on root.id = accounting.root_piece_id
  left join public.production_pieces effective
    on effective.id = accounting.effective_piece_id
  where root.pcp_import_batch_id = p_batch_id
    and coalesce(root.is_active, true) is true
    and lower(coalesce(root.status, '')) not in ('cancelled', 'canceled')
),
piece_stage as (
  select
    piece.lot_id,
    piece.id as piece_id,
    stage.stage_code,
    stage.stage_label,
    stage.stage_order,
    -- collection_route_precedence_v1: explicit routes beat stale requires flags.
    case when piece.has_explicit_route then
      stage.stage_code = any(piece.canonical_route_steps)
    else public.piece_requires_routing_step(
      stage.stage_code, NULL::text[], piece.requires_cut, piece.requires_edge,
      piece.requires_cnc,
      coalesce(piece.requires_joinery,false) or coalesce(piece.manual_joinery,false),
      piece.requires_separation, piece.requires_packaging
    ) end as is_required,
    not piece.replacement_pending
      and stage.stage_code = any(piece.canonical_completed_steps) as is_completed,
    piece.replacement_pending
  from pieces piece
  cross join stage_catalog stage
),
lot_stage as (
  select
    progress.lot_id,
    progress.stage_code,
    progress.stage_label,
    progress.stage_order,
    count(*) filter (where progress.is_required)::integer as required_pieces,
    count(*) filter (
      where progress.is_required and progress.is_completed
    )::integer as traceable_completed_pieces,
    count(*) filter (
      where progress.is_required and progress.replacement_pending
    )::integer as replacement_pending_pieces
  from piece_stage progress
  group by progress.lot_id, progress.stage_code, progress.stage_label, progress.stage_order
),
batch_stage as (
  select
    progress.stage_code,
    progress.stage_label,
    progress.stage_order,
    count(*) filter (where progress.is_required)::integer as required_pieces,
    count(*) filter (
      where progress.is_required and progress.is_completed
    )::integer as traceable_completed_pieces,
    count(*) filter (
      where progress.is_required and progress.replacement_pending
    )::integer as replacement_pending_pieces
  from piece_stage progress
  group by progress.stage_code, progress.stage_label, progress.stage_order
),
manual_stage as (
  select
    record.stage_code,
    coalesce(sum(record.quantity), 0)::integer as recorded_manual_quantity,
    count(*)::integer as manual_entry_count
  from public.manual_production_records record
  where record.pcp_import_batch_id = p_batch_id
    and record.traceability_type = 'aggregate_untraceable'
    and coalesce(record.status, 'approved') = 'approved'
  group by record.stage_code
),
lot_remaining as (
  select
    stage.*,
    lot.created_at as lot_created_at,
    greatest(
      stage.required_pieces
        - stage.replacement_pending_pieces
        - stage.traceable_completed_pieces,
      0
    )::integer as traceable_remaining,
    coalesce(manual.recorded_manual_quantity, 0)::integer as batch_manual_quantity
  from lot_stage stage
  left join public.production_lots lot on lot.id = stage.lot_id
  left join manual_stage manual on manual.stage_code = stage.stage_code
),
lot_allocated as (
  select
    remaining.*,
    greatest(
      least(
        remaining.traceable_remaining,
        remaining.batch_manual_quantity - coalesce(
          sum(remaining.traceable_remaining) over (
            partition by remaining.stage_code
            order by remaining.lot_created_at nulls last, remaining.lot_id
            rows between unbounded preceding and 1 preceding
          ),
          0
        )
      ),
      0
    )::integer as manual_quantity
  from lot_remaining remaining
),
lot_effective as (
  select
    allocated.*,
    least(
      greatest(allocated.required_pieces - allocated.replacement_pending_pieces, 0),
      allocated.traceable_completed_pieces + allocated.manual_quantity
    )::integer as effective_completed_pieces
  from lot_allocated allocated
),
batch_effective as (
  select
    batch.*,
    coalesce(manual.recorded_manual_quantity, 0)::integer as recorded_manual_quantity,
    least(
      greatest(
        batch.required_pieces
          - batch.replacement_pending_pieces
          - batch.traceable_completed_pieces,
        0
      ),
      coalesce(manual.recorded_manual_quantity, 0)
    )::integer as manual_quantity,
    coalesce(manual.manual_entry_count, 0)::integer as manual_entry_count
  from batch_stage batch
  left join manual_stage manual on manual.stage_code = batch.stage_code
)
select jsonb_build_object(
  'batch_id', p_batch_id,
  'batch_completed', not exists (
    select 1
    from batch_effective stage
    where stage.required_pieces > 0
      and least(
        greatest(stage.required_pieces - stage.replacement_pending_pieces, 0),
        stage.traceable_completed_pieces + stage.manual_quantity
      ) < stage.required_pieces
  ),
  'batch_stages', coalesce((
    select jsonb_agg(
      jsonb_build_object(
        'stage_code', batch.stage_code,
        'stage_label', batch.stage_label,
        'stage_order', batch.stage_order,
        'required_pieces', batch.required_pieces,
        'traceable_completed_pieces', batch.traceable_completed_pieces,
        'replacement_pending_pieces', batch.replacement_pending_pieces,
        'manual_quantity', batch.manual_quantity,
        'recorded_manual_quantity', batch.recorded_manual_quantity,
        'completed_pieces', least(
          greatest(batch.required_pieces - batch.replacement_pending_pieces, 0),
          batch.traceable_completed_pieces + batch.manual_quantity
        ),
        'effective_completed_pieces', least(
          greatest(batch.required_pieces - batch.replacement_pending_pieces, 0),
          batch.traceable_completed_pieces + batch.manual_quantity
        ),
        'remaining_pieces', greatest(
          batch.required_pieces
            - batch.traceable_completed_pieces
            - batch.manual_quantity,
          batch.replacement_pending_pieces
        ),
        'progress_percent', case when batch.required_pieces > 0
          then round((
            100.0 * least(
              greatest(batch.required_pieces - batch.replacement_pending_pieces, 0),
              batch.traceable_completed_pieces + batch.manual_quantity
            ) / batch.required_pieces
          )::numeric, 2)
          else 100.0::numeric
        end,
        'traceable_collection_required', coalesce(policy.traceable_collection_required, true),
        'manual_quantity_allowed', coalesce(policy.manual_quantity_allowed, false),
        'manual_entry_count', batch.manual_entry_count
      )
      order by batch.stage_order
    )
    from batch_effective batch
    left join public.production_stage_policies policy
      on policy.stage_code = batch.stage_code
  ), '[]'::jsonb),
  'lot_stages', coalesce((
    select jsonb_object_agg(lot.lot_id::text, lot.stages)
    from (
      select
        stage.lot_id,
        jsonb_agg(
          jsonb_build_object(
            'stage_code', stage.stage_code,
            'stage_label', stage.stage_label,
            'stage_order', stage.stage_order,
            'required_pieces', stage.required_pieces,
            'traceable_completed_pieces', stage.traceable_completed_pieces,
            'replacement_pending_pieces', stage.replacement_pending_pieces,
            'manual_quantity', stage.manual_quantity,
            'completed_pieces', stage.effective_completed_pieces,
            'effective_completed_pieces', stage.effective_completed_pieces,
            'remaining_pieces', greatest(
              stage.required_pieces - stage.effective_completed_pieces,
              stage.replacement_pending_pieces
            ),
            'progress_percent', case when stage.required_pieces > 0
              then round((100.0 * stage.effective_completed_pieces / stage.required_pieces)::numeric, 2)
              else 100.0::numeric
            end,
            'traceable_collection_required', coalesce(policy.traceable_collection_required, true),
            'manual_quantity_allowed', coalesce(policy.manual_quantity_allowed, false)
          )
          order by stage.stage_order
        ) as stages
      from lot_effective stage
      left join public.production_stage_policies policy
        on policy.stage_code = stage.stage_code
      group by stage.lot_id
    ) lot
  ), '{}'::jsonb)
));
      END;
      $function$;
CREATE OR REPLACE FUNCTION public.ingest_collection_batch_immediate_v3(p_batch_id uuid, p_device_id uuid, p_events jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'private', 'pgmq', 'pg_temp'
AS $function$
DECLARE
 actor uuid:=auth.uid();
 worker text:='immediate:backend:'||pg_backend_pid()::text;
 previous_progress_mode text:=coalesce(current_setting('acprod.collection_v3_progress_mode',true),'');
 previous_wake text:=coalesce(current_setting('acprod.collection_v3_wake_decision',true),'');
 previous_decision text:=coalesce(current_setting('acprod.collection_v3_decision',true),'');
 previous_lock_timeout text:=current_setting('lock_timeout');
 ingress jsonb;
 items jsonb:='[]'::jsonb;
 claimed jsonb;
 processed jsonb;
 response jsonb;
 row_receipt public.coletas_producao%ROWTYPE;
 receipt_ids uuid[];
 claim_time timestamptz;
BEGIN
 IF actor IS NULL OR coalesce(auth.role(),'')<>'authenticated' THEN
  RAISE EXCEPTION 'AUTHENTICATED_OPERATOR_REQUIRED' USING ERRCODE='42501';
 END IF;
 IF jsonb_typeof(p_events) IS DISTINCT FROM 'object'
   OR jsonb_typeof(p_events->'events') IS DISTINCT FROM 'array' THEN
  RAISE EXCEPTION 'COLLECTION_BATCH_ENVELOPE_INVALID' USING ERRCODE='22023';
 END IF;
 IF jsonb_array_length(p_events->'events')<1 OR jsonb_array_length(p_events->'events')>5 THEN
  RAISE EXCEPTION 'COLLECTION_IMMEDIATE_BATCH_LIMIT_5' USING ERRCODE='22023';
 END IF;
 -- A função de ingresso existente valida sessão, captura, máquina, célula,
 -- escopo, dispositivo/sequência e idempotência antes de qualquer decisão.
 PERFORM set_config('acprod.collection_v3_progress_mode','final_only',true);
 PERFORM set_config('acprod.collection_v3_wake_decision','sent',true);
 PERFORM set_config('lock_timeout','500ms',true);
 ingress:=public.ingest_collection_batch_v3(p_batch_id,p_device_id,p_events);
 SELECT array_agg(DISTINCT input.receipt_id ORDER BY input.receipt_id) INTO receipt_ids
 FROM pg_temp.collection_v3_ingress_input input WHERE input.error_code IS NULL AND input.receipt_id IS NOT NULL;
 -- Validate ownership for finalized receipts as well as pending receipts.
 -- A committed retry only reads its stored decision; it must not serialize
 -- every retry behind an exclusive row lock held until response enrichment.
 IF EXISTS (
   SELECT 1 FROM sector_workspace.coletas_producao r
   WHERE r.id=ANY(receipt_ids) AND (
     r.auth_user_id IS DISTINCT FROM actor OR r.device_id IS DISTINCT FROM p_device_id::text
   )
 ) THEN
   RAISE EXCEPTION 'COLLECTION_IMMEDIATE_RECEIPT_OWNER_INVALID' USING ERRCODE='42501';
 END IF;
 FOR row_receipt IN
  SELECT r.* FROM sector_workspace.coletas_producao r
  WHERE r.id=ANY(receipt_ids)
    AND r.decision_committed_at IS NULL AND r.dead_lettered_at IS NULL
  ORDER BY r.id FOR UPDATE
 LOOP
  IF row_receipt.auth_user_id IS DISTINCT FROM actor
     OR row_receipt.device_id IS DISTINCT FROM p_device_id::text THEN
   RAISE EXCEPTION 'COLLECTION_IMMEDIATE_RECEIPT_OWNER_INVALID' USING ERRCODE='42501';
  END IF;
  -- Reenvio de uma decisão já gravada nunca decide novamente nem reconta a peça.
  IF row_receipt.decision_committed_at IS NOT NULL OR row_receipt.dead_lettered_at IS NOT NULL THEN
   CONTINUE;
  END IF;
  IF row_receipt.operator_session_id IS DISTINCT FROM
      private.try_collection_uuid_v3(p_events->>'operator_session_id') THEN
   RAISE EXCEPTION 'COLLECTION_IMMEDIATE_SESSION_MISMATCH' USING ERRCODE='42501';
  END IF;
  claim_time:=clock_timestamp();
  claimed:=NULL;
  IF row_receipt.queue_name='collection_live_v3' THEN
   UPDATE pgmq.q_collection_live_v3 q
   SET read_ct=q.read_ct+1,vt=claim_time+interval '45 seconds'
   WHERE q.msg_id=row_receipt.queue_message_id AND q.vt<=claim_time
     AND q.message->>'receipt_id'=row_receipt.id::text
     AND q.message->>'client_event_id'=row_receipt.client_event_id
   RETURNING to_jsonb(q)||jsonb_build_object('queue_name','collection_live_v3') INTO claimed;
  ELSIF row_receipt.queue_name='collection_replay_v3' THEN
   UPDATE pgmq.q_collection_replay_v3 q
   SET read_ct=q.read_ct+1,vt=claim_time+interval '45 seconds'
   WHERE q.msg_id=row_receipt.queue_message_id AND q.vt<=claim_time
     AND q.message->>'receipt_id'=row_receipt.id::text
     AND q.message->>'client_event_id'=row_receipt.client_event_id
   RETURNING to_jsonb(q)||jsonb_build_object('queue_name','collection_replay_v3') INTO claimed;
  END IF;
  IF claimed IS NULL THEN
   -- Um worker anterior pode estar tratando este recibo. Não devolve falso ACK final.
   RAISE EXCEPTION 'COLLECTION_IMMEDIATE_RECEIPT_BUSY' USING ERRCODE='55P03';
  END IF;
  INSERT INTO private.collection_immediate_context_v3
    (backend_pid,transaction_id,auth_user_id,receipt_id)
  VALUES(pg_backend_pid(),pg_current_xact_id(),actor,row_receipt.id);
  UPDATE public.coletas_producao
  SET status_sincronizacao='processando',claimed_at=claim_time,
    lease_expires_at=claim_time+interval '45 seconds',worker_id=worker,
    attempt_count=greatest(attempt_count,(claimed->>'read_ct')::integer),
    queue_delay_ms=extract(epoch FROM claim_time-coalesce(enqueued_at,received_at_db))*1000,
    updated_at=claim_time
  WHERE id=row_receipt.id;
  INSERT INTO public.collection_processing_attempts(
    client_event_id,attempt_number,worker_id,queue_name,claimed_at,queue_delay_ms)
  VALUES(row_receipt.client_event_id,(claimed->>'read_ct')::integer,worker,row_receipt.queue_name,
    claim_time,extract(epoch FROM claim_time-coalesce(row_receipt.enqueued_at,row_receipt.received_at_db))*1000)
  ON CONFLICT(client_event_id,attempt_number) DO NOTHING;
  items:=items||jsonb_build_array(claimed||jsonb_build_object('input_ordinal',
    (SELECT min(input.ordinal) FROM pg_temp.collection_v3_ingress_input input
      WHERE input.receipt_id=row_receipt.id AND input.error_code IS NULL)));
 END LOOP;
 IF jsonb_array_length(items)>0 THEN
  SELECT jsonb_agg(input.value ORDER BY (input.value->>'input_ordinal')::integer)
    INTO items FROM jsonb_array_elements(items) input(value);
  INSERT INTO private.collection_worker_heartbeats(worker_id,worker_kind,started_at,heartbeat_at,claimed_count)
  VALUES(worker,'decision',clock_timestamp(),clock_timestamp(),jsonb_array_length(items))
  ON CONFLICT(worker_id) DO UPDATE SET
    worker_kind=excluded.worker_kind,
    invocation_id=NULL,
    started_at=excluded.started_at,
    heartbeat_at=excluded.heartbeat_at,
    finished_at=NULL,
    claimed_count=excluded.claimed_count,
    finalized_count=0,
    last_error_code=NULL;
  PERFORM set_config('acprod.collection_v3_decision','on',true);
  processed:=private.process_collection_batch_v3(worker,items);
  IF EXISTS(SELECT 1 FROM jsonb_array_elements(processed) x(value)
    WHERE coalesce(x.value->>'decision',x.value->>'status','') NOT IN('approved','duplicated','blocked','rejected','pending_review')) THEN
   RAISE EXCEPTION 'COLLECTION_IMMEDIATE_DECISION_NOT_COMMITTED' USING ERRCODE='40001',
    DETAIL=(SELECT jsonb_build_object('decision_error_codes',jsonb_agg(
      CASE WHEN coalesce(x.value->>'reason_code','') ~ '^[A-Z0-9_]{1,64}$'
        THEN x.value->>'reason_code' ELSE 'UNCLASSIFIED' END))::text
      FROM jsonb_array_elements(processed) x(value)
      WHERE coalesce(x.value->>'decision',x.value->>'status','') NOT IN('approved','duplicated','blocked','rejected','pending_review'));
  END IF;
 END IF;
 IF EXISTS(SELECT 1 FROM sector_workspace.coletas_producao r
   WHERE r.id=ANY(receipt_ids) AND r.decision_committed_at IS NULL AND r.dead_lettered_at IS NULL) THEN
  RAISE EXCEPTION 'COLLECTION_IMMEDIATE_DECISION_MISSING' USING ERRCODE='40001';
 END IF;
 -- Metadados vêm da decisão e da identidade da peça, não de uma projeção futura.
 WITH enriched AS (
  SELECT input.ordinal,input.client_event_id,input.error_code,input.inserted,
    r.received_at_db,r.decision_committed_at,r.projected_at,r.dead_lettered_at,
    r.id AS receipt_id,
    coalesce(r.resultado,'{}'::jsonb)
    ||CASE WHEN r.dead_lettered_at IS NOT NULL AND r.decision_committed_at IS NULL
      THEN jsonb_build_object('success',false,'decision','dead_lettered','status','dead_lettered',
        'reason_code',coalesce(r.final_reason_code,'COLLECTION_DEAD_LETTERED'),
        'message','A leitura anterior terminou com erro e precisa de revisão.')
      ELSE '{}'::jsonb END
    ||jsonb_strip_nulls(jsonb_build_object(
      'piece',CASE WHEN p.id IS NOT NULL THEN jsonb_build_object('id',p.id,'piece_uid',p.piece_uid,
        'traceability_code',p.traceability_code,'piece_name',p.piece_name,'current_stage',p.current_stage,
        'route_steps',p.route_steps,'completed_steps',p.completed_steps) END,
      'item',CASE WHEN p.id IS NOT NULL THEN jsonb_build_object('id',p.id,'piece_uid',p.piece_uid,
        'traceability_code',p.traceability_code,'piece_name',p.piece_name,'current_stage',p.current_stage,
        'route_steps',p.route_steps,'completed_steps',p.completed_steps) END,
      'lot',CASE WHEN l.id IS NOT NULL THEN jsonb_build_object('id',l.id,'lot_code',l.lot_code,
        'pcp_import_batch_id',p.pcp_import_batch_id,'general_lot_code',b.general_lot_code) END,
      'piece_id',p.id,'lot_id',l.id,'lot_code',l.lot_code,'pcp_import_batch_id',p.pcp_import_batch_id,
      'general_lot_code',b.general_lot_code,'customer_name',o.customer_name,
      'cell_id',r.cell_id,'cell_name',c.name,'machine_id',r.machine_id,
      'committed_at',r.decision_committed_at,'decision_committed_at',r.decision_committed_at
    )) AS final_result
  FROM pg_temp.collection_v3_ingress_input input
  LEFT JOIN LATERAL (SELECT scoped.* FROM sector_workspace.coletas_producao scoped WHERE scoped.id=input.receipt_id AND input.error_code IS NULL OFFSET 0) r ON true
  LEFT JOIN LATERAL (SELECT scoped_piece.* FROM sector_workspace.production_pieces scoped_piece WHERE scoped_piece.id=private.try_collection_uuid_v3(r.resultado->>'piece_id') OFFSET 0) p ON true
  LEFT JOIN LATERAL (SELECT scoped_lot.* FROM sector_workspace.production_lots scoped_lot WHERE scoped_lot.id=p.lot_id OFFSET 0) l ON true
  LEFT JOIN LATERAL (SELECT scoped_batch.* FROM sector_workspace.promob_import_batches scoped_batch WHERE scoped_batch.id=p.pcp_import_batch_id OFFSET 0) b ON true
  LEFT JOIN LATERAL (SELECT coalesce(p.production_order_id,l.production_order_id,l.order_id) AS id OFFSET 0) order_key ON true
  LEFT JOIN LATERAL (SELECT scoped_order.* FROM sector_workspace.production_orders scoped_order WHERE scoped_order.id=order_key.id OFFSET 0) o ON true
  LEFT JOIN LATERAL (SELECT scoped_cell.* FROM sector_workspace.cells scoped_cell WHERE scoped_cell.id=r.cell_id OFFSET 0) c ON true
 )
 SELECT jsonb_agg(jsonb_build_object(
   'client_event_id',e.client_event_id,'persisted',e.receipt_id IS NOT NULL AND e.error_code IS NULL,
   'duplicate_receipt',e.receipt_id IS NOT NULL AND NOT e.inserted,
   'received_at_db',e.received_at_db,'error_code',e.error_code,
   'decision',e.final_result->>'decision','status',e.final_result->>'status',
   'collection_state',upper(coalesce(e.final_result->>'decision',e.final_result->>'status')),
   'status_sincronizacao',CASE WHEN e.decision_committed_at IS NOT NULL THEN 'sincronizada' ELSE 'erro' END,
   'committed_at',e.decision_committed_at,'decision_committed_at',e.decision_committed_at,
   'queue_status',CASE WHEN e.dead_lettered_at IS NOT NULL THEN 'dead_lettered'
     WHEN e.error_code IS NOT NULL THEN 'rejected' ELSE 'decided' END,
   'projection_status',CASE WHEN e.projected_at IS NOT NULL THEN 'projected' ELSE 'pending' END,
   'projected_at',e.projected_at,'transport_phase','finalized','result',e.final_result
 ) ORDER BY e.ordinal) INTO response FROM enriched e;
 DELETE FROM private.collection_immediate_context_v3
 WHERE backend_pid=pg_backend_pid() AND transaction_id=pg_current_xact_id() AND auth_user_id=actor;
 PERFORM set_config('acprod.collection_v3_progress_mode',previous_progress_mode,true);
 PERFORM set_config('acprod.collection_v3_wake_decision',previous_wake,true);
 PERFORM set_config('acprod.collection_v3_decision',previous_decision,true);
 PERFORM set_config('lock_timeout',previous_lock_timeout,true);
 RETURN jsonb_build_object('batch_id',p_batch_id,'device_id',p_device_id,
   'received_at_db',ingress->'received_at_db','confirmation_mode','immediate_decision',
   'results',coalesce(response,'[]'::jsonb));
EXCEPTION WHEN OTHERS OR query_canceled THEN
 PERFORM set_config('acprod.collection_v3_progress_mode',previous_progress_mode,true);
 PERFORM set_config('acprod.collection_v3_wake_decision',previous_wake,true);
 PERFORM set_config('acprod.collection_v3_decision',previous_decision,true);
 PERFORM set_config('lock_timeout',previous_lock_timeout,true);
 RAISE;
END;
$function$;
CREATE OR REPLACE FUNCTION public.ingest_collection_batch_v3(p_batch_id uuid, p_device_id uuid, p_events jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'private', 'extensions', 'pgmq', 'realtime', 'pg_temp'
AS $function$
DECLARE
  v_auth_user_id uuid := auth.uid();
  v_now timestamptz := clock_timestamp();
  v_event_array jsonb;
  v_event_count integer;
  v_payload_bytes integer;
  v_session_id uuid;
  v_source_mode text;
  v_app_version text;
  v_session public.operator_sessions%ROWTYPE;
  v_cell_name text;
  v_machine_name text;
  v_rollout_scope jsonb;
  v_ingress_enabled boolean := false;
  v_broadcast_enabled boolean := false;
  v_queue_name text;
  v_oldest_capture timestamptz;
  v_newest_capture timestamptz;
  v_row record;
  v_message_id bigint;
  v_results jsonb;
  v_inserted_receipts jsonb;
BEGIN
  IF v_auth_user_id IS NULL THEN
    RAISE EXCEPTION 'AUTHENTICATED_EDGE_SESSION_REQUIRED'
      USING ERRCODE = '42501';
  END IF;

  IF p_batch_id IS NULL OR p_device_id IS NULL THEN
    RAISE EXCEPTION 'BATCH_AND_DEVICE_REQUIRED'
      USING ERRCODE = '22023';
  END IF;

  IF jsonb_typeof(p_events) <> 'object'
     OR jsonb_typeof(p_events -> 'events') <> 'array' THEN
    RAISE EXCEPTION 'COLLECTION_BATCH_ENVELOPE_INVALID'
      USING ERRCODE = '22023',
            HINT = 'p_events deve conter operator_session_id, source_mode e events[].';
  END IF;

  v_event_array := p_events -> 'events';
  v_event_count := jsonb_array_length(v_event_array);
  v_payload_bytes := octet_length(p_events::text);

  IF v_event_count < 1 OR v_event_count > 25 THEN
    RAISE EXCEPTION 'COLLECTION_BATCH_SIZE_INVALID'
      USING ERRCODE = '22023',
            DETAIL = format('Eventos recebidos: %s; limite: 25.', v_event_count);
  END IF;

  IF v_payload_bytes > 262144 THEN
    RAISE EXCEPTION 'COLLECTION_BATCH_PAYLOAD_TOO_LARGE'
      USING ERRCODE = '22023',
            DETAIL = format('Payload: %s bytes; limite: 262144.', v_payload_bytes);
  END IF;

  v_session_id := private.try_collection_uuid_v3(p_events ->> 'operator_session_id');
  IF v_session_id IS NULL THEN
    RAISE EXCEPTION 'OPERATOR_SESSION_ID_REQUIRED'
      USING ERRCODE = '42501';
  END IF;

  v_source_mode := lower(coalesce(nullif(btrim(p_events ->> 'source_mode'), ''), 'live'));
  IF v_source_mode NOT IN ('live', 'offline_replay') THEN
    RAISE EXCEPTION 'COLLECTION_SOURCE_MODE_INVALID'
      USING ERRCODE = '22023';
  END IF;

  v_app_version := left(nullif(btrim(p_events ->> 'app_version'), ''), 64);
  v_queue_name := CASE
    WHEN v_source_mode = 'offline_replay' THEN 'collection_replay_v3'
    ELSE 'collection_live_v3'
  END;

  SELECT flag.enabled, flag.rollout_scope
  INTO v_ingress_enabled, v_rollout_scope
  FROM private.collection_pipeline_flags flag
  WHERE flag.flag_name = 'collection_pipeline_v3_ingress';

  IF NOT coalesce(v_ingress_enabled, false) THEN
    RAISE EXCEPTION 'COLLECTION_PIPELINE_V3_INGRESS_DISABLED'
      USING ERRCODE = '55000';
  END IF;

  SELECT coalesce(flag.enabled, false)
  INTO v_broadcast_enabled
  FROM private.collection_pipeline_flags flag
  WHERE flag.flag_name = 'collection_pipeline_v3_broadcast';

  CREATE TEMP TABLE pg_temp.collection_v3_ingress_input (
    ordinal integer PRIMARY KEY,
    client_event_id text,
    raw_value text,
    normalized_value text,
    reader_type text,
    captured_at_client timestamptz,
    device_sequence bigint,
    quantity integer,
    safe_payload jsonb,
    error_code text,
    receipt_id uuid,
    inserted boolean NOT NULL DEFAULT false,
    is_batch_duplicate boolean NOT NULL DEFAULT false,
    queue_message_id bigint
  ) ON COMMIT DROP;

  INSERT INTO pg_temp.collection_v3_ingress_input (
    ordinal,
    client_event_id,
    raw_value,
    normalized_value,
    reader_type,
    captured_at_client,
    device_sequence,
    quantity,
    safe_payload,
    error_code
  )
  WITH parsed AS (
    SELECT
      event.ordinality::integer AS ordinal,
      event.value,
      nullif(btrim(event.value ->> 'client_event_id'), '') AS client_event_id,
      btrim(coalesce(
        event.value ->> 'raw_value',
        event.value ->> 'rawValue',
        event.value ->> 'tag_lida',
        event.value ->> 'tagValue',
        ''
      )) AS raw_value,
      lower(coalesce(
        nullif(btrim(event.value ->> 'reader_type'), ''),
        nullif(btrim(event.value ->> 'readerType'), ''),
        'keyboard_barcode'
      )) AS reader_type,
      private.try_collection_timestamptz_v3(coalesce(
        event.value ->> 'captured_at_client',
        event.value ->> 'created_at_client',
        event.value ->> 'capturedAtClient'
      )) AS captured_at_client,
      private.try_collection_bigint_v3(event.value ->> 'device_sequence') AS device_sequence,
      greatest(1, least(coalesce(
        private.try_collection_bigint_v3(event.value ->> 'quantity'),
        1
      ), 100))::integer AS quantity
    FROM jsonb_array_elements(v_event_array) WITH ORDINALITY AS event(value, ordinality)
  )
  SELECT
    parsed.ordinal,
    parsed.client_event_id,
    parsed.raw_value,
    public.normalize_collection_scan_code(parsed.raw_value),
    parsed.reader_type,
    parsed.captured_at_client,
    parsed.device_sequence,
    parsed.quantity,
    jsonb_strip_nulls(jsonb_build_object(
      'reader_type', parsed.reader_type,
      'quantity', parsed.quantity,
      'source_mode', v_source_mode,
      'app_version', v_app_version
    )),
    CASE
      WHEN parsed.client_event_id IS NULL THEN 'INVALID_CLIENT_EVENT_ID'
      WHEN length(parsed.client_event_id) > 128 THEN 'INVALID_CLIENT_EVENT_ID'
      WHEN parsed.captured_at_client IS NULL THEN 'INVALID_CAPTURED_AT'
      WHEN parsed.captured_at_client > v_now + interval '5 minutes' THEN 'CAPTURED_AT_IN_FUTURE'
      WHEN parsed.device_sequence IS NULL OR parsed.device_sequence < 1 THEN 'INVALID_DEVICE_SEQUENCE'
      WHEN parsed.reader_type NOT IN (
        'keyboard_barcode', 'camera_qrcode', 'camera_barcode', 'manual'
      ) THEN 'INVALID_READER_TYPE'
      WHEN public.normalize_collection_scan_code(parsed.raw_value) IS NULL THEN 'INVALID_CODE_LENGTH'
      ELSE NULL
    END
  FROM parsed;

  UPDATE pg_temp.collection_v3_ingress_input input
  SET error_code = 'CLIENT_EVENT_ID_CONFLICT'
  WHERE input.error_code IS NULL
    AND EXISTS (
      SELECT 1
      FROM pg_temp.collection_v3_ingress_input prior
      WHERE prior.client_event_id = input.client_event_id
        AND prior.ordinal < input.ordinal
        AND prior.error_code IS NULL
        AND (
          prior.raw_value IS DISTINCT FROM input.raw_value
          OR prior.device_sequence IS DISTINCT FROM input.device_sequence
        )
    );

  UPDATE pg_temp.collection_v3_ingress_input input
  SET is_batch_duplicate = true
  WHERE input.error_code IS NULL
    AND EXISTS (
      SELECT 1
      FROM pg_temp.collection_v3_ingress_input prior
      WHERE prior.ordinal < input.ordinal
        AND prior.error_code IS NULL
        AND prior.client_event_id = input.client_event_id
        AND prior.device_sequence = input.device_sequence
        AND prior.raw_value = input.raw_value
    );

  UPDATE pg_temp.collection_v3_ingress_input input
  SET error_code = 'DEVICE_SEQUENCE_CONFLICT'
  WHERE input.error_code IS NULL
    AND EXISTS (
      SELECT 1
      FROM pg_temp.collection_v3_ingress_input prior
      WHERE prior.device_sequence = input.device_sequence
        AND prior.ordinal < input.ordinal
        AND prior.error_code IS NULL
        AND prior.client_event_id IS DISTINCT FROM input.client_event_id
    );

  SELECT min(captured_at_client), max(captured_at_client)
  INTO v_oldest_capture, v_newest_capture
  FROM pg_temp.collection_v3_ingress_input
  WHERE error_code IS NULL;

  ANALYZE pg_temp.collection_v3_ingress_input;

  SELECT session.*
  INTO v_session
  FROM sector_workspace.operator_sessions session
  JOIN LATERAL (SELECT scoped.* FROM sector_workspace.operators scoped WHERE scoped.id = session.operator_id AND scoped.active IS TRUE OFFSET 0) operator_row ON true
  JOIN sector_workspace.profiles profile
    ON profile.id = v_auth_user_id
   AND profile.active IS DISTINCT FROM false
  WHERE session.id = v_session_id
    AND session.auth_user_id = v_auth_user_id
    AND session.device_id = p_device_id::text
    AND session.revoked_at IS NULL
    AND (
      v_oldest_capture IS NULL
      OR v_oldest_capture >= session.started_at - interval '5 minutes'
    )
    AND (
      (
        v_source_mode = 'live'
        AND session.ended_at IS NULL
        AND session.expires_at > v_now
      )
      OR (
        v_source_mode = 'offline_replay'
        AND coalesce(session.sync_grace_until, session.expires_at) > v_now
        AND (
          session.ended_at IS NULL
          OR v_newest_capture IS NULL
          OR session.ended_at >= v_newest_capture
        )
        AND (
          v_newest_capture IS NULL
          OR v_newest_capture <= coalesce(session.ended_at, session.expires_at)
              + interval '5 minutes'
        )
      )
    )
  LIMIT 1;

  IF v_session.id IS NULL THEN
    RAISE EXCEPTION 'OPERATOR_SESSION_INVALID'
      USING ERRCODE = '42501';
  END IF;

  IF v_session.cell_id IS NULL OR v_session.machine_id IS NULL THEN
    RAISE EXCEPTION 'OPERATOR_SESSION_CONTEXT_REQUIRED'
      USING ERRCODE = '42501';
  END IF;

  SELECT cell.name INTO v_cell_name
  FROM sector_workspace.cells cell
  WHERE cell.id = v_session.cell_id
    AND cell.active IS TRUE;

  SELECT machine.name INTO v_machine_name
  FROM sector_workspace.production_machines machine
  WHERE machine.id = v_session.machine_id
    AND machine.active IS TRUE
    AND public.normalize_production_name(machine.cell_name)
        = public.normalize_production_name(v_cell_name);

  IF v_cell_name IS NULL OR v_machine_name IS NULL THEN
    RAISE EXCEPTION 'OPERATOR_SESSION_CONTEXT_INVALID'
      USING ERRCODE = '42501';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM sector_workspace.operator_cell_assignments assignment
    WHERE assignment.operator_id = v_session.operator_id
      AND assignment.cell_id = v_session.cell_id
      AND assignment.active IS TRUE
      AND assignment.valid_from <= coalesce(v_oldest_capture, v_now)
      AND (
        assignment.valid_until IS NULL
        OR assignment.valid_until >= coalesce(v_newest_capture, v_now)
      )
  ) THEN
    RAISE EXCEPTION 'OPERATOR_CELL_UNAUTHORIZED'
      USING ERRCODE = '42501';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM sector_workspace.operator_machine_assignments explicit_assignment
    WHERE explicit_assignment.operator_id = v_session.operator_id
      AND explicit_assignment.active IS TRUE
      AND explicit_assignment.valid_from <= coalesce(v_oldest_capture, v_now)
      AND (
        explicit_assignment.valid_until IS NULL
        OR explicit_assignment.valid_until >= coalesce(v_newest_capture, v_now)
      )
  ) AND NOT EXISTS (
    SELECT 1
    FROM sector_workspace.operator_machine_assignments assignment
    WHERE assignment.operator_id = v_session.operator_id
      AND assignment.machine_id = v_session.machine_id
      AND assignment.active IS TRUE
      AND assignment.valid_from <= coalesce(v_oldest_capture, v_now)
      AND (
        assignment.valid_until IS NULL
        OR assignment.valid_until >= coalesce(v_newest_capture, v_now)
      )
  ) THEN
    RAISE EXCEPTION 'OPERATOR_MACHINE_UNAUTHORIZED'
      USING ERRCODE = '42501';
  END IF;

  IF coalesce(v_rollout_scope, '{}'::jsonb) ? 'device_ids'
     AND NOT (coalesce(v_rollout_scope -> 'device_ids', '[]'::jsonb) ? p_device_id::text) THEN
    RAISE EXCEPTION 'COLLECTION_V3_DEVICE_OUTSIDE_ROLLOUT'
      USING ERRCODE = '42501';
  END IF;

  IF coalesce(v_rollout_scope, '{}'::jsonb) ? 'cell_ids'
     AND NOT (coalesce(v_rollout_scope -> 'cell_ids', '[]'::jsonb) ? v_session.cell_id::text) THEN
    RAISE EXCEPTION 'COLLECTION_V3_CELL_OUTSIDE_ROLLOUT'
      USING ERRCODE = '42501';
  END IF;

  WITH receipt_matches AS MATERIALIZED (
    SELECT input.ordinal AS input_ordinal,existing.*
    FROM pg_temp.collection_v3_ingress_input input
    CROSS JOIN LATERAL (
      SELECT scoped.* FROM sector_workspace.coletas_producao scoped
      WHERE scoped.client_event_id=input.client_event_id OFFSET 0
    ) existing
    WHERE input.error_code IS NULL
  )
  UPDATE pg_temp.collection_v3_ingress_input input
  SET error_code = CASE
    WHEN existing.auth_user_id <> v_auth_user_id THEN 'CLIENT_EVENT_ID_CONFLICT'
    WHEN existing.device_id IS DISTINCT FROM p_device_id::text THEN 'CLIENT_EVENT_ID_CONFLICT'
    WHEN existing.device_sequence IS DISTINCT FROM input.device_sequence THEN 'CLIENT_EVENT_ID_CONFLICT'
    WHEN existing.tag_lida IS DISTINCT FROM input.normalized_value THEN 'CLIENT_EVENT_ID_CONFLICT'
    ELSE input.error_code
  END,
      receipt_id = CASE
        WHEN existing.auth_user_id = v_auth_user_id
         AND existing.device_id IS NOT DISTINCT FROM p_device_id::text
         AND existing.device_sequence IS NOT DISTINCT FROM input.device_sequence
         AND existing.tag_lida IS NOT DISTINCT FROM input.normalized_value
        THEN existing.id
        ELSE input.receipt_id
      END
  FROM receipt_matches existing
  WHERE existing.input_ordinal = input.ordinal
    AND input.error_code IS NULL;

  UPDATE pg_temp.collection_v3_ingress_input input
  SET error_code = 'DEVICE_SEQUENCE_CONFLICT'
  WHERE input.error_code IS NULL
    AND input.receipt_id IS NULL
    AND EXISTS (
      SELECT 1
      FROM LATERAL (
        SELECT scoped.* FROM sector_workspace.coletas_producao scoped
        WHERE scoped.device_id=p_device_id::text AND scoped.device_sequence=input.device_sequence OFFSET 0
      ) existing
      WHERE existing.client_event_id <> input.client_event_id
    );

  PERFORM set_config('acprod.collection_v3_ingress_batch', p_batch_id::text, true);

  WITH inserted AS (
    INSERT INTO public.coletas_producao (
      client_event_id,
      tag_lida,
      timestamp_leitura,
      status_sincronizacao,
      event_kind,
      reader_type,
      device_id,
      device_sequence,
      batch_id,
      batch_sequence,
      payload,
      auth_user_id,
      pipeline_version,
      captured_at_client,
      received_at_db,
      enqueued_at,
      source_mode,
      operator_session_id,
      operator_id,
      cell_id,
      machine_id,
      app_version,
      queue_name
    )
    SELECT
      input.client_event_id,
      input.normalized_value,
      input.captured_at_client,
      'recebida',
      'production_stage',
      input.reader_type,
      p_device_id::text,
      input.device_sequence,
      p_batch_id,
      input.ordinal - 1,
      input.safe_payload,
      v_auth_user_id,
      3,
      input.captured_at_client,
      v_now,
      v_now,
      v_source_mode,
      v_session.id,
      v_session.operator_id,
      v_session.cell_id,
      v_session.machine_id,
      v_app_version,
      v_queue_name
    FROM pg_temp.collection_v3_ingress_input input
    WHERE input.error_code IS NULL
      AND input.receipt_id IS NULL
      AND input.is_batch_duplicate IS FALSE
    ORDER BY input.ordinal
    ON CONFLICT DO NOTHING
    RETURNING id, client_event_id
  )
  SELECT coalesce(jsonb_agg(jsonb_build_object(
    'receipt_id', inserted.id, 'client_event_id', inserted.client_event_id
  )), '[]'::jsonb)
  INTO v_inserted_receipts
  FROM inserted;

  UPDATE pg_temp.collection_v3_ingress_input input
  SET receipt_id = inserted.receipt_id,
      inserted = true
  FROM jsonb_to_recordset(v_inserted_receipts) AS inserted(receipt_id uuid, client_event_id text)
  WHERE inserted.client_event_id = input.client_event_id
    AND input.is_batch_duplicate IS FALSE;

  UPDATE pg_temp.collection_v3_ingress_input duplicate_input
  SET receipt_id = original_input.receipt_id,
      queue_message_id = original_input.queue_message_id
  FROM pg_temp.collection_v3_ingress_input original_input
  WHERE duplicate_input.is_batch_duplicate IS TRUE
    AND duplicate_input.error_code IS NULL
    AND original_input.is_batch_duplicate IS FALSE
    AND original_input.error_code IS NULL
    AND original_input.client_event_id = duplicate_input.client_event_id
    AND original_input.device_sequence = duplicate_input.device_sequence
    AND original_input.raw_value = duplicate_input.raw_value
    AND original_input.receipt_id IS NOT NULL;

  -- Resolve corrida concorrente de idempotência sem reenfileirar o recibo vencedor.
  UPDATE pg_temp.collection_v3_ingress_input input
  SET receipt_id = existing.id,
      error_code = CASE
        WHEN existing.auth_user_id = v_auth_user_id
         AND existing.device_id = p_device_id::text
         AND existing.device_sequence = input.device_sequence
         AND existing.tag_lida = input.normalized_value
        THEN NULL
        ELSE 'IDEMPOTENCY_CONFLICT'
      END
  FROM sector_workspace.coletas_producao existing
  WHERE input.error_code IS NULL
    AND input.receipt_id IS NULL
    AND (
      existing.client_event_id = input.client_event_id
      OR (
        existing.device_id = p_device_id::text
        AND existing.device_sequence = input.device_sequence
      )
    );

  UPDATE pg_temp.collection_v3_ingress_input input
  SET error_code = 'IDEMPOTENCY_CONFLICT'
  WHERE input.error_code IS NULL
    AND input.receipt_id IS NULL;

  FOR v_row IN
    SELECT input.*
    FROM pg_temp.collection_v3_ingress_input input
    WHERE input.inserted IS TRUE
    ORDER BY input.ordinal
  LOOP
    SELECT queued.message_id INTO v_message_id
    FROM pgmq.send(
      v_queue_name,
      jsonb_build_object(
        'receipt_id', v_row.receipt_id,
        'client_event_id', v_row.client_event_id,
        'pipeline_version', 3,
        'source_mode', v_source_mode
      )
    ) AS queued(message_id);

    UPDATE public.coletas_producao receipt
    SET queue_message_id = v_message_id,
        queue_name = v_queue_name,
        enqueued_at = v_now,
        updated_at = v_now
    WHERE receipt.id = v_row.receipt_id;

    UPDATE pg_temp.collection_v3_ingress_input
    SET queue_message_id = v_message_id
    WHERE ordinal = v_row.ordinal;

    IF v_broadcast_enabled
       AND current_setting('acprod.collection_v3_progress_mode', true) IS DISTINCT FROM 'final_only'
       AND to_regprocedure('realtime.send(jsonb,text,text,boolean)') IS NOT NULL THEN
      PERFORM realtime.send(
        jsonb_build_object(
          'client_event_id', v_row.client_event_id,
          'state', 'DATABASE_ACKNOWLEDGED',
          'received_at_db', v_now,
          'queue_status', 'enqueued'
        ),
        'collection.received',
        'collection:device:' || p_device_id::text,
        true
      );
    END IF;
  END LOOP;

  SELECT jsonb_agg(
    jsonb_build_object(
      'client_event_id', input.client_event_id,
      'persisted', input.receipt_id IS NOT NULL AND input.error_code IS NULL,
      'duplicate_receipt', input.receipt_id IS NOT NULL AND input.inserted IS FALSE,
      'received_at_db', receipt.received_at_db,
      'queue_status', CASE
        WHEN input.error_code IS NOT NULL THEN 'rejected'
        WHEN input.inserted IS TRUE THEN 'enqueued'
        ELSE coalesce(receipt.status_sincronizacao, 'received')
      END,
      'error_code', input.error_code
    ) ORDER BY input.ordinal
  )
  INTO v_results
  FROM pg_temp.collection_v3_ingress_input input
  LEFT JOIN LATERAL (SELECT scoped.* FROM sector_workspace.coletas_producao scoped WHERE scoped.id = input.receipt_id OFFSET 0) receipt ON true;

  RETURN jsonb_build_object(
    'batch_id', p_batch_id,
    'device_id', p_device_id,
    'received_at_db', v_now,
    'results', coalesce(v_results, '[]'::jsonb)
  );
END;
$function$;
CREATE OR REPLACE FUNCTION public.normalize_collection_event_time()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE v_received timestamptz := COALESCE(NEW.server_received_at, NEW.created_at, clock_timestamp());
BEGIN
  IF NEW.occurred_at IS NULL THEN
    IF NEW.created_at_client IS NOT NULL AND NEW.created_at_client <= v_received + interval '5 minutes' AND NEW.created_at_client >= v_received - interval '32 hours' THEN
      NEW.occurred_at := NEW.created_at_client; NEW.timestamp_adjusted := false;
    ELSE
      NEW.occurred_at := v_received; NEW.timestamp_adjusted := NEW.created_at_client IS NOT NULL;
    END IF;
  END IF;
  RETURN NEW;
END; $function$;
CREATE OR REPLACE FUNCTION public.normalize_collection_scan_code(p_value text)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE STRICT
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
  WITH normalized AS (
    SELECT regexp_replace(p_value, '[^0-9]', '', 'g') AS digits
  )
  SELECT CASE
    WHEN digits ~ '^[0-9]{8}$' THEN digits
    ELSE NULL
  END
  FROM normalized;
$function$;
CREATE OR REPLACE FUNCTION public.normalize_production_name(p_value text)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE PARALLEL SAFE
 SET search_path TO ''
AS $function$
  select regexp_replace(
    translate(
      lower(trim(coalesce(p_value, ''))),
      'áàâãäéèêëíìîïóòôõöúùûüç',
      'aaaaaeeeeiiiiooooouuuuc'
    ),
    '[^a-z0-9]+',
    '',
    'g'
  );
$function$;
CREATE OR REPLACE FUNCTION public.normalize_replacement_step_code(p_value text)
 RETURNS text
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_value text := lower(trim(COALESCE(p_value, '')));
  v_code text;
BEGIN
  IF v_value = '' THEN RETURN NULL; END IF;

  SELECT rs.code
  INTO v_code
  FROM public.routing_steps rs
  WHERE lower(rs.code) = v_value OR lower(rs.name) = v_value
  ORDER BY rs.sequence NULLS LAST
  LIMIT 1;

  IF v_code IS NOT NULL THEN RETURN v_code; END IF;

  RETURN CASE
    WHEN v_value IN ('corte', 'cut') THEN 'cut'
    WHEN v_value IN ('borda', 'bordo', 'edge') THEN 'edge'
    WHEN v_value IN ('usinagem', 'cnc') THEN 'cnc'
    WHEN v_value IN ('furação', 'furacao', 'drill') THEN 'drill'
    WHEN v_value IN ('marcenaria', 'joinery') THEN 'joinery'
    WHEN v_value IN ('separação', 'separacao', 'separation') THEN 'separation'
    WHEN v_value IN ('embalagem', 'packaging') THEN 'packaging'
    WHEN v_value IN ('expedição', 'expedicao', 'shipping') THEN 'shipping'
    ELSE regexp_replace(v_value, '[^a-z0-9_]+', '_', 'g')
  END;
END;
$function$;
CREATE OR REPLACE FUNCTION public.normalize_route_step_code(p_value text)
 RETURNS text
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE v_value text := lower(btrim(COALESCE(p_value, ''))); v_code text;
BEGIN
  IF v_value = '' THEN RETURN NULL; END IF;
  SELECT step.code INTO v_code FROM public.routing_steps step
  WHERE step.active IS DISTINCT FROM false AND (lower(btrim(step.code)) = v_value OR lower(btrim(step.name)) = v_value)
  ORDER BY step.sequence NULLS LAST, step.created_at LIMIT 1;
  RETURN COALESCE(v_code, CASE
      WHEN v_value IN ('borda', 'bordo') THEN 'edge'
      WHEN v_value IN ('usinagem', 'usinagem cnc') THEN 'cnc'
      WHEN v_value IN ('furacao', 'furação') THEN 'drill'
      WHEN v_value = 'corte' THEN 'cut'
      WHEN v_value = 'marcenaria' THEN 'joinery'
      WHEN v_value IN ('separacao', 'separação') THEN 'separation'
      WHEN v_value = 'embalagem' THEN 'packaging'
      ELSE v_value END);
END; $function$;
CREATE OR REPLACE FUNCTION public.piece_requires_routing_step(p_step_code text, p_route_steps text[], p_requires_cut boolean, p_requires_edge boolean, p_requires_cnc boolean, p_requires_joinery boolean, p_requires_separation boolean, p_requires_packaging boolean)
 RETURNS boolean
 LANGUAGE sql
 IMMUTABLE PARALLEL SAFE
 SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT CASE
    WHEN cardinality(COALESCE(p_route_steps, ARRAY[]::text[])) > 0
      THEN p_step_code = ANY(p_route_steps)
    WHEN p_step_code = 'cut' THEN COALESCE(p_requires_cut, true)
    WHEN p_step_code = 'edge' THEN COALESCE(p_requires_edge, false)
    WHEN p_step_code IN ('cnc', 'drill') THEN COALESCE(p_requires_cnc, false)
    WHEN p_step_code = 'joinery' THEN COALESCE(p_requires_joinery, false)
    WHEN p_step_code = 'separation' THEN COALESCE(p_requires_separation, true)
    WHEN p_step_code = 'packaging' THEN COALESCE(p_requires_packaging, true)
    WHEN p_step_code = 'shipping' THEN true
    ELSE false
  END;
$function$;
CREATE OR REPLACE FUNCTION public.process_coleta_producao_ingress()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'private', 'extensions', 'pg_temp'
AS $function$
DECLARE
  v_auth_user_id uuid := auth.uid();
  v_token text;
  v_payload jsonb;
  v_now timestamptz := clock_timestamp();
BEGIN
  IF v_auth_user_id IS NULL THEN
    RAISE EXCEPTION 'AUTHENTICATED_EDGE_SESSION_REQUIRED'
      USING ERRCODE = '42501',
            HINT = 'Autentique o equipamento antes de enviar a coleta.';
  END IF;

  IF NEW.auth_user_id IS NOT NULL AND NEW.auth_user_id <> v_auth_user_id THEN
    RAISE EXCEPTION 'COLLECTION_INGRESS_USER_MISMATCH'
      USING ERRCODE = '42501';
  END IF;

  v_payload := coalesce(NEW.payload, '{}'::jsonb);

  IF NEW.pipeline_version = 3 THEN
    IF current_setting('acprod.collection_v3_ingress_batch', true)
       IS DISTINCT FROM NEW.batch_id::text THEN
      RAISE EXCEPTION 'COLLECTION_V3_RPC_REQUIRED'
        USING ERRCODE = '42501',
              HINT = 'Use ingest_collection_batch_v3 para eventos pipeline_version=3.';
    END IF;

    NEW.id := coalesce(NEW.id, gen_random_uuid());
    NEW.auth_user_id := v_auth_user_id;
    NEW.client_event_id := btrim(NEW.client_event_id);
    NEW.tag_lida := btrim(NEW.tag_lida);
    NEW.event_kind := 'production_stage';
    NEW.reader_type := lower(coalesce(nullif(btrim(NEW.reader_type), ''), 'keyboard_barcode'));
    NEW.status_sincronizacao := 'recebida';
    NEW.resultado := NULL;
    NEW.erro := NULL;
    NEW.retryable := false;
    NEW.server_received_at := v_now;
    NEW.received_at_db := v_now;
    NEW.enqueued_at := v_now;
    NEW.processado_em := NULL;
    NEW.processing_duration_ms := NULL;
    NEW.queue_delay_ms := NULL;
    NEW.attempt_count := 0;
    NEW.next_attempt_at := v_now;
    NEW.lease_expires_at := NULL;
    NEW.worker_id := NULL;
    NEW.last_error_code := NULL;
    NEW.last_error_at := NULL;
    NEW.updated_at := v_now;
    NEW.payload := v_payload
      - 'operatorSessionToken'
      - 'operator_session_token'
      - 'session_token'
      - 'jwt'
      - 'access_token';
    RETURN NEW;
  END IF;

  v_token := coalesce(
    nullif(btrim(v_payload ->> 'operatorSessionToken'), ''),
    nullif(btrim(v_payload ->> 'operator_session_token'), ''),
    nullif(btrim(v_payload ->> 'session_token'), '')
  );

  IF v_token IS NULL THEN
    RAISE EXCEPTION 'OPERATOR_SESSION_REQUIRED'
      USING ERRCODE = '42501',
            HINT = 'Faça o login operacional antes de coletar.';
  END IF;

  NEW.id := coalesce(NEW.id, gen_random_uuid());
  NEW.auth_user_id := v_auth_user_id;
  NEW.client_event_id := btrim(NEW.client_event_id);
  NEW.tag_lida := btrim(NEW.tag_lida);
  NEW.event_kind := 'production_stage';
  NEW.reader_type := lower(coalesce(nullif(btrim(NEW.reader_type), ''), 'keyboard_barcode'));
  NEW.status_sincronizacao := 'recebida';
  NEW.resultado := NULL;
  NEW.erro := NULL;
  NEW.retryable := false;
  NEW.server_received_at := v_now;
  NEW.received_at_db := v_now;
  NEW.enqueued_at := v_now;
  NEW.processado_em := NULL;
  NEW.processing_duration_ms := NULL;
  NEW.queue_delay_ms := NULL;
  NEW.attempt_count := 0;
  NEW.next_attempt_at := v_now;
  NEW.lease_expires_at := NULL;
  NEW.worker_id := NULL;
  NEW.last_error_code := NULL;
  NEW.last_error_at := NULL;
  NEW.updated_at := v_now;
  NEW.payload := v_payload
    - 'operatorSessionToken'
    - 'operator_session_token'
    - 'session_token';

  INSERT INTO private.coleta_producao_credentials (
    coleta_id, auth_user_id, session_token, created_at, expires_at
  ) VALUES (
    NEW.id, v_auth_user_id, v_token, v_now, v_now + interval '2 days'
  )
  ON CONFLICT (coleta_id) DO UPDATE
  SET auth_user_id = excluded.auth_user_id,
      session_token = excluded.session_token,
      created_at = excluded.created_at,
      expires_at = excluded.expires_at;

  RETURN NEW;
END;
$function$;
CREATE OR REPLACE FUNCTION public.production_metric_unit_for_cell(p_cell text DEFAULT NULL::text, p_step text DEFAULT NULL::text, p_operation text DEFAULT NULL::text)
 RETURNS text
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO 'pg_catalog', 'public', 'extensions'
AS $function$
DECLARE
  v_text text := lower(concat_ws(' ', p_cell, p_step, p_operation));
BEGIN
  IF v_text ILIKE '%corte%' OR v_text ILIKE '%seccion%' THEN
    RETURN 'sheets';
  END IF;
  IF v_text ILIKE '%bord%' OR v_text ILIKE '%coladeira%' THEN
    RETURN 'meters';
  END IF;
  IF v_text ILIKE '%usin%' OR v_text ILIKE '%fura%' OR v_text ILIKE '%cnc%' THEN
    RETURN 'pieces';
  END IF;
  IF v_text ILIKE '%marcen%' OR v_text ILIKE '%embalag%' OR v_text ILIKE '%expedi%' THEN
    RETURN 'pieces';
  END IF;
  RETURN 'pieces';
END;
$function$;
CREATE OR REPLACE FUNCTION public.production_metric_unit_label(p_unit text)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO 'pg_catalog', 'public', 'extensions'
AS $function$
  SELECT CASE p_unit
    WHEN 'sheets' THEN 'chapas'
    WHEN 'meters' THEN 'metros'
    WHEN 'covers' THEN 'capas'
    ELSE 'peças'
  END
$function$;
CREATE OR REPLACE FUNCTION public.production_piece_accounting_for_scope(p_batch_id uuid, p_lot_id uuid)
 RETURNS TABLE(root_piece_id uuid, leaf_piece_id uuid, effective_piece_id uuid, open_replacement_id uuid, open_replacement_status text, replacement_pending boolean, replacement_depth integer)
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'pg_catalog', 'public'
AS $function$BEGIN
  -- The SQL and invoker privileges are unchanged. EXECUTE plans with the
  -- actual lot/batch parameters instead of scanning every lot for nullable filters.
  RETURN QUERY EXECUTE $bound_scope$ WITH RECURSIVE roots AS MATERIALIZED (
  SELECT piece.id FROM sector_workspace.production_pieces piece
  WHERE COALESCE(piece.is_replacement,false) IS FALSE
    AND ($1 IS NULL OR piece.pcp_import_batch_id=$1)
    AND ($2 IS NULL OR piece.lot_id=$2)
), roots_with_orders AS MATERIALIZED (
  -- Only exceptional roots need chain traversal. The EXISTS observes the
  -- same invoker/RLS snapshot as every subsequent replacement lookup.
  SELECT root.id FROM roots root WHERE EXISTS (
    SELECT 1 FROM sector_workspace.replacement_orders replacement
    WHERE replacement.original_piece_id=root.id
  )
), replacement_chain AS (
         SELECT piece.id AS root_piece_id,
            piece.id AS leaf_piece_id,
            NULL::text AS incoming_order_status,
            ARRAY[piece.id] AS visited_piece_ids,
            0 AS replacement_depth
           FROM roots_with_orders piece
        UNION ALL
         SELECT chain.root_piece_id,
            next_order.replacement_piece_id,
            next_order.status,
            chain.visited_piece_ids || next_order.replacement_piece_id,
            chain.replacement_depth + 1
           FROM replacement_chain chain
             JOIN LATERAL ( SELECT replacement.replacement_piece_id,
                    replacement.status
                   FROM sector_workspace.replacement_orders replacement
                  WHERE replacement.original_piece_id = chain.leaf_piece_id AND replacement.status <> 'cancelled'::text AND replacement.replacement_piece_id IS NOT NULL
                  ORDER BY (COALESCE(replacement.updated_at, replacement.created_at)) DESC, replacement.id DESC
                 LIMIT 1) next_order ON true
          WHERE chain.replacement_depth < 16 AND NOT (next_order.replacement_piece_id = ANY (chain.visited_piece_ids))
        ), latest_leaf AS (
         SELECT DISTINCT ON (chain.root_piece_id) chain.root_piece_id,
            chain.leaf_piece_id,
            chain.incoming_order_status,
            chain.replacement_depth
           FROM replacement_chain chain
          ORDER BY chain.root_piece_id, chain.replacement_depth DESC
        ), resolved AS (
         SELECT leaf.root_piece_id,
            leaf.leaf_piece_id,
            leaf.incoming_order_status,
            leaf.replacement_depth,
            pending_order.id AS pending_order_id,
            pending_order.status AS pending_order_status
           FROM latest_leaf leaf
             LEFT JOIN LATERAL ( SELECT replacement.id,
                    replacement.status
                   FROM sector_workspace.replacement_orders replacement
                  WHERE replacement.original_piece_id = leaf.leaf_piece_id AND (replacement.status = ANY (ARRAY['requested'::text, 'under_review'::text, 'approved'::text, 'released'::text, 'in_production'::text])) AND replacement.replacement_piece_id IS NULL
                  ORDER BY replacement.created_at DESC, replacement.id DESC
                 LIMIT 1) pending_order ON true
        )
 SELECT root_piece_id,
    leaf_piece_id,
        CASE
            WHEN pending_order_id IS NULL THEN leaf_piece_id
            ELSE NULL::uuid
        END AS effective_piece_id,
    pending_order_id AS open_replacement_id,
    COALESCE(pending_order_status, incoming_order_status) AS open_replacement_status,
    pending_order_id IS NOT NULL OR COALESCE(incoming_order_status, 'completed'::text) <> 'completed'::text AS replacement_pending,
    replacement_depth
   FROM resolved
UNION ALL
SELECT root.id,root.id,root.id,NULL::uuid,NULL::text,false,0
FROM roots root WHERE NOT EXISTS (
  SELECT 1 FROM roots_with_orders exceptional WHERE exceptional.id=root.id
);$bound_scope$
    USING p_batch_id, p_lot_id;
END;
$function$;
CREATE OR REPLACE FUNCTION public.reconcile_general_lot_completion(p_batch_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_progress jsonb;
  v_batch_completed boolean;
  v_total_operations integer := 0;
  v_completed_operations integer := 0;
  v_completed_parts integer := 0;
begin
  if p_batch_id is null then return; end if;

  v_progress := public.get_lot_route_stage_progress(p_batch_id);
  v_batch_completed := coalesce((v_progress->>'batch_completed')::boolean, false);

  with lot_progress as (
    select lot.id,
           not exists (
             select 1 from jsonb_array_elements(coalesce(v_progress->'lot_stages'->(lot.id::text), '[]'::jsonb)) stage(value)
             where coalesce((stage.value->>'required_pieces')::integer, 0) > 0
               and coalesce((stage.value->>'remaining_pieces')::integer, 0) > 0
           ) as is_complete
    from sector_workspace.production_lots lot
    where lot.pcp_import_batch_id = p_batch_id
  )
  update public.production_lots lot
  set status = 'closed', current_status = 'completed', current_stage = 'completed',
      current_step = 'completed', progress_percent = 100,
      produced_quantity = coalesce(nullif(lot.planned_quantity, 0), lot.produced_quantity),
      approved_quantity = coalesce(nullif(lot.planned_quantity, 0), lot.approved_quantity),
      pending_quantity = 0, actual_end = coalesce(lot.actual_end, now()),
      closed_at = coalesce(lot.closed_at, now()), updated_at = now()
  from lot_progress progress
  where lot.id = progress.id and progress.is_complete
    and lot.status not in ('closed', 'shipped', 'cancelled');

  select coalesce(sum((stage.value->>'required_pieces')::integer), 0),
         coalesce(sum((stage.value->>'effective_completed_pieces')::integer), 0)
    into v_total_operations, v_completed_operations
  from jsonb_array_elements(coalesce(v_progress->'batch_stages', '[]'::jsonb)) stage(value);

  select coalesce(sum(case when lot.status in ('closed', 'shipped')
    then coalesce(nullif(lot.planned_quantity, 0), 0) else 0 end), 0)::integer
  into v_completed_parts
  from sector_workspace.production_lots lot where lot.pcp_import_batch_id = p_batch_id;

  update public.promob_import_batches batch
  set completed_operations = v_completed_operations,
      total_operations = greatest(coalesce(batch.total_operations, 0), v_total_operations),
      progress_percent = case when v_total_operations > 0 then round((100.0 * v_completed_operations / v_total_operations)::numeric, 2) else batch.progress_percent end,
      completed_parts = case when v_batch_completed then coalesce(batch.total_parts, v_completed_parts) else greatest(coalesce(batch.completed_parts, 0), least(v_completed_parts, coalesce(batch.total_parts, v_completed_parts))) end,
      pending_parts = case when v_batch_completed then 0 else greatest(coalesce(batch.total_parts, 0) - greatest(coalesce(batch.completed_parts, 0), v_completed_parts), 0) end
  where batch.id = p_batch_id;
end;
$function$;
CREATE OR REPLACE FUNCTION public.reconcile_replacement_piece_trail(p_piece_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_piece public.production_pieces%rowtype;
  v_route text[] := '{}'::text[];
  v_completed text[] := '{}'::text[];
  v_next_step text;
  v_is_complete boolean := false;
begin
  if p_piece_id is null then return; end if;

  select * into v_piece from sector_workspace.production_pieces where id = p_piece_id and is_replacement is true for no key update;
  if v_piece.id is null or coalesce(v_piece.is_replacement, false) is false then return; end if;

  select coalesce(array_agg(route.step_code order by route.first_position), '{}'::text[])
    into v_route
  from (
    select normalized.step_code, min(normalized.position) as first_position
    from (
      select public.normalize_replacement_step_code(source.raw_step) as step_code, source.position
      from unnest(coalesce(v_piece.route_steps, '{}'::text[])) with ordinality as source(raw_step, position)
    ) normalized
    where normalized.step_code is not null
    group by normalized.step_code
  ) route;

  if cardinality(v_route) = 0 then return; end if;

  select coalesce(array_agg(route.step_code order by route.position), '{}'::text[])
    into v_completed
  from unnest(v_route) with ordinality as route(step_code, position)
  where exists (
    select 1 from sector_workspace.production_stage_readings reading
    where reading.piece_id = v_piece.id and reading.status = 'approved'
      and public.normalize_replacement_step_code(reading.step_name) = route.step_code
  );

  select route.step_code into v_next_step
  from unnest(v_route) with ordinality as route(step_code, position)
  where not (route.step_code = any(v_completed))
  order by route.position limit 1;

  v_is_complete := v_next_step is null;

  update public.production_pieces
  set completed_steps = v_completed, current_stage = coalesce(v_next_step, 'Concluída'),
      status = case when v_is_complete then 'completed' else 'in_progress' end,
      production_status = case when v_is_complete then 'completed' else 'approved' end,
      replacement_status = case when v_is_complete then 'replaced' else 'in_production' end,
      updated_at = now()
  where id = v_piece.id;

  update public.replacement_orders
  set status = case when v_is_complete then 'completed' else 'in_production' end,
      completed_at = case when v_is_complete then coalesce(completed_at, now()) else null end,
      updated_at = now()
  where replacement_piece_id = v_piece.id and status <> 'cancelled';

  update public.production_pieces original
  set replacement_status = case when v_is_complete then 'replaced' else 'in_production' end,
      status = case when v_is_complete then 'replaced' else original.status end,
      updated_at = now()
  where original.id = v_piece.original_piece_id;

  perform public.reconcile_general_lot_completion(v_piece.pcp_import_batch_id);
end;
$function$;
CREATE OR REPLACE FUNCTION public.refresh_pcp_batch_progress(p_batch_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_total_parts bigint := 0;
  v_completed_parts bigint := 0;
  v_total_operations bigint := 0;
  v_completed_operations bigint := 0;
  v_progress numeric(5,2) := 0;
BEGIN
  IF p_batch_id IS NULL THEN
    RETURN NULL;
  END IF;

  SELECT
    count(*),
    count(*) FILTER (WHERE p.status IN ('completed','packed','inspected','ready_for_shipping','shipped')),
    COALESCE(sum(cardinality(COALESCE(p.route_steps, '{}'::text[]))), 0),
    COALESCE(sum(cardinality(ARRAY(
      SELECT DISTINCT step
      FROM unnest(COALESCE(p.route_steps, '{}'::text[])) AS step
      WHERE step = ANY(COALESCE(p.completed_steps, '{}'::text[]))
    ))), 0)
  INTO v_total_parts, v_completed_parts, v_total_operations, v_completed_operations
  FROM public.production_pieces p
  WHERE p.pcp_import_batch_id = p_batch_id
    AND p.status NOT IN ('cancelled','replaced');

  v_progress := CASE
    WHEN v_total_operations > 0
      THEN ROUND((v_completed_operations::numeric / v_total_operations::numeric) * 100, 2)
    WHEN v_total_parts > 0
      THEN ROUND((v_completed_parts::numeric / v_total_parts::numeric) * 100, 2)
    ELSE 0
  END;

  UPDATE public.promob_import_batches
  SET total_parts = v_total_parts,
      completed_parts = v_completed_parts,
      pending_parts = GREATEST(v_total_parts - v_completed_parts, 0),
      total_operations = v_total_operations,
      completed_operations = v_completed_operations,
      progress_percent = LEAST(GREATEST(v_progress, 0), 100)
  WHERE id = p_batch_id;

  RETURN jsonb_build_object(
    'batch_id', p_batch_id,
    'total_parts', v_total_parts,
    'completed_parts', v_completed_parts,
    'pending_parts', GREATEST(v_total_parts - v_completed_parts, 0),
    'total_operations', v_total_operations,
    'completed_operations', v_completed_operations,
    'progress_percent', LEAST(GREATEST(v_progress, 0), 100)
  );
END;
$function$;
CREATE OR REPLACE FUNCTION public.resolve_production_stage_for_cell(p_cell_id uuid DEFAULT NULL::uuid, p_cell_name text DEFAULT NULL::text)
 RETURNS text
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
declare
  v_normalized text := public.normalize_production_name(p_cell_name);
  v_step_code text;
begin
  if p_cell_id is not null then
    select step.code
      into v_step_code
    from public.routing_steps step
    where step.cell_id = p_cell_id
      and coalesce(step.active, true)
    order by step.sequence nulls last
    limit 1;

    if v_step_code is not null then
      return v_step_code;
    end if;
  end if;

  select step.code
    into v_step_code
  from public.routing_steps step
  where coalesce(step.active, true)
    and (
      public.normalize_production_name(step.code) = v_normalized
      or public.normalize_production_name(step.name) = v_normalized
    )
  order by step.sequence nulls last
  limit 1;

  return coalesce(v_step_code, public.canonical_production_stage_name(p_cell_name));
end;
$function$;
CREATE OR REPLACE FUNCTION public.reverse_production_entry_after_rejection()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_entry_id uuid;
BEGIN
  IF NEW.status <> 'pending_review' OR OLD.status <> 'approved' THEN RETURN NEW; END IF;
  v_entry_id := NEW.production_entry_id;
  IF v_entry_id IS NULL THEN
    SELECT production_entry_id INTO v_entry_id
    FROM sector_workspace.production_collection_events
    WHERE reading_id = NEW.id
    ORDER BY created_at DESC LIMIT 1;
  END IF;
  IF v_entry_id IS NOT NULL THEN
    UPDATE public.production_entries
    SET approval_status = 'reversed',
        correction_reason = COALESCE(NULLIF(correction_reason, ''),
          'Estorno automático: leitura colocada em revisão por reprovação'),
        corrected_by = COALESCE(NULLIF(corrected_by, ''), 'quality_rejection'),
        corrected_at = COALESCE(corrected_at, now())
    WHERE id = v_entry_id
      AND approval_status IS DISTINCT FROM 'reversed';
  END IF;
  RETURN NEW;
END;
$function$;
CREATE OR REPLACE FUNCTION public.select_route_template_for_piece(p_piece production_pieces)
 RETURNS uuid
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public', 'extensions'
AS $function$
DECLARE
  v_template_id uuid;
  v_product_type text;
BEGIN
  -- Determina a categoria do roteiro com base nas flags de processo
  IF p_piece.requires_joinery = true THEN
    IF p_piece.requires_cnc = true THEN
      v_product_type := 'custom_refined';
    ELSE
      v_product_type := 'special_joinery';
    END IF;
  ELSE
    IF p_piece.requires_cnc = true THEN
      v_product_type := 'cnc';
    ELSIF p_piece.requires_edge = true THEN
      v_product_type := 'edge';
    ELSE
      v_product_type := 'standard';
    END IF;
  END IF;

  -- Tenta buscar o último roteiro ativo desse tipo
  SELECT id INTO v_template_id FROM public.route_templates
  WHERE product_type = v_product_type AND active = true
  ORDER BY created_at DESC LIMIT 1;

  -- Fallback para qualquer roteiro ativo se não localizar o tipo específico
  IF v_template_id IS NULL THEN
    SELECT id INTO v_template_id FROM public.route_templates
    WHERE active = true
    ORDER BY created_at ASC LIMIT 1;
  END IF;

  RETURN v_template_id;
END;
$function$;
CREATE OR REPLACE FUNCTION public.snapshot_operator_name()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  IF NEW.operator_id IS NOT NULL AND NULLIF(NEW.operator_name_snapshot, '') IS NULL THEN
    SELECT name INTO NEW.operator_name_snapshot
    FROM sector_workspace.operators
    WHERE id = NEW.operator_id;
  END IF;
  RETURN NEW;
END;
$function$;
CREATE OR REPLACE FUNCTION public.sync_pcp_batch_progress_from_piece()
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
$function$;
CREATE OR REPLACE FUNCTION public.sync_production_lot_stage_aggregate()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_old_is_approved boolean := false;
  v_new_is_approved boolean := false;
  v_same_fact boolean := false;
BEGIN
  IF TG_OP IN ('UPDATE', 'DELETE') THEN
    v_old_is_approved :=
      OLD.status = 'approved'
      AND OLD.lot_id IS NOT NULL
      AND NULLIF(btrim(OLD.step_name), '') IS NOT NULL;
  END IF;

  IF TG_OP IN ('INSERT', 'UPDATE') THEN
    v_new_is_approved :=
      NEW.status = 'approved'
      AND NEW.lot_id IS NOT NULL
      AND NULLIF(btrim(NEW.step_name), '') IS NOT NULL;
  END IF;

  IF TG_OP = 'UPDATE' AND v_old_is_approved AND v_new_is_approved THEN
    v_same_fact :=
      OLD.lot_id = NEW.lot_id
      AND lower(btrim(OLD.step_name)) = lower(btrim(NEW.step_name))
      AND OLD.quantity = NEW.quantity;
  END IF;

  IF v_old_is_approved AND NOT v_same_fact THEN
    UPDATE public.production_lot_stage_aggregates
    SET approved_count = GREATEST(approved_count - GREATEST(OLD.quantity, 1), 0),
        updated_at = now()
    WHERE lot_id = OLD.lot_id
      AND step_code = lower(btrim(OLD.step_name));
  END IF;

  IF v_new_is_approved AND NOT v_same_fact THEN
    INSERT INTO public.production_lot_stage_aggregates (
      lot_id,
      step_code,
      approved_count,
      last_reading_id,
      last_event_at,
      updated_at
    )
    VALUES (
      NEW.lot_id,
      lower(btrim(NEW.step_name)),
      GREATEST(NEW.quantity, 1),
      NEW.id,
      NEW.created_at,
      now()
    )
    ON CONFLICT (lot_id, step_code) DO UPDATE
    SET approved_count =
          public.production_lot_stage_aggregates.approved_count
          + EXCLUDED.approved_count,
        last_reading_id = EXCLUDED.last_reading_id,
        last_event_at = EXCLUDED.last_event_at,
        updated_at = now();
  END IF;

  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END;
$function$;
CREATE OR REPLACE FUNCTION public.sync_reading_to_event()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public', 'extensions'
AS $function$
DECLARE
  v_piece_id uuid;
  v_tcode text;
  v_notes text;
BEGIN
  IF NEW.piece_id IS NOT NULL THEN
    SELECT
      p.id,
      COALESCE(NULLIF(NEW.piece_code, ''), NULLIF(NEW.tag_value, ''), p.traceability_code)
    INTO v_piece_id, v_tcode
    FROM sector_workspace.production_pieces p
    WHERE p.id = NEW.piece_id
    LIMIT 1;
  END IF;

  IF v_piece_id IS NULL AND NEW.item_id IS NOT NULL THEN
    SELECT
      p.id,
      COALESCE(NULLIF(NEW.piece_code, ''), NULLIF(NEW.tag_value, ''), p.traceability_code)
    INTO v_piece_id, v_tcode
    FROM sector_workspace.production_pieces p
    WHERE p.legacy_production_lot_item_id = NEW.item_id
    ORDER BY
      CASE WHEN p.id = NEW.piece_id THEN 0 ELSE 1 END,
      CASE WHEN COALESCE(p.is_replacement, false) THEN 0 ELSE 1 END,
      p.updated_at DESC,
      p.created_at DESC
    LIMIT 1;
  END IF;

  IF NEW.entry_type = 'baixa_reposicao' OR NEW.event_type = 'replacement_approval' THEN
    v_notes := 'Baixa por reposição';
  ELSE
    v_notes := 'Sincronizado via leitura legada';
  END IF;

  IF v_piece_id IS NOT NULL THEN
    INSERT INTO public.production_events (
      piece_id, traceability_code, production_order_id, lot_id,
      event_type, from_stage, to_stage, cell_name, device_id,
      operator_id, event_status, reading_source, barcode_raw_value,
      notes, legacy_stage_reading_id, created_at
    ) VALUES (
      v_piece_id, v_tcode, NEW.production_order_id, NEW.lot_id,
      'stage_advance', NULL, NEW.step_name, NEW.cell_name, NEW.reader_id,
      NEW.operator_id,
      CASE WHEN NEW.status = 'approved' THEN 'accepted' ELSE 'rejected' END,
      NEW.reader_type, NEW.tag_value, v_notes, NEW.id, NEW.created_at
    );
  END IF;

  RETURN NEW;
END;
$function$;
CREATE OR REPLACE FUNCTION public.sync_realtime_counter_from_stage_reading()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_unit text;
  v_label text;
  v_rejected numeric := 0;
  v_blocked numeric := 0;
  v_pending numeric := 0;
  v_qty numeric;
BEGIN
  IF TG_OP IN ('UPDATE', 'DELETE') AND OLD.status <> 'approved' THEN
    v_qty := GREATEST(COALESCE(OLD.quantity, 1), 1);
    v_unit := public.production_metric_unit_for_cell(OLD.cell_name, OLD.step_name, OLD.operation_name);
    v_label := public.production_metric_unit_label(v_unit);
    v_rejected := CASE WHEN OLD.status = 'rejected' THEN -v_qty ELSE 0 END;
    v_blocked := CASE WHEN OLD.status IN ('blocked', 'duplicated') THEN -v_qty ELSE 0 END;
    v_pending := CASE WHEN OLD.status = 'pending_review' THEN -v_qty ELSE 0 END;

    PERFORM public.adjust_production_realtime_counter(
      OLD.date, OLD.lot_id, OLD.lot_code, OLD.load_number, OLD.order_number,
      OLD.customer_name, OLD.environment_name, OLD.cell_name, OLD.machine_id, OLD.machine_name,
      v_unit, v_label, 0, 0, v_rejected, v_blocked, v_pending
    );
  END IF;

  IF TG_OP IN ('INSERT', 'UPDATE') AND NEW.status <> 'approved' THEN
    v_qty := GREATEST(COALESCE(NEW.quantity, 1), 1);
    v_unit := public.production_metric_unit_for_cell(NEW.cell_name, NEW.step_name, NEW.operation_name);
    v_label := public.production_metric_unit_label(v_unit);
    v_rejected := CASE WHEN NEW.status = 'rejected' THEN v_qty ELSE 0 END;
    v_blocked := CASE WHEN NEW.status IN ('blocked', 'duplicated') THEN v_qty ELSE 0 END;
    v_pending := CASE WHEN NEW.status = 'pending_review' THEN v_qty ELSE 0 END;

    PERFORM public.adjust_production_realtime_counter(
      NEW.date, NEW.lot_id, NEW.lot_code, NEW.load_number, NEW.order_number,
      NEW.customer_name, NEW.environment_name, NEW.cell_name, NEW.machine_id, NEW.machine_name,
      v_unit, v_label, 0, 0, v_rejected, v_blocked, v_pending
    );
  END IF;

  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END;
$function$;
CREATE OR REPLACE FUNCTION public.sync_replacement_trail_from_reading()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
begin
  if tg_op = 'UPDATE' and
    row(old.piece_id, old.step_name, old.status) is not distinct from
    row(new.piece_id, new.step_name, new.status) then
    return null;
  end if;
  if tg_op = 'UPDATE' and old.piece_id is distinct from new.piece_id then
    perform public.reconcile_replacement_piece_trail(old.piece_id);
  end if;

  perform public.reconcile_replacement_piece_trail(
    case when tg_op = 'DELETE' then old.piece_id else new.piece_id end
  );
  return null;
end;
$function$;
CREATE OR REPLACE FUNCTION public.trg_fn_populate_piece_route()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public', 'extensions'
AS $function$
DECLARE
  v_template_id uuid;
  v_steps text[];
BEGIN
  -- Só popula se route_steps estiver vazio
  IF NEW.route_steps IS NULL OR array_length(NEW.route_steps, 1) IS NULL THEN
    v_template_id := public.select_route_template_for_piece(NEW);

    SELECT array_agg(step_code ORDER BY sequence) INTO v_steps
    FROM public.route_template_steps
    WHERE route_template_id = v_template_id;

    NEW.route_template_id := v_template_id;
    NEW.route_steps := v_steps;
    NEW.current_stage := COALESCE(v_steps[1], 'created');
  END IF;

  RETURN NEW;
END;
$function$;
CREATE OR REPLACE FUNCTION public.update_production_pieces_updated_at()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public', 'extensions'
AS $function$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END;
$function$;
CREATE OR REPLACE FUNCTION public.update_updated_at_column()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public', 'extensions'
AS $function$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$function$;
CREATE OR REPLACE FUNCTION public.validar_fluxo_da_peca(p_piece_id uuid, p_target_stage text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public', 'extensions'
AS $function$
DECLARE
  v_piece record;
  v_lot record;
  v_order record;
  v_step_idx integer := 0;
  v_step text;
  v_pending_stages text[] := '{}'::text[];
BEGIN
  -- 1. Buscar peça
  SELECT * INTO v_piece FROM public.production_pieces WHERE id = p_piece_id;
  IF v_piece.id IS NULL THEN
    RETURN jsonb_build_object(
      'success', false,
      'status', 'blocked',
      'alert_level', 'red',
      'message', 'ENTRADA BLOQUEADA: Peça inexistente no sistema.'
    );
  END IF;

  -- 2. Buscar lote
  SELECT * INTO v_lot FROM public.production_lots WHERE id = v_piece.lot_id;
  IF v_lot.id IS NULL THEN
    RETURN jsonb_build_object(
      'success', false,
      'status', 'blocked',
      'alert_level', 'red',
      'message', 'ENTRADA BLOQUEADA: Peça não vinculada a nenhum lote de produção ativo.'
    );
  END IF;

  IF v_lot.status = 'cancelled' THEN
    RETURN jsonb_build_object(
      'success', false,
      'status', 'blocked',
      'alert_level', 'red',
      'message', 'ENTRADA BLOQUEADA: O lote desta peça foi cancelado.'
    );
  END IF;

  IF v_lot.status = 'closed' THEN
    RETURN jsonb_build_object(
      'success', false,
      'status', 'blocked',
      'alert_level', 'red',
      'message', 'ENTRADA BLOQUEADA: O lote desta peça já foi finalizado/fechado.'
    );
  END IF;

  IF v_lot.status = 'blocked_for_shipping' OR v_lot.status = 'blocked' THEN
    RETURN jsonb_build_object(
      'success', false,
      'status', 'blocked',
      'alert_level', 'red',
      'message', 'ENTRADA BLOQUEADA: O lote desta peça encontra-se bloqueado para processamento.'
    );
  END IF;

  -- 3. Buscar pedido
  SELECT * INTO v_order FROM public.production_orders WHERE id = v_piece.production_order_id;
  IF v_order.id IS NOT NULL AND (v_order.status = 'closed' OR v_order.status = 'shipped') THEN
    RETURN jsonb_build_object(
      'success', false,
      'status', 'blocked',
      'alert_level', 'red',
      'message', 'ENTRADA BLOQUEADA: O pedido correspondente a esta peça já foi expedido.'
    );
  END IF;

  -- 4. Verificar condições da peça
  IF v_piece.status = 'cancelled' THEN
    RETURN jsonb_build_object(
      'success', false,
      'status', 'blocked',
      'alert_level', 'red',
      'message', 'ENTRADA BLOQUEADA: Esta peça foi cancelada no sistema.'
    );
  END IF;

  IF v_piece.status = 'replaced' OR v_piece.replacement_status = 'replaced' THEN
    RETURN jsonb_build_object(
      'success', false,
      'status', 'blocked',
      'alert_level', 'red',
      'message', 'ENTRADA BLOQUEADA: Esta peça foi reprovada e já substituída por reposição.'
    );
  END IF;

  IF v_piece.status = 'rejected' THEN
    RETURN jsonb_build_object(
      'success', false,
      'status', 'blocked',
      'alert_level', 'red',
      'message', 'ENTRADA BLOQUEADA: Peça reprovada que não pode seguir fluxo de produção.'
    );
  END IF;

  IF v_piece.status = 'rework_pending' OR v_piece.status = 'rework_in_progress' THEN
    RETURN jsonb_build_object(
      'success', false,
      'status', 'warning',
      'alert_level', 'yellow',
      'message', 'ATENÇÃO — Peça aguarda ou está em retrabalho. Conclua o retrabalho antes de avançar.'
    );
  END IF;

  -- 5. Verificar se já passou por esta estação
  IF p_target_stage = ANY(v_piece.completed_steps) THEN
    RETURN jsonb_build_object(
      'success', true,
      'status', 'duplicated',
      'alert_level', 'yellow',
      'message', 'ATENÇÃO — Peça já foi processada e aprovada nesta estação.'
    );
  END IF;

  -- 6. Validar sequenciamento e etapas obrigatórias
  IF v_piece.route_steps IS NULL OR array_length(v_piece.route_steps, 1) IS NULL THEN
    -- Fallback para rota do lote
    SELECT array_agg(step_code ORDER BY step_order) INTO v_piece.route_steps
    FROM public.production_routes
    WHERE lot_id = v_piece.lot_id AND required = true;
  END IF;

  -- Se ainda não tem rota definida
  IF v_piece.route_steps IS NULL OR array_length(v_piece.route_steps, 1) IS NULL THEN
    RETURN jsonb_build_object(
      'success', true,
      'status', 'approved',
      'alert_level', 'blue',
      'message', 'INFORMAÇÃO DO FLUXO: Rota não definida. Entrada liberada.'
    );
  END IF;

  -- Localiza índice da etapa destino
  FOR i IN 1..array_length(v_piece.route_steps, 1) LOOP
    IF LOWER(v_piece.route_steps[i]) = LOWER(p_target_stage) THEN
      v_step_idx := i;
      EXIT;
    END IF;
  END LOOP;

  -- Se a etapa não pertence à rota da peça
  IF v_step_idx = 0 THEN
    RETURN jsonb_build_object(
      'success', false,
      'status', 'blocked',
      'alert_level', 'red',
      'message', 'ENTRADA BLOQUEADA: A estação de ' || p_target_stage || ' não pertence ao roteiro de fabricação desta peça.'
    );
  END IF;

  -- Varre etapas obrigatórias anteriores
  FOR i IN 1..(v_step_idx - 1) LOOP
    v_step := v_piece.route_steps[i];
    IF NOT (v_step = ANY(COALESCE(v_piece.completed_steps, '{}'::text[])))
       AND COALESCE((
         SELECT policy.traceable_collection_required
         FROM public.production_stage_policies policy
         WHERE policy.stage_code = v_step
       ), true)
    THEN
      DECLARE
        v_step_display text;
      BEGIN
        SELECT name INTO v_step_display FROM public.routing_steps WHERE code = v_step;
        v_step_display := COALESCE(v_step_display, v_step);
        v_pending_stages := array_append(v_pending_stages, v_step_display);
      END;
    END IF;
  END LOOP;

  -- Se houver estações obrigatórias anteriores pendentes
  IF array_length(v_pending_stages, 1) > 0 THEN
    RETURN jsonb_build_object(
      'success', false,
      'status', 'blocked',
      'alert_level', 'red',
      'message', 'ENTRADA BLOQUEADA: Esta peça ainda não passou pela estação ' || array_to_string(v_pending_stages, ', ') || '. Direcione a peça para a estação pendente antes de continuar.',
      'pending_stages', v_pending_stages
    );
  END IF;

  -- Aprovada para entrada na estação
  RETURN jsonb_build_object(
    'success', true,
    'status', 'approved',
    'alert_level', 'green',
    'message', 'PEÇA LIBERADA — Processo registrado com sucesso.'
  );
END;
$function$;
CREATE OR REPLACE FUNCTION private.ws_link_new_station()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE selected uuid:=private.ws_requested_sector(); BEGIN IF selected IS NULL THEN RETURN NEW; END IF;
IF TG_TABLE_NAME='cells' THEN INSERT INTO public.sector_cells(sector_id,cell_id) VALUES(selected,NEW.id) ON CONFLICT DO NOTHING;
ELSIF TG_TABLE_NAME='operators' THEN INSERT INTO public.sector_operators(sector_id,operator_id) VALUES(selected,NEW.id) ON CONFLICT DO NOTHING;
END IF; RETURN NEW; END; $function$;
CREATE OR REPLACE FUNCTION private.guard_collection_team_lifetime_v1()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE crew public.collection_work_teams%ROWTYPE;
BEGIN
 SELECT * INTO crew FROM sector_workspace.collection_work_teams WHERE operator_session_id=NEW.id;
 IF crew.id IS NULL THEN RETURN NEW; END IF;
 NEW.expires_at:=least(NEW.expires_at,crew.session_cap);
 IF EXISTS(SELECT 1 FROM unnest(crew.member_ids) m(id) WHERE NOT EXISTS(
   SELECT 1 FROM sector_workspace.operators o WHERE o.id=m.id AND o.active AND coalesce(o.login_enabled,true) AND o.deactivated_at IS NULL))
 OR (NEW.cell_id IS NOT NULL AND EXISTS(SELECT 1 FROM unnest(crew.member_ids) m(id) WHERE NOT EXISTS(
   SELECT 1 FROM sector_workspace.operator_cell_assignments a WHERE a.operator_id=m.id AND a.cell_id=NEW.cell_id AND a.active
    AND a.valid_from<=clock_timestamp() AND (a.valid_until IS NULL OR a.valid_until>clock_timestamp())))) THEN
   NEW.ended_at:=coalesce(NEW.ended_at,clock_timestamp());
   NEW.end_reason:='team_authorization_changed';
   NEW.expires_at:=least(NEW.expires_at,clock_timestamp());
 END IF;
 RETURN NEW;
END;
$function$;
CREATE OR REPLACE FUNCTION private.guard_collection_team_session_v1()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE crew public.collection_work_teams%ROWTYPE;
BEGIN
 PERFORM pg_advisory_xact_lock(hashtextextended('acprod:collection-team-login:v1',0));
 IF EXISTS(SELECT 1 FROM sector_workspace.collection_work_teams t
    WHERE t.operator_session_id<>NEW.id AND NEW.operator_id=ANY(t.member_ids)
      AND t.ended_at IS NULL AND t.expires_at>clock_timestamp()) THEN
   RAISE EXCEPTION 'Este operador já participa de outra equipe ativa. Encerre a sessão anterior.' USING ERRCODE='P0001';
 END IF;
 IF TG_OP='INSERT' THEN RETURN NEW; END IF;
 SELECT * INTO crew FROM sector_workspace.collection_work_teams WHERE operator_session_id=NEW.id;
 IF crew.id IS NULL THEN RETURN NEW; END IF;
 IF crew.cell_id IS NULL AND NEW.cell_id IS NULL THEN RETURN NEW; END IF;
 IF crew.cell_id IS NOT NULL AND (NEW.cell_id IS DISTINCT FROM crew.cell_id OR NEW.machine_id IS DISTINCT FROM crew.machine_id) THEN
   RAISE EXCEPTION 'O posto desta equipe está fixo. Use Trocar equipe para iniciar outra sessão.' USING ERRCODE='P0001';
 END IF;
 IF NOT public.profile_can_access_cell(NEW.cell_name_snapshot) THEN
   RAISE EXCEPTION 'Sem autorização para o setor desta equipe.' USING ERRCODE='42501';
 END IF;
 IF NEW.machine_id IS NULL OR NOT EXISTS(SELECT 1 FROM sector_workspace.production_machines m JOIN sector_workspace.cells c
    ON lower(btrim(m.cell_name))=lower(btrim(c.name))
    WHERE m.id=NEW.machine_id AND c.id=NEW.cell_id AND m.active AND c.active AND m.allows_normal_production) THEN
   RAISE EXCEPTION 'Selecione uma máquina ativa na célula autorizada à equipe.' USING ERRCODE='P0001';
 END IF;
 IF EXISTS(SELECT 1 FROM unnest(crew.member_ids) ids(id)
    WHERE NOT EXISTS(SELECT 1 FROM sector_workspace.operators o WHERE o.id=ids.id AND o.active AND coalesce(o.login_enabled,true) AND o.deactivated_at IS NULL)
       OR NOT EXISTS(SELECT 1 FROM sector_workspace.operator_cell_assignments a WHERE a.operator_id=ids.id AND a.cell_id=NEW.cell_id
          AND a.active AND a.valid_from<=clock_timestamp() AND (a.valid_until IS NULL OR a.valid_until>clock_timestamp()))
       OR (EXISTS(SELECT 1 FROM sector_workspace.operator_machine_assignments a WHERE a.operator_id=ids.id AND a.active AND a.valid_from<=clock_timestamp() AND (a.valid_until IS NULL OR a.valid_until>clock_timestamp()))
           AND NOT EXISTS(SELECT 1 FROM sector_workspace.operator_machine_assignments a WHERE a.operator_id=ids.id AND a.machine_id=NEW.machine_id AND a.active AND a.valid_from<=clock_timestamp() AND (a.valid_until IS NULL OR a.valid_until>clock_timestamp())))) THEN
   RAISE EXCEPTION 'Um integrante não está ativo ou não tem autorização para esta célula/máquina.' USING ERRCODE='P0001';
 END IF;
 RETURN NEW;
END;
$function$;
CREATE OR REPLACE FUNCTION private.sync_collection_team_session_v1()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
BEGIN
 UPDATE public.collection_work_teams SET
  cell_id=NEW.cell_id,machine_id=NEW.machine_id,cell_name=NEW.cell_name_snapshot,machine_name=NEW.machine_name_snapshot,
  expires_at=NEW.expires_at,ended_at=coalesce(NEW.revoked_at,NEW.ended_at),
  end_reason=CASE WHEN NEW.revoked_at IS NOT NULL THEN 'revoked' ELSE NEW.end_reason END
 WHERE operator_session_id=NEW.id;
 IF FOUND AND (OLD.cell_id IS DISTINCT FROM NEW.cell_id OR OLD.machine_id IS DISTINCT FROM NEW.machine_id
    OR OLD.ended_at IS DISTINCT FROM NEW.ended_at OR OLD.revoked_at IS DISTINCT FROM NEW.revoked_at) THEN
   INSERT INTO public.system_audit_logs(user_id,action,entity,entity_id,session_id,success,metadata)
   SELECT NEW.auth_user_id,'collection_team_context_or_end','collection_work_teams',t.id::text,NEW.id::text,true,
     jsonb_build_object('member_ids',t.member_ids,'cell_id',NEW.cell_id,'machine_id',NEW.machine_id,'ended_at',t.ended_at,'end_reason',t.end_reason)
   FROM sector_workspace.collection_work_teams t WHERE t.operator_session_id=NEW.id;
 END IF;
 RETURN NEW;
END;
$function$;
CREATE OR REPLACE FUNCTION private.close_deactivated_operator_teams_v1()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
BEGIN
 IF NEW.active IS FALSE OR NEW.login_enabled IS FALSE OR NEW.deactivated_at IS NOT NULL THEN
   UPDATE public.operator_sessions s SET ended_at=clock_timestamp(),end_reason='team_member_deactivated'
    WHERE s.ended_at IS NULL AND s.id IN(SELECT t.operator_session_id FROM sector_workspace.collection_work_teams t WHERE NEW.id=ANY(t.member_ids) AND t.ended_at IS NULL);
 END IF;
 RETURN NEW;
END;
$function$;
CREATE OR REPLACE FUNCTION public.trg_operators_credential_hash()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public', 'extensions'
AS $function$
BEGIN
  IF NEW.registration IS NOT NULL AND (TG_OP = 'INSERT' OR NEW.registration <> OLD.registration OR NEW.credential_hash IS NULL) THEN
    NEW.registration_normalized := TRIM(NEW.registration);
    NEW.credential_hash := crypt(NEW.registration_normalized, gen_salt('bf', 10));
  END IF;
  RETURN NEW;
END;
$function$;
CREATE OR REPLACE FUNCTION public.mark_production_lot_retention()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public'
AS $function$
BEGIN
  IF NEW.status IN ('closed', 'shipped', 'cancelled')
     AND (
       OLD.status IS DISTINCT FROM NEW.status
       OR NEW.closed_at IS NULL
     ) THEN
    NEW.closed_at := COALESCE(NEW.closed_at, NEW.actual_end, now());
    NEW.retention_until := COALESCE(
      NEW.retention_until,
      NEW.closed_at + interval '36 months'
    );
  ELSIF NEW.status NOT IN ('closed', 'shipped', 'cancelled')
        AND OLD.status IS DISTINCT FROM NEW.status THEN
    NEW.closed_at := NULL;
    NEW.retention_until := NULL;
  END IF;

  RETURN NEW;
END;
$function$;
CREATE OR REPLACE FUNCTION public.audit_table_changes()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_profile record;
  v_old_full jsonb := NULL;
  v_new_full jsonb := NULL;
  v_old_diff jsonb := NULL;
  v_new_diff jsonb := NULL;
  v_changed_fields text[] := '{}'::text[];
  v_entity_id text;
  v_excluded_fields text[] := ARRAY[
    'updated_at',
    'state_version',
    'progress_percent',
    'produced_quantity',
    'approved_quantity',
    'pending_quantity',
    'payload',
    'result_payload',
    'raw_cells',
    'broadcasted_at',
    'broadcast_error',
    'lot_state_version'
  ];
BEGIN
  SELECT profile.name, profile.email, profile.role
  INTO v_profile
  FROM public.profiles profile
  WHERE profile.id = (SELECT auth.uid())
  LIMIT 1;

  IF TG_OP IN ('UPDATE', 'DELETE') THEN
    v_old_full := to_jsonb(OLD) - v_excluded_fields;
  END IF;
  IF TG_OP IN ('INSERT', 'UPDATE') THEN
    v_new_full := to_jsonb(NEW) - v_excluded_fields;
  END IF;

  IF TG_OP = 'UPDATE' THEN
    SELECT
      COALESCE(jsonb_object_agg(new_pair.key, new_pair.value), '{}'::jsonb),
      COALESCE(
        array_agg(new_pair.key ORDER BY new_pair.key),
        '{}'::text[]
      )
    INTO v_new_diff, v_changed_fields
    FROM jsonb_each(v_new_full) new_pair
    WHERE v_old_full -> new_pair.key IS DISTINCT FROM new_pair.value;

    IF cardinality(v_changed_fields) = 0 THEN
      RETURN NEW;
    END IF;

    SELECT COALESCE(jsonb_object_agg(old_pair.key, old_pair.value), '{}'::jsonb)
    INTO v_old_diff
    FROM jsonb_each(v_old_full) old_pair
    WHERE old_pair.key = ANY(v_changed_fields);
  ELSIF TG_OP = 'INSERT' THEN
    v_new_diff := v_new_full;
    v_changed_fields := ARRAY(SELECT jsonb_object_keys(v_new_full));
  ELSE
    v_old_diff := v_old_full;
    v_changed_fields := ARRAY(SELECT jsonb_object_keys(v_old_full));
  END IF;

  v_entity_id := CASE
    WHEN TG_OP = 'DELETE' THEN v_old_full ->> 'id'
    ELSE v_new_full ->> 'id'
  END;

  INSERT INTO public.system_audit_logs (
    user_id,
    user_name,
    user_email,
    user_role,
    action,
    entity,
    entity_id,
    old_value,
    new_value,
    metadata,
    created_at
  )
  VALUES (
    (SELECT auth.uid()),
    v_profile.name,
    v_profile.email,
    v_profile.role,
    lower(TG_OP),
    TG_TABLE_NAME,
    v_entity_id,
    v_old_diff,
    v_new_diff,
    jsonb_build_object(
      'trigger', true,
      'table', TG_TABLE_NAME,
      'changed_fields', v_changed_fields
    ),
    now()
  );

  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END;
$function$;
CREATE OR REPLACE FUNCTION public.refresh_production_search_index()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_order_id uuid;
  v_order production_orders%ROWTYPE;
  v_lots text;
  v_products text;
  v_pallets text;
  v_routes text;
BEGIN
  IF TG_TABLE_NAME = 'production_orders' THEN
    v_order_id := NEW.id;
  ELSIF TG_TABLE_NAME = 'production_lots' THEN
    v_order_id := COALESCE(NEW.production_order_id, NEW.order_id);
  ELSE
    v_order_id := NEW.production_order_id;
  END IF;
  SELECT * INTO v_order FROM sector_workspace.production_orders WHERE id = v_order_id;
  IF v_order.id IS NULL THEN RETURN NEW; END IF;
  SELECT string_agg(lot_code, ' | ') INTO v_lots FROM sector_workspace.production_lots WHERE COALESCE(production_order_id,order_id)=v_order_id;
  SELECT string_agg(concat_ws(' ',product_code,product_name,product_description), ' | '),
         string_agg(pallet_number, ' | '), string_agg(concat_ws(' ',route_code,route_name), ' | ')
  INTO v_products,v_pallets,v_routes FROM sector_workspace.production_order_items WHERE production_order_id=v_order_id;
  INSERT INTO production_search_index(entity_type,entity_id,search_text,keywords_json,status,updated_at)
  VALUES ('production_order',v_order_id,concat_ws(' | ',v_order.order_code,v_order.system_order_number,v_order.customer_order_number,v_order.order_number,v_order.load_number,v_order.customer_code,v_order.customer_legal_name,v_order.customer_trade_name,v_order.cnpj,v_order.city,v_order.state,v_order.delivery_region,v_order.finalization_date::text,v_lots,v_products,v_pallets,v_routes),
    jsonb_build_object('pedido',v_order.order_number,'carga',v_order.load_number,'cliente',v_order.customer_trade_name,'razao_social',v_order.customer_legal_name,'lotes',v_lots,'produtos',v_products,'pallets',v_pallets,'roteiros',v_routes,'finalizacao',v_order.finalization_date),v_order.status,now())
  ON CONFLICT(entity_type,entity_id) DO UPDATE SET search_text=EXCLUDED.search_text,keywords_json=EXCLUDED.keywords_json,status=EXCLUDED.status,updated_at=now();
  RETURN NEW;
END;
$function$;
CREATE OR REPLACE FUNCTION public.sync_production_lot_context()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public', 'extensions'
AS $function$
BEGIN
  NEW.production_order_id := COALESCE(NEW.production_order_id, NEW.order_id);
  NEW.order_id := COALESCE(NEW.order_id, NEW.production_order_id);
  NEW.current_step  := COALESCE(NULLIF(NEW.current_step, ''),  NULLIF(NEW.current_stage, ''), 'imported');
  NEW.current_stage := COALESCE(NULLIF(NEW.current_stage, ''), NEW.current_step);
  NEW.pending_quantity := GREATEST(COALESCE(NEW.planned_quantity, 0) - COALESCE(NEW.produced_quantity, 0), 0);
  RETURN NEW;
END;
$function$;
CREATE OR REPLACE FUNCTION private.stamp_collection_batch_revision()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
BEGIN
  NEW.collection_snapshot_updated_at := clock_timestamp();
  RETURN NEW;
END;
$function$;
CREATE OR REPLACE FUNCTION private.audit_collection_immediate_release_v1()
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'private', 'pg_temp'
AS $function$
  WITH base AS (
    SELECT public.get_public_collection_runtime_health() AS value
  ),
  objects AS (
    SELECT
      to_regprocedure(
        'public.ingest_collection_batch_immediate_v3(uuid,uuid,jsonb)'
      ) AS immediate_rpc,
      to_regprocedure(
        'private.collection_immediate_context_active_v3()'
      ) AS immediate_context_function,
      to_regclass(
        'private.collection_immediate_context_v3'
      ) AS immediate_context_table
  ),
  definitions AS (
    SELECT coalesce(regexp_replace(
      lower(pg_get_functiondef(objects.immediate_rpc)),
      '[[:space:]]+',
      '',
      'g'
    ), '') AS immediate_rpc
    FROM objects
  ),
  rollout AS (
    SELECT
      coalesce(flag.enabled, false) AS enabled,
      coalesce(flag.rollout_scope, '{}'::jsonb) AS scope
    FROM (SELECT 1) AS seed
    LEFT JOIN private.collection_pipeline_flags flag
      ON flag.flag_name = 'collection_pipeline_v3_ingress'
  ),
  immediate_flags AS (
    SELECT jsonb_build_object(
      'collection_immediate_rpc_exists',
        objects.immediate_rpc IS NOT NULL,
      'collection_immediate_definition_approved',
        objects.immediate_rpc IS NOT NULL
        AND md5(pg_get_functiondef(objects.immediate_rpc))
          = '7fd7b444d8a8691e01fd76a01f02cfd5',
      'collection_immediate_rpc_owner',
        objects.immediate_rpc IS NOT NULL
        AND EXISTS (
          SELECT 1
          FROM pg_proc function_row
          WHERE function_row.oid = objects.immediate_rpc
            AND pg_get_userbyid(function_row.proowner) = 'postgres'
        ),
      'collection_immediate_rpc_security',
        objects.immediate_rpc IS NOT NULL
        AND EXISTS (
          SELECT 1
          FROM pg_proc function_row
          WHERE function_row.oid = objects.immediate_rpc
            AND function_row.prosecdef IS TRUE
            AND pg_get_userbyid(function_row.proowner) = 'postgres'
        )
        AND coalesce(
          has_function_privilege('authenticated', objects.immediate_rpc, 'EXECUTE'),
          false
        )
        AND NOT coalesce(
          has_function_privilege('anon', objects.immediate_rpc, 'EXECUTE'),
          false
        )
        AND NOT coalesce(
          has_function_privilege('service_role', objects.immediate_rpc, 'EXECUTE'),
          false
        )
        AND NOT EXISTS (
          SELECT 1
          FROM pg_proc function_row,
               aclexplode(coalesce(
                 function_row.proacl,
                 acldefault('f', function_row.proowner)
               )) privilege
          WHERE function_row.oid = objects.immediate_rpc
            AND privilege.grantee = 0
            AND privilege.privilege_type = 'EXECUTE'
        ),
      'collection_immediate_context_private',
        objects.immediate_context_table IS NOT NULL
        AND objects.immediate_context_function IS NOT NULL
        AND EXISTS (
          SELECT 1
          FROM pg_class table_row
          WHERE table_row.oid = objects.immediate_context_table
            AND table_row.relrowsecurity IS TRUE
        )
        AND NOT coalesce(
          has_table_privilege('anon', objects.immediate_context_table, 'SELECT'),
          false
        )
        AND NOT coalesce(
          has_table_privilege('authenticated', objects.immediate_context_table, 'SELECT'),
          false
        )
        AND NOT coalesce(
          has_table_privilege('service_role', objects.immediate_context_table, 'SELECT'),
          false
        )
        AND NOT coalesce(
          has_function_privilege(
            'anon', objects.immediate_context_function, 'EXECUTE'
          ),
          false
        )
        AND NOT coalesce(
          has_function_privilege(
            'authenticated', objects.immediate_context_function, 'EXECUTE'
          ),
          false
        )
        AND NOT coalesce(
          has_function_privilege(
            'service_role', objects.immediate_context_function, 'EXECUTE'
          ),
          false
        ),
      'collection_immediate_batch_limit_5',
        position('collection_immediate_batch_limit_5' IN definitions.immediate_rpc) > 0
        AND position('jsonb_array_length(p_events->''events'')>5' IN definitions.immediate_rpc) > 0,
      'collection_immediate_decision_committed',
        position('private.process_collection_batch_v3' IN definitions.immediate_rpc) > 0
        AND position('collection_immediate_decision_missing' IN definitions.immediate_rpc) > 0
        AND position('decision_committed_at' IN definitions.immediate_rpc) > 0
        AND md5(pg_get_functiondef('private.process_collection_batch_v3(text,jsonb)'::regprocedure)) = '6c9dd231cf9c763e119de95d6760050e',
      'collection_immediate_projection_async',
        position('private.process_collection_projection_batch_v3' IN definitions.immediate_rpc) = 0,
      'collection_immediate_rollout_all',
        rollout.enabled IS TRUE
        AND rollout.scope ->> 'immediate_rpc' = 'ingest_collection_batch_immediate_v3'
        AND coalesce((rollout.scope ->> 'immediate_max_events')::integer, 0) = 5
        AND coalesce((rollout.scope ->> 'all')::boolean, false) IS TRUE
    ) AS value
    FROM objects, definitions, rollout
  )
  SELECT jsonb_build_object(
    'ready',
      coalesce((base.value ->> 'ready')::boolean, false)
      AND NOT EXISTS (
        SELECT 1
        FROM immediate_flags, jsonb_each_text(immediate_flags.value) flag
        WHERE flag.value IS DISTINCT FROM 'true'
      ),
    'migration_version', '20260908154004',
    'release_version', '20260908_acprod_collection_immediate_decision_v3',
    'gate_migration_version', '20260913043419',
    'gate_release_version', '20260913_acprod_collection_immediate_owner_gate_v1_1',
    'transport', 'immediate_v3',
    'ingress_rpc', 'ingest_collection_batch_immediate_v3',
    'max_events_per_request', 5,
    'projection', 'async_v3_outbox',
    'schema_flags', immediate_flags.value
  )
  FROM base, immediate_flags;
$function$;
SET check_function_bodies=true;