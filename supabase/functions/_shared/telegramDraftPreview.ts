import { fetchCanonicalReportData, resolveProductionReportPeriod } from './productionReports/reportData.mjs';
import { deliveryAbsenceNames, fetchManualDeliverySource } from './productionReports/manualDeliveryMessage.mjs';
import { reportDeliveryParts } from './telegramTransport.mjs';
import { isValidProductionEntry } from './productionReports/productionMetrics.js';
import { localDate, REPORT_SHIFTS } from './reportTime.mjs';
import { isClosingReport, isLotReport, lotTypeContent, lotTypeSnapshot, productionTypeSnapshot } from './telegramReportTypes.ts';

// Último dia anterior com produção válida nos turnos e nas células escolhidos.
async function exampleDate(client: any, schedule: any, before: string) {
  let query = client.from('production_entries').select('id,date,approval_status').lt('date', before).in('shift', schedule.shift_filter);
  if (schedule.cell_filter?.length) query = query.in('cell', schedule.cell_filter);
  const { data, error } = await query.order('date', { ascending: false }).order('id', { ascending: false }).range(0, 999);
  if (error || !Array.isArray(data)) throw new Error('REPORT_QUERY_INCOMPLETE');
  return data.find((entry: any) => isValidProductionEntry(entry))?.date || null;
}

/** Prévia ao vivo da tela de configuração: monta a mensagem das escolhas atuais, sem salvar,
 * sem criar execução e sem enviar. Usa o acesso de quem está configurando; no envio, cada
 * destinatário recebe só as células autorizadas para ele. */
export async function previewTelegramDraft(client: any, schedule: any, context: any, { actor }: { actor: string }) {
  const now = new Date();
  const result = (snapshot: any, extra: any = {}) => ({ reportType: schedule.report_type, productiveDate: snapshot.productiveDate, shifts: snapshot.filters.shifts,
    parts: reportDeliveryParts(snapshot).map((part: any) => ({ index: part.index, kind: part.kind || 'text', text: part.text, chartIndex: part.chartIndex, button: part.button })),
    charts: snapshot.charts || [], skipReason: snapshot.skipReason || null, example: false, ...extra });
  if (isLotReport(schedule)) {
    const date = localDate(now);
    const content = await lotTypeContent(client, schedule, context, { actor });
    return result(lotTypeSnapshot(content, context, { date, from: date, to: date, timezone: schedule.timezone, shifts: REPORT_SHIFTS, cells: [], mode: 'current_day' }));
  }
  const build = async (source: any, override: any = {}) => {
    const period = await resolveProductionReportPeriod(client, source, now, override);
    const [data, manualSource] = await Promise.all([
      fetchCanonicalReportData(client, period.from, period.to, undefined, period),
      isClosingReport(schedule) ? fetchManualDeliverySource(client, period, { details: deliveryAbsenceNames(schedule) }) : null,
    ]);
    return productionTypeSnapshot({ ...schedule, send_when_empty: false }, context, period, { data, manualSource });
  };
  const snapshot = await build(schedule);
  if (!['REPORT_EMPTY', 'REPORT_NON_WORKDAY'].includes(snapshot.skipReason) || !['current_day', 'previous_day'].includes(schedule.period_mode)) return result(snapshot);
  // Ainda sem produção no período: mostra o último dia produtivo, identificado como exemplo.
  const date = await exampleDate(client, schedule, snapshot.productiveDate);
  return date ? result(await build(schedule, { date }), { example: true, requestedDate: snapshot.productiveDate }) : result(snapshot);
}
