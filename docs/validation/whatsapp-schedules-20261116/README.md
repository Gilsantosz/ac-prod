# Relatórios de WhatsApp: prévia, agendas e novos conteúdos

## Problema e comportamento

A prévia publicada falhava antes de gerar a mensagem. Houve duas causas reproduzidas: `redirect: 'error'` é rejeitado pelo runtime do Worker e a leitura direta das views de workspace como `service_role` chamava um helper sem EXECUTE para esse papel. A correção usa `redirect: 'manual'` com rejeição de redirecionamento e uma RPC de leitura específica, com ator, setor, destinatário, células, fontes e projeções limitados. Nenhuma ACL ou view dos contratos selados de coleta foi ampliada.

A interface permite enviar agora ou agendar uma vez, diariamente ou por dias da semana, em America/Sao_Paulo. Cada agenda pertence ao ator e ao setor e usa um contato/perfil ou grupo cadastrado. A próxima execução vem do servidor; editar, pausar, reativar e excluir usa controle de versão.

Conteúdos: resumo diário, produção e metas por célula, alertas produtivos e andamento atual dos lotes. O resumo diário pode incluir metas por escolha explícita, preservada na prévia, confirmação e agenda. Ausências individuais usam somente nomes e motivos registrados no relatório manual do dia, recortados por células e turnos do destinatário; a fonte agregada antiga permanece intacta. Alertas usam fatos registrados; metas sem produção não criam uma parada fictícia. Lotes mostram leituras acumuladas por etapa/unidade, sem inventar percentual global ou peças únicas concluídas. O limite de consulta aparece na mensagem e totais incompletos são omitidos.

## Execução e permissões

O ledger privado no Supabase congela destinatário e conteúdo por ocorrência. O gateway revalida a ocorrência antes do transporte. Uma resposta `queued` não é considerada envio; respostas incertas não causam reenvio automático. Pausa/edição altera a versão e preserva os registros necessários para reconciliar envios já aceitos. O cron de WhatsApp é separado e roda a cada minuto; o cron existente de Telegram/e-mail permanece intacto.

O endpoint de agendas usa autenticação explícita: JWT real para CRUD, segredo do cron para execução e segredo próprio para callback. O navegador nunca recebe segredos do transporte, e Cloudflare não recebe chave service-role nem JWT persistido. O rollback recusa remover agendas ou evidências de entrega existentes.

## Validação executada

- Gateway: 47 testes e verificação de tipos, incluindo autorização, redirecionamentos, reinicialização da fila e tipos novos.
- PostgreSQL isolado: reprodução da falha de permissão, RPC com recorte/ACL/projeções, horário local, idempotência, revogação de acesso, limite de grupo, rollback protegido e concorrência real entre pausa e reconciliação. A versão anterior reproduziu `deadlock detected`; a corrigida passou.
- Frontend: 20 testes unitários e 8 E2E, mais verificação visual em 390px escuro e 1440px claro. Estes testes usaram APIs interceptadas e dados sintéticos.
- Compatibilidade com as dependências publicadas: 84 testes Node e Deno check passaram preservando `dashboardGoalAnalysis.js` e `manualDailyReport.js` remotos, sem atualizações incidentais de cálculo.
- Lint, typecheck e build do aplicativo passaram.
- Banco real sob o mesmo papel/setor da função: 1.528 registros em 10/11, obtidos em duas páginas; zero em 13/11; fontes de metas, calendário, células, lotes e leituras aprovadas consultadas com sucesso.
- O usuário confirmou que a prévia apareceu na página após publicar a correção.

A verificação local dos renderers com fontes reais não equivale a teste HTTP completo. A confirmação do usuário cobre a prévia na interface. O teste único de lotes, programado para 11:20 de Brasília em 16/11, foi executado pelo cron e reconciliado como `sent` no ledger. O único destinatário foi o próprio contato de teste autorizado, final 5386; o usuário confirmou o recebimento no aparelho.
