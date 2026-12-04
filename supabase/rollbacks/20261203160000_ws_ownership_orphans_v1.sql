-- Desfaz 20261203160000_ws_ownership_orphans_v1.sql: remove a tarefa noturna,
-- devolve a private.ws_ownership a posse que ainda está em quarentena (30 dias),
-- e apaga funções, procedimento e tabelas da limpeza.
--
-- Atenção:
-- * A posse de alert_logs removida NÃO volta: ela não entra na quarentena (os ids
--   eram sorteados e nunca chegaram a ser gravados). Isso não muda nada visível.
-- * A devolução (bloco 2) reinsere até ~180 mil linhas numa transação. Se só se
--   quer parar a limpeza, não é preciso reverter: use o "Desligar" do cabeçalho
--   da migração. Para reverter sem devolver a posse, apague o bloco 2.
-- * Rodar fora do turno (22:00-06:00 de Brasília), de preferência depois da janela da
--   limpeza (23:00-00:59), e com a tarefa desligada
--   (update private.ws_ownership_orphans_state_v1 set enabled = false;), para
--   não competir com um lote em andamento (o lock_timeout de 3 s aborta se competir).
-- * O bloco 2 é UMA instrução: o statement_timeout padrão (120 s) a interromperia com
--   centenas de milhares de linhas em quarentena. Por isso o limite de 15 minutos abaixo.
--   Se mesmo assim for demais, devolver por relação em chamadas separadas (cada uma
--   até devolver 0) e depois rodar o script inteiro (o bloco 2 não terá mais o que
--   devolver), por exemplo:
--     select private.ws_ownership_orphans_restore_v1('production_pieces', 20000);
--   (a lista de relações com quarentena: select relation_name, count(*)
--    from private.ws_ownership_orphans_removed_v1 group by 1;)
set local lock_timeout = '3s';
set local statement_timeout = '15min';

-- 1. Tira a tarefa da agenda.
do $rollback$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    if exists (select 1 from cron.job where jobname = 'leoflow-ws-ownership-orphans-v1' and username = 'postgres') then
      perform cron.unschedule('leoflow-ws-ownership-orphans-v1');
    end if;
  end if;
end
$rollback$;

-- 2. Devolve a posse em quarentena (20 mil por vez, até acabar).
do $restore$
declare
  v_n integer;
begin
  if to_regclass('private.ws_ownership_orphans_removed_v1') is null
     or to_regprocedure('private.ws_ownership_orphans_restore_v1(text, integer)') is null then
    return;
  end if;
  loop
    v_n := private.ws_ownership_orphans_restore_v1(null, 20000);
    exit when v_n = 0;
  end loop;
end
$restore$;

-- 3. Remove os objetos.
drop procedure if exists private.ws_ownership_orphans_run_v1();
drop function if exists private.ws_ownership_orphans_end_v1(bigint, boolean);
drop function if exists private.ws_ownership_orphans_progress_v1(bigint, text, integer, boolean, boolean);
drop function if exists private.ws_ownership_orphans_step_v1(text, integer);
drop function if exists private.ws_ownership_orphans_mark_v1(text);
drop function if exists private.ws_ownership_orphans_begin_v1();
drop function if exists private.ws_ownership_orphans_cadence_v1(text);
drop function if exists private.ws_ownership_orphans_restore_v1(text, integer);
drop function if exists private.ws_ownership_orphans_report_v1(text);
drop function if exists private.ws_ownership_orphans_sweep_v1(text, integer, interval, boolean);
drop function if exists private.ws_ownership_orphans_refs_sql_v1(text, text);
drop function if exists private.ws_ownership_orphans_relations_v1();

drop table if exists private.ws_ownership_orphans_runs_v1;
drop table if exists private.ws_ownership_orphans_removed_v1;
drop table if exists private.ws_ownership_orphans_state_v1;
