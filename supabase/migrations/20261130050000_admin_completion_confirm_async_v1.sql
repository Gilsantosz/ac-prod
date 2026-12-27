-- Encerramento de lote: a confirmação responde na hora e a conferência pesada
-- passa para o processo de fundo do servidor.
--
-- Antes, confirm_admin_batch_completion_v1 recalculava o plano completo do lote
-- (retrato de cada peça, setor, reposições e qualidade) para conferir a prévia.
-- Num lote de 3.084 peças isso leva 35 s com o disco frio. A confirmação estourava
-- o limite de 25 s, falhava, o usuário tentava de novo, e cada tentativa ocupava
-- o disco e derrubava a Consulta de Lotes e Pedidos ao mesmo tempo.
--
-- Agora a confirmação faz só as conferências rápidas (frase, motivo, prévia
-- válida, nenhum outro processo no lote), grava a declaração e marca o encerramento
-- como "conferência pendente". Nada é gravado nas peças até o processo de fundo
-- refazer o plano e confirmar que a composição é a mesma da prévia, sob a mesma
-- trava do lote. Se mudou, o encerramento é interrompido como no botão
-- "Interromper", sem nenhuma peça alterada.

create table if not exists private.function_source_backup_v1 (
  name text primary key,
  definition text not null,
  saved_at timestamptz not null default now()
);
revoke all on private.function_source_backup_v1 from public, anon, authenticated;

-- 1. Confirmação: troca a conferência pelo plano completo pela marca de conferência.
do $patch$
declare src text := pg_get_functiondef('public.confirm_admin_batch_completion_v1(uuid,text,text,text)'::regprocedure);
  patched text;
  old_check text := $a$ plan:=private.admin_batch_completion_plan(job.batch_id);
 IF p_fingerprint IS DISTINCT FROM job.fingerprint OR plan->>'fingerprint' IS DISTINCT FROM job.fingerprint
   OR (plan->'summary'->>'can_apply')::boolean IS NOT TRUE THEN$a$;
  new_check text := $b$ -- O plano completo é conferido pelo processo de fundo, sem o limite de tempo da tela.
 IF p_fingerprint IS DISTINCT FROM job.fingerprint OR (job.summary->>'can_apply')::boolean IS NOT TRUE THEN$b$;
  old_update text := $a$UPDATE private.external_packaging_imports SET state='applying',confirmed_at=now(),admin_reason=btrim(p_reason),$a$;
  new_update text := $b$UPDATE private.external_packaging_imports SET state='applying',confirmed_at=now(),admin_reason=btrim(p_reason),
  summary=summary||jsonb_build_object('verify_pending',true),$b$;
begin
 if position('verify_pending' in src) > 0 then return; end if; -- já aplicada
 if position(old_check in src) = 0 or position(old_update in src) = 0 then
  raise exception 'SOURCE_DRIFT: confirm_admin_batch_completion_v1 não corresponde ao corpo esperado';
 end if;
 patched := replace(replace(src, old_check, new_check), old_update, new_update);
 if position('admin_batch_completion_plan' in patched) > 0 or position($c$'verify_pending',true$c$ in patched) = 0 then
  raise exception 'SOURCE_DRIFT: confirm_admin_batch_completion_v1 não corresponde ao corpo esperado';
 end if;
 insert into private.function_source_backup_v1(name, definition)
 values ('public.confirm_admin_batch_completion_v1(uuid,text,text,text)', src)
 on conflict (name) do update set definition = excluded.definition, saved_at = now();
 execute patched;
end $patch$;

-- 2. Conferência no servidor: mesmo plano e mesma comparação que a confirmação fazia.
create or replace function private.admin_batch_completion_verify_v1(p_job_id uuid)
returns jsonb language plpgsql security definer set search_path to 'pg_catalog' as $$
declare job private.external_packaging_imports; plan jsonb; failure text;
begin
 select * into job from private.external_packaging_imports where id=p_job_id and source_kind='admin_confirmation' for update;
 if not found or job.state<>'applying' or not (job.summary ? 'verify_pending') then
  return jsonb_build_object('state','skipped');
 end if;
 plan := private.admin_batch_completion_plan(job.batch_id);
 if plan->>'fingerprint' is distinct from job.fingerprint or (plan->'summary'->>'can_apply')::boolean is not true then
  failure := 'A composição ou o estado mudou desde a prévia. Nenhuma peça foi alterada. Gere uma nova prévia.';
 elsif exists(select 1 from private.external_packaging_imports where batch_id=job.batch_id and state='applying' and id<>job.id) then
  failure := 'Existe outro processo em andamento para o lote. Nenhuma peça foi alterada.';
 end if;
 if failure is not null then
  update private.external_packaging_imports set state='stopped',
   summary=(summary-'verify_pending')||jsonb_build_object('can_apply',false,'can_resume',false,'verify_failed_at',now(),
    'errors',jsonb_build_array(failure)) where id=job.id;
  insert into public.system_audit_logs(user_id,action,entity,entity_id,metadata,success)
  values(auth.uid(),'admin_batch_completion.verification_failed','promob_import_batches',job.batch_id::text,
   jsonb_build_object('job_id',job.id,'reason',failure),false);
  return jsonb_build_object('state','stopped','error',failure);
 end if;
 update private.external_packaging_imports set summary=(summary-'verify_pending')||jsonb_build_object('verified_at',now())
  where id=job.id;
 return jsonb_build_object('state','verified');
end $$;
revoke all on function private.admin_batch_completion_verify_v1(uuid) from public, anon, authenticated;

-- 3. Tela: enquanto a conferência está pendente, nada é gravado; ela só acompanha.
create or replace function public.apply_admin_batch_completion_chunk_v1(p_job_id uuid)
returns jsonb language plpgsql security definer set search_path to 'pg_catalog' as $$
declare job private.external_packaging_imports; selected uuid;
begin
 select * into job from private.external_packaging_imports where id=p_job_id and source_kind='admin_confirmation';
 if not found then raise exception 'Encerramento administrativo não localizado.' using errcode='P0002'; end if;
 selected:=private.admin_batch_completion_authorize(job.batch_id);
 if selected<>job.sector_id then raise exception 'Selecione o setor original do encerramento.' using errcode='42501'; end if;
 if job.state='applying' and (job.summary ? 'verify_pending'
   or not pg_try_advisory_xact_lock(hashtextextended('external_packaging/'||job.batch_id::text,0))) then
  return private.admin_batch_completion_summary(job.id)||jsonb_build_object('background',true);
 end if;
 return private.admin_batch_completion_apply(p_job_id);
end $$;
revoke all on function public.apply_admin_batch_completion_chunk_v1(uuid) from public, anon;
grant execute on function public.apply_admin_batch_completion_chunk_v1(uuid) to authenticated;

-- 4. Processo de fundo: confere primeiro (uma rodada só) e depois aplica.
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
 if job.summary ? 'verify_pending' then
  if not pg_try_advisory_xact_lock(hashtextextended('external_packaging/'||job.batch_id::text,0)) then
   return jsonb_build_object('state','busy','job_id',job.id);
  end if;
  begin
   r:=private.admin_batch_completion_verify_v1(job.id);
  exception when others then
   get stacked diagnostics err=message_text, code=returned_sqlstate;
   update private.external_packaging_imports set summary=summary||jsonb_build_object('worker_error',err,'worker_error_code',code,
     'worker_retry_at',now()+interval '60 seconds') where id=job.id;
   return jsonb_build_object('state','error','job_id',job.id,'error',err,'code',code,'phase','verify');
  end;
  update private.external_packaging_imports set summary=summary-array['worker_error','worker_error_code','worker_retry_at']
   where id=job.id and summary ? 'worker_error';
  -- A aplicação começa na próxima rodada, com o orçamento de tempo inteiro.
  return jsonb_build_object('state','verified','job_id',job.id,'result',r);
 end if;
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

-- 5. A conferência de um lote grande com o disco frio leva até ~40 s: o processo
--    de fundo ganha 120 s por rodada (a aplicação continua limitada a 20 s).
do $cron$
begin
 if exists(select 1 from pg_namespace where nspname='cron') then
  perform cron.unschedule(jobid) from cron.job where jobname='admin-batch-completion-worker-v1';
  perform cron.schedule('admin-batch-completion-worker-v1','2 seconds',
   $$SET statement_timeout='120s'; SELECT private.run_admin_batch_completion_worker_v1(20);$$);
 end if;
end $cron$;
