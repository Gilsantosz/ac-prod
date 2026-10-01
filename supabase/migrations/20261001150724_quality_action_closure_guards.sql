begin;
set local lock_timeout = '3s';
set local statement_timeout = '30s';
-- Business invariants only; existing profile/sector policies remain authoritative.
create or replace function public.validate_quality_action_cycle_v1()
returns trigger language plpgsql security invoker set search_path = public, pg_temp as $$
declare nc_status text;
begin
 select status into nc_status from public.quality_nonconformities where id=new.nonconformity_id for update;
 if nc_status is null or nc_status='closed' then raise exception 'NC indisponível ou encerrada: não é possível alterar ações.'; end if;
 if nullif(btrim(new.what),'') is null or nullif(btrim(new.who_owner_name),'') is null or new.when_deadline is null then raise exception 'Informe ação, responsável e prazo.'; end if;
 if new.status in ('completed','verified','cancelled') and nullif(btrim(new.result_notes),'') is null then raise exception 'Registre a evidência/resultado ou a justificativa de cancelamento.'; end if;
 if new.status='verified' then
   if not new.efficacy_verified then raise exception 'Confirme a eficácia após a execução.'; end if;
   new.efficacy_verified_at := now(); new.efficacy_verified_by := auth.uid();
 else
   new.efficacy_verified := false; new.efficacy_verified_at := null; new.efficacy_verified_by := null;
 end if;
 return new;
end $$;
revoke all on function public.validate_quality_action_cycle_v1() from public,anon,authenticated;
create trigger quality_action_cycle_v1 before insert or update on public.quality_actions for each row execute function public.validate_quality_action_cycle_v1();
create or replace function public.validate_quality_nc_closure_v1()
returns trigger language plpgsql security invoker set search_path = public, pg_temp as $$
begin
 if new.status='closed' and old.status is distinct from 'closed' then
   if nullif(btrim(new.notes),'') is null or new.notes is not distinct from old.notes then raise exception 'Informe a justificativa e o resultado do encerramento.'; end if;
   if exists(select 1 from public.quality_actions a where a.nonconformity_id=new.id and a.status<>'cancelled' and (a.status<>'verified' or not a.efficacy_verified)) then raise exception 'Conclua e verifique a eficácia das ações antes de encerrar a NC.'; end if;
   new.closed_at:=now(); new.closed_by:=auth.uid();
 end if;
 return new;
end $$;
revoke all on function public.validate_quality_nc_closure_v1() from public,anon,authenticated;
create trigger quality_nc_closure_v1 before update on public.quality_nonconformities for each row execute function public.validate_quality_nc_closure_v1();
commit;
