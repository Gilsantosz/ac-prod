# Consulta da Embalagem e encerramento — 10/11/2026

## Aplicado no Supabase ac-prod

- Índices para localizar peças por lote/etapa, conclusões e evidências administrativas.
- Leitura de lotes com pais do setor materializados uma vez e normalização dos prefixos por tipo de roteiro.
- Mesmas permissões, setor, etapas, origem da peça e prova de reconciliação. Nenhuma autorização é armazenada em cache entre requisições.
- Assinaturas das APIs e frontend mantidos. O banco atende o frontend já publicado em leoflow.net.
- Rollbacks com verificação de versão incluídos.

## Verificação

- Conta Embalagem, setor LSM, lote 16016, página de 50 registros.
- Antes: 13.205 ms de execução no banco.
- Depois: 3.851 ms no mesmo cenário; amostra posterior: 6.600 ms, com limite de 8 segundos.
- 60 verificações em PGlite/PostgreSQL compararam a função com a implementação anterior: setores, perfil inativo, acesso anônimo, célula, roteiro, evidência incompleta, reconciliação inválida e contexto interno de trabalho.
- Solicitar CS com o perfil da Embalagem continua retornando WORKSPACE_ACCESS_DENIED.
- A consulta não foi homologada para 100 sessões simultâneas. As chamadas execute_sql deste conector foram serializadas; o ensaio com bloqueio e leitura não se sobrepôs e não serve como comprovação de concorrência.
- O contrato interno file_job_context_trusted_v1 e o contrato de detalhes permanecem válidos. O contrato de status já retornava false antes da intervenção e não foi desativado por esta alteração.

## Encerramento: candidato separado

O lote de identificação interna da9d2db2-2615-4590-946d-b1335bc542df processou 2.281 peças entre 21:54:42 e 22:02:28 UTC (aproximadamente 7 min 47 s). O fluxo executa verificações, evidência, atualização física e auditoria por peça em blocos.

Foi preparado um ajuste que evita regravar uma peça quando todos os seus campos físicos já coincidem com a conclusão prevista. Mantém autorização, conferência de alterações, evidência, pendências relacionadas, auditoria individual, totais canônicos e confirmação final. Quinze verificações passaram em banco sintético com peças concluídas, pendentes e embalagem a corrigir, inclusive negação a operador e replay idempotente.

Esse ajuste de encerramento NÃO foi aplicado: a confirmação exigida por apply_migration expirou nas duas tentativas. Ele fica em branch própria para revisão/aplicação. A duração de um encerramento completo após esse ajuste ainda precisa ser medida.

## Arquitetura

A correção imediata remove trabalho redundante. Para a próxima evolução, o encerramento deve ter checkpoints duráveis executados por um consumidor no servidor, com limite de trabalho por transação e bloqueio restrito ao lote afetado. A consulta deve continuar lendo um snapshot paginado, sem esperar o processamento do lote. O runner atual já sobrevive à navegação na mesma sessão, mas o encerramento ainda depende do navegador para solicitar os próximos blocos.
