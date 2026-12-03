-- Posse por setor de recursos que não existem mais (private.ws_ownership órfã):
-- limpeza noturna em lotes e prevenção por varredura.
--
-- Medição (03/12/2026, produção, plano Micro):
-- * private.ws_ownership tem 1.571.437 linhas (576 MB com índices; heap 173 MB).
--   858.460 (54,6%) são órfãs: o recurso não existe mais na tabela de origem.
--   Órfãs / total por relação: alert_logs 677.428 / 696.849 (97%),
--   production_search_index 50.963 / 52.081 (98%), production_events 23.792 / 124.879,
--   pcp_import_rows 20.578 / 113.261, production_pieces 20.430 / 113.146,
--   production_tags 20.430 / 113.146, production_lot_items 20.428 / 113.135,
--   production_realtime_counters 7.337 / 7.580 (97%), production_orders 4.556 / 5.678 (80%),
--   production_stage_readings 3.364, production_collection_events 3.354,
--   pcp_import_logs 2.958, production_entries 2.330, production_lots 294,
--   customer_covers 107, production_cell_lot_states 66, promob_import_batches 15
--   e 30 linhas em 10 relações pequenas. Nenhum resource_id fora do formato uuid.
-- * Origem: (1) INSERT ... ON CONFLICT (signature) DO UPDATE do conciliador de
--   alertas (reconcile_mes_alerts): o gatilho BEFORE INSERT (private.ws_guard_write)
--   grava a posse do id sorteado antes de o conflito aparecer e a linha nunca
--   é gravada (alert_logs: 2.573 das 3.214 posses criadas hoje; n_tup_del = 0
--   desde 29/11; production_realtime_counters é o mesmo padrão). (2) Tabelas
--   regeneradas com ids novos (production_search_index). (3) Exclusão de
--   importações, pedidos e lotes (peças, tags, itens, linhas de importação,
--   eventos). Nenhuma rotina apaga posse: o gatilho de exclusão a retém de
--   propósito ("root metadata retained for audit/history"), mas nada lê a posse
--   de recurso que não existe.
-- * Quem lê private.ws_ownership: as políticas workspace_selected_read e as
--   views sector_workspace.* (posse JUNTO com a linha viva), o gatilho de escrita
--   (posse do id gravado e das relações-pai de uma linha que está sendo gravada)
--   e a conciliação de alertas. Recurso inexistente só importa se alguém recriar
--   o mesmo id ou se uma linha viva ainda apontar para ele (relação-pai em
--   private.ws_edges); a limpeza nunca remove posse nesses dois casos (abaixo).
--   Em produção, hoje, nenhuma linha viva aponta para recurso órfão.
-- * Custo: a PK e o índice por setor somam 328 MB para meio milhão de linhas
--   que ninguém consulta; a tabela é lida por toda política de leitura.
--
-- Por que varredura periódica e não gatilho de exclusão:
-- * O gatilho de exclusão não impede a maior origem (79% das órfãs): ids que
--   nunca chegam a ser gravados. Teriam de ser ~75 gatilhos novos (ou mexer em
--   private.ws_guard_write, cuja definição é fixada por md5 em migrações e
--   provas), cada exclusão de importação (100 mil+ linhas) ganharia uma
--   exclusão a mais na mesma transação, e uma falha ali bloquearia a exclusão
--   do negócio. A varredura não acrescenta nada ao caminho de escrita e deixa
--   só as órfãs mais novas que min_age (3 dias): hoje 3 a 6 mil por dia, picos
--   de 60 mil, ou seja ~10 a 25 mil linhas (1% da tabela) em vez de 858 mil.
--   Para segurar menos, reduzir min_age (mínimo de 1 hora) em ..._state_v1.
--
-- Como funciona:
-- * Tarefa pg_cron leoflow-ws-ownership-orphans-v1, fora do turno: das 22:00 às
--   05:59 (Brasília) a cada minuto, enquanto houver o que limpar. Cada execução
--   trabalha até 45 s, em lotes de 10 mil linhas, com pausa de 1 s entre lotes,
--   e termina sozinha (cabe no statement_timeout de 120 s). O progresso do ciclo
--   fica em private.ws_ownership_orphans_state_v1; o ciclo termina quando todas
--   as relações foram varridas até um lote incompleto. Então a tarefa passa à
--   cadência ociosa (uma conferência por dia, 22:10) e só volta à rápida se
--   a conferência diária não couber em 45 s.
-- * Só apaga a posse que cumpre TODAS as condições: relação com tabela base em
--   public e coluna id uuid; resource_id no formato canônico de uuid; nenhuma
--   linha com esse id na tabela de origem; criada há mais de 3 dias; nenhuma
--   linha viva de outra tabela aponta para esse id (private.ws_edges).
--   profiles, cells e operators nunca entram (a exclusão de posse deles
--   invalida o cache de autoridade de todos).
-- * Quarentena: a posse removida é copiada para
--   private.ws_ownership_orphans_removed_v1 por 30 dias (exceto alert_logs,
--   cujos ids são sorteados e nunca reaproveitados) e pode ser devolvida com
--   private.ws_ownership_orphans_restore_v1().
-- * Disjuntor: 3 erros seguidos (ou uma execução interrompida no meio de um
--   lote) pausam a tarefa por 6 horas; o erro fica em last_error.
-- * Os 3 gatilhos de private.ws_ownership (consultation_revision_*) rodam na
--   exclusão, mas posse de recurso inexistente não gera nenhuma revisão.
--
-- Esta migração instala e LIGA a limpeza. Nada roda antes das 22:00 de Brasília.
-- Desligar sem reverter: update private.ws_ownership_orphans_state_v1 set enabled = false;
--   (vale na execução seguinte; para parar a agenda: select cron.unschedule('leoflow-ws-ownership-orphans-v1');)
-- Executar agora (fora da janela): update private.ws_ownership_orphans_state_v1 set ignore_window = true;
--   e call private.ws_ownership_orphans_run_v1(); (voltar ignore_window para false depois).
-- Reversão completa: supabase/rollbacks/20261203160000_ws_ownership_orphans_v1.sql
-- Reconstrução dos índices (depois da limpeza): supabase/maintenance/ws_ownership_reindex_v1.sql

set local lock_timeout = '3s';

create table if not exists private.ws_ownership_orphans_state_v1 (
  id boolean primary key default true check (id),
  enabled boolean not null default true,
  batch_size integer not null default 10000 check (batch_size between 1000 and 20000),
  min_age interval not null default interval '3 days' check (min_age >= interval '1 hour'),
  pause_ms integer not null default 1000 check (pause_ms between 0 and 60000),
  budget_seconds integer not null default 45 check (budget_seconds between 5 and 80),
  window_start_hour integer not null default 22 check (window_start_hour between 0 and 23),
  window_end_hour integer not null default 6 check (window_end_hour between 0 and 23),
  ignore_window boolean not null default false,
  quarantine_days integer not null default 30 check (quarantine_days between 1 and 365),
  max_errors integer not null default 3 check (max_errors between 1 and 20),
  exclude_relations text[] not null default array['profiles', 'cells', 'operators'],
  no_quarantine text[] not null default array['alert_logs'],
  fast_schedule text not null default '* 1-8 * * *',
  idle_schedule text not null default '10 1 * * *',
  mode text not null default 'fast' check (mode in ('fast', 'idle')),
  cycle_started_at timestamptz,
  done_relations text[] not null default '{}',
  cycle_removed bigint not null default 0,
  inflight_relation text,
  inflight_since timestamptz,
  consecutive_errors integer not null default 0,
  breaker_until timestamptz,
  last_error text,
  last_error_at timestamptz,
  last_cycle_at timestamptz,
  last_cycle_removed bigint,
  removed_total bigint not null default 0,
  updated_at timestamptz not null default clock_timestamp()
);
comment on table private.ws_ownership_orphans_state_v1 is
  'Configuração e progresso da limpeza de posse órfã (private.ws_ownership). Linha única.';
insert into private.ws_ownership_orphans_state_v1 (id) values (true) on conflict (id) do nothing;

create table if not exists private.ws_ownership_orphans_runs_v1 (
  id bigint generated always as identity primary key,
  started_at timestamptz not null default clock_timestamp(),
  finished_at timestamptz,
  removed integer not null default 0,
  relations jsonb not null default '{}'::jsonb,
  cycle_complete boolean not null default false,
  error text
);
create index if not exists ws_ownership_orphans_runs_v1_started on private.ws_ownership_orphans_runs_v1 (started_at);
comment on table private.ws_ownership_orphans_runs_v1 is
  'Execuções da limpeza de posse órfã (guardadas por 30 dias).';

create table if not exists private.ws_ownership_orphans_removed_v1 (
  relation_name text not null,
  resource_id text not null,
  sector_id uuid not null,
  source text not null,
  created_at timestamptz not null,
  removed_at timestamptz not null default clock_timestamp(),
  primary key (relation_name, resource_id)
);
create index if not exists ws_ownership_orphans_removed_v1_at on private.ws_ownership_orphans_removed_v1 (removed_at);
comment on table private.ws_ownership_orphans_removed_v1 is
  'Quarentena da posse órfã removida (30 dias). Devolver com private.ws_ownership_orphans_restore_v1().';

alter table private.ws_ownership_orphans_state_v1 enable row level security;
alter table private.ws_ownership_orphans_runs_v1 enable row level security;
alter table private.ws_ownership_orphans_removed_v1 enable row level security;
revoke all on table private.ws_ownership_orphans_state_v1, private.ws_ownership_orphans_runs_v1,
  private.ws_ownership_orphans_removed_v1 from public, anon, authenticated;

-- Relações que a limpeza pode varrer: estão em ws_relations, têm tabela base em
-- public com coluna id uuid e não estão em exclude_relations. As menores primeiro.
create or replace function private.ws_ownership_orphans_relations_v1()
returns setof text
language sql
stable
security definer
set search_path to 'pg_catalog'
as $fn$
  select r.relation_name
    from private.ws_relations r
    join pg_class c on c.relname = r.relation_name
     and c.relnamespace = 'public'::regnamespace
     and c.relkind in ('r', 'p')
    join pg_attribute a on a.attrelid = c.oid
     and a.attname = 'id' and a.attnum > 0 and not a.attisdropped
     and a.atttypid = 'uuid'::regtype
   where r.relation_name <> all (coalesce(
           (select s.exclude_relations from private.ws_ownership_orphans_state_v1 s where s.id),
           array['profiles', 'cells', 'operators']))
   order by c.reltuples, r.relation_name
$fn$;

-- Condições "nenhuma linha viva aponta para este id", uma por relação-filha de
-- private.ws_edges cuja tabela existe em public. p_rid é a expressão uuid do id.
create or replace function private.ws_ownership_orphans_refs_sql_v1(p_relation text, p_rid text)
returns text
language plpgsql
stable
security definer
set search_path to 'pg_catalog'
as $fn$
declare
  e record;
  v_sql text := '';
begin
  for e in
    select ed.relation_name as child, ed.column_name as col, a.atttypid as typ
      from private.ws_edges ed
      join pg_class c on c.relname = ed.relation_name
       and c.relnamespace = 'public'::regnamespace
       and c.relkind in ('r', 'p')
      join pg_attribute a on a.attrelid = c.oid
       and a.attname = ed.column_name and a.attnum > 0 and not a.attisdropped
     where ed.parent_relation = p_relation
     order by 1, 2
  loop
    if e.typ = 'uuid'::regtype then
      v_sql := v_sql || format(' and not exists (select 1 from public.%I x where x.%I = %s)', e.child, e.col, p_rid);
    else
      v_sql := v_sql || format(' and not exists (select 1 from public.%I x where x.%I::text = w.resource_id)', e.child, e.col);
    end if;
  end loop;
  return v_sql;
end
$fn$;

-- Um lote: apaga até p_limit posses órfãs e elegíveis de UMA relação e devolve
-- quantas apagou. É a única função que apaga posse. Menos de p_limit = relação limpa.
create or replace function private.ws_ownership_orphans_sweep_v1(
  p_relation text,
  p_limit integer default 10000,
  p_min_age interval default interval '3 days',
  p_keep boolean default true)
returns integer
language plpgsql
security definer
set search_path to 'pg_catalog'
as $fn$
declare
  v_re constant text := '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
  v_rid text := format('case when w.resource_id ~ %L then w.resource_id::uuid end', v_re);
  v_removed integer;
begin
  if p_limit is null or p_limit < 1 or p_limit > 20000 then
    raise exception 'ws_ownership_orphans_sweep_v1: limite inválido (%)', p_limit;
  end if;
  if p_min_age is null or p_min_age < interval '1 hour' then
    raise exception 'ws_ownership_orphans_sweep_v1: idade mínima inválida (%)', p_min_age;
  end if;
  if not exists (select 1 from private.ws_ownership_orphans_relations_v1() as r(rel) where r.rel = p_relation) then
    return 0;
  end if;
  execute format($q$
    with cand as materialized (
      select w.relation_name, w.resource_id
        from private.ws_ownership w
       where w.relation_name = %1$L
         and w.created_at < clock_timestamp() - %2$L::interval
         and w.resource_id ~ %3$L
         and not exists (select 1 from public.%4$I t where t.id = %5$s)
         %6$s
       order by w.resource_id
       limit %7$s
    ), del as (
      delete from private.ws_ownership o
        using cand c
       where o.relation_name = c.relation_name and o.resource_id = c.resource_id
      returning o.relation_name, o.resource_id, o.sector_id, o.source, o.created_at
    ), kept as (
      insert into private.ws_ownership_orphans_removed_v1 (relation_name, resource_id, sector_id, source, created_at)
      select d.relation_name, d.resource_id, d.sector_id, d.source, d.created_at
        from del d
       where %8$L::boolean
      on conflict (relation_name, resource_id) do update
        set sector_id = excluded.sector_id, source = excluded.source,
            created_at = excluded.created_at, removed_at = clock_timestamp()
      returning 1
    )
    select count(*)::integer from del
  $q$, p_relation, p_min_age::text, v_re, p_relation, v_rid,
       private.ws_ownership_orphans_refs_sql_v1(p_relation, v_rid), p_limit::text, p_keep)
  into v_removed;
  return coalesce(v_removed, 0);
end
$fn$;

-- Contagem sem apagar: total, órfãs e elegíveis agora (órfãs com idade e sem
-- referência viva). Sem p_relation percorre todas (em produção ~50 s; só leitura).
create or replace function private.ws_ownership_orphans_report_v1(p_relation text default null)
returns table (relation_name text, total bigint, orphans bigint, eligible bigint, quarantined bigint)
language plpgsql
stable
security definer
set search_path to 'pg_catalog'
as $fn$
declare
  v_rel text;
  v_re constant text := '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
  v_rid text := format('case when w.resource_id ~ %L then w.resource_id::uuid end', v_re);
  v_min interval := coalesce((select s.min_age from private.ws_ownership_orphans_state_v1 s where s.id), interval '3 days');
begin
  for v_rel in
    select r.rel from private.ws_ownership_orphans_relations_v1() as r(rel)
     where p_relation is null or r.rel = p_relation
  loop
    return query execute format($q$
      select %1$L::text,
             (select count(*) from private.ws_ownership w where w.relation_name = %1$L)::bigint,
             (select count(*) from private.ws_ownership w
               where w.relation_name = %1$L and w.resource_id ~ %2$L
                 and not exists (select 1 from public.%3$I t where t.id = %4$s))::bigint,
             (select count(*) from private.ws_ownership w
               where w.relation_name = %1$L and w.resource_id ~ %2$L
                 and w.created_at < clock_timestamp() - %5$L::interval
                 and not exists (select 1 from public.%3$I t where t.id = %4$s)
                 %6$s)::bigint,
             (select count(*) from private.ws_ownership_orphans_removed_v1 q where q.relation_name = %1$L)::bigint
    $q$, v_rel, v_re, v_rel, v_rid, v_min::text, private.ws_ownership_orphans_refs_sql_v1(v_rel, v_rid));
  end loop;
end
$fn$;

-- Devolve a posse em quarentena (de uma relação ou de todas) a private.ws_ownership.
-- Até p_limit linhas por chamada; repetir até devolver 0.
create or replace function private.ws_ownership_orphans_restore_v1(p_relation text default null, p_limit integer default 20000)
returns integer
language plpgsql
security definer
set search_path to 'pg_catalog'
set lock_timeout to '3s'
as $fn$
declare
  v_restored integer;
begin
  with picked as (
    select q.relation_name, q.resource_id
      from private.ws_ownership_orphans_removed_v1 q
     where p_relation is null or q.relation_name = p_relation
     order by q.removed_at, q.relation_name, q.resource_id
     limit greatest(1, least(coalesce(p_limit, 20000), 20000))
  ), moved as (
    delete from private.ws_ownership_orphans_removed_v1 q
     using picked p
     where q.relation_name = p.relation_name and q.resource_id = p.resource_id
    returning q.relation_name, q.resource_id, q.sector_id, q.source, q.created_at
  ), ins as (
    insert into private.ws_ownership (relation_name, resource_id, sector_id, source, created_at)
    select m.relation_name, m.resource_id, m.sector_id, m.source, m.created_at from moved m
    on conflict (relation_name, resource_id) do nothing
    returning 1
  )
  select count(*)::integer into v_restored from moved;
  return coalesce(v_restored, 0);
end
$fn$;

-- Troca a cadência da tarefa (rápida durante o ciclo, ociosa depois dele).
create or replace function private.ws_ownership_orphans_cadence_v1(p_mode text)
returns void
language plpgsql
security definer
set search_path to 'pg_catalog'
as $fn$
declare
  s private.ws_ownership_orphans_state_v1;
  v_jobid bigint;
  v_current text;
  v_target text;
begin
  select * into s from private.ws_ownership_orphans_state_v1 where id;
  if not found or p_mode not in ('fast', 'idle') then
    return;
  end if;
  v_target := case p_mode when 'fast' then s.fast_schedule else s.idle_schedule end;
  if s.mode is distinct from p_mode then
    update private.ws_ownership_orphans_state_v1 set mode = p_mode, updated_at = clock_timestamp() where id;
  end if;
  if not exists (select 1 from pg_extension where extname = 'pg_cron') then
    return;
  end if;
  select j.jobid, j.schedule into v_jobid, v_current
    from cron.job j
   where j.jobname = 'leoflow-ws-ownership-orphans-v1' and j.username = 'postgres'
   order by j.jobid
   limit 1;
  if v_jobid is not null and v_current is distinct from v_target then
    perform cron.alter_job(job_id := v_jobid, schedule := v_target);
  end if;
end
$fn$;

-- Início de uma execução: decide se roda (ligada, sem outra execução, fora do
-- turno, sem disjuntor aberto) e devolve o plano. Segura o travamento de sessão
-- que end_v1 libera; o pg_cron encerra a sessão ao fim de cada execução.
create or replace function private.ws_ownership_orphans_begin_v1()
returns jsonb
language plpgsql
security definer
set search_path to 'pg_catalog'
set lock_timeout to '2s'
as $fn$
declare
  s private.ws_ownership_orphans_state_v1;
  v_lock constant bigint := hashtextextended('leoflow-ws-ownership-orphans-v1', 0);
  v_hour integer;
  v_inside boolean;
  v_run bigint;
  v_reason text;
  v_rels text[];
begin
  select * into s from private.ws_ownership_orphans_state_v1 where id for update skip locked;
  if not found then
    return jsonb_build_object('run', false, 'reason', 'estado_ocupado');
  end if;
  if not s.enabled then
    return jsonb_build_object('run', false, 'reason', 'desligado');
  end if;
  if not pg_try_advisory_lock(v_lock) then
    return jsonb_build_object('run', false, 'reason', 'outra_execucao');
  end if;

  -- Execução anterior morreu no meio de um lote (tempo limite, queda): conta como erro
  -- e a relação fica de fora do resto do ciclo.
  if s.inflight_relation is not null then
    update private.ws_ownership_orphans_state_v1
       set done_relations = case when s.inflight_relation = any (done_relations)
                                 then done_relations else array_append(done_relations, s.inflight_relation) end,
           consecutive_errors = consecutive_errors + 1,
           last_error = left('execução interrompida em ' || s.inflight_relation || ' (início ' || s.inflight_since::text || ')', 500),
           last_error_at = clock_timestamp(),
           breaker_until = case when consecutive_errors + 1 >= max_errors
                                then clock_timestamp() + interval '6 hours' else breaker_until end,
           inflight_relation = null, inflight_since = null, updated_at = clock_timestamp()
     where id
    returning * into s;
  end if;
  if s.breaker_until is not null and s.breaker_until <= clock_timestamp() then
    update private.ws_ownership_orphans_state_v1
       set breaker_until = null, consecutive_errors = 0, updated_at = clock_timestamp()
     where id
    returning * into s;
  end if;

  v_hour := extract(hour from clock_timestamp() at time zone 'America/Sao_Paulo')::integer;
  v_inside := case when s.window_start_hour <= s.window_end_hour
                   then v_hour >= s.window_start_hour and v_hour < s.window_end_hour
                   else v_hour >= s.window_start_hour or v_hour < s.window_end_hour end;
  v_reason := case
    when s.breaker_until is not null then 'disjuntor_aberto'
    when not v_inside and not s.ignore_window then 'fora_da_janela'
  end;
  if v_reason is not null then
    perform pg_advisory_unlock(v_lock);
    return jsonb_build_object('run', false, 'reason', v_reason);
  end if;

  if s.cycle_started_at is null then
    update private.ws_ownership_orphans_state_v1
       set cycle_started_at = clock_timestamp(), done_relations = '{}', cycle_removed = 0,
           updated_at = clock_timestamp()
     where id
    returning * into s;
  end if;
  v_rels := array(select r.rel from private.ws_ownership_orphans_relations_v1() as r(rel));
  insert into private.ws_ownership_orphans_runs_v1 default values returning id into v_run;
  return jsonb_build_object(
    'run', true, 'run_id', v_run, 'batch_size', s.batch_size,
    'budget_ms', s.budget_seconds * 1000, 'pause_ms', s.pause_ms,
    'relations', to_jsonb(v_rels), 'done', to_jsonb(s.done_relations));
end
$fn$;

-- Marca o lote em andamento (confirmado antes do lote: se a sessão morrer, a próxima execução sabe).
create or replace function private.ws_ownership_orphans_mark_v1(p_relation text)
returns void
language sql
security definer
set search_path to 'pg_catalog'
as $fn$
  update private.ws_ownership_orphans_state_v1
     set inflight_relation = p_relation, inflight_since = clock_timestamp()
   where id
$fn$;

-- Um lote de uma relação. Devolve quantas posses apagou, ou -1 se falhou (o erro
-- fica em last_error; o procedimento segue para a próxima relação).
create or replace function private.ws_ownership_orphans_step_v1(p_relation text, p_limit integer)
returns integer
language plpgsql
security definer
set search_path to 'pg_catalog'
set lock_timeout to '3s'
as $fn$
declare
  s private.ws_ownership_orphans_state_v1;
begin
  begin
    select * into s from private.ws_ownership_orphans_state_v1 where id;
    return private.ws_ownership_orphans_sweep_v1(
      p_relation, p_limit, s.min_age, not (p_relation = any (s.no_quarantine)));
  exception when others then
    update private.ws_ownership_orphans_state_v1
       set last_error = left(p_relation || ': ' || sqlerrm || ' (' || sqlstate || ')', 500),
           last_error_at = clock_timestamp()
     where id;
    raise warning 'ws_ownership_orphans_step_v1 (%): % (%)', p_relation, sqlerrm, sqlstate;
    return -1;
  end;
end
$fn$;

-- Registra o resultado de um lote. Devolve true se o disjuntor abriu.
create or replace function private.ws_ownership_orphans_progress_v1(
  p_run bigint, p_relation text, p_removed integer, p_done boolean, p_failed boolean default false)
returns boolean
language plpgsql
security definer
set search_path to 'pg_catalog'
as $fn$
declare
  s private.ws_ownership_orphans_state_v1;
begin
  update private.ws_ownership_orphans_state_v1
     set inflight_relation = null, inflight_since = null,
         done_relations = case when (p_done or p_failed) and not (p_relation = any (done_relations))
                               then array_append(done_relations, p_relation) else done_relations end,
         cycle_removed = cycle_removed + greatest(p_removed, 0),
         removed_total = removed_total + greatest(p_removed, 0),
         consecutive_errors = case when p_failed then consecutive_errors + 1 else 0 end,
         breaker_until = case when p_failed and consecutive_errors + 1 >= max_errors
                              then clock_timestamp() + interval '6 hours' else breaker_until end,
         updated_at = clock_timestamp()
   where id
  returning * into s;
  update private.ws_ownership_orphans_runs_v1
     set removed = removed + greatest(p_removed, 0),
         relations = relations || jsonb_build_object(
           p_relation, coalesce((relations ->> p_relation)::integer, 0) + greatest(p_removed, 0)),
         error = case when p_failed then s.last_error else error end
   where id = p_run;
  return s.breaker_until is not null;
end
$fn$;

-- Fim de uma execução: fecha o registro, encerra o ciclo se todas as relações
-- foram varridas, escolhe a cadência, apaga registros e quarentena vencidos e
-- libera o travamento.
create or replace function private.ws_ownership_orphans_end_v1(p_run bigint, p_complete boolean)
returns void
language plpgsql
security definer
set search_path to 'pg_catalog'
as $fn$
declare
  s private.ws_ownership_orphans_state_v1;
  v_lock constant bigint := hashtextextended('leoflow-ws-ownership-orphans-v1', 0);
begin
  update private.ws_ownership_orphans_runs_v1
     set finished_at = clock_timestamp(), cycle_complete = p_complete
   where id = p_run;
  if p_complete then
    update private.ws_ownership_orphans_state_v1
       set last_cycle_at = clock_timestamp(), last_cycle_removed = cycle_removed,
           cycle_started_at = null, done_relations = '{}', cycle_removed = 0,
           updated_at = clock_timestamp()
     where id;
  end if;
  select * into s from private.ws_ownership_orphans_state_v1 where id;
  perform private.ws_ownership_orphans_cadence_v1(
    case when p_complete or s.breaker_until is not null then 'idle' else 'fast' end);
  delete from private.ws_ownership_orphans_runs_v1
   where id in (select r.id from private.ws_ownership_orphans_runs_v1 r
                 where r.started_at < clock_timestamp() - interval '30 days' limit 1000);
  delete from private.ws_ownership_orphans_removed_v1 q
   where (q.relation_name, q.resource_id) in (
     select o.relation_name, o.resource_id from private.ws_ownership_orphans_removed_v1 o
      where o.removed_at < clock_timestamp() - make_interval(days => s.quarantine_days)
      order by o.removed_at limit 5000);
  perform pg_advisory_unlock(v_lock);
end
$fn$;

-- Execução da tarefa. Procedimento sem SECURITY DEFINER e sem SET para poder
-- confirmar (COMMIT) a cada lote; o pg_cron o executa como postgres, como
-- comando único. Termina sozinho: no máximo budget_seconds (45 s) de lotes.
create or replace procedure private.ws_ownership_orphans_run_v1()
language plpgsql
as $fn$
declare
  v_plan jsonb;
  v_run bigint;
  v_started timestamptz := pg_catalog.clock_timestamp();
  v_budget_ms integer;
  v_pause_ms integer;
  v_size integer;
  v_rels text[];
  v_done text[];
  v_rel text;
  v_n integer;
  v_complete boolean := false;
  v_open boolean;
begin
  v_plan := private.ws_ownership_orphans_begin_v1();
  commit;
  if not coalesce((v_plan ->> 'run')::boolean, false) then
    return;
  end if;
  v_run := (v_plan ->> 'run_id')::bigint;
  v_size := (v_plan ->> 'batch_size')::integer;
  v_budget_ms := (v_plan ->> 'budget_ms')::integer;
  v_pause_ms := (v_plan ->> 'pause_ms')::integer;
  v_rels := array(select jsonb_array_elements_text(v_plan -> 'relations'));
  v_done := array(select jsonb_array_elements_text(v_plan -> 'done'));

  <<relations>>
  loop
    select r.rel into v_rel
      from unnest(v_rels) with ordinality as r(rel, n)
     where r.rel <> all (v_done)
     order by r.n
     limit 1;
    if v_rel is null then
      v_complete := true;
      exit relations;
    end if;
    loop
      if (extract(epoch from pg_catalog.clock_timestamp() - v_started) * 1000) > v_budget_ms then
        exit relations;
      end if;
      perform private.ws_ownership_orphans_mark_v1(v_rel);
      commit;
      v_n := private.ws_ownership_orphans_step_v1(v_rel, v_size);
      commit;
      if v_n < 0 then
        v_open := private.ws_ownership_orphans_progress_v1(v_run, v_rel, 0, false, true);
        commit;
        v_done := v_done || v_rel;
        if v_open then
          exit relations;
        end if;
        exit;
      end if;
      v_open := private.ws_ownership_orphans_progress_v1(v_run, v_rel, v_n, v_n < v_size, false);
      commit;
      if v_n < v_size then
        v_done := v_done || v_rel;
        exit;
      end if;
      perform pg_catalog.pg_sleep(v_pause_ms / 1000.0);
    end loop;
  end loop;

  perform private.ws_ownership_orphans_end_v1(v_run, v_complete);
  commit;
end
$fn$;

revoke all on function private.ws_ownership_orphans_relations_v1() from public, anon, authenticated;
revoke all on function private.ws_ownership_orphans_refs_sql_v1(text, text) from public, anon, authenticated;
revoke all on function private.ws_ownership_orphans_sweep_v1(text, integer, interval, boolean) from public, anon, authenticated;
revoke all on function private.ws_ownership_orphans_report_v1(text) from public, anon, authenticated;
revoke all on function private.ws_ownership_orphans_restore_v1(text, integer) from public, anon, authenticated;
revoke all on function private.ws_ownership_orphans_cadence_v1(text) from public, anon, authenticated;
revoke all on function private.ws_ownership_orphans_begin_v1() from public, anon, authenticated;
revoke all on function private.ws_ownership_orphans_mark_v1(text) from public, anon, authenticated;
revoke all on function private.ws_ownership_orphans_step_v1(text, integer) from public, anon, authenticated;
revoke all on function private.ws_ownership_orphans_progress_v1(bigint, text, integer, boolean, boolean) from public, anon, authenticated;
revoke all on function private.ws_ownership_orphans_end_v1(bigint, boolean) from public, anon, authenticated;
revoke all on procedure private.ws_ownership_orphans_run_v1() from public, anon, authenticated;

-- Agenda: cadência rápida no turno da noite (UTC 01:00-08:59 = 22:00-05:59 em
-- Brasília). Se a tarefa já existe, só confirma o comando e preserva a cadência vigente.
do $cron$
declare
  v_jobid bigint;
begin
  if not exists (select 1 from pg_extension where extname = 'pg_cron') then
    raise notice 'pg_cron ausente: tarefa leoflow-ws-ownership-orphans-v1 não cadastrada';
    return;
  end if;
  execute $q$
    select j.jobid from cron.job j
     where j.jobname = 'leoflow-ws-ownership-orphans-v1' and j.username = 'postgres'
     order by j.jobid limit 1
  $q$ into v_jobid;
  if v_jobid is null then
    execute $q$select cron.schedule('leoflow-ws-ownership-orphans-v1', '* 1-8 * * *', 'CALL private.ws_ownership_orphans_run_v1()')$q$;
  else
    execute $q$select cron.alter_job(job_id := $1, command := 'CALL private.ws_ownership_orphans_run_v1()')$q$ using v_jobid;
  end if;
end
$cron$;
