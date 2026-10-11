# E-mail e Telegram — coexistência e diagnóstico, 11/10/2026

O diagnóstico de e-mail falhava antes de chamar o provedor: `executive_summary` consultava `production_lots.delivery_date`, inexistente no banco real. O prazo está em `production_orders.delivery_date`. O catch classificava qualquer falha de geração como `REPORT_RECIPIENT_CELL_DENIED`.

## Correção

- Consultas paginadas de lotes e pedidos separadas, ambas pelo cliente do setor. A relação segue `production_order_id`, com fallback legado `order_id`, e usa apenas os campos necessários do pedido.
- Lotes vencidos consideram o dia de Brasília; vencimento hoje e lotes finalizados, enviados ou cancelados não entram como atraso. O prazo permanece no HTML e CSV.
- Falha de consulta/geração fica `failed`; falta de células permitidas continua `blocked`. A entrega deixa a fila e o erro seguro aparece na execução/resposta.
- Histórico e diagnóstico de e-mail filtram destinatário de e-mail antes do limite, impedindo que entregas do Telegram sejam apresentadas como validação de SMTP.
- Agendamentos são consultados no primeiro carregamento e a tela mostra a quantidade ativa por canal. As abas não mudam o estado de ativação.
- A política restritiva `telegram_schedule_server_write` também oculta as linhas Telegram na leitura direta autenticada. O diagnóstico obtém sua quantidade pelo mesmo estado autorizado do setor usado pelos controles Telegram, sem ampliar RLS. O teste de navegador replica a lista direta contendo somente e-mail.
- Editar um envio de e-mail preserva contatos externos, período e filtros já salvos.

## Validação

- 20 testes Node: relatórios, prazo real do pedido, paginação, permissões, transporte Telegram e cron.
- 147 verificações PostgreSQL isolado: inclui e-mail e Telegram devidos para a mesma pessoa/instante, pausa independente e e-mail ativo após rotação do bot.
- 4 testes de navegador sobre o pacote final: pausa/ativação, coexistência, edição do contato externo e diagnóstico separado.
- 8 testes Vitest de edição de contato e escape do HTML; lint, tipos, Deno check, build e verificação de segredos aprovados.
- Sete gates atuais de publicação consultados sem alterar dados.

## Evidência operacional

`send-scheduled-reports` v29 foi publicado e os 27 arquivos recuperados do serviço correspondem exatamente ao pacote validado. Autenticação manual e segredo do cron preservados; não houve migração nem troca de credenciais.

Diagnóstico repetido pela interface para o próprio administrador no setor LSM: entrega `fc314403-4466-45fa-a901-afb786bf1419`, execução `c67bc1d2-84df-4c93-9e03-aacfba5a34d8`, em 11/10/2026 19:06:36 Brasília. Estado `sent` / `provider_accepted`, SMTP, identificador do provedor presente, uma tentativa e nenhum erro. Essa evidência comprova aceitação SMTP; não confirma leitura na caixa do destinatário.

O Telegram LSM `362939aa-fdee-49fd-8fa2-ec9bf0076f88` permaneceu ativo às 18:46, próximo disparo em 12/10/2026, sem erro. A consulta atual não retornou agendamento recorrente de e-mail pertencente ao LSM. O diagnóstico é temporário e não ativa recorrência. O agendamento legado sem setor não foi reatribuído nem reativado.

## Reversão

Reverter o commit de interface e republicar o pacote anterior de `send-scheduled-reports` v28. As credenciais, agendamentos e o histórico não precisam ser removidos ou alterados.
