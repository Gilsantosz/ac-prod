begin;
set local lock_timeout = '3s';
set local statement_timeout = '30s';
create or replace function public.get_mes_dashboard_alerts_v1(p_filters jsonb default '{}'::jsonb)
returns setof public.alert_logs language sql stable security invoker set search_path = public, pg_temp as $$
 select a.* from public.alert_logs a
 where (coalesce(p_filters->>'cell','') = '' or a.cell = p_filters->>'cell')
 and (coalesce(p_filters->>'severity','') = '' or a.severity = p_filters->>'severity')
 and (coalesce(p_filters->>'type','') = '' or coalesce(nullif(a.metadata->>'type',''),split_part(coalesce(a.signature,'alerta'),':',1)) = p_filters->>'type')
 and (coalesce(p_filters->>'lot','') = '' or a.metadata->>'general_lot_code' = p_filters->>'lot')
 and (coalesce(p_filters->>'search','') = '' or strpos(lower(concat_ws(' ',a.message,a.metadata->>'order_number',a.metadata->>'client_lot_code',a.metadata->>'lot_code',a.metadata->>'customer_name',a.metadata->>'piece_uid',a.metadata->>'traceability_code')),lower(p_filters->>'search')) > 0)
 and (not (p_filters ? 'resolved') or coalesce(a.resolved,false) = (p_filters->>'resolved')::boolean)
 and (coalesce(p_filters->>'day','') = '' or (coalesce(a.triggered_at,a.created_at) at time zone 'America/Sao_Paulo')::date = (p_filters->>'day')::date);
$$;
revoke all on function public.get_mes_dashboard_alerts_v1(jsonb) from public,anon;
grant execute on function public.get_mes_dashboard_alerts_v1(jsonb) to authenticated;

-- Invoker preserves the caller's existing table and sector RLS.
create or replace function public.get_mes_dashboard_summary_v1(p_filters jsonb default '{}'::jsonb)
returns jsonb language sql stable security invoker set search_path = public, pg_temp as $$
with filtered as (
 select a.*,
 coalesce(nullif(a.metadata->>'type',''),split_part(coalesce(a.signature,'alerta'),':',1)) as kind,
 case when coalesce(a.triggered_at,a.created_at) >= now() - interval '15 days'
 then to_char(coalesce(a.triggered_at,a.created_at) at time zone 'America/Sao_Paulo','YYYY-MM-DD') end as day,
 case when coalesce(a.metadata->>'piece_count','') ~ '^[0-9]{1,12}(\.[0-9]{1,4})?$' then greatest((a.metadata->>'piece_count')::numeric,0) else 0 end as pieces
 from public.get_mes_dashboard_alerts_v1(p_filters) a
), grouped as (
 select cell,severity,resolved,kind,day,metadata->>'general_lot_code' as lot,count(*) as count,sum(pieces) as pieces
 from filtered group by cell,severity,resolved,kind,day,metadata->>'general_lot_code'
)
select jsonb_build_object('complete',true,'groups',coalesce(jsonb_agg(jsonb_build_object(
 'cell',cell,'severity',severity,'resolved',resolved,'_count',count,
 'triggered_at',case when day is null then null else day || 'T12:00:00Z' end,
 'metadata',jsonb_build_object('type',kind,'general_lot_code',lot,'piece_count',pieces))), '[]'::jsonb)) from grouped;
$$;
revoke all on function public.get_mes_dashboard_summary_v1(jsonb) from public,anon;
grant execute on function public.get_mes_dashboard_summary_v1(jsonb) to authenticated;
commit;
