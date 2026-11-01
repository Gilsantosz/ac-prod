# Consulta V2: contrato, preparação e recuperação

A migration `20261030024837_leoflow_consultation_paging_v2.sql` acrescenta leitura paginada com revisão transacional. A execução industrial continua nos executores canônicos existentes. A criação da migration deixa `enabled=false` e `capture_enabled=false`; os gatilhos de projeção retornam imediatamente nesse estado.

A flag de frontend é `VITE_CONSULTATION_PAGING_V2`. O frontend só deve ser habilitado depois dos contratos de banco, preparo das projeções e ensaios do ambiente correto. O código existente para exportação integral continua disponível e a revisão deve ser conferida antes e depois de preparar documentos.

## Preparação do banco

Execute os comandos de manutenção pelo acesso administrativo do ambiente autorizado. Não são RPCs concedidas aos clientes. O preparo acrescenta somente tabelas de leitura derivadas, preservando peças, operações, arquivos, auditoria, decisões e checkpoints.

A correção aditiva `20261030033016_consultation_zero_source_projection_v2.sql` deve acompanhar a base. Um CSV oficial válido sem produtos também precisa de um cabeçalho de projeção concluído; a ausência de tuplas de produtos não prova que esse preparo aconteceu. A correção preserva a geração existente e não apaga projeções.

1. `SELECT private.start_consultation_projection_v2();` inicia uma nova geração, habilita captura incremental e mantém as leituras V2 desligadas.
2. Repita `SELECT private.backfill_consultation_projection_v2(250);` até `pending=false`. Cada bloco bloqueia para leitura compartilhada somente as peças desse bloco e usa `SKIP LOCKED`. Um bloco sem progresso com `pending=true` precisa aguardar as transações em andamento; isso não significa conclusão.
3. Repita `SELECT private.backfill_consultation_sources_v2(250);` até `ready=true`. Os produtos documentados usam a versão/fingerprint da declaração e contagem de linhas de origem, sem transformar quantidade declarada em número de UUIDs físicos.
4. `SELECT private.activate_consultation_paging_v2();` verifica a cobertura da geração física e das fontes oficiais ativas antes de liberar as leituras.
5. Confira autorização e comportamento com as contas e os setores do ensaio antes de habilitar a flag do frontend.

Peças alteradas durante o preparo são capturadas na mesma transação da alteração. Reiniciar o preparo cria outra geração; páginas de uma geração anterior são rejeitadas. O backfill não pode ser considerado concluído apenas porque uma chamada processou zero linhas.

O wrapper canônico de aplicação chama `private.prepare_consultation_source_features_v2(import_id,250)` antes de aplicar efeitos industriais quando a captura está ativa. O helper devolve `prepared` cumulativo, `remaining`, `ready` e a geração. Cada chamada persiste um bloco. O helper não cria baixa, aprovação de reposição, leitura, produção, ciclo ou pontuação. Quando a captura está desligada ele retorna `enabled=false,ready=true` sem alterar o caminho legado.

## Contratos de leitura

- `get_order_consultation_revision_v2(kind,target_id)` valida o alvo por existência autorizada e retorna uma revisão opaca. Não agrega cabeçalhos, composição ou faltantes.
- `get_order_consultation_summary_v2(kind,target_id)` retorna cabeçalhos autorizados, totais por população e categorias, metadados da fonte oficial e a mesma revisão.
- `get_order_consultation_initial_v2(kind,target_id,p_limit=50,p_missing_limit=3)` retorna o mesmo resumo e `initial_page` da mesma revisão. A composição autorizada materializada fornece os totais e os primeiros IDs físicos uma única vez. Uma declaração oficial acessível escolhe `initial_missing=true`, inclusive quando tem zero produtos; sem ela, a página física inicial contém originais. O cliente `loadOrderConsultationInitial` normaliza os mesmos cabeçalhos, decora as linhas e rejeita divergências de revisão, setor, cursor ou totais. Os filtros e cursores seguintes mantêm seus RPCs existentes.
- `list_order_consultation_pieces_v2` retorna até 100 peças. Cada ramo disjunto de composição direta/legada aplica filtros, ordenação e limite antes da união. O cursor é o UUID estável.
- `list_order_consultation_missing_v2` pagina produtos do CSV, inclusive os que não têm peça física. O cursor identifica a linha de origem. Peças de reposição mantêm sua população física separada.
- `p_include_totals=false` evita recontagens nas páginas seguintes. Para filtros padrão, os totais canônicos já recebidos no resumo da mesma revisão podem ser reutilizados.

Uma revisão diferente gera SQLSTATE `40001`, com `CONSULTATION_REVISION_CHANGED`. O cliente reinicia a leitura de maneira controlada. `as_of` serve para apresentação e não substitui a revisão.

As projeções físicas têm RLS e são ligadas às peças que continuam sendo autorizadas no instante da leitura. As projeções das fontes ficam fechadas a clientes; o leitor privado usa o autorizador completo de lote já existente. Não existe cache público de dados industriais. Conta, setor e geração participam da validação da revisão.

Um produto de uma linha do CSV pode declarar várias unidades e associar vários componentes. A página limita referências físicas a 200 por produto, informa `physical_reference_count` e `physical_references_complete`, e deixa a seleção integral/detalhes para a preparação sob demanda. Não se pode usar somente os IDs da página para aplicar o complemento ou executar “selecionar todos nos filtros”.

A atualização de uma referência física forte recalcula o enriquecimento derivado da fonte no mesmo commit quando mudam medidas, material, cadastro de Marcenaria ou elegibilidade. A quantidade declarada e a evidência original não mudam nesse processo.

## Desativação

Desabilite a flag do frontend e execute:

```sql
UPDATE private.consultation_paging_config_v2
SET enabled=false,capture_enabled=false
WHERE id;
```

Esse desligamento preserva as projeções, arquivos e efeitos já confirmados. O executor canônico de arquivos passa pelo helper em modo sem preparo; nenhuma baixa é desfeita. Uma reativação precisa começar por `start_consultation_projection_v2()` e repetir o backfill; reusar uma geração antiga após período sem captura permitiria dados derivados antigos.

## Evidências e limites

O teste `tests/database/leoflow-consultation-paging.test.mjs` executa PostgreSQL via PGlite com dados sintéticos e RLS de fixture. Ele verifica classificação/progresso contra o modelo existente do frontend, contagens globais, cursores, mudança de revisão, isolamento, fontes sem vínculo físico, recuperação de geração e atualização transacional do enriquecimento.

O ensaio antes da projeção identificou custo de classificação repetida por leitura. O plano posterior demonstrou `Merge Append` com 51 candidatos do ramo direto para uma página de 50, usando o índice `consultation_batch_cursor_v2_idx`; o plano anterior recebia 1.000 linhas antes do `Sort`. Veja os JSON em `docs/performance/evidence-20261029-100-machines/`.

Esses testes locais não medem rede, pool Supabase, autenticação independente, execução mista de arquivos/imagens nem 100 sessões integradas. A certificação da meta permanece dependente do ensaio autenticado no ambiente atualizado. Os tempos e bytes são preservados nos artefatos, inclusive o custo de preparo das projeções.

O preparo real da homologação foi concluído na geração 1 em 30/10/2026, com captura e leitura habilitadas e cobertura integral. Os 51.124 registros originais foram preparados em 82 transações separadas; registros sintéticos criados pelo executor canônico durante essa janela foram capturados pelos gatilhos. Os checkpoints estão em `staging-projection-backfill.json`. O ambiente foi reconfirmado depois da pausa: 53.142 peças e 53.142 projeções, geração 1, sem outras consultas ativas na janela inicial do diagnóstico.

A API autenticada revelou custo que a fixture simplificada de RLS não representava: o corpo da página repetia as políticas dos mesmos pedidos e lotes para cada peça. A migration aditiva `20261030132926_consultation_parent_reads_v2.sql` materializa apenas o conjunto explicitamente pedido por UUIDs e lê os pais em conjuntos separados, mantendo a RLS de todas as tabelas, o DTO completo e o caminho integral quando o array é nulo. Na comparação isolada real, 10 peças passaram de 2.860 ms para 1.269 ms; 100 peças no protótipo levaram 1.668 ms, enquanto o corpo anterior atingiu o limite diagnóstico de 20 s. O EXCEPT ALL simétrico de 10 peças retornou zero diferenças. Isso não mede a resposta HTTP completa nem certifica capacidade.

A migration `20261030133315_consultation_workspace_predicate_v2.sql` acrescenta uma prova de catálogo para evitar repetir uma restrição já exigida pela RLS pública. O helper é invoker e só retorna verdadeiro com `current_user=authenticated`, RLS efetivamente ativa, contexto de conta/setor válido e correspondência exata do policy restritivo, das views de propriedade, da chave de propriedade e das funções de autenticação/setor. A consulta continua passando pelas policies públicas em cada leitura. A policy privada de projeções continua reconsultando a peça pública atual. Qualquer divergência de fonte, ACL, proprietário, configuração ou policy utiliza o predicado explícito anterior. Não há cache de ator, GUC de confiança, escrita por leitura ou alteração de policy pública. As duas correções possuem rollback exato separado; a ordem de retorno é workspace e depois pais.

O ensaio isolado de 1.000 UUIDs sob RLS pública levou 250 ms; acrescentar a verificação de workspace redundante elevou o custo para 2.691 ms. Esse resultado motiva a correção, mas ainda exige medir as RPCs completas após aplicá-la. `tests/database/leoflow-consultation-workspace-proof.test.mjs` usa definições reais capturadas de funções/views com sujeitos e registros sintéticos. Ele compara todos os campos do DTO, filtros raros depois dos primeiros 100 candidatos, legado, mudança de propriedade, conta/setor, perfil inativo, permissão revogada, geração antiga e fallback quando o policy ou uma dependência diverge.

O perfil de 03:51 após a ponte UID-FIRST ocorreu durante carga concorrente de 10 leitores e está marcado como não comparável. Essa carga terminou com 120 timeouts de resumo; o resultado permanece NO-GO para 100 leitores até que novos ensaios autenticados e mistos demonstrem a meta. Os artefatos preservam tanto a falha anterior quanto as medidas posteriores, sem tratá-las como cenários equivalentes.

A correção aditiva `20261030134335_consultation_parent_id_arrays_v2.sql` mantém os pais materializados e apresenta seus UUIDs como arrays distintos ao planejador. Na leitura real de 100 peças, a consulta dos pais passou de 1.639 ms para 1.178 ms; a comparação simétrica de todos os campos retornou zero diferenças. Isso permite consultar primeiro os IDs candidatos pelos índices, antes de avaliar as mesmas policies dos pais. O array nulo continua no caminho integral existente.

O custo seguinte veio de `current_profile_readable_lot_ids()`, uma dependência canônica da RLS. Seu SQL dinâmico repetia cerca de 78 ms de planejamento e 127 ms de execução na amostra. O protótipo com os mesmos predicados de célula autorizada explícitos e um plano genérico aquecido levou 0,259 ms de planejamento e 30,346 ms de execução, com o mesmo conjunto de IDs. A migration `20261030134618_consultation_readable_lots_plan_v2.sql` mantém as autorizações atuais como variáveis vinculadas a cada chamada e aplica `plan_cache_mode=force_generic_plan` somente dentro dessa função. A configuração do chamador é restaurada na saída. Nenhum resultado de ator, setor, perfil ou permissão é armazenado nesse plano.

Essa última correção tem um suplemento privado de reconciliação: registra as definições e metadados anteriores e posteriores, preserva `before_hash` e a definição original do journal durável e atualiza somente o hash/configuração correntes do leitor e sua entrada específica no selo de consulta. O rollback exige o estado posterior exato, restaura o estado anterior e preserva os snapshots. A sequência de retorno das correções de leitura é `134618`, `134335`, `133315`, `132926`; o retorno de `134618` precede os retornos duráveis `35611`, `34415`, `24759` quando essa cadeia também for necessária. Os testes locais registram 46 verificações semânticas e 173 verificações integradas, inclusive a cadeia completa de retorno. A medição HTTP após aplicar a função continua sendo um gate separado.

O contrato inicial foi acrescentado por `20261030140009_consultation_initial_page_v2.sql`. Os testes compararam o resumo completo e cada campo da primeira página aos RPCs canônicos para lote geral, lote e pedido, com 1.000 e 20.000 peças. Também cobrem a origem documentada sem peça física, quantidade declarada, declaração vazia, alvo estrangeiro sem página e rollback que só revoga os novos contratos. O plano real de 1.000 peças confirmou uma chamada de composição autorizada e uma chamada de DTO físico, com 51 candidatos. Isso reduz o trabalho duplicado entre resumo e primeira página sem carregar toda a composição no cliente.

As duas últimas correções desta rodada são `20261030141128_consultation_context_id_arrays_v2.sql`, que usa os IDs dos cabeçalhos antes das mesmas policies, e `20261030141636_consultation_readable_orders_plan_v2.sql`, que vincula as células/lotes atuais a um plano SQL estático de pedidos. O segundo preserva o retorno vazio com `auth.uid()` nulo. Seu suplemento altera somente a entrada de pedidos no selo de consulta e comprova que os 20 registros do journal de funções permaneceram idênticos. Os testes passaram com 62 verificações semânticas de lotes/pedidos e 204 verificações integradas em 19 matrizes, incluindo o retorno `monitor -> orders -> lots -> 35611 -> 34415 -> 24759` e retenção do histórico e dos recibos.

O retorno completo deve desligar o frontend primeiro e seguir a ordem inversa das migrations aplicadas: orders `141636`, contexto `141128`, contrato inicial `140009`, lots `134618`, arrays `134335`, prova de workspace `133315` e pais `132926`. O retorno de `140009` revoga os dois novos contratos, preservando dados e geração. As correções de contexto e pedidos foram aplicadas somente na homologação, respectivamente às 14:15:57 e 14:20:25 UTC de 30/10/2026; os três validadores continuaram verdadeiros e o journal foi reconciliado. Esses pontos, os planos SQL e a melhora de chamadas isoladas permanecem distintos da certificação da carga sustentada.
