# LeoFlow: avaliação da proposta de arquitetura
Data: 14/10/2026. Repositório confirmado: Gilsantosz/ac-prod. Produção: leoflow.net / ac-prod2 / uozuzdfvnufsjsonswag. Teste: capacity-test / smnsihksrhzbkhcbdjfu.

**Conclusão: a proposta contém princípios úteis, mas grande parte já existe no LeoFlow. A homologação de 300 postos + 100 consultas a p95 ≤ 1 s continua pendente.** Esta análise incluiu leitura atual do banco, comparação com o código, documentação oficial e uma correção adicional de custo SQL aplicada somente no ambiente de teste. Não houve novo ensaio de carga máxima nesta análise.

## Avaliação de cada proposta

| Proposta | Evidência no LeoFlow | Decisão |
|---|---|---|
| Estado atual separado do histórico | production_pieces contém rota/estado; production_collection_events, production_stage_readings, coletas_producao e production_events registram recibos, decisões e histórico. | Manter essa separação e as regras MES existentes. Renomear para products/tracking_events não reduz custo. Metadados de projeção e correções já fazem parte do modelo; não converter tabelas existentes em um log simplificado que perca esse contrato. |
| Métricas prontas para dashboard | production_realtime_counters, production_lot_stage_counter_shards, snapshots de lote/etapa e grupo já existem. | Aproveitar os contadores e diminuir os recálculos integrais. Os shards de lote/etapa e checkpoints de projeção já protegem concorrência e repetição. |
| Trigger atualizando uma única dashboard_metrics por leitura | O trigger de production_entries já atualiza contadores. No V3 esse efeito ocorre na projeção, depois da decisão da coleta. | Manter efeitos pesados fora da confirmação. Uma linha global incrementada por todos os postos pode serializar escritas; usar chaves de setor/célula/lote/período e projeção idempotente. |
| postgres_changes no histórico | Produção ainda publica coletas_producao, production_collection_events e production_stage_readings, além de outras tabelas. O frontend administrativo legado assina 24 tabelas. | Preferir Broadcast privado e notificações agrupadas. Auditar consumidores e migrá-los antes de retirar tabelas da publicação; a mera presença na publicação não prova o volume real de fanout. |
| Escutar métricas em vez de todo o histórico | O transporte privado por setor foi implementado na PR 180 e ensaiado em staging, com atualização agrupada de 5 s; no encerramento ele foi desligado. | Usar esse transporte no próximo ensaio com recuperação de mensagens e consultas autorizadas. Não contar a notificação como confirmação da coleta. |
| Particionar o histórico por mês/ano | Estatísticas de produção em 14/10, 14:51 UTC: cerca de 3.581 eventos de coleta estimados e 19.243.008 bytes incluindo índices; 3.390 leituras estimadas e 7.249.920 bytes. São estimativas de pg_class, não contagens exatas. | Planejar retenção e partições para o crescimento; não atribuir a demora atual a milhões de eventos que não existem nesse banco. Consultas precisam permitir pruning e índices adequados. |
| Supavisor em transaction mode | Coletas e consultas atuais usam a Data API / PostgREST RPC; a porta 6543 seria pertinente para um backend com conexão PostgreSQL direta. | Pooling protege a quantidade de conexões. Não reduz por si só o trabalho de cada consulta nem transforma 300 usuários em 300 transações simultâneas baratas. |
| Adicionar Edge Functions ou trocar Node por Go/Rust | A decisão canônica já acontece no PostgreSQL. Há Edge Functions nos workers assíncronos. Os testes anteriores mostram consultas caras e filas/erros do PostgREST. | Não introduzir uma nova camada no caminho da coleta sem prova de benefício. Uma nova linguagem não elimina o custo SQL. |

O Supabase recomenda Broadcast para escalabilidade e segurança e descreve a verificação por assinante e o processamento ordenado em uma thread do Postgres Changes. Portanto, o exemplo genérico de assinar cada INSERT do histórico não deve ser adotado como solução automática de capacidade. Fontes: [Subscribing to Database Changes](https://supabase.com/docs/guides/realtime/subscribing-to-database-changes) e [Scaling Postgres Changes](https://supabase.com/docs/guides/realtime/postgres-changes#scaling-postgres-changes).

Particionamento pode reduzir o trabalho quando a consulta elimina partições. Uma restrição UNIQUE/PRIMARY KEY em tabela particionada precisa conter as colunas de particionamento. Hoje coletas_producao e production_collection_events possuem UNIQUE(client_event_id), independente de data. Particionar diretamente por data exige resolver a deduplicação global e as referências existentes, preservando retries e rastreabilidade. Fonte: [PostgreSQL 17 — Table Partitioning](https://www.postgresql.org/docs/17/ddl-partitioning.html).

Transaction pooling é recomendado para conexões curtas de backends e Edge Functions, com limitações de prepared statements e estado de sessão. A documentação distingue essas conexões dos clientes que usam Data APIs. Fonte: [Connect to your database](https://supabase.com/docs/guides/database/connecting-to-postgres).

O plano Pro e a classe de compute são dimensões distintas; o dimensionamento deve considerar se o limite é de software ou hardware. Nenhuma dessas opções garante p95 de uma operação completa de aplicação. Fonte: [Compute and Disk](https://supabase.com/docs/guides/platform/compute-and-disk).

## Arquitetura que preserva a meta

```mermaid
flowchart LR
  P["Posto autenticado"] --> T["Transação: autorizar, validar rota, deduplicar, gravar estado + decisão + outbox"]
  T --> A["Commit e confirmação ao posto"]
  T --> Q["Fila de projeção"]
  Q --> M["Contadores, lote e snapshots"]
  M --> B["Broadcast privado agrupado"]
  B --> D["Cards e dashboards: consultas autorizadas"]
```

O commit é necessário antes da confirmação. Persistir apenas uma mensagem na fila e mostrar coleta confirmada não atende ao critério acordado. A coleta não deve aguardar recomputar todos os dashboards ou enviar relatórios. A fila usa o mesmo banco e continua consumindo recursos; separar o fluxo reduz dependência de tempo, mas não cria isolamento de CPU ou I/O.

O card do posto pode refletir sua decisão confirmada imediatamente, mantendo reconciliação por versão/identificador. O painel global deve ler métricas consistentes com marca de atualização e ter cadência agrupada. Os 5 s configurados limitam a frequência de atualização; não comprovam que os dados ficam disponíveis em 5 s. Medir separadamente atraso da projeção, entrega do sinal, resposta da consulta e pintura da tela.

Para fechamento de turno, a geração deve ter período/corte verificável e conciliação das decisões pendentes de projeção. Entrega a 100 destinatários permanece uma simulação integrada conforme autorizado, com retries e deduplicação. Não há nova aprovação de fechamento completo nesta análise.

## Correção realizada em 14/10

A leitura de um contexto por célula/etapa/máquina passou por 315 contextos antes de retornar uma linha. A leitura de estado do lote passou por 78 estados daquele lote. Os índices compostos já existiam. A barreira da view mantinha os filtros textuais fora da leitura inicial, e o predicado serializava cada linha inteira como JSON para uma verificação que, no contrato interno sem setor selecionado, já retornava true.

A migration 20261014145546_workspace_projection_trusted_reads.sql expõe esse caso confiável na expressão da view para evitar a serialização e a chamada por linha. Ela preserva:
- o predicado original em solicitações humanas e em service_role com setor selecionado;
- security_invoker e security_barrier;
- todas as políticas RLS públicas, permissões e ownership;
- o hash do guard original;
- um snapshot de definições/políticas para rollback exato, recusando drift.

Isso reduz o custo do percurso; não significa que o plano passou a ler apenas uma linha. A migração foi aplicada somente em capacity-test. O código e o rollback estão na PR 180.

## Comparação controlada

Cinco pares alternados, na mesma transação, mesma conexão e classe de infraestrutura existente, sem clientes de carga. As duas views alternaram entre definições original e otimizada; as definições finais foram restauradas à versão otimizada antes do commit. Todos os pares retornaram resultados iguais. Registro: 14/10/2026, 15:00:03 UTC; max_connections=60.

| Consulta | Mediana antes | Mediana depois | Redução de tempo SQL |
|---|---:|---:|---:|
| Contexto do posto | 6,281 ms | 0,225 ms | 96,42% |
| Estado do lote/célula | 2,449 ms | 0,198 ms | 91,92% |

| Par | Contexto antes/depois (ms) | Estado antes/depois (ms) |
|---|---|---|
| 1 | 6,653 / 0,439 | 2,827 / 0,191 |
| 2 | 5,950 / 0,225 | 2,449 / 0,198 |
| 3 | 6,281 / 0,250 | 2,363 / 0,256 |
| 4 | 5,718 / 0,202 | 2,319 / 0,188 |
| 5 | 6,758 / 0,205 | 2,481 / 0,308 |

Esses tempos medem somente duas consultas de apoio do projetor em condição tranquila. Não são tempo da coleta, p95 de API, throughput do projetor completo nem homologação de concorrência. A leitura inicial paralela de estado havia levado 28,545 ms; ela não foi usada como baseline dessa tabela, pois tinha aquecimento/condição diferente. O benchmark alternado acima é a comparação utilizada.

## Validação e estado final

Nove regressões SQL: 242 verificações aprovadas, das quais 35 são novas. Elas verificam resultados não vazios, equivalência de setores e papéis, revogação imediata, ownership, ACLs, guard original, reaplicação e rollback exato, além da recusa de drift de política/view/guard. ESLint do novo teste e git diff --check passaram. Os 1.834 testes de frontend aprovados no dia anterior não foram apresentados como uma nova execução neste turno.

Advisors antes/depois: duas novas notas INFO de RLS sem políticas nas tabelas privadas de evidência/rollback, ambas com acesso de authenticated e service_role revogado e RLS habilitado; nenhum novo finding WARN/ERROR. Os findings preexistentes não foram tratados como resolvidos. Referência da nota: [Database linter — RLS enabled no policy](https://supabase.com/docs/guides/database/database-linter?lint=0008_rls_enabled_no_policy).

Conferência às 15:03:10 UTC: zero outboxes pendentes, guard original preservado, tabelas privadas sem leitura pelas APIs, transporte experimental ainda desabilitado. Nenhum dado industrial foi gerado em produção. Não houve alteração de compute nem contratação de novo recurso nesta análise.

## O que impede declarar homologação

O último ensaio misto medido tinha p95 de ACK de 53,836 s, antes das últimas otimizações SQL. Os cinco ensaios V3 anteriores tiveram 2.261 tentativas originais acima de 1 s e 778 falhas, posteriormente reconciliadas. O perfil anterior do projetor levou 4,196 s para 5 eventos e incluiu 96 chamadas do guard de escrita e 4 recálculos de snapshot. Esses tempos são históricos de uma versão anterior; não descrevem a versão atual nem podem ser somados como porcentagem de CPU.

O ganho controlado anterior de seleção de lote, de mediana 809,767 ms para 86,007 ms, foi verificado no mesmo ambiente sem carga no dia 13. Esse ganho e os ganhos de hoje justificam o próximo reteste conjunto, sem afirmar antecipadamente que bastam.

A verificação necessária é o cenário máximo direto de 300 postos e 100 contas administrativas, declarando a cadência do harness: uma leitura por posto a cada 10 s, 30 leituras/s nominais. Repartição: 43 postos por corte, bordo, furação, usinagem, marcenaria e separação; 42 na expedição; dois setores com 150 postos cada. Exigir p95 de confirmação ≤ 1.000 ms, cadência realmente sustentada, erros e todos os excedentes registrados, integridade e escopo de setor. Medir simultaneamente filas, duração de decisão/projeção, consultas e atualização de cards. Os dois lotes novos de 2.500 peças precisam percorrer realmente as sete etapas.

Depois do ensaio, repetir o fechamento sintético para 100 contatos e completar as verificações longas de recuperação/estabilidade previstas no plano. Produção ainda está sem as oito migrações novas de capacidade desta revisão; nenhuma melhoria desta PR deve ser apresentada como disponível em leoflow.net antes de integração, aplicação e verificação do release.

A comparação paga com 4XL preparada no turno anterior continua aguardando autorização específica. As duas autorizações anteriores de Large já se encerraram. O teto incremental de Supabase continua US$ 25. Esta análise avançou usando os recursos existentes, sem aplicar a alteração pendente.
