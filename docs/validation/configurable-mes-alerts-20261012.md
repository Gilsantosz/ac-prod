# Configuração de alertas MES e automações

Produto: AC.Prod2 / LeoFlow, repositório Gilsantosz/ac-prod, projeto Supabase uozuzdfvnufsjsonswag.

## Resultado

Configurações → Alertas e automações reúne regras MES e automações de apontamentos. O endereço antigo /automacoes redireciona para /configuracoes?tab=alerts e deixa de aparecer como item separado no menu. Ao trocar de setor, somente a aba de configuração é preservada; filtros e identificadores operacionais antigos continuam descartados.

A migration 20261012025941_configurable_mes_alert_rules cria uma configuração explícita por setor, protegida por RLS, escrita apenas por administradores ativos no setor selecionado. São 16 regras nativas por setor: sete limites de retenção (Corte 4h, Bordo/Furação/CNC 8h, Marcenaria/Separação/outras etapas 12h), peças especiais, atraso de entrega, bloqueio, retrabalho, falhas de coleta, coleta pendente por mais de 15min, cinco rejeições/60min, dez duplicações/60min e reposição solicitada. Setores novos também recebem as regras nativas. Nenhum limite foi alterado durante a publicação.

É possível editar nome, tempo, tolerância de entrega, quantidade e janela das frequências, célula e gravidade, conforme o tipo. Regras nativas preservam a identidade da condição e da etapa. Regras personalizadas usam as condições implementadas no MES, com assinatura própria, e podem ser criadas ou duplicadas. Pausar interrompe novas detecções e mantém os registros existentes; não equivale a dar baixa. A verificação completa pode normalizar condições de regras ativas que deixaram de existir.

O editor oferece apenas células compatíveis com a etapa de retenção ou a condição de peça especial. Regras de entrega e bloqueio acompanham o setor inteiro. Trocar a etapa ou a condição limpa a seleção anterior, impedindo um cadastro que não corresponda aos dados monitorados.

As automações de apontamentos existentes permanecem no mesmo banco e passam a permitir edição e pausa/ativação explícitas. Editar uma automação não muda seu estado de ativação. A regra histórica de queda de produtividade foi preservada.

## Contrato de diagnóstico

O cliente exige um cadastro completo e captura sua versão antes de ler as origens produtivas. O avaliador usa os limites persistidos, preserva assinaturas nativas e calcula quantidades somente com as peças que ultrapassaram o limite escolhido. Frequências respeitam quantidade mínima e janela configurada. As consultas produtivas mantêm o contrato de completude e de setor.

O reconciliador original foi preservado em função privada: hash MD5 da definição, restaurando o nome original para comparação, 62d137c53ac8fb5152356e52ab1bf0dc. O novo invoker valida a versão e a regra ativa de cada payload, mantém assinaturas de regras pausadas e só normaliza no último lote de uma consulta completa. A versão anterior do cliente é recusada depois de uma alteração de configuração. Uma configuração alterada durante a leitura não autoriza normalização com limites antigos. O controle de baixas manuais e de acesso às células foi preservado.

A detecção automática continua a cada cinco minutos com sessão ativa de gestão e autorização global de células. A configuração oferece “Verificar alertas agora”. A verificação manual atualiza o horário do diagnóstico e as listas sem repetir a leitura produtiva completa. Esta entrega não adiciona um monitor de servidor independente do navegador nem envia notificações externas.

## Evidência e validação

- Antes da migration: 568 alertas MES não resolvidos. Depois da migration: os mesmos 568, sem alteração de produção ou resolução de histórico.
- Consultas autenticadas e somente de leitura: LSM retorna 16 regras exclusivamente do LSM; CS retorna 16 exclusivamente do CS. Todas ativas e com os limites originais.
- Suíte unitária completa: 217 arquivos / 1.365 testes aprovados antes do ajuste final de preservação da aba. Os 29 testes direcionados também passaram após o ajuste final de preservação da aba.
- PostgreSQL isolado: 66 verificações de ciclo, RLS, setores, baixas manuais, pausa, versão obsoleta, payload de regra inválida, lote incompleto e rollback.
- Lint e typecheck aprovados. Build com a configuração pública efetiva de produção.
- Navegador com HTTP Supabase inteiramente interceptado: edição, pausa, ativação, nova regra, troca LSM/CS, endereço antigo, formulário a 390px e regressões da central de alertas.
- Rollback preserva regras e auditoria; restaura o reconciliador anterior e bloqueia escritas/configuração nova. Não remove fatos produtivos.

A validação do commit servido e a inspeção visual em produção são registradas no artefato de publicação da tarefa após o merge.
