-- Reconstrução dos índices de private.ws_ownership depois da limpeza de posse órfã
-- (migração 20261203160000_ws_ownership_orphans_v1.sql). NÃO faz parte das migrações:
-- é manutenção manual, opcional, para rodar UMA vez depois que a limpeza terminar.
--
-- POR QUE
--   Apagar linhas não encolhe o arquivo do índice: o VACUUM só marca as páginas como
--   reutilizáveis. Como as órfãs são ~80% das linhas de alert_logs e ~50% do total,
--   os índices ficam largos e esparsos, e toda leitura de posse (RLS por setor, guarda
--   de escrita) passa por eles. Medido em produção (2026-12-03): tabela 173 MB, índices
--   403 MB (sector_idx 182 MB, pkey 146 MB, alert_logs_ios_idx 57 MB, pieces_ios_idx 10 MB,
--   pieces_cover_idx 8 MB, lots_ios_idx 144 kB), 1,57 milhão de linhas.
--   Ensaio local em escala de produção: depois da limpeza completa e de VACUUM, os
--   índices foram de 405 MB para 151 MB (densidade das folhas de 37% e de 12,7% no
--   alert_logs_ios_idx antes; pkey 136->56 MB, sector_idx 170->69 MB,
--   alert_logs_ios_idx 74->10 MB) e a reconstrução levou ~2,5 s no total (máquina ociosa,
--   sem concorrência). Na instância Micro estime de 3 a 5 vezes isso por índice.
--   Ganho esperado em produção: de ~403 MB para ~150-200 MB de índices, com mais do
--   índice cabendo na memória (shared_buffers do Micro é pequeno).
--
-- NÃO FAZER
--   VACUUM FULL e CLUSTER (travam a tabela inteira por minutos). REINDEX sem
--   CONCURRENTLY (trava escrita; toda escrita de posse passa pela guarda). A tabela
--   (heap, 173 MB) não encolhe sem VACUUM FULL ou pg_repack; não vale o risco: o espaço
--   liberado é reaproveitado pelas próximas gravações.
--
-- QUANDO
--   1. Só depois que a limpeza terminar o primeiro ciclo completo:
--        select last_cycle_at, last_cycle_removed, removed_total, cycle_started_at
--          from private.ws_ownership_orphans_state_v1;
--      (last_cycle_at preenchido e cycle_started_at nulo) e o relatório mostrar poucas
--      elegíveis:
--        select * from private.ws_ownership_orphans_report_v1('production_orders');
--   2. Numa noite (22:00-05:59 de Brasília), longe do pico de gravação de importações
--      e fora da janela em que a própria limpeza está rodando (cadência rápida, UTC
--      01:00-08:59, só até concluir o ciclo). Uma única noite basta; repetir só se a
--      tabela voltar a inchar (compare os tamanhos abaixo).
--   3. Com um VACUUM comum feito antes (o autovacuum já faz; para forçar, sem FULL):
--        vacuum (verbose, analyze) private.ws_ownership;
--      REINDEX só reconstrói a partir das linhas vivas, mas tuplas recém-mortas ainda
--      entram no índice novo.
--
-- COMO RODAR
--   Fora de transação, com psql (conexão direta ou pooler em modo sessão), como o
--   dono (postgres), copiando este arquivo ou usando `psql -f`. O editor SQL do painel
--   e a ferramenta execute_sql embrulham o script numa transação e o REINDEX
--   CONCURRENTLY falha ("cannot run inside a transaction block"): não usar.
--   Um índice por vez; o REINDEX CONCURRENTLY não bloqueia leitura nem escrita (pega
--   só um travamento que conflita com outro REINDEX/VACUUM da mesma tabela).
--   Sem psql: veja a alternativa pelo pg_cron no bloco 5 (tarefa avulsa por índice).
--   Espaço temporário: cada índice é reconstruído ao lado do antigo (no máximo ~182 MB
--   extras para o maior, sector_idx), e o WAL das reconstruções (~190 MB junto com o
--   VACUUM no ensaio local) precisa ser absorvido pela réplica/arquivamento.
--
-- SE ALGO FALHAR
--   Tempo limite de travamento (3 s) por causa do autovacuum ou de transação longa:
--   é seguro repetir só aquele índice. Uma falha deixa um índice inválido com sufixo
--   _ccnew ou _ccold: o bloco 3 abaixo lista e o bloco 4 remove, sem travar. O índice
--   original continua valendo e continua sendo usado.
--
-- REVERTER
--   Não há o que reverter: o índice novo tem a mesma definição do antigo, só mais
--   compacto. Uma reconstrução interrompida deixa o índice original intacto.

\set ON_ERROR_STOP on
\timing on

-- 1. Antes: tamanhos, validade, linhas mortas e transações longas (que atrasam o REINDEX).
select c.relname as indice, pg_size_pretty(pg_relation_size(c.oid)) as tamanho, i.indisvalid as valido
  from pg_index i
  join pg_class c on c.oid = i.indexrelid
 where i.indrelid = 'private.ws_ownership'::regclass
 order by pg_relation_size(c.oid) desc;

select pg_size_pretty(pg_relation_size('private.ws_ownership')) as heap,
       pg_size_pretty(pg_indexes_size('private.ws_ownership')) as indices,
       s.n_live_tup, s.n_dead_tup, s.last_autovacuum
  from pg_stat_user_tables s
 where s.relid = 'private.ws_ownership'::regclass;

-- Transações abertas há mais de 5 minutos (se houver, espere ou veja o que são):
select pid, usename, state, now() - xact_start as aberta_ha, left(query, 80) as consulta
  from pg_stat_activity
 where xact_start < now() - interval '5 minutes'
   and pid <> pg_backend_pid()
 order by xact_start;

-- 2. Reconstrução, um índice por vez (pare entre um e outro se o painel de
-- desempenho mostrar pressão), do menor para o maior (o que mais encolhe é o
-- alert_logs_ios_idx). O statement_timeout padrão de 120 s é desligado só nesta
-- sessão, porque a reconstrução do maior pode passar disso.
set lock_timeout = '3s';
set statement_timeout = 0;

reindex index concurrently private.ws_ownership_lots_ios_idx;
reindex index concurrently private.ws_ownership_pieces_cover_idx;
reindex index concurrently private.ws_ownership_pieces_ios_idx;
reindex index concurrently private.ws_ownership_alert_logs_ios_idx;
reindex index concurrently private.ws_ownership_pkey;
reindex index concurrently private.ws_ownership_sector_idx;

-- 3. Depois: tamanhos e índices inválidos (a lista de inválidos deve vir vazia).
select c.relname as indice, pg_size_pretty(pg_relation_size(c.oid)) as tamanho, i.indisvalid as valido
  from pg_index i
  join pg_class c on c.oid = i.indexrelid
 where i.indrelid = 'private.ws_ownership'::regclass
 order by pg_relation_size(c.oid) desc;

select pg_size_pretty(pg_indexes_size('private.ws_ownership')) as indices_depois;

select c.oid::regclass as indice_invalido
  from pg_index i
  join pg_class c on c.oid = i.indexrelid
 where i.indrelid = 'private.ws_ownership'::regclass
   and (not i.indisvalid or c.relname ~ '_cc(new|old)[0-9]*$');

-- 4. Só se o bloco 3 listou algum índice inválido (resto de uma falha): remover o
-- sufixo _ccnew/_ccold apontado, um por vez, sem travar, por exemplo:
--   drop index concurrently if exists private.ws_ownership_pkey_ccnew;
-- Nunca remover o índice sem sufixo. Depois repetir o REINDEX daquele índice.

reset lock_timeout;
reset statement_timeout;

-- 5. Alternativa sem psql: pg_cron. Só se não houver como abrir uma sessão psql.
-- Cada tarefa avulsa tem como comando APENAS o REINDEX (uma instrução; não prefixar
-- SET ...; senão o pg_cron o roda num bloco de transação e o REINDEX CONCURRENTLY
-- falha com "cannot run inside a transaction block"). Um índice por vez, do menor para
-- o maior, na ordem do bloco 2. Valem os limites do papel (statement_timeout de 120 s,
-- sem lock_timeout): se um índice não terminar nesse prazo, use psql. Agendar para um
-- minuto fixo ('MM HH DD MM *', em UTC), nunca '* * * * *': um REINDEX que estoure os
-- 120 s deixa um _ccnew inválido e, repetindo a cada minuto, criaria _ccnew1, _ccnew2...;
-- e uma execução que passe de 1 min enfileiraria uma segunda reconstrução. Se falhar por
-- tempo, NÃO reagendar: remover o _ccnew (item e) e usar psql. SEMPRE desagendar depois
-- (um agendamento com dia e mês fixos se repete no ano seguinte).
-- Estes comandos ficam comentados de propósito; copie um por vez para o editor SQL.
--
--   a) Agendar para um minuto fixo uns minutos à frente (exemplo: 11/12 às 02:30 UTC =
--      23:30 BRT de 10/12, com o menor índice; trocar nome e horário a cada índice):
--        select cron.schedule('leoflow-ws-ownership-reindex-tmp', '30 2 11 12 *',
--          'REINDEX INDEX CONCURRENTLY private.ws_ownership_lots_ios_idx');
--   b) Passado o minuto agendado, conferir o resultado:
--        select status, return_message, start_time, end_time from cron.job_run_details
--         where jobid = (select jobid from cron.job where jobname = 'leoflow-ws-ownership-reindex-tmp')
--         order by runid desc limit 3;
--   c) Desagendar SEMPRE, assim que aparecer "succeeded" (ou "failed"):
--        select cron.unschedule('leoflow-ws-ownership-reindex-tmp');
--   d) Conferir o índice (indisvalid) com a primeira consulta do bloco 3 e repetir a
--      partir de (a) com o próximo índice.
--   e) Se a conferência do bloco 3 listou um índice inválido (_ccnew/_ccold), removê-lo
--      também por tarefa avulsa (um índice por vez, nunca o original sem sufixo) e desagendar:
--        select cron.schedule('leoflow-ws-ownership-reindex-tmp', '40 2 11 12 *',
--          'DROP INDEX CONCURRENTLY IF EXISTS private.ws_ownership_pkey_ccnew');
--        ... esperar, conferir como em (b) ...
--        select cron.unschedule('leoflow-ws-ownership-reindex-tmp');
--   f) No fim, nada deve sobrar agendado:
--        select jobname from cron.job where jobname like 'leoflow-ws-ownership-reindex%';
