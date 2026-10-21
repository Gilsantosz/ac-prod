# Encerramento administrativo de produção

O administrador pode confirmar a conclusão de um lote geral sem enviar um CSV de faltantes. O acesso fica em **PCP / Retaguarda → Histórico → Encerrar produção**, na linha do arquivo original. A ação abrange o lote inteiro, inclusive suas etapas pendentes e reposições abertas. Ela preserva o arquivo original e os registros de produção existentes.

O fluxo apresenta uma prévia das peças, etapas e ocorrências envolvidas. Para confirmar, o administrador informa um motivo e digita a frase com o número do lote mostrada pelo servidor. Perfil operacional, gestor e administrador inativo não recebem autorização para executar essa ação; a validação acontece também no banco, em cada bloco.

O banco salva o processamento em blocos de até 25 peças. É possível fechar a janela e navegar durante o processamento na mesma sessão. Pausar aguarda o bloco atual. Depois de recarregar a página, trocar de conta ou trocar de setor, nenhum bloco começa automaticamente: um administrador autorizado precisa consultar o processo salvo e clicar em **Retomar**. Interromper preserva os blocos já confirmados e exige uma nova prévia para continuar o fechamento.

O encerramento final só é registrado depois da conferência de todas as peças e pendências. Mudanças concorrentes na composição, reposição ou qualidade exigem nova conferência. Um pedido compartilhado com outro lote permanece aberto enquanto o outro lote não estiver concluído.

Lotes concluídos saem das listas, pesquisas e do Kanban de rastreabilidade ativa. Links antigos orientam a abrir o histórico do PCP. O registro original continua no histórico; não ocorre exclusão de peças, arquivos ou leituras para encerrar a produção.

Nos indicadores, a origem aparece como **Encerramento administrativo**. A data e a hora representam o processamento confirmado de cada peça, no fuso de São Paulo. Os blocos aplicados continuam contabilizados ao pausar, interromper ou iniciar uma nova prévia; concluir o restante não muda a data dessas baixas. O volume não cria leituras de coletor, operador, turno, refugo, parada, pontuação ou OEE. As quantidades são deduplicadas por peça e etapa com os registros existentes; metros B1 e áreas continuam sujeitos à disponibilidade de medidas comprovadas.

## Operação e recuperação

As migrações têm verificações de versão, permissões e estrutura antes da instalação. Os testes de banco usam dados sintéticos em uma instância isolada. A validação em produção deve usar apenas uma transação com dados sintéticos e `ROLLBACK`, sem encerrar um lote real para demonstração.

O rollback anterior ao primeiro uso deve seguir a ordem inversa da instalação, começando pelas métricas. Depois de existir uma declaração administrativa, inclusive uma prévia salva, os rollbacks recusam remover a nova semântica de origem. Nesse caso, a correção é feita por uma nova migração, preservando a auditoria; não se apagam declarações para liberar um rollback.
