# Telegram: salvar seleção de células com espaços no cadastro

O envio `Resumo diário · Fechamento produtivo LSM` permanecia ativo, mas a edição com todas as células selecionadas recebia HTTP 403 (`REPORT_CELL_DENIED`). O cadastro real de LSM contém `Furação `, com espaço final. O handler removia o espaço da seleção antes de comparar com o nome exato do cadastro, rejeitando a própria célula exibida no formulário.

O salvamento agora associa a seleção ao cadastro do setor por uma chave sem espaços nas extremidades e persiste o nome exato cadastrado. Isso mantém a compatibilidade com os escopos SQL e os filtros do relatório. Nomes inexistentes e chaves ambíguas continuam bloqueados; os limites de acesso do ator continuam sendo verificados. Nenhuma renomeação de célula ou mudança de permissão é necessária.

## Validação

- O handler HTTP real foi executado em ambiente isolado: o caso `Furação ` falhou com 403 antes da correção e passou depois.
- Os testes cobrem seleção com e sem espaços, snapshot com o nome exato, célula de outro setor, supervisor sem acesso, nomes ambíguos e preservação de um envio ativo durante a edição.
- Seis testes do handler, 33 regressões de relatórios/agendamento e seis testes de interface/mensagens passaram; lint e typecheck passaram.
- A suíte de banco isolado passou com 178 verificações, além das 42 verificações dos canais, preservando isolamento de setores, histórico, idempotência e envio sem duplicidade.
- A função implantada antes da correção era `telegram-reports` v16, com JWT obrigatório. O pacote candidato mantém as mesmas 23 dependências e modifica somente `index.ts`; a exigência de JWT é mantida.

## Reproduzir

```sh
node --test tests/telegram/supervisor-access.test.mjs
node --test tests/telegram/reports.test.mjs tests/telegram/distribution.test.mjs tests/telegram/period-freeze.test.mjs tests/telegram/scheduler-timeout.test.mjs tests/report-channels/message.test.mjs tests/report-channels/schedule.test.mjs
node tests/report-channels/database.mjs
npm run test:unit -- src/components/users/TelegramReportControls.test.jsx src/components/users/ReportRecipientRemoval.test.jsx src/lib/manualReportPositiveMessage.test.js
npm run lint
npm run typecheck
deno check --config supabase/functions/telegram-reports/deno.json --no-lock --node-modules-dir=none supabase/functions/telegram-reports/index.ts
```

O rollback consiste em reimplantar o pacote anterior de `telegram-reports`, mantendo `verify_jwt=true`. Nenhuma migração ou limpeza de dados é necessária. Salvar a edição não modifica `enabled`; somente a ação explícita de ativar/pausar modifica esse estado. As suítes usam transporte Telegram simulado.
