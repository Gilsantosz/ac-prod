-- Migration aplicada em produção (ac-prod) sem arquivo no repositório.
-- Exportada de supabase_migrations.schema_migrations.statements em 2026-11-22.
-- Versão 20260728143955 / nome capacity_dashboard. Registro histórico: NÃO reaplicar.

-- Read-only operational capacity snapshot for administrators and managers.
-- Thresholds generate guidance only; they never block a collection or import.

create index if not exists idx_collection_events_broadcasted_at
  on public.production_collection_events (broadcasted_at)
  where broadcasted_at is not null;

create or replace function public.get_acprod_capacity_health()
returns jsonb
language plpgsql
stable
security definer
set search_path = pg_catalog, public, storage
as $$
declare
  v_database_bytes bigint := 0;
  v_audit_bytes bigint := 0;
  v_collection_bytes bigint := 0;
  v_storage_bytes bigint := 0;
  v_storage_objects bigint := 0;
  v_pending_archives bigint := 0;
  v_failed_archives bigint := 0;
  v_oldest_pending timestamptz;
  v_verified_archives bigint := 0;
  v_events_today bigint := 0;
  v_events_month bigint := 0;
  v_projected_events bigint := 0;
  v_estimated_messages bigint := 0;
  v_days_elapsed numeric := greatest(extract(day from now()), 1);
  v_days_in_month numeric := extract(
    day from (date_trunc('month', now()) + interval '1 month - 1 day')
  );
  v_assumed_listeners integer := 10;
  v_collection_count_30d bigint := 0;
  v_collection_errors_30d bigint := 0;
  v_active_devices_24h bigint := 0;
  v_latency_p50 numeric;
  v_latency_p95 numeric;
  v_latency_p99 numeric;
  v_latency_max numeric;
  v_active_connections integer := 0;
  v_max_connections integer := 0;
  v_pending_import_chunks bigint := 0;
  v_failed_import_chunks bigint := 0;
  v_last_verified_backup timestamptz;
  v_database_status text;
  v_realtime_status text;
begin
  if (select auth.uid()) is null or not exists (
    select 1
    from public.profiles profile
    where profile.id = (select auth.uid())
      and profile.active is distinct from false
      and profile.role in ('admin', 'manager')
  ) then
    raise exception 'CAPACITY_PERMISSION_REQUIRED'
      using errcode = '42501';
  end if;

  select pg_database_size(current_database())
  into v_database_bytes;

  select pg_total_relation_size('public.system_audit_logs'::regclass)
  into v_audit_bytes;

  select
    pg_total_relation_size('public.production_collection_events'::regclass)
    + pg_total_relation_size('public.production_stage_readings'::regclass)
    + pg_total_relation_size('public.production_pieces'::regclass)
  into v_collection_bytes;

  select
    coalesce(sum(nullif(object.metadata ->> 'size', '')::bigint), 0),
    count(*)
  into v_storage_bytes, v_storage_objects
  from storage.objects object;

  select
    count(*) filter (where job.status in ('pending', 'processing')),
    count(*) filter (where job.status = 'failed'),
    min(job.created_at) filter (where job.status in ('pending', 'processing', 'failed'))
  into v_pending_archives, v_failed_archives, v_oldest_pending
  from public.production_archive_jobs job;

  select count(*)
  into v_verified_archives
  from public.production_archive_manifests manifest
  where manifest.status in ('verified', 'purged');

  select
    count(*) filter (where event.broadcasted_at >= date_trunc('day', now())),
    count(*) filter (where event.broadcasted_at >= date_trunc('month', now()))
  into v_events_today, v_events_month
  from public.production_collection_events event
  where event.broadcasted_at >= date_trunc('month', now());

  v_projected_events := ceil((v_events_month::numeric / v_days_elapsed) * v_days_in_month);
  v_estimated_messages := v_projected_events * v_assumed_listeners;

  with recent as (
    select
      coalesce(
        event.sync_duration_ms,
        extract(epoch from (event.processed_at - event.server_received_at)) * 1000
      )::numeric as latency_ms,
      event.status,
      event.device_id,
      event.created_at
    from public.production_collection_events event
    where event.created_at >= now() - interval '30 days'
  )
  select
    count(*),
    count(*) filter (where status in ('error', 'failed')),
    count(distinct device_id) filter (
      where device_id is not null
        and created_at >= now() - interval '24 hours'
    ),
    round((percentile_cont(0.50) within group (order by latency_ms)
      filter (where latency_ms is not null))::numeric, 2),
    round((percentile_cont(0.95) within group (order by latency_ms)
      filter (where latency_ms is not null))::numeric, 2),
    round((percentile_cont(0.99) within group (order by latency_ms)
      filter (where latency_ms is not null))::numeric, 2),
    round(max(latency_ms), 2)
  into
    v_collection_count_30d,
    v_collection_errors_30d,
    v_active_devices_24h,
    v_latency_p50,
    v_latency_p95,
    v_latency_p99,
    v_latency_max
  from recent;

  select
    count(*) filter (where chunk.status in ('pending', 'upload_verified', 'processing')),
    count(*) filter (where chunk.status = 'error')
  into v_pending_import_chunks, v_failed_import_chunks
  from public.pcp_import_chunks chunk;

  select greatest(
    (select max(manifest.verified_at)
     from public.pcp_import_manifests manifest
     where manifest.status = 'verified'),
    (select max(backup.generated_at)
     from public.backup_files backup
     where backup.status in ('available', 'verified'))
  )
  into v_last_verified_backup;

  select
    count(*) filter (where activity.backend_type = 'client backend'),
    current_setting('max_connections')::integer
  into v_active_connections, v_max_connections
  from pg_stat_activity activity;

  v_database_status := case
    when v_database_bytes >= 7516192768 then 'critical'
    when v_database_bytes >= 6442450944 then 'controlled'
    when v_database_bytes >= 5368709120 then 'archive_required'
    when v_database_bytes >= 4294967296 then 'attention'
    else 'healthy'
  end;

  v_realtime_status := case
    when v_estimated_messages >= 5000000 then 'critical'
    when v_estimated_messages >= 4000000 then 'attention'
    else 'healthy'
  end;

  return jsonb_build_object(
    'captured_at', now(),
    'database', jsonb_build_object(
      'bytes', v_database_bytes,
      'gigabytes', round(v_database_bytes::numeric / 1073741824, 3),
      'included_bytes', 8589934592,
      'attention_bytes', 4294967296,
      'archive_required_bytes', 5368709120,
      'controlled_bytes', 6442450944,
      'critical_bytes', 7516192768,
      'status', v_database_status
    ),
    'storage', jsonb_build_object(
      'bytes', v_storage_bytes,
      'gigabytes', round(v_storage_bytes::numeric / 1073741824, 3),
      'objects', v_storage_objects
    ),
    'hot_tables', jsonb_build_object(
      'audit_bytes', v_audit_bytes,
      'collection_bytes', v_collection_bytes
    ),
    'realtime', jsonb_build_object(
      'logical_events_today', v_events_today,
      'logical_events_month', v_events_month,
      'projected_logical_events_month', v_projected_events,
      'assumed_average_listeners', v_assumed_listeners,
      'projected_messages_month', v_estimated_messages,
      'included_messages', 5000000,
      'internal_target_messages', 4000000,
      'status', v_realtime_status
    ),
    'collection', jsonb_build_object(
      'events_30d', v_collection_count_30d,
      'infrastructure_errors_30d', v_collection_errors_30d,
      'error_rate_percent', case
        when v_collection_count_30d = 0 then 0
        else round(v_collection_errors_30d::numeric * 100 / v_collection_count_30d, 3)
      end,
      'active_devices_24h', v_active_devices_24h,
      'latency_ms', jsonb_build_object(
        'p50', v_latency_p50,
        'p95', v_latency_p95,
        'p99', v_latency_p99,
        'max', v_latency_max
      )
    ),
    'connections', jsonb_build_object(
      'active', v_active_connections,
      'configured_max', v_max_connections,
      'percent', case
        when v_max_connections = 0 then 0
        else round(v_active_connections::numeric * 100 / v_max_connections, 2)
      end
    ),
    'archives', jsonb_build_object(
      'pending', v_pending_archives,
      'failed', v_failed_archives,
      'verified', v_verified_archives,
      'oldest_pending_at', v_oldest_pending
    ),
    'imports', jsonb_build_object(
      'pending_chunks', v_pending_import_chunks,
      'failed_chunks', v_failed_import_chunks,
      'last_verified_backup_at', v_last_verified_backup,
      'default_chunk_size', 500,
      'piece_limit', null
    ),
    'operational_policy', jsonb_build_object(
      'hot_detail_days', 60,
      'audit_hot_days', 90,
      'retention_months', 36,
      'collection_priority', 1,
      'blocking_rules', false,
      'realtime_recommendation', case
        when v_realtime_status = 'healthy' then 'segmented_broadcast'
        else 'poll_nonessential_dashboards'
      end
    ),
    'platform_metrics', jsonb_build_object(
      'cpu', 'Supabase Dashboard',
      'memory', 'Supabase Dashboard',
      'egress', 'Supabase Dashboard',
      'edge_invocations', 'Supabase Dashboard'
    )
  );
end;
$$;

revoke execute on function public.get_acprod_capacity_health()
  from public, anon;
grant execute on function public.get_acprod_capacity_health()
  to authenticated, service_role;
