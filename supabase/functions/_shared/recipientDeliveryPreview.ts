import { missingRpc } from './productionReports/manualDeliveryMessage.mjs';
import { fetchCanonicalReportData, buildReportSnapshot } from './productionReports/reportData.mjs';
import { recipientMessagePreview, recipientReportType } from './productionReports/recipientMessagePreview.mjs';
import { productionAlertsMessage } from './productionReports/productionAlertsMessage.mjs';
import { fetchLotProgressMessage } from './productionReports/lotProgressMessage.mjs';
import { resolveReportPeriod } from './reportTime.mjs';
import { recipientReportSourceClient } from './recipientReportSourceClient.mjs';

const shifts = ['1º Turno', '2º Turno', '3º Turno'];
const strings = (value: unknown): string[] => Array.isArray(value)
  ? [...new Set(value.map(item => String(item).trim()).filter(Boolean))].sort() : [];

/** Shared by a user preview and an authorized scheduler occurrence. */
export async function buildRecipientDeliveryPreview(client: any, {
  actor, sector, context, selection, reference = new Date(),
}: { actor: string; sector: string; context: any; selection: any; reference?: Date }) {
  const reportType = recipientReportType(selection.reportType);
  if (selection.includeGoals !== undefined && typeof selection.includeGoals !== 'boolean') throw new Error('REPORT_CONFIGURATION_INVALID');
  const permitted = await client.rpc('report_message_recipient_cells_v1', {
    p_actor: actor, p_sector: sector,
    p_profile: selection.profileId || null, p_contact: selection.contactId || null,
  });
  if (permitted.error) throw permitted.error;
  if (!Array.isArray(permitted.data) || permitted.data.some((cell: unknown) => typeof cell !== 'string' || !cell.trim())) throw new Error('REPORT_RECIPIENT_CELL_DENIED');
  const requested = Array.isArray(selection.cells) ? [...new Set(selection.cells)] : [];
  // The database registry is canonical, including historical trailing spaces.
  const cells = [...new Set<string>(requested.length ? requested.map((requested: unknown) => {
    if (typeof requested !== 'string') throw new Error('REPORT_CELL_DENIED');
    if (permitted.data.includes(requested)) return requested;
    const matches = permitted.data.filter((cell: string) => cell.trim() === requested.trim());
    if (matches.length !== 1) throw new Error('REPORT_CELL_DENIED');
    return matches[0];
  }) : permitted.data)];
  if (!cells.length) throw new Error('REPORT_RECIPIENT_CELL_DENIED');
  const selectedShifts = strings(selection.shifts);
  if (selectedShifts.some(shift => !shifts.includes(shift))) throw new Error('REPORT_CONFIGURATION_INVALID');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(selection.date || ''))) throw new Error('REPORT_CONFIGURATION_INVALID');
  const parsed = new Date(selection.date + 'T12:00:00Z');
  if (!Number.isFinite(+parsed) || parsed.toISOString().slice(0, 10) !== selection.date) throw new Error('REPORT_CONFIGURATION_INVALID');
  const source = recipientReportSourceClient(client, { actor, sector, selection, cells });
  if (reportType === 'lot_progress') return fetchLotProgressMessage(client, { actor, cells, sector: context, selection, reference });
  const period = resolveReportPeriod({ period_mode: 'previous_day', cell_filter: cells,
    shift_filter: selectedShifts.length ? selectedShifts : shifts }, reference,
  { date: selection.date, cells, shifts: selectedShifts.length ? selectedShifts : shifts });
  const [data, manual] = await Promise.all([
    fetchCanonicalReportData(source, period.from, period.to, undefined, period),
    reportType === 'daily_production' ? recipientManualSource(client, { actor, sector, selection, cells, period }) : Promise.resolve(null),
  ]);
  const snapshot = buildReportSnapshot(data, period, context);
  if (reportType === 'production_alerts') return productionAlertsMessage(snapshot);
  return recipientMessagePreview(snapshot, manual, data.cells, reportType, { includeGoals: reportType === 'daily_production' && selection.includeGoals === true });
}

async function recipientManualSource(client: any, { actor, sector, selection, cells, period }: any) {
  if (period.mode === 'closed_shift') return null;
  const args = { p_actor: actor, p_sector: sector, p_profile: selection.profileId || null, p_contact: selection.contactId || null,
    p_date: period.date, p_cells: cells, p_shifts: period.shifts };
  // v3: v2 mais os lotes em operação no dia. v2: lista do dia, com os afastamentos em aberto
  // do cadastro. A anterior vale enquanto a migração da mais nova não chega.
  let result = await client.rpc('report_recipient_manual_source_v3', args);
  if (result.error && missingRpc(result.error)) result = await client.rpc('report_recipient_manual_source_v2', args);
  if (result.error && missingRpc(result.error)) result = await client.rpc('report_recipient_manual_source_v1', args);
  if (result.error) {
    const code = /^[A-Z0-9]{3,8}$/.test(result.error.code || '') ? result.error.code : 'UNKNOWN';
    const error = /^[A-Z][A-Z0-9_]{2,80}$/.test(result.error.message || '') ? result.error.message : 'REPORT_MANUAL_SOURCE_UNAVAILABLE';
    console.error(JSON.stringify({ event: 'recipient_manual_source_failed', code, error }));
    throw new Error(error);
  }
  return result.data;
}
