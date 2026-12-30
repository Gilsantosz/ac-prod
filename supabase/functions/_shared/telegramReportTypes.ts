import { buildReportSnapshot } from './productionReports/reportData.mjs';
import { isScheduled } from './productionReports/dashboardGoalAnalysis.js';
import { renderReportCharts } from './reportChart.mjs';
import { attachManualDeliveryMessage, deliveryLayout, deliverySelectedLots, fetchManualDeliverySource, MANUAL_DELIVERY_VERSION } from './productionReports/manualDeliveryMessage.mjs';
import { buildLotReportText, selectedLots } from './productionReports/manualDailyReport.js';
import { productionAlertsMessage } from './productionReports/productionAlertsMessage.mjs';
import { fetchLotProgressSnapshot, formatCometaProgressMessage, formatLotSummaryMessage } from './productionReports/lotProgressMessage.mjs';
import { localDate, localParts, REPORT_SHIFTS } from './reportTime.mjs';

/** Tipos de relatório do Telegram. Os de fechamento seguem o relatório manual; os outros dois
 * têm texto próprio e usam o mesmo caminho de congelamento e entrega. */
export const isLotReport = (schedule: any) => schedule?.report_type === 'lot_progress';
export const isAlertReport = (schedule: any) => schedule?.report_type === 'production_alerts';
export const isClosingReport = (schedule: any) => !isLotReport(schedule) && !isAlertReport(schedule);
const presentation = { messageFormat: MANUAL_DELIVERY_VERSION, deliveryPresentation: { textFooter: false, photoCaption: false } };

export function nonWorkday(schedule: any, data: any, period: any) {
  if (schedule.frequency !== 'workdays') return false;
  return !data.entries.some((entry: any) => isScheduled(period.date, entry.cell, entry.shift, data.calendar, '')) &&
    !data.cells.some((cell: any) => period.shifts.some((shift: string) => (!period.cells.length || period.cells.includes(cell.name)) && isScheduled(period.date, cell.name, shift, data.calendar, '')));
}

/** Fechamento de produção ou alertas: do dado canônico já consultado ao texto congelado. */
export async function productionTypeSnapshot(schedule: any, context: any, period: any, { data, manualSource = null, revision = 1, reportId = null, chartCache = null }: any) {
  let snapshot: any = buildReportSnapshot(data, period, context, { revision, reportId });
  if (isAlertReport(schedule)) {
    const cells = snapshot.filters.cells.length ? snapshot.filters.cells : data.cells.filter((cell: any) => cell.active !== false).map((cell: any) => cell.name);
    const message = productionAlertsMessage({ ...snapshot, filters: { ...snapshot.filters, cells } });
    snapshot = { ...snapshot, ...presentation, manualMessageText: message.text, hasRecordedProduction: snapshot.coverage.eligibleRows > 0 };
    if (nonWorkday(schedule, data, period)) snapshot.skipReason = 'REPORT_NON_WORKDAY';
    else if (!message.hasProduction && schedule.send_when_empty !== true) snapshot.skipReason = snapshot.coverage.eligibleRows ? 'REPORT_NO_ALERTS' : 'REPORT_EMPTY';
    return snapshot;
  }
  snapshot = attachManualDeliveryMessage(snapshot, manualSource, data.cells, { layout: deliveryLayout(schedule), lots: deliverySelectedLots(schedule) });
  if (nonWorkday(schedule, data, period)) snapshot.skipReason = 'REPORT_NON_WORKDAY';
  else if (!snapshot.coverage.eligibleRows && !snapshot.hasRecordedProduction && schedule.send_when_empty !== true) snapshot.skipReason = 'REPORT_EMPTY';
  if (!snapshot.skipReason && schedule.filter_snapshot?.include_chart === true) {
    // Reuse the PNG only for identical canonical data and authorized scope.
    const chartKey = JSON.stringify([snapshot.sector, snapshot.productiveDate, snapshot.filters, snapshot.summary, snapshot.revision]);
    if (!chartCache?.has(chartKey)) {
      const rendered = await renderReportCharts(snapshot);
      if (chartCache) chartCache.set(chartKey, rendered);
      snapshot.charts = rendered;
    } else snapshot.charts = chartCache.get(chartKey);
  }
  return snapshot;
}

/** Posição atual dos lotes para um destino. A conclusão percorre o roteiro inteiro do setor, então
 * só recebe quem tem todas as células; os demais destinatários ficam como ignorados e não
 * impedem o envio aos outros. A consulta é a mesma para todos e roda uma vez por distribuição. */
export async function lotTypeContent(client: any, schedule: any, context: any, { actor = null, destination = {}, cells = [], cache = null }: any = {}) {
  const creator = actor || schedule.created_by;
  const registered = await client.from('cells').select('name,active');
  if (registered.error || !Array.isArray(registered.data)) throw new Error('REPORT_QUERY_INCOMPLETE');
  const registry: string[] = registered.data.filter((cell: any) => cell.active !== false).map((cell: any) => cell.name).sort();
  const shared = !destination.profile_id && !destination.contact_id;
  const scope = cells.length ? cells : registry;
  const denied = { cells: scope, text: 'Este destinatário não recebe o andamento dos lotes: o relatório reúne todas as células do setor.', position: 'REPORT_LOT_FULL_SCOPE_REQUIRED', skipReason: 'REPORT_LOT_FULL_SCOPE_REQUIRED' };
  if (!registry.length || registry.some(cell => !scope.includes(cell))) return denied;
  const detail = schedule.filter_snapshot?.lots_detail;
  let source = cache?.get('lots');
  if (!source) {
    try {
      const snapshot = await fetchLotProgressSnapshot(client, { actor: creator, cells: registry, sector: context, selection: destination.contact_id ? { contactId: destination.contact_id } : { profileId: destination.profile_id || creator } });
      const reference = new Date();
      let day: any = null;
      if (detail !== 'full') {
        try { day = await fetchManualDeliverySource(client, { mode: 'current_day', date: localDate(reference) }); }
        // No resumo as datas só enriquecem: sem elas a linha de idade não aparece. Por etapa, sem o dia não há relatório.
        catch (error) { if (detail === 'stages') throw error; }
      }
      source = { snapshot, reference, day, dates: day?.lots || [] };
      cache?.set('lots', source);
    } catch (error: any) {
      if (!shared && ['REPORT_LOT_FULL_SCOPE_REQUIRED', 'REPORT_RECIPIENT_CELL_DENIED'].includes(error?.message)) return denied;
      throw error;
    }
  }
  if (detail === 'stages') return { cells: registry, ...selectedLotContent(source, context) };
  const options = { cells: registry, sector: context };
  const message = detail === 'full' ? formatCometaProgressMessage(source.snapshot, options)
    : formatLotSummaryMessage(source.snapshot, { ...options, dates: source.dates, reference: source.reference });
  const at = localParts(source.reference);
  return { cells: registry, text: message.text, position: `${at.year}-${at.month}-${at.day} ${at.hour}:${at.minute}\n${message.text}`,
    ...(message.hasProduction || schedule.send_when_empty === true ? {} : { skipReason: 'REPORT_EMPTY' }) };
}
// Lotes selecionados no relatório do dia, etapa por etapa. Quem escolhe o lote é o relatório diário; sem lote
// selecionado não há o que enviar.
function selectedLotContent(source: any, context: any) {
  const chosen = selectedLots({ productionLots: source.day?.productionLots }, source.day?.lots || []);
  if (!chosen.length) return { text: 'Nenhum lote selecionado no relatório de hoje.', position: 'REPORT_NO_SELECTED_LOT', skipReason: 'REPORT_NO_SELECTED_LOT' };
  const at = localParts(source.reference);
  const text = buildLotReportText(chosen, { date: localDate(source.reference), sectorName: context.name, position: `${at.day}/${at.month} às ${at.hour}:${at.minute}` });
  return { text, position: text };
}
export function lotTypeSnapshot(content: any, context: any, period: any, { revision = 1, reportId = null, position = null }: any = {}) {
  return { ...presentation, reportId, revision, reportType: 'lot_progress', sector: { id: context.id, name: context.name }, productiveDate: period.date, timezone: period.timezone, period,
    filters: { cells: content.cells, shifts: period.shifts }, generatedAt: new Date().toISOString(), coverage: { complete: true },
    summary: { byCell: [], byShift: [], matrixByCell: [], totalsByUnit: [], total: {}, shifts: REPORT_SHIFTS },
    manualMessageText: content.text, messageButton: 'lots', ...(position ? { position } : {}), ...(content.skipReason ? { skipReason: content.skipReason } : {}) };
}
