-- Desfaz 20261130050000: a confirmação volta a recalcular o plano na própria
-- chamada, e a tela e o processo de fundo voltam aos corpos anteriores.
-- Antes de desfazer, confira que nenhum encerramento está com conferência pendente
-- (summary ? 'verify_pending'); se houver, aguarde o processo de fundo conferir.
do $rb$
declare src text;
begin
 if exists(select 1 from private.external_packaging_imports where state='applying' and summary ? 'verify_pending') then
  raise exception 'Há encerramento com conferência pendente; aguarde o processo de fundo antes de desfazer.';
 end if;
 select definition into src from private.function_source_backup_v1 where name='public.confirm_admin_batch_completion_v1(uuid,text,text,text)';
 if src is null then raise exception 'Backup da confirmação não encontrado.'; end if;
 execute src;
 delete from private.function_source_backup_v1 where name='public.confirm_admin_batch_completion_v1(uuid,text,text,text)';
end $rb$;

create or replace function public.apply_admin_batch_completion_chunk_v1(p_job_id uuid)
returns jsonb language plpgsql security definer set search_path to 'pg_catalog' as $$
declare job private.external_packaging_imports; selected uuid;
begin
 select * into job from private.external_packaging_imports where id=p_job_id and source_kind='admin_confirmation';
 if not found then raise exception 'Encerramento administrativo não localizado.' using errcode='P0002'; end if;
 selected:=private.admin_batch_completion_authorize(job.batch_id);
 if selected<>job.sector_id then raise exception 'Selecione o setor original do encerramento.' using errcode='42501'; end if;
 if job.state='applying' and not pg_try_advisory_xact_lock(hashtextextended('external_packaging/'||job.batch_id::text,0)) then
  return private.admin_batch_completion_summary(job.id)||jsonb_build_object('background',true);
 end if;
 return private.admin_batch_completion_apply(p_job_id);
end $$;
revoke all on function public.apply_admin_batch_completion_chunk_v1(uuid) from public, anon;
grant execute on function public.apply_admin_batch_completion_chunk_v1(uuid) to authenticated;

create or replace function private.run_admin_batch_completion_worker_v1(p_budget_seconds integer default 20)
returns jsonb language plpgsql security definer set search_path to 'pg_catalog' as $$
declare job private.external_packaging_imports; started timestamptz:=clock_timestamp(); r jsonb; runs integer:=0; actor uuid; err text; code text;
begin
 if not pg_try_advisory_xact_lock(hashtextextended('admin_batch_completion_worker_v1',0)) then return jsonb_build_object('state','busy'); end if;
 select * into job from private.external_packaging_imports where source_kind='admin_confirmation' and state='applying'
  and coalesce((summary->>'worker_retry_at')::timestamptz,'-infinity'::timestamptz)<=now()
  order by created_at limit 1;
 if not found then return jsonb_build_object('state','idle'); end if;
 actor:=coalesce(nullif(job.summary->>'last_applied_by','')::uuid,job.created_by);
 perform set_config('request.jwt.claims',jsonb_build_object('sub',actor,'role','authenticated')::text,true);
 perform set_config('request.jwt.claim.sub',actor::text,true);
 perform set_config('request.jwt.claim.role','authenticated',true);
 perform set_config('request.headers',jsonb_build_object('x-client-info','acprod-workspace/1/'||job.sector_id::text)::text,true);
 perform set_config('leoflow.admin_chunk_seconds','5',true);
 loop
  exit when clock_timestamp()-started >= make_interval(secs=>p_budget_seconds);
  if not pg_try_advisory_xact_lock(hashtextextended('external_packaging/'||job.batch_id::text,0)) then exit; end if;
  begin
   r:=private.admin_batch_completion_apply(job.id);
  exception when others then
   get stacked diagnostics err=message_text, code=returned_sqlstate;
   update private.external_packaging_imports set summary=summary||jsonb_build_object('worker_error',err,'worker_error_code',code,
     'worker_retry_at',now()+interval '60 seconds') where id=job.id;
   return jsonb_build_object('state','error','job_id',job.id,'error',err,'code',code,'runs',runs);
  end;
  runs:=runs+1;
  exit when r->>'state' is distinct from 'applying';
 end loop;
 update private.external_packaging_imports set summary=summary-array['worker_error','worker_error_code','worker_retry_at']
  where id=job.id and summary ? 'worker_error';
 return jsonb_build_object('state','ran','job_id',job.id,'runs',runs,'processed',r->>'processed','job_state',r->>'state');
end $$;
revoke all on function private.run_admin_batch_completion_worker_v1(integer) from public, anon, authenticated;

drop function if exists private.admin_batch_completion_verify_v1(uuid);

do $cron$
begin
 if exists(select 1 from pg_namespace where nspname='cron') then
  perform cron.unschedule(jobid) from cron.job where jobname='admin-batch-completion-worker-v1';
  perform cron.schedule('admin-batch-completion-worker-v1','2 seconds',
   $$SET statement_timeout='40s'; SELECT private.run_admin_batch_completion_worker_v1(20);$$);
 end if;
end $cron$;
