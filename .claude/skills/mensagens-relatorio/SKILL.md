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
- O fecho só aparece quando alguma unidade soma mais de uma célula (senão repetiria os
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

O cartão "Lotes em operação" do relatório manual e o bloco `📦 LOTES EM OPERAÇÃO` da mensagem
vêm do sistema, não de digitação: `private.report_lots_in_operation_v1(setor, data)` devolve os
lotes gerais com apontamento válido na data (`production_entries.pcp_import_batch_id`), as
células e os turnos em que rodaram e o andamento atual do lote (`promob_import_batches`).

- Tela: `public.get_manual_report_lots_v1(data)` via `src/lib/manualReportLots.js`. A consulta é à
  parte e nunca segura o relatório: falhou, a tela avisa e segue. Nada dos lotes é gravado no
  relatório salvo.
- Telegram: `telegram_manual_report_v3` (= v2 + `lots`). WhatsApp e prévia:
  `report_recipient_manual_source_v3`, que só deixa passar lote, célula e turno autorizados.
  O servidor tenta v3, depois v2, depois v1 (`missingRpc`).
- Mensagem: `lotBlockLines` (um lote por tópico; células do dia ou do turno; `Andamento` é o
  percentual das operações e `Peças concluídas` vai em linha própria; até `MAX_REPORT_LOTS`
  lotes e a contagem do resto). Fica depois da produção e das metas, antes das ausências.
- **Nome de cliente não vai para mensagem**: só a quantidade de clientes e de pedidos. Na tela
  aparece o nome quando o lote tem um cliente só.
- O texto livre `atrLots` continua existindo como complemento ("Informar outros lotes"), para
  lote sem apontamento no sistema, e sai na linha `📋 ATR · Lotes em operação: …`.
- O relatório manual **não** baixa peça em lote: o andamento vem da Coleta e da baixa manual
  por lote (`/entrada-manual`). As quantidades digitadas por máquina não têm lote.

## Importador de mensagens

`src/lib/manualProductionImport.js` lê mensagens coladas, inclusive as geradas aqui. Ao mudar
o texto: o bloco de metas é ignorado (`goalsBlock`), o formato novo de ausências é lido por
`absencePersonLine` e o antigo (`Célula: 1 falta — Nome · Turno · motivo`) continua valendo.
Há teste de ida e volta em `src/lib/manualDailyReport.test.js`.
O bloco dos lotes em operação é pulado como o das metas. O resumo por célula e setor **não é importável** (são totais, não lançamentos): o importador
responde com um erro claro em vez de adivinhar a máquina.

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
node tests/report-channels/database.mjs
```

## Publicação

1. PR, verificações, etiqueta `validado-no-teste`, merge.
2. O site publica em cerca de 20 minutos. As funções do servidor publicam sozinhas entre
   22h e 5h (Brasília); fora disso, job `functions sync repo main`.
3. Migração: aplicar no banco de teste e depois no de produção, e registrar em
   `supabase_migrations.schema_migrations`.
