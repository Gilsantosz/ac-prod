-- Testes de 20261203160000_ws_ownership_orphans_v1.sql (rodar com run.sh).
-- Pré-requisitos: schema.sql, load.sql (escala pequena) e a migração já aplicadas.
\set ON_ERROR_STOP on
\set QUIET on
set client_min_messages = warning;

create function pg_temp.ok(c boolean, m text) returns void language plpgsql as $$
begin
  if c is not true then raise exception 'FALHOU: %', m; end if;
  raise warning 'ok - %', m;
end $$;
create function pg_temp.raises(q text, pat text, m text) returns void language plpgsql as $$
begin
  begin execute q; exception when others then
    if sqlerrm ~* pat then raise warning 'ok - % (%)', m, left(sqlerrm, 60); return; end if;
    raise exception 'FALHOU: % (erro inesperado: %)', m, sqlerrm;
  end;
  raise exception 'FALHOU: % (não deu erro)', m;
end $$;

select set_config('test.sector', 'e36fd6d0-6024-448c-97d3-cdf21d98bf0d', false);

-- 1. Causa: INSERT ... ON CONFLICT DO UPDATE grava posse de um id que nunca é gravado.
select count(*) as n0 from private.ws_ownership where relation_name = 'alert_logs' \gset
insert into public.alert_logs (signature, message) values ('sig-1', 'a') on conflict (signature) do update set message = excluded.message;
insert into public.alert_logs (signature, message) values ('sig-1', 'b') on conflict (signature) do update set message = excluded.message;
insert into public.alert_logs (signature, message) values ('sig-1', 'c') on conflict (signature) do update set message = excluded.message;
select pg_temp.ok((select count(*) from private.ws_ownership where relation_name = 'alert_logs') = :n0 + 3
                  and (select count(*) from public.alert_logs where signature = 'sig-1') = 1,
                  'causa: 3 upserts do mesmo alerta criaram 3 posses de ids que não existem');

-- 2. Estado inicial instalado, ligado, com tarefa agendada.
select pg_temp.ok((select count(*) from private.ws_ownership_orphans_state_v1) = 1
                  and (select enabled and mode = 'fast' and batch_size = 10000 from private.ws_ownership_orphans_state_v1), 'estado inicial ligado, cadência rápida');
select pg_temp.ok((select window_start_hour = 23 and window_end_hour = 1 and fast_schedule = '* 2-3 * * *' and idle_schedule = '10 2 * * *'
                          and max_rows_per_night = 250000 and night_removed = 0 and night_date is null
                     from private.ws_ownership_orphans_state_v1), 'padrões: janela 23:00-00:59, cron 02-03 UTC, ociosa 23:10, cota de 250 mil por noite');
select pg_temp.ok((select count(*) from cron.job where jobname = 'leoflow-ws-ownership-orphans-v1') = 1
                  and (select schedule from cron.job where jobname = 'leoflow-ws-ownership-orphans-v1') = '* 2-3 * * *'
                  and (select schedule from cron.job where jobname = 'leoflow-ws-ownership-orphans-v1') = (select fast_schedule from private.ws_ownership_orphans_state_v1)
                  and (select command from cron.job where jobname = 'leoflow-ws-ownership-orphans-v1') = 'CALL private.ws_ownership_orphans_run_v1()', 'tarefa agendada de madrugada (fast_schedule do estado), comando só o CALL');

-- 3. Privilégios e definição das funções.
select pg_temp.ok(not exists (
  select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'private' and p.proname like 'ws_ownership_orphans_%'
     and (has_function_privilege('anon', p.oid, 'execute') or has_function_privilege('authenticated', p.oid, 'execute')
          or has_function_privilege('public', p.oid, 'execute'))), 'nenhuma função/procedimento executável por public, anon ou authenticated');
select pg_temp.ok(not exists (
  select 1 from pg_class c where c.relnamespace = 'private'::regnamespace and c.relname like 'ws_ownership_orphans_%' and c.relkind = 'r'
     and (has_table_privilege('anon', c.oid, 'select') or has_table_privilege('authenticated', c.oid, 'select') or has_table_privilege('public', c.oid, 'select'))), 'tabelas novas sem acesso para anon/authenticated');
select pg_temp.ok(not exists (
  select 1 from pg_class c where c.relnamespace = 'private'::regnamespace and c.relname like 'ws_ownership_orphans_%' and c.relkind = 'r' and not c.relrowsecurity), 'RLS ligado nas tabelas novas');
select pg_temp.ok(not exists (
  select 1 from pg_proc p where p.pronamespace = 'private'::regnamespace and p.proname like 'ws_ownership_orphans_%'
     and p.prokind = 'f' and not (p.prosecdef and exists (select 1 from unnest(p.proconfig) c where c = 'search_path=pg_catalog'))), 'funções são security definer com search_path = pg_catalog');
select pg_temp.ok((select not prosecdef and proconfig is null from pg_proc where proname = 'ws_ownership_orphans_run_v1' and pronamespace = 'private'::regnamespace), 'procedimento sem security definer e sem SET (permite COMMIT)');
select pg_temp.ok((select count(*) = 5 and bool_and('lock_timeout=3s' = any (p.proconfig)) from pg_proc p where p.pronamespace = 'private'::regnamespace
                    and p.proname in ('ws_ownership_orphans_mark_v1', 'ws_ownership_orphans_progress_v1', 'ws_ownership_orphans_end_v1', 'ws_ownership_orphans_step_v1', 'ws_ownership_orphans_restore_v1')),
                  'mark, progress, end, step e restore têm lock_timeout de 3 s');

-- 4. Janela: fora do turno nada roda (e nenhum travamento fica preso); dentro, roda.
select extract(hour from now() at time zone 'America/Sao_Paulo')::int as h \gset
update private.ws_ownership_orphans_state_v1 set window_start_hour = (:h + 2) % 24, window_end_hour = (:h + 3) % 24, ignore_window = false;
select pg_temp.ok((private.ws_ownership_orphans_begin_v1() ->> 'reason') = 'fora_da_janela', 'fora da janela: não roda');
select pg_temp.ok(pg_try_advisory_lock(hashtextextended('leoflow-ws-ownership-orphans-v1', 0)), 'fora da janela: travamento liberado');
select pg_advisory_unlock(hashtextextended('leoflow-ws-ownership-orphans-v1', 0));
call private.ws_ownership_orphans_run_v1();
select pg_temp.ok((select count(*) from private.ws_ownership_orphans_runs_v1) = 0, 'fora da janela: nenhuma execução registrada');
update private.ws_ownership_orphans_state_v1 set window_start_hour = :h, window_end_hour = (:h + 1) % 24;
select pg_temp.ok((private.ws_ownership_orphans_begin_v1() ->> 'run')::boolean, 'dentro da janela: roda');
select private.ws_ownership_orphans_end_v1((select max(id) from private.ws_ownership_orphans_runs_v1), false);
-- janela que atravessa a meia-noite (início maior que o fim): com e sem a hora atual
update private.ws_ownership_orphans_state_v1 set window_start_hour = :h, window_end_hour = (:h + 23) % 24;
select pg_temp.ok((private.ws_ownership_orphans_begin_v1() ->> 'run')::boolean, 'janela que atravessa a meia-noite e contém a hora atual: roda');
select private.ws_ownership_orphans_end_v1((select max(id) from private.ws_ownership_orphans_runs_v1), false);
update private.ws_ownership_orphans_state_v1 set window_start_hour = (:h + 1) % 24, window_end_hour = :h;
select pg_temp.ok((private.ws_ownership_orphans_begin_v1() ->> 'reason') = 'fora_da_janela', 'janela que atravessa a meia-noite sem a hora atual: não roda');
update private.ws_ownership_orphans_state_v1 set window_start_hour = 23, window_end_hour = 1, ignore_window = false;
delete from private.ws_ownership_orphans_runs_v1;
update private.ws_ownership_orphans_state_v1 set cycle_started_at = null, done_relations = '{}', mode = 'fast';

-- 5. Regras do lote com linhas montadas à mão. Cada verificação roda DEPOIS do efeito
-- (num bloco DO), porque uma consulta não enxerga o que a função chamada nela apagou.
select set_config('test.sector', '', false);   -- sem setor: o gatilho de posse não grava; a posse vem do insert explícito abaixo
insert into public.production_lots (id) values ('00000000-0000-4000-8000-0000000000a1');       -- lote vivo
insert into public.production_orders (id) values ('00000000-0000-4000-8000-0000000000b1');      -- pedido vivo
insert into public.production_pieces (id, lot_id) values ('00000000-0000-4000-8000-0000000000c1', '00000000-0000-4000-8000-0000000000a2');  -- peça viva aponta para lote INEXISTENTE a2
select set_config('test.sector', 'e36fd6d0-6024-448c-97d3-cdf21d98bf0d', false);
insert into private.ws_ownership (relation_name, resource_id, sector_id, source, created_at) values
  ('production_lots',   '00000000-0000-4000-8000-0000000000a1', 'e36fd6d0-6024-448c-97d3-cdf21d98bf0d', 'request', now() - interval '30 days'), -- vivo e antigo: fica
  ('production_lots',   '00000000-0000-4000-8000-0000000000a2', 'e36fd6d0-6024-448c-97d3-cdf21d98bf0d', 'request', now() - interval '30 days'), -- órfão referenciado por peça viva: fica
  ('production_lots',   '00000000-0000-4000-8000-0000000000a3', 'e36fd6d0-6024-448c-97d3-cdf21d98bf0d', 'linked',  now() - interval '30 days'), -- órfão antigo livre: sai
  ('production_lots',   '00000000-0000-4000-8000-0000000000a4', 'e36fd6d0-6024-448c-97d3-cdf21d98bf0d', 'request', now() - interval '1 hour'),  -- órfão recente: fica
  ('replacement_orders', 'não-é-uuid',                          'e36fd6d0-6024-448c-97d3-cdf21d98bf0d', 'request', now() - interval '30 days'), -- formato inválido: fica
  ('replacement_orders', '00000000-0000-4000-8000-0000000000B2','e36fd6d0-6024-448c-97d3-cdf21d98bf0d', 'request', now() - interval '30 days'), -- uuid em maiúsculas: fica
  ('production_orders', '00000000-0000-4000-8000-0000000000b3', 'e36fd6d0-6024-448c-97d3-cdf21d98bf0d', 'request', now() - interval '30 days'), -- órfão antigo: sai
  ('profiles',          '00000000-0000-4000-8000-0000000000d1', 'e36fd6d0-6024-448c-97d3-cdf21d98bf0d', 'request', now() - interval '30 days'), -- relação excluída: fica
  ('legacy_counters',   '00000000-0000-4000-8000-0000000000d2', 'e36fd6d0-6024-448c-97d3-cdf21d98bf0d', 'request', now() - interval '30 days'), -- id da origem não é uuid: fica
  ('v_customer_cover_summary', '00000000-0000-4000-8000-0000000000d3', 'e36fd6d0-6024-448c-97d3-cdf21d98bf0d', 'request', now() - interval '30 days'), -- visão: fica
  ('relacao_desconhecida', '00000000-0000-4000-8000-0000000000d4', 'e36fd6d0-6024-448c-97d3-cdf21d98bf0d', 'request', now() - interval '30 days'), -- fora de ws_relations: fica
  ('production_orders', '00000000-0000-4000-8000-0000000000b1', 'e36fd6d0-6024-448c-97d3-cdf21d98bf0d', 'request', now() - interval '30 days'), -- vivo: fica
  ('production_pieces', '00000000-0000-4000-8000-0000000000c1', 'e36fd6d0-6024-448c-97d3-cdf21d98bf0d', 'request', now() - interval '30 days'); -- vivo: fica
do $t$
declare n integer;
begin
  n := private.ws_ownership_orphans_sweep_v1('production_lots', 10000, interval '3 days', true);
  perform pg_temp.ok(n >= 1, 'lote de production_lots apagou o que devia');
  perform pg_temp.ok((select count(*) from private.ws_ownership where relation_name = 'production_lots' and resource_id in
                      ('00000000-0000-4000-8000-0000000000a1', '00000000-0000-4000-8000-0000000000a2', '00000000-0000-4000-8000-0000000000a4')) = 3
                     and not exists (select 1 from private.ws_ownership where resource_id = '00000000-0000-4000-8000-0000000000a3'),
                     'fica o vivo, o referenciado por linha viva e o recente; sai o órfão antigo livre');
  n := private.ws_ownership_orphans_sweep_v1('production_orders', 10000, interval '3 days', true)
     + private.ws_ownership_orphans_sweep_v1('replacement_orders', 10000, interval '3 days', true);
  perform pg_temp.ok((select count(*) from private.ws_ownership where resource_id in ('não-é-uuid', '00000000-0000-4000-8000-0000000000B2', '00000000-0000-4000-8000-0000000000b1')) = 3
                     and not exists (select 1 from private.ws_ownership where resource_id = '00000000-0000-4000-8000-0000000000b3'),
                     'formato inválido, uuid não canônico e recurso vivo ficam; órfão antigo sai');
  perform pg_temp.ok(private.ws_ownership_orphans_sweep_v1('profiles', 10000, interval '3 days', true) = 0
                     and private.ws_ownership_orphans_sweep_v1('legacy_counters', 10000, interval '3 days', true) = 0
                     and private.ws_ownership_orphans_sweep_v1('v_customer_cover_summary', 10000, interval '3 days', true) = 0
                     and private.ws_ownership_orphans_sweep_v1('relacao_desconhecida', 10000, interval '3 days', true) = 0, 'relações excluídas, sem tabela base, com id não uuid ou desconhecidas devolvem 0');
  perform pg_temp.ok((select count(*) from private.ws_ownership where resource_id in ('00000000-0000-4000-8000-0000000000d1', '00000000-0000-4000-8000-0000000000d2',
                       '00000000-0000-4000-8000-0000000000d3', '00000000-0000-4000-8000-0000000000d4')) = 4, 'e suas posses continuam');
  -- a referência some (a peça apaga o ponteiro): o órfão passa a sair no lote seguinte
  update public.production_pieces set lot_id = null where id = '00000000-0000-4000-8000-0000000000c1';
  n := private.ws_ownership_orphans_sweep_v1('production_lots', 10000, interval '3 days', true);
  perform pg_temp.ok(n >= 1 and not exists (select 1 from private.ws_ownership where resource_id = '00000000-0000-4000-8000-0000000000a2'), 'sem referência viva, o órfão sai no lote seguinte');
  -- quarentena
  perform pg_temp.ok((select count(*) from private.ws_ownership_orphans_removed_v1 where resource_id in
                      ('00000000-0000-4000-8000-0000000000a3', '00000000-0000-4000-8000-0000000000a2', '00000000-0000-4000-8000-0000000000b3')) = 3
                     and (select source from private.ws_ownership_orphans_removed_v1 where resource_id = '00000000-0000-4000-8000-0000000000a3') = 'linked',
                     'posse removida foi para a quarentena com os mesmos dados');
end $t$;

-- 5b. Filho em private (private.ws_edges aponta para tabela em private) protege a posse do pai; visões ficam fora.
insert into private.ws_ownership (relation_name, resource_id, sector_id, source, created_at) values
  ('promob_import_batches', '00000000-0000-4000-8000-0000000000e5', 'e36fd6d0-6024-448c-97d3-cdf21d98bf0d', 'request', now() - interval '30 days');
insert into private.collection_dashboard_batch_snapshots (pcp_import_batch_id) values ('00000000-0000-4000-8000-0000000000e5');
do $t$
begin
  perform pg_temp.ok(private.ws_ownership_orphans_refs_sql_v1('promob_import_batches', 'x') like '%private.collection_dashboard_batch_snapshots%'
                     and private.ws_ownership_orphans_refs_sql_v1('promob_import_batches', 'x') like '%public.production_lots%'
                     and private.ws_ownership_orphans_refs_sql_v1('promob_import_batches', 'x') not like '%v_customer_cover_summary%',
                     'refs: filhos em public e em private entram; visão fica fora');
  perform private.ws_ownership_orphans_sweep_v1('promob_import_batches', 10000, interval '3 days', true);
  perform pg_temp.ok(exists (select 1 from private.ws_ownership where resource_id = '00000000-0000-4000-8000-0000000000e5'),
                     'posse de importação referenciada por tabela em private fica');
  delete from private.collection_dashboard_batch_snapshots;
  perform private.ws_ownership_orphans_sweep_v1('promob_import_batches', 10000, interval '3 days', true);
  perform pg_temp.ok(not exists (select 1 from private.ws_ownership where resource_id = '00000000-0000-4000-8000-0000000000e5'),
                     'sem a referência em private, a posse sai');
end $t$;

-- alert_logs (no_quarantine) apaga e não guarda; limite do lote; argumentos inválidos.
do $t$
declare n integer; q integer; c integer;
begin
  insert into private.ws_ownership (relation_name, resource_id, sector_id, source, created_at)
    select 'alert_logs', gen_random_uuid()::text, 'e36fd6d0-6024-448c-97d3-cdf21d98bf0d', 'request', now() - interval '10 days' from generate_series(1, 5);
  select count(*) into q from private.ws_ownership_orphans_removed_v1;
  select count(*) into c from private.ws_ownership where relation_name = 'alert_logs';
  n := private.ws_ownership_orphans_step_v1('alert_logs', 5);
  perform pg_temp.ok(n = 5 and (select count(*) from private.ws_ownership_orphans_removed_v1) = q
                     and (select count(*) from private.ws_ownership where relation_name = 'alert_logs') = c - 5, 'alert_logs: apaga 5 (limite 5) e não vai para a quarentena');
  select count(*) into q from private.ws_ownership_orphans_removed_v1;
  select count(*) into c from private.ws_ownership where relation_name = 'production_pieces';
  n := private.ws_ownership_orphans_step_v1('production_pieces', 4);
  perform pg_temp.ok(n = 4 and (select count(*) from private.ws_ownership_orphans_removed_v1) = q + 4
                     and (select count(*) from private.ws_ownership where relation_name = 'production_pieces') = c - 4, 'demais relações vão para a quarentena (limite 4)');
  select count(*) into c from private.ws_ownership where relation_name = 'production_search_index';
  n := private.ws_ownership_orphans_sweep_v1('production_search_index', 2, interval '3 days', true);
  perform pg_temp.ok(n = 2 and (select count(*) from private.ws_ownership where relation_name = 'production_search_index') = c - 2, 'limite do lote respeitado (2)');
end $t$;
select pg_temp.raises($$select private.ws_ownership_orphans_sweep_v1('alert_logs', 0, interval '3 days', true)$$, 'limite inválido', 'limite 0 recusado');
select pg_temp.raises($$select private.ws_ownership_orphans_sweep_v1('alert_logs', 20001, interval '3 days', true)$$, 'limite inválido', 'limite acima de 20 mil recusado');
select pg_temp.raises($$select private.ws_ownership_orphans_sweep_v1('alert_logs', 100, interval '10 minutes', true)$$, 'idade mínima', 'idade mínima abaixo de 1 hora recusada');

-- 6. Devolução da quarentena.
do $t$
declare n integer;
begin
  n := private.ws_ownership_orphans_restore_v1('production_lots', 100);
  perform pg_temp.ok(n >= 2 and exists (select 1 from private.ws_ownership where relation_name = 'production_lots' and resource_id = '00000000-0000-4000-8000-0000000000a3'
                     and source = 'linked' and created_at < now() - interval '29 days'), 'devolução restaura a posse com os dados originais');
  perform pg_temp.ok(private.ws_ownership_orphans_restore_v1('production_lots', 100) = 0, 'devolver de novo não faz nada');
  perform pg_temp.ok(not exists (select 1 from private.ws_ownership_orphans_removed_v1 where relation_name = 'production_lots'), 'devolvida sai da quarentena');
  perform private.ws_ownership_orphans_sweep_v1('production_lots', 10000, interval '3 days', true);
end $t$;

-- Devolução quando a posse já foi recriada (id reaproveitado em outro setor): não sobrescreve a atual.
insert into private.ws_ownership_orphans_removed_v1 (relation_name, resource_id, sector_id, source, created_at)
  values ('production_lots', '00000000-0000-4000-8000-0000000000f1', 'e36fd6d0-6024-448c-97d3-cdf21d98bf0d', 'request', now() - interval '5 days');
insert into private.ws_ownership (relation_name, resource_id, sector_id, source, created_at)
  values ('production_lots', '00000000-0000-4000-8000-0000000000f1', '7d2ed5aa-5d21-4c7c-9f50-0e1b8f1a0001', 'request', now());
do $t$
begin
  perform private.ws_ownership_orphans_restore_v1('production_lots', 100);
  perform pg_temp.ok((select sector_id from private.ws_ownership where resource_id = '00000000-0000-4000-8000-0000000000f1') = '7d2ed5aa-5d21-4c7c-9f50-0e1b8f1a0001'
                     and not exists (select 1 from private.ws_ownership_orphans_removed_v1 where resource_id = '00000000-0000-4000-8000-0000000000f1'),
                     'devolução com a posse já recriada: mantém a atual (outro setor) e limpa a quarentena');
  delete from private.ws_ownership where resource_id = '00000000-0000-4000-8000-0000000000f1';
end $t$;

-- 7. Execução completa em várias chamadas (orçamento curto), sem mudar nada visível.
create function pg_temp.visible(p_sector uuid) returns table (rel text, n bigint) language sql as $$
  select 'alert_logs', count(*) from public.alert_logs a
   where exists (select 1 from private.ws_ownership w where w.relation_name = 'alert_logs' and w.resource_id = a.id::text and w.sector_id = p_sector)
  union all select 'production_orders', count(*) from public.production_orders a
   where exists (select 1 from private.ws_ownership w where w.relation_name = 'production_orders' and w.resource_id = a.id::text and w.sector_id = p_sector)
  union all select 'production_lots', count(*) from public.production_lots a
   where exists (select 1 from private.ws_ownership w where w.relation_name = 'production_lots' and w.resource_id = a.id::text and w.sector_id = p_sector)
  union all select 'production_pieces', count(*) from public.production_pieces a
   where exists (select 1 from private.ws_ownership w where w.relation_name = 'production_pieces' and w.resource_id = a.id::text and w.sector_id = p_sector)
$$;
create temp table vis_before as
  select s.id, v.* from (values ('e36fd6d0-6024-448c-97d3-cdf21d98bf0d'::uuid), ('7d2ed5aa-5d21-4c7c-9f50-0e1b8f1a0001'), ('7d2ed5aa-5d21-4c7c-9f50-0e1b8f1a0002')) s(id), lateral pg_temp.visible(s.id) v;
select count(*) as live_without_owner_before from public.alert_logs a where not exists (select 1 from private.ws_ownership w where w.relation_name = 'alert_logs' and w.resource_id = a.id::text) \gset
select count(*) as own_before from private.ws_ownership \gset
select count(*) as deltas_before from private.consultation_revision_deltas_v2 \gset
update private.ws_ownership_orphans_state_v1 set batch_size = 1000, budget_seconds = 5, pause_ms = 2000, ignore_window = true;
call private.ws_ownership_orphans_run_v1();
select pg_temp.ok((select cycle_started_at is not null and mode = 'fast' and cardinality(done_relations) > 0 from private.ws_ownership_orphans_state_v1)
                  and (select schedule from cron.job where jobname = 'leoflow-ws-ownership-orphans-v1') = '* 2-3 * * *',
                  'orçamento curto: a execução para no meio do ciclo, guarda o progresso e mantém a cadência rápida');
do $$
declare i int := 0;
begin
  -- uma execução por "minuto" até o ciclo terminar (máx. 40)
  while i < 40 and (select cycle_started_at is not null from private.ws_ownership_orphans_state_v1) loop
    i := i + 1; commit;
    call private.ws_ownership_orphans_run_v1();
  end loop;
  raise warning 'execuções extras até concluir o ciclo: %', i;
end $$;
select pg_temp.ok((select cycle_started_at is null and mode = 'idle' and last_cycle_at is not null and inflight_relation is null and consecutive_errors = 0 and breaker_until is null from private.ws_ownership_orphans_state_v1),
                  'ciclo concluído, cadência ociosa, nada em andamento, sem erros');
select pg_temp.ok((select schedule from cron.job where jobname = 'leoflow-ws-ownership-orphans-v1') = '10 2 * * *', 'cron.job na cadência ociosa (uma conferência por dia)');
select pg_temp.ok((select count(*) from private.ws_ownership_orphans_runs_v1 where cycle_complete) >= 1 and (select count(*) from private.ws_ownership_orphans_runs_v1 where finished_at is null) = 0, 'execuções registradas e fechadas');
select pg_temp.ok((select sum(eligible) from private.ws_ownership_orphans_report_v1()) = 0, 'nada elegível sobrou');
select pg_temp.ok((select count(*) from public.alert_logs a where not exists (select 1 from private.ws_ownership w where w.relation_name = 'alert_logs' and w.resource_id = a.id::text)) = :live_without_owner_before
                  and (select count(*) from public.production_pieces a where not exists (select 1 from private.ws_ownership w where w.relation_name = 'production_pieces' and w.resource_id = a.id::text)) = 0
                  and (select count(*) from public.production_lots a where not exists (select 1 from private.ws_ownership w where w.relation_name = 'production_lots' and w.resource_id = a.id::text)) = 0
                  and (select count(*) from public.production_orders a where not exists (select 1 from private.ws_ownership w where w.relation_name = 'production_orders' and w.resource_id = a.id::text)) = 0,
                  'nenhum recurso vivo ficou sem posse');
select pg_temp.ok(not exists (
  select 1 from vis_before b join lateral pg_temp.visible(b.id) v on v.rel = b.rel and v.n <> b.n), 'linhas visíveis por setor idênticas antes e depois da limpeza');
select pg_temp.ok((select count(*) from private.consultation_revision_deltas_v2) = :deltas_before, 'exclusões de posse órfã não geram revisão de consulta (cache de consulta intacto)');
select pg_temp.ok((select removed_total from private.ws_ownership_orphans_state_v1) = :own_before - (select count(*) from private.ws_ownership), 'removed_total confere com a diferença de linhas');
select pg_temp.ok((select count(*) from private.ws_ownership w where w.relation_name = 'alert_logs' and w.created_at >= now() - interval '3 days'
                     and not exists (select 1 from public.alert_logs a where a.id::text = w.resource_id)) > 0, 'órfãs recentes (menos de 3 dias) continuam, como previsto');

-- 8. Desligado: não roda e deixa a tarefa na cadência ociosa.
select private.ws_ownership_orphans_cadence_v1('fast');
select pg_temp.ok((select schedule from cron.job where jobname = 'leoflow-ws-ownership-orphans-v1') = (select fast_schedule from private.ws_ownership_orphans_state_v1), 'preparo: tarefa na cadência rápida');
update private.ws_ownership_orphans_state_v1 set enabled = false;
select pg_temp.ok((private.ws_ownership_orphans_begin_v1() ->> 'reason') = 'desligado', 'desligado: não roda');
select pg_temp.ok((select schedule from cron.job where jobname = 'leoflow-ws-ownership-orphans-v1') = (select idle_schedule from private.ws_ownership_orphans_state_v1)
                  and (select mode = 'idle' from private.ws_ownership_orphans_state_v1), 'desligado: a tarefa fica na cadência ociosa (cron.job.schedule = idle_schedule)');
select pg_temp.ok(pg_try_advisory_lock(hashtextextended('leoflow-ws-ownership-orphans-v1', 0)), 'desligado: nenhum travamento preso');
select pg_advisory_unlock(hashtextextended('leoflow-ws-ownership-orphans-v1', 0));
update private.ws_ownership_orphans_state_v1 set enabled = true;

-- 8b. Cota por noite: para ao atingi-la, deixa a tarefa ociosa e devolve cota_da_noite; noite nova zera o contador.
select to_char(((now() at time zone 'America/Sao_Paulo') - interval '12 hours')::date, 'YYYY-MM-DD') as night \gset
create temp table qghosts as
  with i as (
    insert into private.ws_ownership (relation_name, resource_id, sector_id, source, created_at)
    select 'alert_logs', gen_random_uuid()::text, 'e36fd6d0-6024-448c-97d3-cdf21d98bf0d', 'request', now() - interval '10 days' from generate_series(1, 50)
    returning resource_id)
  select * from i;
update private.ws_ownership_orphans_state_v1
   set max_rows_per_night = 10000, night_date = :'night', night_removed = 9990, cycle_started_at = null, done_relations = '{}',
       batch_size = 1000, pause_ms = 0, budget_seconds = 40, ignore_window = true;
select private.ws_ownership_orphans_cadence_v1('fast');
call private.ws_ownership_orphans_run_v1();
select pg_temp.ok((select count(*) from private.ws_ownership w join qghosts g using (resource_id)) = 40
                  and (select night_removed = 10000 and mode = 'idle' and cycle_started_at is not null from private.ws_ownership_orphans_state_v1)
                  and (select schedule from cron.job where jobname = 'leoflow-ws-ownership-orphans-v1') = (select idle_schedule from private.ws_ownership_orphans_state_v1)
                  and (select r.removed = 10 and not r.cycle_complete from (select * from private.ws_ownership_orphans_runs_v1 order by id desc limit 1) r),
                  'cota: apagou só os 10 que faltavam, parou no meio do ciclo e deixou a tarefa na cadência ociosa');
select pg_temp.ok((private.ws_ownership_orphans_begin_v1() ->> 'reason') = 'cota_da_noite', 'cota atingida: devolve cota_da_noite');
select pg_temp.ok(pg_try_advisory_lock(hashtextextended('leoflow-ws-ownership-orphans-v1', 0)), 'cota atingida: travamento liberado');
select pg_advisory_unlock(hashtextextended('leoflow-ws-ownership-orphans-v1', 0));
select count(*) as runs_q from private.ws_ownership_orphans_runs_v1 \gset
call private.ws_ownership_orphans_run_v1();
select pg_temp.ok((select count(*) from private.ws_ownership w join qghosts g using (resource_id)) = 40 and (select count(*) from private.ws_ownership_orphans_runs_v1) = :runs_q,
                  'cota atingida: nova chamada não apaga nem registra execução');
update private.ws_ownership_orphans_state_v1 set night_date = night_date - 1;   -- "ontem": noite nova
select (private.ws_ownership_orphans_begin_v1() -> 'quota_left')::bigint as quota_left \gset
select pg_temp.ok(:quota_left = 10000 and (select night_removed = 0 and night_date = :'night' from private.ws_ownership_orphans_state_v1),
                  'noite nova: contador zerado e cota inteira disponível');
select private.ws_ownership_orphans_end_v1((select max(id) from private.ws_ownership_orphans_runs_v1), false);
call private.ws_ownership_orphans_run_v1();
select pg_temp.ok((select count(*) from private.ws_ownership w join qghosts g using (resource_id)) = 0
                  and (select night_removed = 40 and night_date = :'night' and cycle_started_at is null and mode = 'idle' from private.ws_ownership_orphans_state_v1),
                  'noite nova: continua o ciclo, apaga o resto (40) e conclui');
update private.ws_ownership_orphans_state_v1 set max_rows_per_night = 250000, night_removed = 0;

-- 8c. Fim da execução: quarentena vencida (30 dias) e registros de execução antigos saem; os recentes ficam.
insert into private.ws_ownership_orphans_removed_v1 (relation_name, resource_id, sector_id, source, created_at, removed_at) values
  ('production_lots', '00000000-0000-4000-8000-0000000000e1', 'e36fd6d0-6024-448c-97d3-cdf21d98bf0d', 'request', now() - interval '60 days', now() - interval '40 days'),
  ('production_lots', '00000000-0000-4000-8000-0000000000e2', 'e36fd6d0-6024-448c-97d3-cdf21d98bf0d', 'request', now() - interval '60 days', now() - interval '29 days');
insert into private.ws_ownership_orphans_runs_v1 (started_at, finished_at) values (now() - interval '40 days', now() - interval '40 days'), (now() - interval '2 days', now() - interval '2 days');
update private.ws_ownership_orphans_state_v1 set cycle_started_at = null, done_relations = '{}';
select (private.ws_ownership_orphans_begin_v1() ->> 'run_id')::bigint as rid \gset
select private.ws_ownership_orphans_end_v1(:rid, false);
select pg_temp.ok(not exists (select 1 from private.ws_ownership_orphans_removed_v1 where resource_id = '00000000-0000-4000-8000-0000000000e1')
                  and exists (select 1 from private.ws_ownership_orphans_removed_v1 where resource_id = '00000000-0000-4000-8000-0000000000e2')
                  and not exists (select 1 from private.ws_ownership_orphans_runs_v1 where started_at < now() - interval '30 days')
                  and exists (select 1 from private.ws_ownership_orphans_runs_v1 where started_at between now() - interval '3 days' and now() - interval '1 day'),
                  'fim da execução: quarentena de 40 dias e execução de 40 dias saem; as de 29 e 2 dias ficam');
delete from private.ws_ownership_orphans_removed_v1 where resource_id = '00000000-0000-4000-8000-0000000000e2';
delete from private.ws_ownership_orphans_runs_v1 where started_at between now() - interval '3 days' and now() - interval '1 day';

-- 8d. Duas sessões: enquanto a outra segura o travamento, esta não roda (outra_execucao) e não registra nada.
create extension if not exists dblink;
select format('host=%s port=%s dbname=%s user=postgres', split_part(current_setting('unix_socket_directories'), ',', 1), current_setting('port'), current_database()) as cs \gset
select dblink_connect('c2', :'cs') as conectou;
select * from dblink('c2', $q$select 1 from (select pg_advisory_lock(hashtextextended('leoflow-ws-ownership-orphans-v1', 0))) x$q$) as t(a int);
select count(*) as runs_c from private.ws_ownership_orphans_runs_v1 \gset
select pg_temp.ok((private.ws_ownership_orphans_begin_v1() ->> 'reason') = 'outra_execucao', 'duas sessões: a segunda não roda (outra_execucao)');
call private.ws_ownership_orphans_run_v1();
select pg_temp.ok((select count(*) from private.ws_ownership_orphans_runs_v1) = :runs_c, 'duas sessões: a segunda não registra execução');
select * from dblink('c2', $q$select 1 from (select pg_advisory_unlock(hashtextextended('leoflow-ws-ownership-orphans-v1', 0))) x$q$) as t(a int);
select dblink_disconnect('c2');
select pg_temp.ok((private.ws_ownership_orphans_begin_v1() ->> 'run')::boolean, 'travamento liberado pela outra sessão: a execução seguinte roda');
select private.ws_ownership_orphans_end_v1((select max(id) from private.ws_ownership_orphans_runs_v1), false);

-- 8e. CALL dentro de transação: falha já no primeiro COMMIT, antes de pegar o travamento, sem deixar rastro.
select count(*) as runs_t from private.ws_ownership_orphans_runs_v1 \gset
select pg_temp.raises($$call private.ws_ownership_orphans_run_v1()$$, 'invalid transaction termination', 'CALL dentro de transação falha com "invalid transaction termination"');
select pg_temp.ok(pg_try_advisory_lock(hashtextextended('leoflow-ws-ownership-orphans-v1', 0)) and (select count(*) from private.ws_ownership_orphans_runs_v1) = :runs_t, 'CALL dentro de transação: nenhum travamento preso e nenhuma execução registrada');
select pg_advisory_unlock(hashtextextended('leoflow-ws-ownership-orphans-v1', 0));
update private.ws_ownership_orphans_state_v1 set cycle_started_at = null, done_relations = '{}', mode = 'fast';

-- 9. Disjuntor: 3 falhas seguidas abrem o disjuntor (6 h). Uma posse órfã antiga em CADA relação varrida.
create temp table ghosts as
  with i as (
    insert into private.ws_ownership (relation_name, resource_id, sector_id, source, created_at)
    select r.rel, gen_random_uuid()::text, 'e36fd6d0-6024-448c-97d3-cdf21d98bf0d', 'request', now() - interval '10 days'
      from private.ws_ownership_orphans_relations_v1() as r(rel)
    returning relation_name, resource_id)
  select * from i;
create function pg_temp.explode() returns trigger language plpgsql as $$ begin
  raise exception 'falha simulada em %', old.relation_name; end $$;
create trigger t_explode before delete on private.ws_ownership for each row execute function pg_temp.explode();
update private.ws_ownership_orphans_state_v1 set cycle_started_at = null, done_relations = '{}', mode = 'fast', pause_ms = 0, budget_seconds = 40;
call private.ws_ownership_orphans_run_v1();
select pg_temp.ok((select consecutive_errors = 3 and breaker_until > now() and last_error like '%falha simulada%' from private.ws_ownership_orphans_state_v1),
                  'três falhas seguidas abrem o disjuntor e registram o erro');
select pg_temp.ok((select schedule from cron.job where jobname = 'leoflow-ws-ownership-orphans-v1') = '10 2 * * *', 'disjuntor aberto: cadência ociosa');
select pg_temp.ok((select error is not null from private.ws_ownership_orphans_runs_v1 order by id desc limit 1), 'erro fica no registro da execução');
select pg_temp.ok((select count(*) from private.ws_ownership w join ghosts g using (relation_name, resource_id)) = (select count(*) from ghosts), 'falha na exclusão não apagou nada (transação do lote desfeita)');
select private.ws_ownership_orphans_cadence_v1('fast');
select pg_temp.ok((private.ws_ownership_orphans_begin_v1() ->> 'reason') = 'disjuntor_aberto', 'disjuntor aberto: não roda');
select pg_temp.ok((select schedule from cron.job where jobname = 'leoflow-ws-ownership-orphans-v1') = (select idle_schedule from private.ws_ownership_orphans_state_v1)
                  and (select mode = 'idle' from private.ws_ownership_orphans_state_v1), 'disjuntor aberto: ao ser consultada, a tarefa volta à cadência ociosa');
select pg_temp.ok(pg_try_advisory_lock(hashtextextended('leoflow-ws-ownership-orphans-v1', 0)), 'disjuntor aberto: travamento liberado');
select pg_advisory_unlock(hashtextextended('leoflow-ws-ownership-orphans-v1', 0));
drop trigger t_explode on private.ws_ownership;
update private.ws_ownership_orphans_state_v1 set breaker_until = now() - interval '1 minute', cycle_started_at = null, done_relations = '{}';
call private.ws_ownership_orphans_run_v1();
select pg_temp.ok((select consecutive_errors = 0 and breaker_until is null and cycle_started_at is null from private.ws_ownership_orphans_state_v1)
                  and not exists (select 1 from private.ws_ownership w join ghosts g using (relation_name, resource_id)),
                  'disjuntor vencido: volta a rodar e conclui o ciclo, apagando o que ficou pendente');

-- 10. Execução interrompida no meio de um lote (sessão morta): a próxima conta como erro e pula a relação.
update private.ws_ownership_orphans_state_v1 set inflight_relation = 'production_events', inflight_since = now() - interval '2 minutes', cycle_started_at = now() - interval '3 minutes', done_relations = '{}';
select (private.ws_ownership_orphans_begin_v1() ->> 'done')::jsonb @> '["production_events"]'::jsonb as skipped \gset
select pg_temp.ok(:'skipped'::boolean and (select consecutive_errors = 1 and inflight_relation is null and last_error like 'execução interrompida%' from private.ws_ownership_orphans_state_v1), 'execução interrompida: erro contado e relação pulada no ciclo');
select pg_advisory_unlock(hashtextextended('leoflow-ws-ownership-orphans-v1', 0));
update private.ws_ownership_orphans_state_v1 set consecutive_errors = 0, cycle_started_at = null, done_relations = '{}';
delete from private.ws_ownership_orphans_runs_v1 where finished_at is null;

-- 11. Reaplicar a migração é inofensivo e preserva configuração, progresso e cadência.
update private.ws_ownership_orphans_state_v1 set batch_size = 5000, enabled = false;
select schedule as sched_before from cron.job where jobname = 'leoflow-ws-ownership-orphans-v1' \gset
\i :migration
select pg_temp.ok((select batch_size = 5000 and not enabled from private.ws_ownership_orphans_state_v1)
                  and (select count(*) from cron.job where jobname = 'leoflow-ws-ownership-orphans-v1') = 1
                  and (select schedule from cron.job where jobname = 'leoflow-ws-ownership-orphans-v1') = :'sched_before', 'migração reaplicada: configuração e cadência preservadas, uma só tarefa');

-- 12. Reversão: devolve a quarentena e remove tudo.
select count(*) as q_total from private.ws_ownership_orphans_removed_v1 \gset
select count(*) as own_total from private.ws_ownership \gset
\i :rollback
select pg_temp.ok(not exists (select 1 from pg_proc where pronamespace = 'private'::regnamespace and proname like 'ws_ownership_orphans_%')
                  and to_regclass('private.ws_ownership_orphans_state_v1') is null and to_regclass('private.ws_ownership_orphans_runs_v1') is null
                  and to_regclass('private.ws_ownership_orphans_removed_v1') is null
                  and not exists (select 1 from cron.job where jobname = 'leoflow-ws-ownership-orphans-v1'), 'reversão remove funções, procedimento, tabelas e tarefa');
select pg_temp.ok((select count(*) from private.ws_ownership) = :own_total + :q_total, 'reversão devolveu toda a posse em quarentena');
\i :rollback
select pg_temp.ok(true, 'reversão repetida é inofensiva');
\i :migration
select pg_temp.ok((select count(*) from cron.job where jobname = 'leoflow-ws-ownership-orphans-v1') = 1 and (select enabled from private.ws_ownership_orphans_state_v1)
                  and (select schedule from cron.job where jobname = 'leoflow-ws-ownership-orphans-v1') = (select fast_schedule from private.ws_ownership_orphans_state_v1), 'reinstalação depois da reversão funciona, agendada com o fast_schedule do estado');
select 'TODOS OS TESTES PASSARAM' as resultado;
