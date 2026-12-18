-- Limpeza conservadora das prévias de conciliação CSV abandonadas.
--
-- Cada prévia guarda uma decisão por peça (o "como ficaria"), mesmo quando o
-- usuário desiste e reenvia o arquivo. Em 01/12/2026 havia 29 prévias assim, com
-- 75.730 decisões não processadas, ocupando espaço na maior tabela do banco
-- (private.external_packaging_decisions, 3,2 GB) no plano Micro.
--
-- Uma prévia só é apagada quando TODAS as condições valem:
--   * é conciliação CSV (official_csv) ainda em 'preview' (nunca confirmada);
--   * tem mais de 30 dias;
--   * o mesmo lote já tem uma conciliação CSV posterior e concluída;
--   * nenhuma decisão dela foi processada e ela não tem evidência;
--   * nenhum trabalho da fila de arquivos aponta para ela.
-- Histórico, conciliações concluídas ou interrompidas e encerramentos
-- administrativos nunca entram. Cada rodada apaga no máximo 3 prévias, só de
-- lotes sem outro processo em andamento (trava do lote), e registra auditoria.
-- A trava do lote evita disputar com uma conciliação ou encerramento ativos.

create or replace function private.purge_superseded_csv_previews_v1(p_min_age interval default '30 days', p_max_imports integer default 3)
returns jsonb language plpgsql security definer set search_path to 'pg_catalog' set lock_timeout to '2s' as $$
declare candidate record; purged uuid[]:='{}'; decisions bigint:=0; n bigint;
begin
 if p_min_age < interval '30 days' or p_max_imports not between 1 and 20 then
  raise exception 'Parâmetros de limpeza fora do limite conservador.' using errcode='22023';
 end if;
 for candidate in
  select i.id, i.batch_id, i.file_name, i.created_at
    from private.external_packaging_imports i
   where i.source_kind='official_csv' and i.state='preview' and i.created_at < now()-p_min_age
     and exists(select 1 from private.external_packaging_imports n where n.batch_id=i.batch_id and n.source_kind='official_csv'
                and n.state='completed' and n.created_at>i.created_at)
     and not exists(select 1 from private.external_packaging_decisions d where d.import_id=i.id and d.processed)
     and not exists(select 1 from private.external_packaging_evidence e where e.import_id=i.id)
     and not exists(select 1 from private.file_jobs_v1 f where f.resource_id=i.id)
   order by i.created_at
   limit p_max_imports
 loop
  if not pg_try_advisory_xact_lock(hashtextextended('external_packaging/'||candidate.batch_id::text,0)) then continue; end if;
  -- Confere de novo sob a trava: a prévia não pode ter mudado de estado.
  perform 1 from private.external_packaging_imports where id=candidate.id and state='preview' for update;
  if not found then continue; end if;
  select count(*) into n from private.external_packaging_decisions where import_id=candidate.id;
  delete from private.external_packaging_imports where id=candidate.id and state='preview';
  purged:=purged||candidate.id; decisions:=decisions+n;
  insert into public.system_audit_logs(user_id,action,entity,entity_id,metadata,success)
  values(null,'external_packaging.superseded_preview_purged','promob_import_batches',candidate.batch_id::text,
   jsonb_build_object('import_id',candidate.id,'file_name',candidate.file_name,'created_at',candidate.created_at,
    'decisions',n,'rule','official_csv preview > '||p_min_age::text||', superseded by later completed import, nothing processed'),true);
 end loop;
 return jsonb_build_object('purged_imports',cardinality(purged),'purged_decisions',decisions,'import_ids',to_jsonb(purged));
end $$;
revoke all on function private.purge_superseded_csv_previews_v1(interval, integer) from public, anon, authenticated, service_role;

-- Uma rodada por dia às 04:40 UTC (01:40 em Brasília), fora do turno.
do $cron$
begin
 if exists(select 1 from pg_extension where extname='pg_cron') then
  perform cron.unschedule(jobid) from cron.job where jobname='leoflow-purge-superseded-csv-previews-v1';
  perform cron.schedule('leoflow-purge-superseded-csv-previews-v1','40 4 * * *',
   $$SET statement_timeout='120s'; SELECT private.purge_superseded_csv_previews_v1();$$);
 end if;
end $cron$;
