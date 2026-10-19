# Exclusão administrativa por lote PCP

Downloads & Backups agora inicia com uma seleção vazia, permite até 20 importações do setor e exige prévia do servidor e a confirmação `EXCLUIR N`. Não há chamada ao reset global nem remoção de arquivos antes da confirmação do banco. O antigo endpoint global deixa de ser executável por clientes autenticados.

O novo contrato `preview_pcp_lot_reset_v1` / `apply_pcp_lot_reset_v1` é exclusivo do administrador ativo com acesso explícito ou padrão administrativo ao PCP e backups. O setor vem do contexto autenticado. Uma negação explícita é respeitada pelo servidor.

A prévia vincula a confirmação às identidades e ao estado dos lotes, peças e apontamentos. A execução revalida o plano sob locks dos pais e o mesmo advisory lock usado pela conciliação por CSV. Cada confirmação utiliza um UUID, que deve ser mantido nas tentativas após timeout. O recibo permite retornar o resultado já confirmado sem repetir exclusões.

São removidos somente registros vinculados às importações escolhidas: peças, leituras, apontamentos, reposições, conciliações CSV, embalagens, expedições, itens, índices e metadados de arquivos. Pedidos compartilhados são preservados. Cadastros mestres, metas e auditoria de segurança não são apagados. O histórico PCP mantém seu contrato anterior de cancelamento com preservação quando existe produção; este reset administrativo é uma ação diferente, apresentada com confirmação irreversível.

A operação recusa importações em andamento, conciliação em execução, coletas ainda não projetadas, arquivos de produção protegidos e vínculos incompatíveis com lotes não selecionados. Um erro durante a execução desfaz a transação inteira. Não há TRUNCATE, desativação de triggers ou mudança de plano/compute.

Os arquivos físicos são removidos depois do commit pelo Storage. O recibo privado registra bucket, caminho e identidade exata do objeto. A policy restritiva impede que uma policy antiga de exclusão ampla permita apagar um objeto diferente que reutilizou o caminho. Falhas de Storage aparecem como limpeza pendente e podem ser retomadas sem executar o reset novamente. Somente os IDs dos recibos ficam no navegador, separados por usuário e setor.

Os resumos derivados em `production_lot_stage_aggregates` dos lotes selecionados são excluídos **antes** das leituras. O gatilho legado de exclusão de leituras decrementa o resumo existente; se ele ainda contiver `last_reading_id` de uma leitura removida pela mesma instrução, o PostgreSQL pode rejeitar essa atualização com `23503`, antes da ação referencial `ON DELETE SET NULL`. A migração `20261019025000_scoped_pcp_reset_aggregate_order.sql` corrige somente essa ordem, com verificação do hash da função publicada. Gatilhos, chaves estrangeiras, autorização e idempotência permanecem ativos. Uma falha posterior também restaura os resumos excluídos.

A migração `20261019030000_scoped_pcp_reset_search_lineage.sql` trata índices legados de busca sem metadado próprio de setor. A inferência aceita apenas `production_order`, `production_lot` e `production_piece`, exige a existência da entidade correspondente e seu vínculo explícito ao setor. Tipos desconhecidos, identidade de outro tipo, raízes apagadas e conflitos com o setor já atribuído continuam bloqueados. Essa linhagem permite atualizar o índice ao desvincular capas de clientes, sem desativar o guard de escrita ou reatribuir registros de outro setor.

A migração `20261019031000_scoped_pcp_reset_reading_fk_indexes.sql` adiciona seis índices parciais para referências não nulas a leituras e apontamentos (retrabalho, correção e rejeição). As FKs permanecem ativas; a verificação deixa de varrer o histórico restante a cada linha excluída. No ensaio dos mesmos três lotes com rollback, a duração total observada caiu de 87,7 s para 47,1 s. É uma medição dessa operação administrativa, não uma garantia geral de capacidade ou latência.

## Verificação

`node tests/scoped-pcp-reset/database.mjs` executa o SQL em Postgres isolado com esquema, FKs, gatilhos de agregação/contadores/reposição e proteção de escrita obtidos da produção. Os 43 testes cobrem seleção múltipla, setor, permissões, estado alterado, pedidos compartilhados, leituras sintéticas legadas e v3, embalagens/expedições, rollback, idempotência e substituição de identidade no Storage. Os fixtures contêm apenas esquema, funções e registros sintéticos. Um observador testa que nenhum resumo selecionado existe ao iniciar a exclusão de leituras; o comportamento anterior deixa o resumo nesse ponto. O agendamento dos gatilhos referenciais no PGlite não reproduz o erro `23503` observado nos logs do PostgreSQL de produção, por isso a ordem é verificada diretamente, sem substituir os gatilhos reais por simulações.

Os testes de interface e serviço cobrem seleção vazia, troca de seleção, confirmação, bloqueios, falha antes do commit e retomada de arquivos. A validação em produção usa prévias sem escrita e ensaios da função completa encerrados por uma exceção intencional `RESET_VALIDATION_ROLLBACK`. O ensaio registra o resultado e confere a ausência dos registros selecionados dentro da transação; a exceção desfaz tudo, inclusive recibos e auditoria da tentativa. Uma consulta posterior confirma a preservação dos lotes. A confirmação definitiva continua disponível ao administrador pela interface.

O painel de faltantes por CSV tem ciclo de vida independente da consulta da composição. Uma falha transitória ao atualizar os detalhes do lote não desmonta esse painel nem descarta o arquivo/modal já aberto. A troca real de lote, setor ou geração de sessão continua reinicializando o componente. Perfis somente de consulta veem o painel vazio com a explicação da permissão necessária; os controles de mutação continuam indisponíveis e o servidor revalida a autorização.

## Reversão da funcionalidade

Reverter o front-end desativa a nova entrada. O endpoint global permanece revogado; não o reabilitar como atalho. Para desativar as novas mutações, revogar EXECUTE de `public.apply_pcp_lot_reset_v1(uuid[],text,uuid)` para authenticated. Manter os recibos privados e as funções/policies de limpeza até concluir os arquivos pendentes. Uma exclusão já confirmada não é desfeita pela reversão de código.

## Etiquetas e cobertura de pessoas

O botão Cobertura de pessoas navega para a página de capacidade com o contexto atual; não executa o resumo de capacidade em todas as páginas. As etiquetas de consulta e reposição compartilham o PDF vetorial de 105 × 90 mm. O desenho fica dentro da margem útil: início dos textos em x=5 mm, moldura de x=4,5 a 101,5 mm e y=3 a 85 mm; texto do último código em y=83,4 mm. Os módulos Code 128 de 0,254 mm, quiet zones de pelo menos 10 módulos e barras de 12 mm não são reduzidos.

O tamanho do papel, o driver e o deslocamento da Zebra são externos ao navegador. Esta alteração cria espaço físico adicional para tolerância de impressão; não constitui confirmação de impressão em equipamento ao qual não houve acesso.
