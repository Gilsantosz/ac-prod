# Envios para celulares e correção do agendamento — 11/10/2026

O agendamento de e-mail falhava com 403 em `workspace_selected_read`: o `INSERT RETURNING` consultava a função STABLE antes de enxergar a propriedade do setor gravada pelo trigger. `create_email_report_schedule_v1(jsonb)` usa SECURITY INVOKER, a mesma RLS e o mesmo guard de escrita, com INSERT sem RETURNING e uma leitura posterior. A conta que executa a operação define `created_by`; Telegram não pode usar esse RPC.

Contatos sem conta de acesso são gravados em `report_contacts`, com setor, nome, telefone, e-mail opcional e células explicitamente selecionadas. Nenhuma conta Auth ou profile é criada. O cadastro pode acontecer dentro de um envio ou grupo. Os membros usam `contact_id` ou `profile_id`; o guard legado de grupos aceita ambos e continua rejeitando e-mails avulsos. Referências de contato em grupos, destinos e entregas também têm o guard de setor.

O vínculo usa o bot existente, link com hash, validade de 24 horas, chat privado e confirmação do próprio telefone. Os destinatários externos passam pela mesma prévia, teste, ativação, horário, relatório individual por célula e transporte durável. Mudança de telefone ou pausa do contato pausa seus envios automáticos. As ocorrências já aceitas e os estados incertos continuam protegidos contra reenvio. `report_phone` também é validado e persistido na criação de usuários pelo `admin-users`.

Os 500 de `reconcile_mes_alerts` foram confirmados no log de produção como `57014`, com duração próxima de oito segundos. Diagnósticos maiores que 50 alertas usam `reconcile_mes_alert_batch_v1`: os lotes incompletos conservam todas as assinaturas existentes; a conciliação de ocorrências desaparecidas ocorre somente no último lote confirmado. Falha de rede ou troca de setor impede a conclusão.

Os GETs das Edge Functions usam as projeções públicas `ws_data_*`. A migração `20261011191316` cria `ws_data_report_contacts` e atualiza as duas camadas de views para expor `contact_id` e `recipient_contact_ids`; PostgreSQL havia expandido o SELECT * antes desses campos. As projeções continuam SECURITY INVOKER e SECURITY BARRIER, disponíveis somente ao service_role e limitadas pelo setor solicitado. O cliente do teste PostgreSQL usa o mesmo caminho público das Edge Functions. O cadastro externo também respeita a célula legada do criador quando managed_cells está vazio e rejeita operadores sem células.

## Validação

- 210 arquivos / 1.321 testes unitários aprovados.
- 21 testes de navegador aprovados, incluindo celular externo no grupo e no envio individual, retenção do horário, seleção por telefone, falhas parciais, e-mail, isolamento de setor e telas de 390 e 1.280 pixels.
- 125 verificações em PostgreSQL isolado para Telegram/RLS/distribuição e 33 para ciclo de alertas; o fixture inclui o trigger legado real que exigia profile.
- 24 testes adicionais de transporte, gráficos, relatórios, distribuição e timeout; 18 verificações de equivalência de lotes.
- Lint, typecheck, Deno check das três Edge Functions, contrato estático, sintaxe do worker, build, auditoria de dependências (zero vulnerabilidades) e secretlint aprovados.
- Os sete critérios do job `database-release` do workflow atual foram executados diretamente e aprovados.
- Produção: gravação de e-mail como authenticated, contato externo, grupo, vínculo privado por telefone e deduplicação foram confirmados em transações com ROLLBACK. Não ficaram contatos, grupos ou agendamentos sintéticos; não houve envio externo durante esses testes.
- Migrações registradas: `20261011185102`, `20261011185105`, `20261011185107`, `20261011185625`, `20261011191316`. Rollbacks preservam contatos, integrantes e histórico.
- Edge Functions verificadas: `telegram-reports` v10 (JWT ativo), `send-scheduled-reports` v28 (autenticação própria preservada), `admin-users` v11 (JWT ativo). Fontes alcançáveis do pacote correspondem exatamente ao código validado; o empacotador remove o helper de telefone não importado pelo scheduler.
- Os avisos do advisor de segurança permaneceram em cinco avisos anteriores; nenhum novo aviso foi introduzido.

- Conferência no navegador publicado: Envios carregou o bot existente e o agendamento ativo; os formulários de contato externo abriram dentro do grupo e do envio. Diagnóstico completo de 567 condições concluído às 16:14:55, com 12 chamadas HTTP 200 para `reconcile_mes_alert_batch_v1` e nenhuma falha de conciliação no intervalo observado.

O cadastro por celular não permite que um bot inicie uma conversa com quem nunca o abriu. O destinatário abre o link e confirma o contato uma vez; os envios posteriores reutilizam o bot, sem chave API por pessoa ou grupo.
