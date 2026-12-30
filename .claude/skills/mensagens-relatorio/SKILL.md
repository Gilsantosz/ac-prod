---
name: mensagens-relatorio
description: Como o Leo Flow monta e envia a mensagem do Relatório de Produção (relatório manual, Telegram e WhatsApp), de onde vêm as ausências e os afastamentos, as regras de redação para leitura no celular e o que testar e publicar. Use ao mexer no texto das mensagens automáticas, no bloco de metas ou de absenteísmo, nas opções das agendas de envio ou no importador de mensagens coladas.
---

# Mensagens do Relatório de Produção

## Um gerador só

O texto nasce em `supabase/functions/_shared/productionReports/manualDailyReport.js`
(`buildManualReportText`, `goalBlockLines`, `absenceBlockLines`). `src/lib/manualDailyReport.js`
só reexporta esse arquivo: **uma edição muda o relatório manual, o Telegram e o WhatsApp**.

- Entrega automática: `manualDeliveryMessage.mjs` (`manualDeliveryDocument` recorta por célula
  e turno autorizados; `attachManualDeliveryMessage` congela o texto no `report_snapshot`).
- Telegram: `telegramReportsCore.ts`, `reportDistribution.ts`, `telegramTransport.mjs`.
- WhatsApp e prévia: `recipientDeliveryPreview.ts` e `recipientMessagePreview.mjs`.

## Regras de redação (celular primeiro)

1. Uma informação por linha. Linha com mais de ~36 caracteres quebra no WhatsApp; há teste
   que limita a 60.
2. Tópico em negrito (`▪️ *Nome*`), detalhes recuados com dois espaços, sem repetir o rótulo.
3. Separador `·` só entre dois dados curtos da mesma natureza (`Embalagem · 2º Turno`). Nunca
   uma fila de quatro dados na mesma linha.
4. Blocos separados por linha em branco, com a contagem no título:
   `🔴 *ABSENTEÍSMO* — 2 ocorrências`, `🟠 *AFASTAMENTOS* — 1 pessoa`.
5. Falta do dia e afastamento são blocos diferentes. Só o afastamento tem `Retorno:`; sem data,
   `Retorno: sem data registrada`. O "fim" da falta no banco é o dia seguinte e **não** é retorno.
6. Não inventar dado: sem motivo, `Motivo não informado`; sem nome (fonte sem autorização),
   só a contagem por célula e turno.
7. Metas: célula no tópico e um turno por linha (`1º Turno: 40,07% de 1.400 peças`).
8. Cabeçalho e blocos de produção não mudam sem necessidade: quem recebe já os conhece e o
   importador depende deles.

## Negrito

O texto usa `*negrito*` (WhatsApp). No Telegram, `telegramTextEntities` tira os asteriscos e
manda o negrito como entidade. **Não use `parse_mode`**: um nome com `_`, `*` ou `[` derrubaria
a mensagem inteira. O Telegram aceita até 100 entidades por mensagem.

## De onde vêm as ausências

- Relatório manual (tela): RPC `manual_daily_report_v1` (`leaves` e `registered_absences`).
- Mensagens automáticas: `private.report_delivery_absences_v1(setor, data)` = ausências do
  relatório salvo + afastamentos em aberto de `private.manual_daily_report_absences` (com o
  retorno e o motivo atuais) + tipo e retorno de `public.hr_absences` para a ausência do RH.
  - Telegram: `telegram_manual_report_v2(data, detalhes)`; nomes só com
    `filter_snapshot.include_absence_names !== false` na agenda.
  - WhatsApp e prévia: `report_recipient_manual_source_v2(...)`, que confere célula e turno
    do destinatário no banco.
- As funções chamam a v2 e voltam à v1 quando o banco responde `PGRST202` (migração pendente).
  Mantenha esse cuidado em qualquer RPC nova: **as funções publicam sozinhas à noite, as
  migrações não**.
- Período `closed_shift` não lê fonte manual: sai só o total por célula.

## Dois formatos: por máquina e resumo por célula e setor

`buildManualReportText(..., { layout })` aceita `machines` (padrão, uma linha por máquina) e
`cells` (`cellSummaryLines`): um tópico por célula com um turno por linha, `Total` só quando há
mais de um turno, e o fecho `TOTAL DO SETOR` por unidade de medida. Regras do resumo:

- Só linhas de produção (`production`, `product`) entram; detalhes (sobras, Leo Mob) ficam no
  formato por máquina.
- **Unidades diferentes nunca são somadas.** Célula com duas unidades vira dois tópicos
  (`Embalagem (peças)`, `Embalagem (capas)`).
- **Total de peças = última etapa do fluxo** (decisão do usuário): separação, montagem e
  embalagem são etapas da mesma peça e somá-las multiplicaria a meta. A regra fica só em
  `flowTotals.js` e vale para o fecho do resumo, `TOTAIS POR UNIDADE`, e-mail, Resumo Diário,
  Central e Painel. A linha `Última etapa: Embalagem` diz de onde vem o número. Chapas, metros e
  capas continuam somando; refugo e parada somam todas as etapas.
- O fecho só aparece quando alguma unidade tem mais de uma célula (senão repetiria os
  tópicos); aí ele traz todas as unidades. Em mensagem que cobre parte das células
  (`partialScope` no documento) o título é `TOTAL DAS CÉLULAS SELECIONADAS`.
- No envio automático o resumo usa só os totais canônicos por célula (`matrixByCell`); as linhas
  do relatório salvo não entram. Cabeçalho, metas, ausências e afastamentos são os mesmos.
- Onde liga: caixa "Resumir por célula e setor" no relatório manual (só a mensagem; lançamentos
  e documento seguem por máquina) e `filter_snapshot.layout = 'cells'` na agenda do Telegram.
- No WhatsApp automático o consolidado por célula é o tipo de relatório "Produção e metas por
  célula" (`production_goals`), que já existia.

Metas no texto do Telegram: `filter_snapshot.include_goals === true` (desligado por padrão).
`deliveryGoals` lê `summary.byCellShift` e só leva célula e turno com produção e meta comparável;
com medição pendente vai a meta sem percentual. O bloco é o mesmo `goalBlockLines` do manual.

## Lotes em operação

O cartão "Lotes em operação" do relatório manual e os blocos `📦 LOTES EM OPERAÇÃO` e
`⏳ LOTES PROGRAMADOS` da mensagem vêm do sistema, não de digitação.
`private.report_lots_in_operation_v1(setor, data)` devolve **todo lote aberto na data**
(importado até o dia e ainda não concluído nem encerrado antes dele) mais os lotes com
apontamento válido no dia, com o andamento atual (`promob_import_batches`).

- **Por que "aberto" e não "com apontamento":** na operação real o andamento vem do arquivo
  oficial de faltantes e da confirmação administrativa; a Coleta não gera apontamento com lote
  há semanas. A regra "lote com apontamento no dia" devolvia lista vazia na produção.
- `cells` são as leituras do dia (`production_entries.pcp_import_batch_id`) e **podem vir
  vazias**. `status`: `scheduled` (0%, sem baixa), `in_progress`, `completed`, `closed`.
  `started_on` é a primeira leitura; sem ela a mensagem usa `imported_on` ("Importado em").
- Tela: `public.get_manual_report_lots_v1(data)` via `src/lib/manualReportLots.js`. A consulta é
  à parte e nunca segura o relatório. Nada dos lotes é gravado no relatório salvo. Leitura que a
  tela faz tem nome `get_…`: os testes de navegador tratam o resto como gravação.
- Telegram: `telegram_manual_report_v3` (= v2 + `lots`). O lote e o andamento são do setor e
  entram mesmo em agenda com filtro de células; das leituras só se nomeiam célula e turno do
  escopo. WhatsApp e prévia: `report_recipient_manual_source_v3`; lote sem leitura só chega para
  quem recebe todas as células ativas. O servidor tenta v3, depois v2, depois v1.
- Mensagem: `lotBlockLines`, só com os lotes selecionados (até `MAX_PRODUCTION_LOTS`): `Andamento` (percentual das
  operações), `Produzidas: X de Y peças` e `Faltam:`, um dado por linha. Fica depois da produção e das metas, antes
  das ausências. Lote que ninguém selecionou não aparece em mensagem nenhuma.
- **Nome de cliente não vai para mensagem**: só a quantidade de clientes e de pedidos. Na tela
  aparece o nome quando o lote tem um cliente só.
- **Lote selecionado (`productionLots`):** no cartão "Lotes em operação" cada lote tem a caixa "Selecionar"; a
  escolha fica no relatório salvo (`batch_id` e `code`). **Sem lote selecionado, a mensagem é o padrão de sempre**:
  produção do dia e ausências, sem `METAS` e sem lote. Com lote selecionado, entram as metas e
  `📦 *ANDAMENTO DO LOTE*`, só dos escolhidos. Quem decide para as mensagens automáticas é
  `manualDeliveryDocument` (`productionLots.length`); a agenda pode desligar tudo isso (`include_goals`,
  `include_lots`). Na tela, a caixa "Metas e andamento do lote" vale só para a mensagem gerada ali.
- **Lote por etapa produtiva:** `lotStages` no relatório ("Detalhar por etapa produtiva") acrescenta uma linha por
  etapa do roteiro dentro do relatório do dia. O formato "lots" da tela (`buildLotReportText`) e o tipo
  `lot_progress` com `lots_detail: 'stages'` enviam só o lote selecionado, etapa por etapa: feito, previsto, o que
  falta e o que está em reposição. As etapas vêm de `get_lot_route_stage_progress`; as fontes v3 devolvem
  `productionLots[].stages` (até 12 lotes) e `lotStages` (migração
  `20261230121000_report_absence_details_and_lot_stages_v1`). Quem não recebe todas as células do setor não recebe
  as etapas.
- O texto livre `atrLots` continua como complemento ("Informar outros lotes") e sai na linha
  `📋 ATR · Lotes em operação: …`.
- O relatório manual **não** baixa peça em lote: as quantidades digitadas por máquina não têm
  lote.

## Ausência com o que aconteceu

- A ausência lançada em Ausências sai com o tipo e o horário: `Atraso: chegou às 15:30 (1h15)`, `Saiu mais
  cedo`, horas no meio do turno, falta, afastamento com retorno. Nunca volte ao texto genérico "Ausência
  cadastrada": ele só aparece quando o cadastro não tem horário nenhum.
- O banco compara a ocorrência com a jornada do dia (ou o turno da Capacidade), com 30 minutos de folga, em
  `private.report_absence_occurrences_v1`. O resultado vem ao lado da linha (`registered_absences.details` na
  tela, `occurrences` nas mensagens): **não** é gravado no relatório, porque o salvamento exige a linha idêntica.
- Ausência lançada depois do último salvamento, ou em dia sem relatório salvo, entra na mensagem automática. A
  que já existia e foi retirada do relatório continua fora.
- **Banco de horas:** `hr_absences.time_bank_minutes`. O tipo continua `falta` ou `falta_parcial`. A mensagem diz
  `Banco de horas: turno inteiro (8h)` ou `das 10:00 às 11:00 (1h)`. **O saldo da pessoa nunca vai para mensagem.**
- Texto novo de ausência precisa voltar igual em `manualProductionImport.js` (mensagem colada na tela): o teste
  `manualProductionImportAbsences.test.js` faz a ida e a volta.

## Tipos de relatório do Telegram

`report_schedules.report_type` da agenda decide o conteúdo (`_shared/telegramReportTypes.ts`):

- `daily_production` / `shift_closure`: fechamento de produção, como descrito acima.
  Envio criado na tela nova grava `filter_snapshot.include_lots = false` e **não traz o bloco dos
  lotes** (decisão do usuário: lotes têm relatório próprio). Sem a chave, o envio antigo continua trazendo.
- `lot_progress`: andamento dos lotes. `filter_snapshot.lots_detail` = `summary` (padrão,
  `formatLotSummaryMessage`: o que falta para fechar cada lote, do mais antigo para o mais novo,
  até 5 pedidos por lote e "+ N pedidos", sempre em uma mensagem), `full`
  (`formatCometaProgressMessage`, o mesmo texto do WhatsApp) ou `stages` (só o lote selecionado no relatório do
  dia, por etapa produtiva). É uma posição na hora: não tem
  período nem turno, e a consulta roda uma vez por distribuição. Quem não tem todas as células
  do setor é ignorado (`REPORT_LOT_FULL_SCOPE_REQUIRED`) sem travar os outros destinatários.
- `production_alerts`: refugo, paradas e metas (`productionAlertsMessage`). Sem nada a apontar,
  não envia (`REPORT_NO_ALERTS`).

O ícone é ☄️, mas o nome do relatório é **"Andamento dos lotes"**: não use "COMETA" em texto
que alguém lê. Carga leva 🚚 e pedido leva 📋.

- Frequências: `daily`, `workdays`, `weekly` (`days_of_week`, 0 = domingo) e `once`
  (`filter_snapshot.run_date`; a agenda se desativa depois do resultado final). O próximo horário
  sai de `nextScheduleRun` no servidor e de `private.telegram_next_run_v1` no banco: mude os dois.
- Espera pelo lançamento: `filter_snapshot.wait_for_production`, só para o próprio dia ou a
  véspera. `claim_due_report_schedules` não reserva a agenda enquanto
  `private.telegram_waiting_production_v1` disser que falta produção (até 20 horas); o horário
  original continua valendo, então a data relatada não muda depois da meia-noite.
- Botão de link: a mensagem guarda só o nome (`messageButton`); o endereço fica em
  `telegramTransport.mjs`.
- Prévia ao vivo da tela: ação `preview_draft` (`telegramDraftPreview.ts`). Só lê: não salva, não
  cria execução e não envia.

## Importador de mensagens

`src/lib/manualProductionImport.js` lê mensagens coladas, inclusive as geradas aqui. Ao mudar
o texto: o bloco de metas é ignorado (`goalsBlock`), o formato novo de ausências é lido por
`absencePersonLine` e o antigo (`Célula: 1 falta — Nome · Turno · motivo`) continua valendo.
Há teste de ida e volta em `src/lib/manualDailyReport.test.js`.
O bloco dos lotes em operação é pulado como o das metas. O resumo por célula e setor **não é importável** (são totais, não lançamentos): o importador
responde com um erro claro em vez de adivinhar a máquina.

## Célula de cada linha

`REPORT_FIELDS` liga cada linha fixa a uma célula por nome (`cellAliases`); o `cell_id` é
resolvido ao criar o relatório e é ele que manda no apontamento e no escopo da entrega.
**Capas fechadas contam na célula "Capas Fechadas"** (decisão do usuário), não em Embalagem: a
linha continua no cartão da Embalagem, onde é digitada, e usa `fallbackAliases: ['Embalagem']`
só em setor sem essa célula. `fallbackAliases` não é gravado na linha. Relatório já salvo
mantém a célula com que foi salvo.

## Máquinas no relatório manual

`REPORT_FIELDS` é a lista fixa. `withRegisteredMachines` (`src/lib/manualReportMachines.js`)
acrescenta, no relatório novo, as máquinas ativas cadastradas nas células que apontam por
máquina ou que não têm linha fixa. A unidade da linha é a da célula, em código
(`reportUnitForMachine`): o cadastro guarda "peças/metros/chapas" e o banco recusa outra coisa.

## Não quebrar os envios

- **Não mude `MANUAL_DELIVERY_VERSION`** nem `REPORT_CHART_VERSION`: entram na chave do envio
  e fariam períodos já enviados saírem de novo.
- Opção nova de agenda do Telegram: incluir na lista permitida de `filter_snapshot` em
  `supabase/functions/telegram-reports/index.ts`, senão ela é descartada ao salvar.
- Opção nova do WhatsApp: contrato (`whatsappScheduleContract.mjs`), executor, SQL de
  congelamento e validação do gateway.
- Nomes de pessoas reais nunca entram em teste, exemplo ou commit: use nomes fictícios.

## O que rodar

```bash
npx vitest run src/lib/manualDailyReport src/lib/manualProductionImport src/lib/manualReportMachines src/components/daily src/components/users
```

```bash
for f in tests/telegram/*.test.mjs tests/report-channels/*.test.mjs tests/whatsapp-schedules/*.test.mjs tests/recipient-report-source/*.test.mjs; do node --test "$f" | grep -E "^# (pass|fail)"; done
```

```bash
node tests/report-channels/database.mjs && node tests/telegram/schedule-types-database.mjs
```

## Publicação

1. PR, verificações, etiqueta `validado-no-teste`, merge.
2. O site publica em cerca de 20 minutos. As funções do servidor publicam sozinhas entre
   22h e 5h (Brasília); fora disso, job `functions sync repo main`.
3. Migração: aplicar no banco de teste e depois no de produção, e registrar em
   `supabase_migrations.schema_migrations`.
