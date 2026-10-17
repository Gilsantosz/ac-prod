# Consultas: acesso rápido aos lotes em andamento

## Comportamento

A abertura de **Consulta de Lotes e Pedidos** apresenta cartões dos lotes em andamento do setor selecionado, em páginas de até 12 cartões. Os cartões preservam zeros à esquerda e códigos repetidos. A navegação utiliza o UUID do lote geral/importação ou do lote individual, nunca o código visível.

A lista inicial consulta somente cabeçalhos. Peças, totais, classificações e fontes de etiquetas continuam sendo carregados apenas após selecionar um cartão, pelo fluxo existente de consulta. Busca manual, códigos de barras/usinagem, filtros, PDFs e etiquetas permanecem disponíveis. O botão **Ver lotes em andamento** retorna à lista.

Há estados de carregamento, lista vazia, erro com nova tentativa, atualização e paginação. Uma troca de setor ou geração da sessão descarta a página e o cursor anteriores. Resultados atrasados do setor anterior não aparecem no novo setor.

## Contrato de dados e acesso

A função `public.list_order_consultation_lots_v1`:

- É `STABLE SECURITY INVOKER`, com `search_path=pg_catalog` e execução restrita a `authenticated`.
- Exige `can_view_order_consultation()` e contexto validado, não nulo, de `private.ws_requested_sector()`.
- Consulta `public.production_lots` e `public.promob_import_batches` com as políticas existentes de setor e célula. Não depende de `view_traceability`.
- Retorna somente `kind`, `id`, `code`, `context` e `created_at`, com limite máximo de 31 linhas. O cliente solicita 13 para mostrar 12 e detectar a próxima página.
- Ordena por `(created_at, id, kind)` decrescente, com cursor estável. Códigos duplicados não são mesclados.
- Inclui um lote geral somente quando existe ao menos um lote filho visível que não seja terminal. Lotes individuais sem pai visível usam seu próprio UUID, sem expor dados do pai indisponível.
- Usa `production_lots.status` não vazio como estado vigente do ciclo de vida; consulta `current_status` somente quando `status` estiver ausente/vazio. Considera terminais `completed`, `closed`, `shipped`, `cancelled` e `canceled`. Operações existentes de reabertura/retrabalho alteram somente `status`, podendo conservar `current_status=completed/shipped`; esses lotes continuam acessíveis. `waiting_packaging` permanece aberto até o encerramento efetivo. Não exige leitura, progresso ou início produtivo; inclui estados nulos, importados, pendentes, bloqueados e demais estados abertos.
- Não usa o status de processamento de `promob_import_batches` como ciclo de vida produtivo, nem contadores globais como totais autorizados.

Não há alteração em políticas RLS, permissões de tabelas, regras de produção, importação PCP ou dados operacionais.

Precedência de estado verificada em `src/lib/packingService.js` (reabertura), `supabase/migrations/028_mes_evolution_modules.sql` (`update_production_lot_status_safely` atualiza somente `status`) e `023_realtime_machine_fast_collection.sql` (retrabalho preserva o alias anterior em `current_status`).

Referências do contrato existente: `tests/quality/fixtures/collection-ingress-typed-fixture-functions.sql` (`reconcile_general_lot_completion` e gatilho de retenção); `supabase/tests/20260831_collection_rollout_acceptance.sql`; migrações `20260926143631_collection_latency_optimization.sql`, `20261013161500_workspace_relational_read_scope.sql` e `20261015155356_order_consultation_page_access.sql`.

## Implantação

A migração `supabase/migrations/20261017163500_order_consultation_ongoing_lots.sql` é necessária para os cartões. Ela deve passar pelo processo autorizado de revisão e implantação do banco antes da disponibilização do frontend correspondente. A implementação e os testes locais **não aplicam esta migração a um banco externo**.

Sem a função implantada, a lista apresenta erro com nova tentativa; a busca manual existente continua disponível. A entrega de código não significa publicação em produção.

## Validação local

```sh
npx vitest run src/pages/OrderConsultation.test.jsx src/pages/OrderConsultation.ongoing-lots.test.jsx src/lib/orderConsultationOngoingLots.test.js
node --experimental-vm-modules tests/order-consultation/check.mjs
node tests/order-consultation/access-database.mjs
node tests/order-consultation/ongoing-lots-database.mjs
npx eslint src/pages/OrderConsultation.jsx src/pages/OrderConsultation.test.jsx src/pages/OrderConsultation.ongoing-lots.test.jsx
```

O teste de banco usa PostgreSQL local via PGlite com papéis autenticados e RLS. Cobre usuário com permissão exclusiva de Consultas, negativa explícita, usuário inativo, acesso anônimo, setor ausente/inválido/não autorizado, isolamento por setor/célula, filhos mistos, estados terminais, reabertura que preserva o alias de conclusão anterior, códigos repetidos e paginação. Não utiliza dados nem credenciais de produção.

Os testes de interface cobrem abertura por UUID, leitura de detalhes apenas após clique, lotes individuais, retorno à lista, reinicialização dos filtros, paginação, atualização, falha/repetição, busca manual e resposta atrasada durante troca de setor. Os testes de serviço verificam autorização, limite, cursor, identidade, cancelamento e barreira de geração.

## Limite da validação de desempenho

A consulta retorna somente metadados e reutiliza o índice existente de vínculo `(pcp_import_batch_id, status, lot_code)`. A quantidade retornada é limitada, mas isso não garante leitura constante no banco: RLS, filtros de ciclo de vida e ordenação nula-segura podem examinar vários cabeçalhos. Não foi executado EXPLAIN em produção nem criado índice novo nesta entrega.
