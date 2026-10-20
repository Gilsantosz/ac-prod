# Histórico de conclusões por CSV no Painel

## Problema confirmado

Em 20/10/2026, o Painel publicado no LeoFlow confirmou os dados do dia, mas a
consulta histórica continuou falhando após atualização manual com o perfil
Embalagem no setor LSM. O histórico do modo diário usa o intervalo de
24/09/2026 a 19/10/2026: `getDashboardPeriodRange` começa sete dias antes do
primeiro dia do mês. A consulta do próprio dia 20/10 é independente.

A reprodução do RPC existente com os mesmos JWT claims e cabeçalho de setor,
em transação somente leitura limitada a seis segundos, terminou com SQLSTATE
57014. A função privada existente é `SECURITY DEFINER`, de proprietário
`postgres`, com `search_path=pg_catalog`, timeout configurado de 20 segundos
e execução concedida apenas a `postgres` e `authenticated`.

## Alteração aplicada

A migração `20261020162249_dashboard_history_snapshot_decode.sql` modifica
somente a projeção privada de leitura. O wrapper público, as permissões, os
registros de produção, decisões, evidências, datas e regras de contabilização
permanecem com o mesmo contrato.

Cada snapshot de auditoria é descomprimido uma vez, usando uma expressão JSONB
que preserva o objeto e uma barreira lateral `OFFSET 0`. A projeção mantém
as mesmas extrações e os mesmos campos estreitos. Snapshots que não são objetos
continuam produzindo campos nulos e sendo excluídos pelas validações existentes.
`jsonb_to_record` foi avaliado e descartado porque ficou mais lento nos dados reais.

As CTEs posteriores carregam somente os campos usados. Os snapshots são
descartados depois da formação dos quatro arrays canônicos; não seguem para
as junções, ordenações e janelas por operação. A validação B1, a exclusão de
sobreposição real/manual, a primeira conclusão por peça/etapa, o escopo de
setor/lote/célula e os valores desconhecidos não foram flexibilizados.

## Medições reais antes da aplicação

Os probes usaram o projeto `ac-prod / uozuzdfvnufsjsonswag`, os claims do perfil
Embalagem `1a8f2b6e-d169-45b6-92af-530250e7baa9` e o setor LSM
`e36fd6d0-6024-448c-97d3-cdf21d98bf0d`. O SQL extraído reproduz o corpo da função
definer com os mesmos filtros explícitos e auxiliares de autorização; não
adiciona RLS de outro papel ao plano interno. Todos os probes terminaram em
`ROLLBACK`, sem DDL ou escrita de produção pelo agente.

- `scoped_decisions`, 8.941 decisões: 5.321,909 ms na projeção original e
  392,388 ms após descompressão única.
- O candidato somente com descompressão ainda excedeu o probe completo de
  15 segundos. Essa versão não foi aprovada para aplicação.
- O candidato com projeções estreitas concluiu o histórico completo em
  **5.478,892 ms de execução**, com 17,180 ms de planejamento, conforme
  `EXPLAIN (ANALYZE, BUFFERS, SUMMARY, FORMAT JSON)`.
- Os índices existentes de origem `(batch_id, barcode_normalized)` e imagem
  `(batch_id, file_key)` foram usados. Nenhum índice, ajuste global de memória,
  mudança de plano de infraestrutura ou cache de totais foi necessário.

Essas são medições de consultas específicas, sem teste sustentado de carga e
sem constituir SLO, capacidade global ou garantia de latência de todas as páginas.

## Resposta integral do candidato

A mesma projeção histórica produziu um JSON completo com MD5
`b164354cb5d18a22959da3f1ec9f9ce3`, 2.921 entradas e 573 grupos de corte:

| Medida | Resultado |
| --- | ---: |
| Peças físicas distintas | 8.941 |
| Operações por peça/etapa | 40.364 |
| Operações comprovadas | 8.941 |
| Operações inferidas | 31.423 |
| Importações de origem | 10 |
| Sobreposições reais/manuais ou etapas sem célula | 0 |
| Peças de Bordo | 7.532 |
| Bordo com metragem comprovada | 5.504 |
| Bordo com metragem desconhecida | 2.028 |
| Metros comprovados de Bordo | 9.508,78186 |
| Peças de corte com área e formato conhecidos | 8.941 |
| Consumo real de chapas | Desconhecido (`null`) |

Os volumes em peças por célula foram: Corte 8.941; Embalagem 8.941; Separação
8.941; Furação 5.337; Marcenaria 364; Usinagem CNC 308; Bordo 7.532.
Operações de células diferentes podem pertencer à mesma peça física.

## Regressão e reversão

`node tests/external-metrics/database.mjs` passou **120 verificações** em
PostgreSQL isolado. A suíte executa a nova função nos cenários de autorização,
setor/célula, deduplicação, sobreposição, B1, dimensões, formatos desconhecidos,
objetos malformados, campos irrelevantes grandes e ausência de escritas. A
resposta JSON inteira é comparada com a versão anterior em três períodos após
a reversão. A migração e a reversão rejeitam alterações inesperadas de fonte,
proprietário, configurações ou permissões.

`node tests/quality/dashboard-history-snapshot-equivalence.test.mjs` valida
separadamente dez pares de snapshots, incluindo NULL SQL/JSON, escalares,
arrays, campos ausentes/nulos e objetos com campos irrelevantes de 100 KB.

O rollback correspondente restaura exatamente o corpo anterior com hash
`9bededda72d29b1da82c79214a485e2b`; o candidato tem hash de corpo
`86644c55b9819cd53b7c4eafd9b7522d`. A reversão não modifica registros ou
evidências.

## Aplicação e postflight no banco real

O agente principal aplicou a migração pela integração Supabase, registrada com
a versão real **20261020162249**. O postflight confirmou o hash do corpo
`86644c55b9819cd53b7c4eafd9b7522d`, sem mudança do proprietário, ACL ou
configurações da função. Nenhum DDL adicional foi executado pelo agente que
realizou as medições e os testes locais.

Após a aplicação, o **RPC público** foi executado pelo agente principal com
`ROLE authenticated`, os claims de Embalagem e o cabeçalho LSM, no mesmo
intervalo 24/09/2026–19/10/2026. A chamada retornou em aproximadamente
**5,7 segundos de tempo de parede**, com o JSON de hash
`b164354cb5d18a22959da3f1ec9f9ce3`, exatamente igual ao candidato validado:
2.921 entradas, 573 grupos de corte, 8.941 peças físicas e 40.364 operações.

Esse postflight confirma o caminho público autenticado e a projeção histórica
real. As dez verificações isoladas de snapshots também passaram, sem consultas
ou escritas de produção por esse teste.

Uma nova aba real do LeoFlow, no mesmo perfil Embalagem/LSM, carregou o Painel
após a aplicação. O quadro **Acumulado do mês até a data selecionada** mostrou
**10/2026 · 40.364 peças · meta acumulada 83.216 peças**, sem o erro anterior do
histórico. O período diário permaneceu em 20/10/2026 com produção zero; os
volumes históricos não foram atribuídos artificialmente a esse dia. A captura
`published-monthly-dashboard.png` foi salva fora do Git no diretório de
evidências da tarefa. Esses totais entre células representam operações, como
informa a origem dos indicadores, e não 40.364 peças físicas distintas.
