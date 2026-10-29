# CSV de faltantes, exclusão concorrente e conclusão natural

## Gargalos e comportamento

O cancelamento de um lote atualizava suas peças uma a uma e cada atualização recalculava o progresso do lote inteiro. A migração `pcp_batch_deletion_concurrency` adiciona um contexto privado restrito à transação, ator, setor e lote para adiar apenas esse recálculo. O progresso canônico é calculado uma vez no final. Regras de roteiro, evidência, permissões e preservação de histórico permanecem ativas. A ordem dos locks passa a lotes → pedidos → peças, consistente com o CSV.

O executor do CSV confirmado passa a pertencer à sessão de usuário/setor/lote, independentemente da rota React. Lotes diferentes avançam em paralelo, enquanto o mesmo import tem um único executor. Cada bloco mantém o checkpoint no servidor. Ao sair da página o executor continua; ao voltar o painel observa o mesmo progresso. Trocas de conta, permissões ou setor impedem agendar novos blocos. Recarregar o navegador exige retomada explícita do estado salvo. Respostas perdidas são conferidas antes de repetir a mesma importação, sem criar outro CSV.

Indicadores são atualizados fora do caminho de conclusão da gravação. A exclusão preserva códigos de falha e repete, com limite, somente erros que comprovam rollback ou falta de conexão do pool. Respostas de rede incertas não são repetidas como uma nova exclusão. A invalidação também deixa de atingir configurações e metas não alteradas pela operação.

## Lote 15955

A leitura de produção confirmou que não houve encerramento administrativo: data, autor e motivo administrativos estão vazios. O arquivo oficial ativo mantém oito produtos faltantes sem vínculo físico no PCP, nos pedidos 146702 (4), 146714 (1) e 146768 (3). As 2.476 peças físicas já concluídas permanecem válidas.

A regra anterior de `production_archived` considerava apenas os totais físicos e ocultava o lote. A migração `documented_missing_batch_closure` acrescenta o contador derivado `documented_missing_parts` ao critério de conclusão natural. O contador vem exclusivamente das linhas do CSV oficial ativo/concluído, sem duplicar quantidades por unidade lógica. É sincronizado após ativar/substituir o relatório e não pode ser falsificado pelo cliente. Um encerramento administrativo explícito continua prevalecendo.

A correção derivada identifica também 15921 (41) e 15926 (18). Preserva arquivos, decisões, peças e histórico; as restaurações são auditadas como correção do sistema e vinculadas ao setor correto. Nenhum encerramento é atribuído ao solicitante.

## Verificação e aplicação

Os 170 testes de frontend cobrem executores concorrentes, navegação, pausa, retomada, resposta perdida, mudança de identidade e atualização dos indicadores sem segurar a gravação. A suíte de exclusão verifica 55 condições, incluindo 3.000 peças com um único recálculo, rollback e isolamento. A suíte de conclusão documentada verifica 84 condições, incluindo quantidades, troca de relatório, auditoria, proteção do contador e preservação da view dependente. Outras 17 verificações confirmam a projeção do contador no RPC de consulta, sem alterar seus dados físicos, autorização ou configuração.

Os testes de banco usam Postgres isolado/PGlite; não equivalem a um ensaio de carga com duas conexões PostgreSQL reais.

As migrações foram aplicadas no Supabase: `20261029010126_documented_missing_batch_closure`, `20261029010344_pcp_batch_deletion_concurrency` e `20261029010744_consultation_documented_missing_projection`. A leitura posterior confirmou 15955 acessível com oito faltantes documentados e 2.476 peças físicas concluídas; 15921 e 15926 também deixaram de ser arquivados automaticamente. As três correções possuem auditoria de sistema vinculada ao setor correto. O frontend exibe os faltantes documentados separadamente do total físico.
