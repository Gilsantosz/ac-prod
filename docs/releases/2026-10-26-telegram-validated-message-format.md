# Telegram: prévias e agendamentos usam o formato validado de produção

A última entrega produtiva disponível no histórico usava o modelo antigo de KPIs, incluindo metas e células sem apontamentos. O agendamento seguinte resolveu a mesma data produtiva e foi associado à ocorrência anterior pela chave de deduplicação. Assim, a proteção contra duplicidade também fazia a prévia reutilizar o snapshot antigo, embora o gerador novo já estivesse implantado.

O formato `manual-report-positive-v1` agora integra a identidade de novas ocorrências produtivas do Telegram. Uma ocorrência no modelo antigo não substitui uma prévia no modelo validado. Repetições da mesma versão continuam apontando para a mesma ocorrência, sem duplicar entregas. Retomadas explícitas preservam a identidade e o formato do snapshot congelado, validando novamente todos os campos da chave anterior; mudanças de destino ou escopo continuam bloqueadas. Snapshots e mensagens históricas permanecem imutáveis. O teste de integração mantém sua identidade e sua mensagem fixa, sem dados produtivos.

## Evidências

- Regressão no PostgreSQL isolado: foi inserido um snapshot enviado no modelo antigo com a mesma data, destino, turnos e células de uma mensagem produtiva nova. O código anterior reutilizou esse snapshot e falhou no teste; a correção gera o formato validado e preserva a linha histórica integralmente.
- A segunda preparação na versão nova reutiliza os mesmos IDs, mantendo a deduplicação.
- 186 verificações de banco passaram, além de 42 verificações dos canais. Passaram também 38 testes de relatórios, períodos, destinatários, escopo e mensagens, lint, typecheck e Deno check dos dois emissores.
- Uma prévia local com dados reais registrados de LSM em 19/10/2026 reproduziu 22 itens com produção: seis coladeiras, sete linhas de seccionadora, quatro de usinagem, três de ATR e duas de embalagem. Supervisores, turnos, valores e lotes ATR coincidem com o modelo apresentado pelo usuário. Campos vazios e zerados são omitidos.
- As ausências permanecem agregadas, conforme a configuração autorizada anteriormente; o envio de nomes e justificativas não é introduzido por esta mudança.

## Publicação e rollback

Atualizar os pacotes de `telegram-reports` e `send-scheduled-reports`, que são os dois caminhos de preparo de mensagens produtivas. Preservar todos os arquivos existentes nos pacotes e seus valores atuais de `verify_jwt`; o agendador autentica suas próprias chamadas de cron. A mudança compartilhada fica apenas em `telegramReportsCore.ts`. O webhook importa helpers desse arquivo, mas não prepara relatórios produtivos e não precisa ser alterado.

Não há migração, regravação de histórico, edição de destinatários ou mudança de horários/ativação. O rollback reimplanta os pacotes anteriores. Uma prévia preparada nesta entrega não autoriza um disparo adicional de mensagem.

```sh
node tests/telegram/database.test.mjs
node tests/report-channels/database.mjs
node --test tests/telegram/reports.test.mjs tests/telegram/distribution.test.mjs tests/telegram/period-freeze.test.mjs tests/telegram/supervisor-access.test.mjs tests/report-channels/message.test.mjs tests/report-channels/schedule.test.mjs
npm run lint
npm run typecheck
deno check --config supabase/functions/telegram-reports/deno.json --no-lock --node-modules-dir=none supabase/functions/telegram-reports/index.ts supabase/functions/send-scheduled-reports/index.ts
```
