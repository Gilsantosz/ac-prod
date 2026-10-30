# Visibilidade e carregamento do posto de reposição

## Problema e resultado

A consulta `get_replacement_station_queue_v3` excedia o tempo limite na montagem das solicitações pendentes. Seis chamadas reais retornaram HTTP 500 após aproximadamente oito segundos; o erro impedia que qualquer peça chegasse à tela. O frontend mostrava apenas um aviso transitório e contagens vazias. Havia também um limite fixo de 200 solicitações, com busca restrita aos registros já carregados. No diagnóstico, o lote 15974 tinha 759 solicitações e uma reposição liberada.

A nova consulta v4 retorna 50 solicitações por página, permite navegar por toda a fila autorizada e pesquisa antes de aplicar a paginação. Os modos de busca são geral, nome, lote, pedido, rastreabilidade e usinagem. A interface mostra o total de solicitações, erros persistentes com nova tentativa e dados anteriores identificados quando a atualização falha. Uma falha inicial não representa uma fila vazia confirmada.

## Consulta e compatibilidade

- Materializa primeiro as ordens pendentes autorizadas. Busca a peça original por identificador com `LATERAL ... LIMIT 1`, mantendo os dois limites de autorização de `sector_workspace`.
- Normaliza a célula uma vez e os valores distintos das rotas uma vez, evitando repetir consultas ao catálogo de etapas para todas as peças.
- Ordena por criação e identificador; mantém todas as páginas acessíveis, contagem filtrada e contagem geral separadas. Caracteres de busca são literais; não monta SQL dinâmico.
- A v3 mantém OID, proprietário e privilégios, delegando à consulta otimizada com seu contrato anterior de 200 registros. Isso atende também clientes que ainda estejam com o JavaScript anterior durante a atualização.
- Mantém a validação operacional existente e a v2: usuário autenticado, sessão, dispositivo, validade/revogação, operador ativo, acesso à reposição, vínculos de célula e posto. A nova função não concede acesso ao papel anônimo.
- Não altera aprovação, liberação, baixa produtiva, estado de peças, ordens ou coleta. `collect_replacement_stage_v3` e a consulta base v2 preservaram os hashes, OIDs e privilégios em produção.

## Frontend

Busca com espera de 300 ms, cancelamento de solicitações antigas e separação por usuário, permissões, sessão, setor, célula e máquina. A paginação de solicitações usa o resultado do servidor sem refiltrar apenas a página visível. O total pendente continua visível mesmo havendo uma peça disponível para produzir.

As atualizações em tempo real continuam funcionando. Há recuperação ao reconectar ou voltar à página e atualização a cada 60 segundos somente quando visível e online. Eventos simultâneos compartilham a consulta em andamento. A leitura tem limite de 15 segundos; falhas mantêm a última fila válida e permitem tentar novamente. Notificações de um contexto operacional anterior são descartadas.

## Validação

- 55 testes Vitest distintos, abrangendo página, fila, serviço, apresentação de peças, contexto canônico e regressão da exportação filtrada de integridade; ESLint dos seis arquivos de frontend alterados.
- 98 verificações em Postgres isolado, com as definições reais anteriores de v2/v3, normalização e validação operacional. Incluem todas as páginas sem duplicação, busca além dos primeiros 200, caracteres literais, sessão/dispositivo/permissões, setores, rotas, preservação dos grupos disponíveis/em caminho/concluídos, rollback e reaplicação. O revisor independente também executou esses testes.
- Reprodução controlada com o frontend original e as primeiras 200 solicitações reais: os itens renderizaram, confirmando que a falha principal ocorria antes da entrega dos dados.
- Consultas somente leitura no banco real com o contexto autorizado: primeira página em 175 ms; página a partir do registro 700 em 126 ms; busca da peça mais recente fora das antigas 200 em 156 ms. Após aplicar a migração, a mesma consulta da página 700 executou em 127 ms. Esses tempos medem o trecho de solicitações, sem incluir sessão e demais grupos da RPC.
- Migração aplicada: `20261030010949_replacement_station_queue_paging_v4`. Hash SHA-256 do SQL: `a55369ad94e3c4aee36548703a7808c4fffd685fb890e7ec0b45eb0c95ad089d`. Rollback preserva a definição original da v3 e remove apenas o novo endpoint.
- Conferência dos privilégios e recusa de uma sessão inválida nas duas versões após implantação. O verificador de segurança passou a listar a nova RPC autenticada como `SECURITY DEFINER`, conforme o padrão já existente; nenhum novo acesso anônimo foi concedido.

Não foi feito login manual no navegador com uma sessão operacional válida. A validação da função completa ocorreu no Postgres isolado; as consultas e o plano de execução foram verificados separadamente em produção, em modo somente leitura.
