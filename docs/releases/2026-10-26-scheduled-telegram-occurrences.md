# Telegram: identidade da ocorrência automática — 26/10/2026

## Falha observada

O agendamento ativo de fechamento LSM usa `last_productive_day`. Em 26/10, a ocorrência prevista para 09:21 reutilizou uma execução de 00:30 com o mesmo período produtivo de 23/10, destinatário e filtros. O executor retornava `sent` porque a execução anterior estava enviada; nenhuma nova mensagem era publicada pela ocorrência das 09:21.

## Correção

Novas ocorrências automáticas incluem o identificador do agendamento e o `scheduled_for` persistido na chave de negócio e no snapshot. Outra ocorrência pode enviar o mesmo último dia produtivo; reprocessar a mesma ocorrência conserva a chave, a trava e as partes já aceitas. O instante não usa `next_run_at`, que muda após a tentativa. Prévias manuais conservam sua deduplicação por período. Snapshots antigos mantêm sua identidade original e o histórico não foi reescrito.

O executor compartilhado oferece diagnóstico autenticado pelo segredo cron, usando SMTP `verify()` sem `sendMail`. Retorna somente presença de configuração, resultado e código de erro sanitizado. Conexão, saudação e socket SMTP têm limites explícitos inferiores ao timeout HTTP do cron.

Sem alteração de schema, permissões, destinatários, filtros, horário diário ou ativação do e-mail. Cloudflare continua hospedando o frontend; o cron de relatórios permanece no Supabase.

## Validação

- 42 testes funcionais: cálculo, paginação, filtros, turnos, acesso, timeout, diagnóstico de e-mail e retomada.
- 205 verificações PostgreSQL isoladas: ocorrências diárias com o mesmo período, repetição sem duplicação, 429, resposta incerta, persistência de partes e histórico imutável.
- 42 verificações adicionais do fluxo de canais em banco isolado.
- Supabase publicado: `send-scheduled-reports` v38; `telegram-reports` v22.
- Diagnóstico real de e-mail: HTTP 200, SMTP configurado e autenticado; nenhuma mensagem enviada. Resend está configurado e não foi testado externamente.
- Recuperação controlada do agendamento existente: execução automática real às 09:52 de Brasília, concluída com `provider_accepted`, mensagem Telegram 47, ocorrência `2026-10-26T12:52:09.000Z`.
- O horário recorrente continua 09:21 de Brasília, com verificação cron a cada dez minutos. A agenda de e-mail encontrada estava desativada e permaneceu assim.
