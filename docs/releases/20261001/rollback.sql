-- Emergency rollback of this release only. No production data is deleted.
-- Roll back the frontend first; old frontend does not call the new MES functions.
begin;
set local lock_timeout = '3s';
drop trigger if exists quality_action_cycle_v1 on public.quality_actions;
drop trigger if exists quality_nc_closure_v1 on public.quality_nonconformities;
drop function if exists public.validate_quality_action_cycle_v1();
drop function if exists public.validate_quality_nc_closure_v1();
drop function if exists public.get_mes_dashboard_summary_v1(jsonb);
drop function if exists public.get_mes_dashboard_alerts_v1(jsonb);
commit;
