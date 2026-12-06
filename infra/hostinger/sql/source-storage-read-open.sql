-- LEITURA TEMPORÁRIA DO STORAGE DA ORIGEM para a cópia dos arquivos (decisão do item 9 do roteiro: nenhuma chave secreta
-- da origem sai do painel; nada de chave S3). Executar pela conexão AUTORIZADA da sessão (execute_sql do MCP, papel
-- postgres) trocando __TOKEN__ por um token NOVO de 64 caracteres hex (openssl rand -hex 32), o MESMO que vai ao servidor
-- em LF_SET_SRC_STORAGE_TOKEN. Fechar LOGO depois da cópia com sql/source-storage-read-close.sql.
--
-- Como funciona: o Storage da Supabase grava os cabeçalhos HTTP da requisição em request.headers antes de avaliar o RLS
-- (storage-api, src/internal/database/postgres/scope.ts). A política só libera SELECT ao papel anon quando o cabeçalho
-- x-lf-mig traz o token; sem ele a condição é falsa (falha FECHADA) e o acesso fica exatamente como antes.
-- Políticas permissivas somam (OR): esta não restringe ninguém e não muda nenhuma outra regra. Só leitura.
-- nullif evita erro de JSON se request.headers vier vazio (um erro aqui quebraria toda leitura anônima do Storage).
-- Depois do congelamento toda sessão nova nasce somente-leitura: este SET vale só para esta sessão.
-- Pelo MCP (execute_sql roda tudo numa transação, que já nasce somente-leitura depois do congelamento) vale o
-- `set transaction read write`, que precisa ser a 1ª instrução; no psql vale o SET da sessão logo abaixo.
set transaction read write;
set default_transaction_read_only = off;
create policy lf_migracao_leitura_tmp on storage.objects as permissive for select to anon
  using (coalesce(nullif(current_setting('request.headers', true), '')::jsonb ->> 'x-lf-mig', '') = '__TOKEN__');
create policy lf_migracao_leitura_tmp on storage.buckets as permissive for select to anon
  using (coalesce(nullif(current_setting('request.headers', true), '')::jsonb ->> 'x-lf-mig', '') = '__TOKEN__');
-- conferência: 2 linhas
select schemaname, tablename, policyname from pg_policies where policyname = 'lf_migracao_leitura_tmp';
