# Arquitetura e homologação de capacidade — 13/10/2026

Status: em investigação. Nenhuma aprovação de 300 postos + 100 consultas foi demonstrada. Mudanças desta revisão aplicadas somente em capacity-test; produção continua com o compute Micro e o código publicado anterior.

## Carga e critério

300 postos, uma leitura por posto a cada 10 segundos (30 eventos/s), sete etapas com 43 postos cada e 42 na expedição; 100 contas administrativas com consultas autorizadas e atualizações de dados. ACK significa decisão confirmada no banco. Critério p95 <= 1000 ms, falhas e todos os excedentes preservados. Conexões admitidas não demonstram throughput ou SLO.

## Correções desta revisão

- Relação de propriedade autorizada visível ao planner e inferência restrita às linhas sem propriedade explícita; barreiras de segurança, RLS de célula e revogação permanecem.
- Resolução de recibos por chaves do mini-lote e parâmetros textuais compatíveis com o índice de propriedade, evitando junções amplas e conversão name/text que impedia o índice composto.
- Notificação privada por setor, agrupada após projeção; cliente limita atualizações a uma vez a cada 5 segundos e faz consultas autorizadas. Sem quantidades no broadcast; recuperação periódica permanece.
- Coletas V3 deixam de acordar o worker V2. Coletas V2, sem versão e mini-lotes mistos preservam o comportamento.
- Entrada de decisão materializada e ordenada em consulta, preservando a resolução anterior às escritas e evitando a criação de tabela temporária por chamada. Aplicada em staging, ainda sem medição aprovada da carga máxima.

## Evidência disponível antes da nova medição

| Compute / versão | Tentativas | Falhas | p95 ACK | Excedentes > 1s |
|---|---:|---:|---:|---:|
| Micro / vistas relacionais iniciais | 300 | 300 | 65.358 ms | 300 |
| Large / recibos pontuais + Postgres Changes | 517 | 112 | 74.457 ms | 517 |
| Large / broadcast privado por setor | 565 | 107 | 88.658 ms | 565 |
| Large / isolamento do wakeup V2 | 557 | 130 | 82.134 ms | 557 |

Cada uma das 519 requisições com falha dos três primeiros ensaios foi reenviada com o envelope original; a segunda repetição confirmou resultado estável. Isso demonstra recuperação dessas requisições, não aprovação de desempenho. As 130 falhas do quarto ensaio também foram reconciliadas com repetição estável.

Uma chamada SQL autenticada caiu de aproximadamente 1954 ms para 376 ms após a correção de recibos. O perfil posterior registrou 282 ms; resultados isolados não representam concorrência. O pool chegou a 50 requisições ativas e houve PGRST003/57014. Pressão de CPU é uma hipótese apoiada pelas atividades sem espera de I/O, não uma porcentagem instantânea medida.

## Projeção e leituras internas

A vista de leitura manteve o contrato existente de manutenção global autenticada como serviço sem setor selecionado. O caminho equivalente reduziu uma contagem de 2500 peças de 121,349 ms / 51.840 blocos para 3,357 ms / 159 blocos. Contas humanas e serviço com setor selecionado mantêm os predicados anteriores; 24 verificações passaram.

Um perfil transacional do projetor registrou 4195,975 ms para cinco eventos; 1968,792 ms de tempo próprio em collection_batch_stage_metrics, chamado quatro vezes. A seleção pelo lote explícito da peça ou, somente quando nulo, pelo lote herdado foi dividida em UNION ALL disjunto. A consulta completa de métricas caiu de 812,307 ms para 69,140 ms na comparação isolada. A lógica de exceções e o restante da função permanecem iguais; 26 verificações de equivalência, autorização e rollback passaram. Isso não é medição do projetor completo ou aprovação de concorrência.

A medição da entrada materializada, antes das duas últimas otimizações, registrou 322 tentativas, 129 falhas e p95 53.836 ms, com todas as tentativas acima de 1 segundo. As 129 falhas foram recuperadas com repetição estável. O total dos cinco ensaios V3 medidos é 2261 tentativas / 778 falhas, todas reconciliadas; o tempo original de falha não foi substituído pelo retry. As novas preparações abortadas por limite de janela não começaram a medição e não são resultados de capacidade.

## Limites

Os perfis administrativos usam consultas de APIs, não 100 navegadores renderizando telas. Medida de atualização corresponde à consulta concluída após sinal de projeção, sem incluir pintura do navegador. Dois lotes novos de 2500 peças, sem etapas pré-concluídas, foram preparados; percurso completo com carga sustentada ainda pendente. Envio a 100 destinatários é somente simulação integrada. Ensaio de 24–72 horas, interrupção real e restauração de backup ainda não realizados.

CI remoto bloqueado por cobrança/limite da conta GitHub. Verificação local: 1834 testes unitários, lint, tipos e build passaram. Testes SQL incluem equivalência de autorização, propriedade, revogação, conflitos, idempotência, rollback e ordenação antes de escritas. A migração candidata de materialização passou em 12 verificações.

Compute temporário Large deve retornar a Micro até 18:40:12 UTC, com retorno confirmado às 18:36:18 UTC, reinício verificado às 18:39:20 UTC em t3a.micro, com max_connections=60. Qualquer outro tamanho ou janela depende da autorização específica pendente. Limite incremental Supabase US$25; estimativa de compute não substitui fatura do provedor.

Comparação controlada no Micro, mesma conexão e sem clientes de carga: antes/depois 1025,176/103,157 ms; 809,767/86,007 ms; 799,691/84,959 ms. Mediana 809,767 para 86,007 ms (aproximadamente 9,4 vezes). O hash da função foi preservado ao finalizar. Isso confirma o ganho isolado e não aprova a carga máxima. Os 2261 recibos V3 foram confirmados decididos/projetados às 21:20:28 UTC, sem pendências ou dupla aprovação. Os jobs originais foram confirmados restaurados às 21:18:54 UTC após uma chamada expirada; contas sintéticas e recurso experimental ficaram desligados.
