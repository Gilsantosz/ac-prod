# Conciliação das peças ainda não embaladas

Na Consulta de Lotes e Pedidos, abra um **lote geral PCP**. O botão **Conciliar faltantes por CSV** recebe a lista completa das peças ainda não embaladas desse lote. Os filtros visuais, pedidos isolados e páginas da tabela não limitam o universo da conciliação.

O CSV deve ter código físico de barras/rastreabilidade, lote, pedido e quantidade. O mapeamento pode ser ajustado antes da prévia. São aceitos UTF-8 e Windows-1252, separador tabulação ou ponto e vírgula e campos entre aspas. O limite inicial é 2 MB, 20.000 linhas e 20.000 peças no lote. Identificadores permanecem texto, inclusive zeros iniciais. Arquivos vazios não representam uma declaração implícita de que tudo foi embalado.

A aplicação tem duas decisões:

- **Presente no CSV:** continua faltante. É solicitada reposição no fluxo existente, ou reutilizada a solicitação ativa. A aprovação e criação da peça substituta seguem as autoridades já existentes; a importação não aprova reposições.
- **Ausente do CSV:** recebe evidência externa até a etapa de embalagem do roteiro real. A embalagem é a etapa diretamente comprovada pela declaração da lista completa; etapas anteriores não coletadas são inferidas. Expedição não é inferida. Peças já embaladas por leitura real mantêm seu estado, inclusive quando já expedidas.

O usuário declara que o arquivo é a lista completa, confere a prévia e digita o lote para confirmar. O servidor relê os bytes originais e valida novamente a composição antes de confirmar. Código não localizado, ambiguidade, duplicidade, lote/pedido divergente, roteiro sem embalagem, qualidade/retrabalho aberto e contradição com uma embalagem já concluída bloqueiam o complemento inteiro. O código de barras exato tem prioridade. Como o usuário confirmou que o Promob altera essa numeração, se o código não existir o servidor tenta a combinação exata lote + pedido + Item/usinagem, somente quando aponta uma única peça física. Duas linhas do CSV apontando a mesma peça também bloqueiam o complemento. Não há associação por semelhança nem extração de dígitos. A prévia e a auditoria preservam ambos os códigos e o método da associação.

Administradores podem gerenciar o fluxo. Outros perfis precisam de `manage_external_packaging`, configurável no cadastro/edição de usuários, além de consulta e acesso a todo o lote, seus pedidos, células e setor. A autorização é verificada no servidor em cada operação. Permissão apenas de consulta permite visualizar o arquivo vigente e suas faltantes, sem aplicar baixas.

O original é guardado como bytes privados, com SHA-256, ator, horários de upload/confirmação/aplicação, mapeamento, decisões e estados antes/depois. Atualizar ou fechar a página não remove o arquivo. Uma nova conciliação concluída substitui o arquivo vigente; originais anteriores permanecem no histórico. Não existe exclusão individual de arquivo: a exclusão do lote PCP é o vínculo de remoção. Prévia não altera peças nem cria reposições.

Depois da confirmação, blocos de até 25 decisões são transacionais e idempotentes. Uma falha não confirma metade de um bloco. A interface permite retomar, ou interromper somente o restante com confirmação explícita. Interromper preserva efeitos aplicados, originais e histórico e permite gerar outra prévia. Não é estorno. O arquivo anterior continua vigente até que a nova aplicação termine. Mudanças concorrentes em qualidade, roteiro, reposição ou composição exigem revisão; não são ignoradas para forçar sucesso.

As evidências alimentam `production_pieces.completed_steps` junto das leituras reais, preservando a mesma projeção usada por consulta, Kanban e andamento. O refresh PCP é consolidado por bloco. A coleta posterior reconhece a etapa já conciliada sem criar outra produção. O histórico da peça e do lote identifica a conciliação externa, as etapas inferidas e o vínculo ao original.

**Não são criados `production_entries`, leituras aprovadas fictícias, operadores, tempos de ciclo, horários produtivos, OEE ou pontuação.** Contadores de produção real permanecem distintos do andamento físico conciliado. O horário registrado é o da conciliação, não uma data inventada da fabricação.

## Decisão de arquitetura

O fluxo permanece no PostgreSQL existente, com RPCs públicos invoker que chamam implementações privadas autorizadas. Não acrescenta infraestrutura. O parser do servidor e o original privado impedem que um cliente apresente linhas diferentes do arquivo auditado. Uma tabela de evidências mantém a origem industrial separada da projeção operacional e da produtividade. O mesmo bloqueio de peça usado pela coleta serializa a aplicação; um bloqueio por lote impede duas aplicações concorrentes do mesmo arquivo/complemento.

A troca do arquivo não revoga automaticamente conclusões anteriores. Um arquivo novo que contradiga uma embalagem comprovada exige revisão explícita, preservando leituras e decisões posteriores. O recurso não publica uma rotina genérica de estorno industrial.

## Verificação da amostra recebida em 17/10/2026

`comcodigo de barrasm.csv`: SHA-256 `d3baa5aeddc47585050f8868af67d4fea4bc689f6971a9a6c74dbd3a52b2123f`, Windows-1252/tabulação, 102 linhas, lote 15924, 21 pedidos, 102 códigos distintos de 27 dígitos, quantidade 1 em todas as linhas.

O lote PCP existente tem 2.701 peças. A conferência exata encontrou **zero correspondências** para os 102 códigos do arquivo. Exemplo: código externo `146377000000750647100000002`; o PCP usa `10095419` para a peça com mesmo pedido/usinagem/descrição. O usuário confirmou a mudança de códigos no Promob e autorizou o cruzamento alternativo. A combinação exata lote + pedido + Item encontrou **90 correspondências únicas**, também com descrição igual; **12 linhas não constam na composição PCP importada**, nem pelo Item nem pela descrição exata. As 90 associações são apresentadas com rastreabilidade atual e código externo; as 12 ausências permanecem pendentes e bloqueiam o complemento inteiro. A amostra não autoriza completar as 2.701 peças por ausência aparente.

Arquivos reais e dados de clientes não fazem parte das fixtures versionadas. Os testes usam dados sintéticos e definições canônicas capturadas do ambiente real. A homologação de capacidade/latência não faz parte desta entrega.
