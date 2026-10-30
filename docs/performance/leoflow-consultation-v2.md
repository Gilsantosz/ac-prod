# Consulta V2: contrato, preparação e recuperação

A migration `20261030024837_leoflow_consultation_paging_v2.sql` acrescenta leitura paginada com revisão transacional. A execução industrial continua nos executores canônicos existentes. A criação da migration deixa `enabled=false` e `capture_enabled=false`; os gatilhos de projeção retornam imediatamente nesse estado.

A flag de frontend é `VITE_CONSULTATION_PAGING_V2`. O frontend só deve ser habilitado depois dos contratos de banco, preparo das projeções e ensaios do ambiente correto. O código existente para exportação integral continua disponível e a revisão deve ser conferida antes e depois de preparar documentos.

## Preparação do banco

Execute os comandos de manutenção pelo acesso administrativo do ambiente autorizado. Não são RPCs concedidas aos clientes. O preparo acrescenta somente tabelas de leitura derivadas, preservando peças, operações, arquivos, auditoria, decisões e checkpoints.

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
