-- FECHA a leitura temporária do Storage da origem (par de source-storage-read-open.sql). Idempotente.
-- Rodar logo depois de `leoflow migrate storage-rest` (ensaio) e de novo depois da virada; o token deixa de valer na hora.
-- Depois do congelamento toda sessão nova nasce somente-leitura: este SET vale só para esta sessão.
-- Pelo MCP (execute_sql roda tudo numa transação, que já nasce somente-leitura depois do congelamento) vale o
-- `set transaction read write`, que precisa ser a 1ª instrução; no psql vale o SET da sessão logo abaixo.
set transaction read write;
set default_transaction_read_only = off;
drop policy if exists lf_migracao_leitura_tmp on storage.objects;
drop policy if exists lf_migracao_leitura_tmp on storage.buckets;
-- conferência: 0 linhas
select schemaname, tablename, policyname from pg_policies where policyname = 'lf_migracao_leitura_tmp';
