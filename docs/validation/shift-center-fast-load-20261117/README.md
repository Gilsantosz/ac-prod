# Central de Turno — consultas de roteiro (17/11/2026)

A Central consome somente `route_progress` de `get_lot_route_metrics_bundle_v1`. A RPC existente `get_lot_route_stage_progress` devolveu exatamente esse mesmo JSONB nos **9 lotes ativos** encontrados no filtro real da Central. A troca evita calcular e transferir `completion_metrics`, que a tela descartava, sem mudar as funções canônicas ou permissões do banco.

## Medição em produção

Consultas somente leitura, com o papel **authenticated**, ator autorizado e cabeçalho do setor real. Comparações em transações `REPEATABLE READ READ ONLY`, timeout de 20 segundos por comando e lotes consultados sequencialmente. Os identificadores e conteúdos reais não estão neste artefato.

- Resumo da Central: **185 ms** no dia atual e **284 ms** para 16/11.
- Soma das nove chamadas: **8.212 ms** no bundle e **4.902 ms** no retorno direto de etapas, cerca de **40% menos tempo de banco** nessa amostra.
- Igualdade exata de `route_progress`, `batch_stages` e `lot_stages`: **9/9**.
- Controle com ordem invertida nos lotes 1, 4 e 7: igualdade **3/3**. Nos lotes com mais histórico, etapas primeiro/bundle depois levou **1.052/1.670 ms** e **653/1.272 ms**. No lote novo, **451/357 ms**: o ganho não é uniforme.
- `EXPLAIN ANALYZE BUFFERS` dos corpos SQL canônicos, com a mesma guarda de setor, no lote 4: **964 ms** para etapas e **2.296 ms** para bundle. Ambos tiveram zero leitura física e zero temporários escritos; a diferença persiste com dados em cache.
- JSON representativo: **74.326 bytes** para bundle, **67.916 bytes** para etapas (**8,6% menor**).

Os números não medem a rede, renderização do navegador ou capacidade sustentada. O valor somado corresponde ao trabalho sequencial medido, não ao tempo de abertura da tela com consultas paralelas. O arquivo [backend-benchmark.json](backend-benchmark.json) contém as amostras, metadados e hashes das definições verificadas.

## Segurança e contrato

As duas RPCs são `SECURITY INVOKER`, usam `search_path=''`, chamam `private.assert_sector_global_read()` e mantêm as leituras pelas visões protegidas do setor. Ambas permitem execução apenas a `postgres`, `authenticated` e `service_role`; `anon` e `PUBLIC` não recebem execução.

A RPC de etapas é marcada `VOLATILE` porque possui um ramo de cache reservado a `service_role` com configuração explícita. O caminho `authenticated` medido é o cálculo canônico de leitura. Nenhuma configuração de cache, ACL, função ou dado remoto foi alterado.

A validação sustenta a troca do endpoint usado pela Central, preservando o cancelamento via `AbortSignal`, tratamento de erros e validação de `batch_stages`. Os testes da aplicação devem verificar esse contrato e o limite de concorrência da fila.

## Abertura e atualização da tela

- A Central reaproveita o contexto já autorizado pelo `SectorWorkspaceProvider`, incluindo a identidade da conta, o setor ativo e suas células. Deixa de repetir `get_sector_access_status_v1`, `list_sectors_v1` e a consulta de células na navegação interna. A revalidação e a revogação continuam no provider; contexto ausente ou inválido não libera consultas.
- Todas as leituras de roteiro passam por uma fila com duas vagas, inclusive renovação de cinco minutos e invalidação. O lote selecionado tem prioridade entre os pendentes. Todos os lotes retornados pelo resumo continuam na consolidação.
- Trocar setor ou desmontar cancela a fila. Respostas atrasadas não retornam ao novo escopo. A troca de período aguarda sua própria base, sem reapresentar os números anteriores sob outro rótulo.
- Nenhuma migração, mudança de fórmula, configuração de cache do servidor ou alteração dos loaders compartilhados foi necessária.

## Verificações locais

- 23 testes de funções e contrato da leitura; 19 testes da página e fila, incluindo replay de `StrictMode`, prioridade, atualização e cancelamento.
- Lint, TypeScript e build de produção passaram.
- Orçamento de JavaScript inicial: 746.179 bytes na entrada e 1.584.252 bytes no total inicial, abaixo dos limites de 800.000 e 1.700.000 bytes. Build executado com `--manifest` para a medição.

## Navegador isolado

Os dois testes de `tests/e2e/shift-center-loading.spec.js` passaram em Chromium, em **11,4 s**, com o App, Router e providers reais. Todas as requisições Supabase foram interceptadas e os WebSockets bloqueados. Uma tentativa inicial de baixar fonte externa foi bloqueada; nenhuma conexão a dados de produção ou gravação foi realizada.

- Abertura pelo menu a partir do workspace LSM já validado: indicadores disponíveis em **700 ms**, ainda com as duas primeiras respostas de roteiro retidas; nove roteiros prontos em **1.730 ms** após liberar a fixture. São tempos sintéticos locais, sem comparação de latência com produção ou com o commit anterior.
- **Zero** chamadas adicionais de `get_sector_access_status_v1`, `list_sectors_v1` ou `cells` na abertura da Central. A fixture espera as duas leituras iniciais de células do Dashboard de origem antes de começar a medição, para não atribuí-las à navegação seguinte.
- Limite observado de **duas requisições HTTP de roteiro simultâneas**, tanto nas nove consultas iniciais quanto nas nove renovações após cinco minutos. Atualizar manualmente renovou apenas o lote selecionado; selecioná-lo enquanto pendente lhe deu prioridade na fila.
- Totais completos de **675/1.800 peças-etapa (37,5%)**, filtros de lote/pedido/célula e metas conferidos. Trocar para CS com respostas LSM pendentes cancelou a fila anterior, não iniciou seus sete lotes restantes e apresentou somente os nove lotes e indicadores do novo setor.

Contagens e amostra de duração em [browser-synthetic.json](browser-synthetic.json).

