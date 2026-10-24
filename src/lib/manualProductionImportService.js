import { hydrateDailyReport } from './manualDailyReport';
import { missingManualProductionImport } from './manualProductionImport';
import { mergeDailyReportSnapshot } from './manualDailyReportMerge';
import { manualReportCommand, reportRequestId } from './manualDailyReportService';
import { getWorkspaceContext, workspaceError } from './sectorWorkspaceRuntime.mjs';

/** Use the existing revision-checked RPC, including for an image of another day.
 * pending retains the exact command after an uncertain network response. */
export async function registerManualProductionImport({ analysis, current, draft, pending = {}, signal }) {
  const captured = getWorkspaceContext();
  const assertActive = () => {
    const scope = getWorkspaceContext();
    if (!captured?.id || captured.id !== scope?.id || captured.generation !== scope?.generation || captured.accountId !== scope?.accountId) throw workspaceError();
    if (signal?.aborted) throw new DOMException('Importação cancelada.', 'AbortError');
  };
  assertActive();
  const date = analysis.date || current.report.date;
  if (!pending.command) {
    const data = await manualReportCommand({ date, signal });
    assertActive();
    if (!data.can_write) throw new Error('Seu perfil não permite lançar produção manual.');
    const base = hydrateDailyReport(date, data);
    let report;
    const local = current.report.date === date ? current : draft;
    if (local?.report?.date === date) {
      if (local.revision === data.revision) report = local.report;
      else {
        if (!local.baseReport) throw new Error('Há um rascunho desta data para conferir. Abra o relatório antes de importar.');
        report = mergeDailyReportSnapshot(local.baseReport, local.report, data);
      }
    } else report = base;
    const prepared = missingManualProductionImport(report, analysis, base);
    if (!prepared.registered) return { ...data, importSummary: { registered: 0, skipped: prepared.skipped } };
    pending.base = base;
    pending.local = report;
    pending.summary = { registered: prepared.registered, skipped: prepared.skipped };
    pending.command = { date, report: prepared.report, expectedRevision: data.revision, requestId: reportRequestId() };
  }
  assertActive();
  try { return { ...await manualReportCommand(pending.command), importSummary: pending.summary }; }
  catch (error) {
    if (error.code !== 'MANUAL_REPORT_STALE') throw error;
    const latest = await manualReportCommand({ date, signal });
    assertActive();
    const local = mergeDailyReportSnapshot(pending.base, pending.local, latest);
    const prepared = missingManualProductionImport(local, analysis, hydrateDailyReport(date, latest));
    if (!prepared.registered) return { ...latest, importSummary: { registered: 0, skipped: prepared.skipped } };
    pending.base = hydrateDailyReport(date, latest);
    pending.local = local;
    pending.summary = { registered: prepared.registered, skipped: prepared.skipped };
    pending.command = { date, report: prepared.report, expectedRevision: latest.revision, requestId: reportRequestId() };
    return { ...await manualReportCommand(pending.command), importSummary: pending.summary };
  }
}
