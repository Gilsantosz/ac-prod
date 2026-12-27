-- Tarefas de 1 minuto só fazem o trabalho pesado quando há novidade.
--
-- Medição (02 a 03/12/2026, plano Micro):
-- * atualiza_oee_minuto recalculava ciclos_observados e oee_tempo_real a cada
--   minuto. As tabelas de origem (apontamentos_producao, paradas_equipamento,
--   amostras_ciclo, ciclo_produto_equipamento) estão vazias e equipamentos e
--   produtos não mudaram desde 29/11; ainda assim, cada recálculo apagava e
--   regravava as 5 linhas de oee_tempo_real só para trocar atualizado_em
--   (23 mil regravações, ~7 MB/h de escrita em disco).
-- * mes-alert-completion-sync-v1 percorria até 250 dos 453 alertas abertos a
--   cada minuto, 24 h por dia, travando cada um (FOR UPDATE), o que gera
--   escrita em disco mesmo quando nada muda (~8 MB/h). Estourou o tempo
--   limite 2 vezes em 13,5 h.
--
-- Como funciona:
-- * A cada minuto, a tarefa lê os contadores de alteração que o Postgres já
--   mantém por tabela (pg_stat_all_tables). Nada é acrescentado às gravações
--   das telas: nenhum gatilho novo nas tabelas de produção.
-- * OEE: recalcula se os dados de origem mudaram, se virou o dia em Brasília
--   (a consulta usa a data de hoje e uma janela de 30 dias) ou se o último
--   cálculo tem mais de 60 minutos (atualizado_em nunca fica mais velho que 1 h).
-- * Alertas: se peças, lotes, reposições, alertas ou posse por setor mudaram,
--   faz a passada completa como antes (ceil(abertos / 250) + 1 rodadas, para
--   cobrir todos a partir de qualquer posição). Sem novidade, não roda; a cada
--   30 minutos roda uma vez por garantia.
-- * Os contadores só mudam depois que a transação termina; uma alteração que
--   chega durante o cálculo muda o contador e provoca novo cálculo no minuto
--   seguinte. Nenhuma alteração fica sem cálculo; no pior caso há um a mais.
-- * Se a leitura dos contadores falhar, a tarefa roda como antes.
--
-- Desligar sem reverter (volta a rodar sempre, como antes):
--   update private.oee_refresh_guard_v1 set enabled = false;
--   update private.mes_alert_sync_guard_v1 set enabled = false;
-- Reversão completa: supabase/rollbacks/20261203040000_oee_alerts_run_on_change_v1.sql

set local lock_timeout = '3s';

-- Assinatura das alterações das tabelas: muda a cada INSERT/UPDATE/DELETE
-- confirmado, a cada mudança de linhas vivas (TRUNCATE, VACUUM) e se as
-- estatísticas forem zeradas. Mudança a mais só provoca um cálculo a mais.
create or replace function private.table_change_fingerprint_v1(p_tables regclass[])
returns text
language sql
stable
security definer
set search_path to 'pg_catalog'
as $fn$
  select coalesce(string_agg(s.relid::text || ':' || (s.n_tup_ins + s.n_tup_upd + s.n_tup_del)::text
           || ':' || s.n_live_tup::text, ',' order by s.relid), '')
      || '|' || coalesce((select d.stats_reset::text from pg_stat_database d where d.datname = current_database()), '')
    from pg_stat_all_tables s
   where s.relid = any (p_tables)
$fn$;

create table if not exists private.oee_refresh_guard_v1 (
  singleton boolean primary key default true check (singleton),
  enabled boolean not null default true,
  fingerprint text,
  day date,
  refreshed_at timestamptz,
  last_reason text,
  checked_at timestamptz,
  skipped_since_refresh integer not null default 0
);
comment on table private.oee_refresh_guard_v1 is
  'Recalcula ciclos_observados e oee_tempo_real só com dados novos, na virada do dia ou a cada 60 min.';
insert into private.oee_refresh_guard_v1 (singleton) values (true) on conflict do nothing;

create table if not exists private.mes_alert_sync_guard_v1 (
  singleton boolean primary key default true check (singleton),
  enabled boolean not null default true,
  fingerprint text,
  runs_left integer not null default 0,
  ran_at timestamptz,
  last_reason text,
  checked_at timestamptz
);
comment on table private.mes_alert_sync_guard_v1 is
  'Roda a conferência de alertas de conclusão só quando peças, lotes, reposições, alertas ou posse mudam (e a cada 30 min).';
insert into private.mes_alert_sync_guard_v1 (singleton) values (true) on conflict do nothing;

alter table private.oee_refresh_guard_v1 enable row level security;
alter table private.mes_alert_sync_guard_v1 enable row level security;
revoke all on table private.oee_refresh_guard_v1, private.mes_alert_sync_guard_v1 from public, anon, authenticated;

create or replace function private.refresh_oee_if_changed_v1()
returns jsonb
language plpgsql
security definer
set search_path to 'pg_catalog'
as $fn$
declare
  g private.oee_refresh_guard_v1;
  fp text;
  today date := (now() at time zone 'America/Sao_Paulo')::date;
  reason text;
begin
  begin
    fp := private.table_change_fingerprint_v1(array[
      'public.equipamentos', 'public.produtos', 'public.apontamentos_producao',
      'public.paradas_equipamento', 'public.amostras_ciclo', 'public.ciclo_produto_equipamento'
    ]::regclass[]);
  exception when others then
    fp := null;
  end;
  select * into g from private.oee_refresh_guard_v1 where singleton for update;
  reason := case
    when not found or not g.enabled then 'sempre'
    when fp is null then 'sem_assinatura'
    when g.fingerprint is distinct from fp then 'dados_mudaram'
    when g.day is distinct from today then 'virada_do_dia'
    when g.refreshed_at is null or g.refreshed_at < now() - interval '60 minutes' then 'limite_60_min'
  end;
  if reason is null then
    update private.oee_refresh_guard_v1
       set checked_at = now(), skipped_since_refresh = skipped_since_refresh + 1
     where singleton;
    return jsonb_build_object('refreshed', false);
  end if;
  -- Mesma ordem do comando anterior: oee_tempo_real lê ciclos_observados.
  refresh materialized view concurrently public.ciclos_observados;
  refresh materialized view concurrently public.oee_tempo_real;
  update private.oee_refresh_guard_v1
     set fingerprint = fp, day = today, refreshed_at = now(), last_reason = reason,
         checked_at = now(), skipped_since_refresh = 0
   where singleton;
  return jsonb_build_object('refreshed', true, 'reason', reason);
end
$fn$;

create or replace function private.reconcile_mes_completion_alerts_if_changed_v1(p_limit integer default 250)
returns jsonb
language plpgsql
security definer
set search_path to 'pg_catalog'
as $fn$
declare
  g private.mes_alert_sync_guard_v1;
  fp text;
  open_alerts integer;
  reason text;
  r jsonb;
begin
  begin
    fp := private.table_change_fingerprint_v1(array[
      'public.production_pieces', 'public.production_lots', 'public.replacement_orders',
      'public.alert_logs', 'private.ws_ownership'
    ]::regclass[]);
  exception when others then
    fp := null;
  end;
  select * into g from private.mes_alert_sync_guard_v1 where singleton for update;
  if not found or not g.enabled or fp is null then
    return private.reconcile_mes_completion_alerts_v1(p_limit) || jsonb_build_object('guard', 'sempre');
  end if;
  if g.fingerprint is distinct from fp then
    -- Mesmo filtro de reconcile_mes_completion_alerts_v1 (índice alert_logs_completion_sync_v1_idx).
    select count(*) into open_alerts
      from public.alert_logs
     where source = 'mes_diagnostic' and resolved = false
       and split_part(signature, ':', 1) in ('stuck_pieces_group', 'pending_special_piece',
                                             'pending_replacement', 'late_lot', 'blocked_lot');
    -- Uma passada completa a partir de qualquer posição do cursor.
    g.runs_left := ceil(greatest(open_alerts, 1)::numeric / greatest(p_limit, 1))::integer + 1;
    reason := 'dados_mudaram';
  elsif g.runs_left > 0 then
    reason := 'completando_passada';
  elsif g.ran_at is null or g.ran_at < now() - interval '30 minutes' then
    g.runs_left := 1;
    reason := 'limite_30_min';
  end if;
  if reason is null then
    update private.mes_alert_sync_guard_v1 set checked_at = now() where singleton;
    return jsonb_build_object('scanned', 0, 'resolved', 0, 'updated', 0, 'busy', false, 'guard', 'sem_novidade');
  end if;
  -- Se a conferência falhar (tempo limite), nada abaixo é gravado e o próximo
  -- minuto tenta de novo, como antes.
  r := private.reconcile_mes_completion_alerts_v1(p_limit);
  update private.mes_alert_sync_guard_v1
     set fingerprint = fp,
         runs_left = case when coalesce((r->>'busy')::boolean, false) then g.runs_left
                          else greatest(g.runs_left - 1, 0) end,
         ran_at = now(), last_reason = reason, checked_at = now()
   where singleton;
  return r || jsonb_build_object('guard', reason);
end
$fn$;

revoke all on function private.table_change_fingerprint_v1(regclass[]) from public, anon, authenticated;
revoke all on function private.refresh_oee_if_changed_v1() from public, anon, authenticated;
revoke all on function private.reconcile_mes_completion_alerts_if_changed_v1(integer) from public, anon, authenticated;

-- As tarefas passam a chamar as versões com verificação; horário e limites iguais.
do $jobs$
declare
  v_jobid bigint;
begin
  if not exists (select 1 from pg_extension where extname = 'pg_cron') then
    return;
  end if;
  execute $q$select jobid from cron.job where jobname = 'atualiza_oee_minuto' and username = 'postgres'$q$ into v_jobid;
  if v_jobid is not null then
    execute 'select cron.alter_job(job_id := $1, command := $2)'
      using v_jobid, 'SELECT private.refresh_oee_if_changed_v1();';
  end if;
  v_jobid := null;
  execute $q$select jobid from cron.job where jobname = 'mes-alert-completion-sync-v1' and username = 'postgres'$q$ into v_jobid;
  if v_jobid is not null then
    execute 'select cron.alter_job(job_id := $1, command := $2)'
      using v_jobid, 'SET statement_timeout=''8s''; SET lock_timeout=''1s''; SELECT private.reconcile_mes_completion_alerts_if_changed_v1(250);';
  end if;
end
$jobs$;
