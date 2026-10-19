# Exclusão administrativa por lote PCP

Downloads & Backups agora inicia com uma seleção vazia, permite até 20 importações do setor e exige prévia do servidor e a confirmação `EXCLUIR N`. Não há chamada ao reset global nem remoção de arquivos antes da confirmação do banco. O antigo endpoint global deixa de ser executável por clientes autenticados.

O novo contrato `preview_pcp_lot_reset_v1` / `apply_pcp_lot_reset_v1` é exclusivo do administrador ativo com acesso explícito ou padrão administrativo ao PCP e backups. O setor vem do contexto autenticado. Uma negação explícita é respeitada pelo servidor.

A prévia vincula a confirmação às identidades e ao estado dos lotes, peças e apontamentos. A execução revalida o plano sob locks dos pais e o mesmo advisory lock usado pela conciliação por CSV. Cada confirmação utiliza um UUID, que deve ser mantido nas tentativas após timeout. O recibo permite retornar o resultado já confirmado sem repetir exclusões.

São removidos somente registros vinculados às importações escolhidas: peças, leituras, apontamentos, reposições, conciliações CSV, embalagens, expedições, itens, índices e metadados de arquivos. Pedidos compartilhados são preservados. Cadastros mestres, metas e auditoria de segurança não são apagados. O histórico PCP mantém seu contrato anterior de cancelamento com preservação quando existe produção; este reset administrativo é uma ação diferente, apresentada com confirmação irreversível.

A operação recusa importações em andamento, conciliação em execução, coletas ainda não projetadas, arquivos de produção protegidos e vínculos incompatíveis com lotes não selecionados. Um erro durante a execução desfaz a transação inteira. Não há TRUNCATE, desativação de triggers ou mudança de plano/compute.

Os arquivos físicos são removidos depois do commit pelo Storage. O recibo privado registra bucket, caminho e identidade exata do objeto. A policy restritiva impede que uma policy antiga de exclusão ampla permita apagar um objeto diferente que reutilizou o caminho. Falhas de Storage aparecem como limpeza pendente e podem ser retomadas sem executar o reset novamente. Somente os IDs dos recibos ficam no navegador, separados por usuário e setor.

## Verificação

`node tests/scoped-pcp-reset/database.mjs` executa o SQL em Postgres isolado com esquema e FKs obtidos da produção. Os testes cobrem seleção múltipla, setor, permissões, estado alterado, pedidos compartilhados, leituras reais sintéticas, embalagens/expedições, rollback, idempotência e substituição de identidade no Storage. Os fixtures contêm apenas esquema e registros sintéticos.

Os testes de interface e serviço cobrem seleção vazia, troca de seleção, confirmação, bloqueios, falha antes do commit e retomada de arquivos. A validação em produção utiliza apenas a prévia; não executa exclusão de lote real.

## Reversão da funcionalidade

Reverter o front-end desativa a nova entrada. O endpoint global permanece revogado; não o reabilitar como atalho. Para desativar as novas mutações, revogar EXECUTE de `public.apply_pcp_lot_reset_v1(uuid[],text,uuid)` para authenticated. Manter os recibos privados e as funções/policies de limpeza até concluir os arquivos pendentes. Uma exclusão já confirmada não é desfeita pela reversão de código.

## Etiquetas e cobertura de pessoas

O botão Cobertura de pessoas navega para a página de capacidade com o contexto atual; não executa o resumo de capacidade em todas as páginas. As etiquetas de consulta e reposição compartilham o PDF vetorial de 105 × 90 mm. O desenho fica dentro da margem útil: início dos textos em x=5 mm, moldura de x=4,5 a 101,5 mm e y=3 a 85 mm; texto do último código em y=83,4 mm. Os módulos Code 128 de 0,254 mm, quiet zones de pelo menos 10 módulos e barras de 12 mm não são reduzidos.

O tamanho do papel, o driver e o deslocamento da Zebra são externos ao navegador. Esta alteração cria espaço físico adicional para tolerância de impressão; não constitui confirmação de impressão em equipamento ao qual não houve acesso.
