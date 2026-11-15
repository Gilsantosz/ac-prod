import { supabase } from '@/lib/supabaseClient';
import { getWorkspaceContext } from '@/lib/sectorWorkspaceRuntime.mjs';
import { getDashboardPeriodRange } from '@/lib/dashboardPeriod';
import { isAuditedCompletionEntry } from '@/lib/productionMetrics';
import { assertDashboardBatchScope, assertDashboardBatchSnapshot, mergeDashboardBatchMetrics, validateDashboardBatchManifest } from '@/lib/dashboardExternalCompletionPartitions.mjs';

export const EXTERNAL_COMPLETION_SOURCE = 'official_missing_csv';
export const EXTERNAL_COMPLETION_SHIFT = 'Não informado no arquivo';
export const ADMIN_COMPLETION_SOURCE = 'admin_production_confirmation';
export const ADMIN_COMPLETION_SHIFT = 'Não informado na confirmação';
const empty = () => ({ version: 1, entries: [], cutting: [], coverage: {}, warnings: [] });
const validDate = (value) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value || '')) return false;
  const date = new Date(`${value}T12:00:00Z`);
  return Number.isFinite(+date) && date.toISOString().slice(0, 10) === value;
};
const quantity = (value) => value !== null && value !== undefined && value !== ''
  && Number.isFinite(Number(value)) && Number(value) >= 0;
const snapshot = () => {
  const current = getWorkspaceContext();
  return { id: current?.id, accountId: current?.accountId, generation: current?.generation };
};
function assertScope(before, signal) {
  if (signal?.aborted) throw new DOMException('Consulta cancelada.', 'AbortError');
  const after = snapshot();
  if (before.id !== after.id || before.accountId !== after.accountId || before.generation !== after.generation) {
    throw new Error('O setor mudou durante a consulta dos registros de conclusão.');
  }
}

/** Read-only, server-deduplicated projection. These rows are operational
 * confirmations; they never become collector readings or production_entries. */
export function normalizeExternalCompletionMetrics(result, { cellNames } = {}) {
  if (!result || result.version !== 1 || !Array.isArray(result.entries) || !Array.isArray(result.cutting)
    || !result.coverage || typeof result.coverage !== 'object' || !Array.isArray(result.warnings)) {
    throw new Error('O servidor não confirmou a base das baixas confirmadas.');
  }
  const names = cellNames && new Set(cellNames.map((name) => String(name).trim().replace(/\s+/g, ' ')));
  const entries = result.entries.map((row, index) => {
    const cell = String(row.cell || '').trim().replace(/\s+/g, ' ');
    if (!isAuditedCompletionEntry(row)
      || (row.source === ADMIN_COMPLETION_SOURCE && row.source_kind !== 'admin_confirmation') || row.is_additive !== true || !validDate(row.date) || !cell
      || !['pieces', 'meters'].includes(row.metric_unit) || !quantity(row.produced)
      || !quantity(row.pieces_quantity) || !/^\d{2}:\d{2}$/.test(row.hour || '')
      || Number(row.hour.slice(0, 2)) > 23 || Number(row.hour.slice(3)) > 59
      || (row.metric_unit === 'meters' && (!quantity(row.edge_meters) || !quantity(row.unmeasured_pieces)
        || typeof row.measurement_complete !== 'boolean'))) {
      throw new Error('A base das baixas confirmadas contém uma medida ou identificação inválida.');
    }
    // Existing dashboard goals are already server-scoped, and their query does
    // not expose sector_id. Keep provenance without creating a different goal
    // context key exclusively for the new source.
    const { sector_id: originSector, ...scoped } = row;
    return { ...scoped, id: row.id || `${row.source === ADMIN_COMPLETION_SOURCE ? 'admin-confirmation' : 'official-csv'}:${index}:${row.date}:${row.hour}:${cell}:${row.metric_unit}`,
      origin_sector_id: originSector, cell, shift: row.source === ADMIN_COMPLETION_SOURCE ? ADMIN_COMPLETION_SHIFT : EXTERNAL_COMPLETION_SHIFT,
      source_label: row.source === ADMIN_COMPLETION_SOURCE ? 'Encerramento administrativo' : 'Conclusão por CSV oficial', entry_mode: 'external_completion',
      produced: Number(row.produced), pieces_quantity: Number(row.pieces_quantity),
      edge_meters: row.metric_unit === 'meters' ? Number(row.edge_meters) : 0,
      unmeasured_pieces: Number(row.unmeasured_pieces || 0),
      // Missing physical time and quality remain unknown. Volume analysis may
      // normalize these for addition, but physical OEE never receives these rows.
      target: 0, scrap: null, downtime: null, operator: null,
      approval_status: 'valid', _externalCompletion: true };
  }).filter((row) => !names || names.has(row.cell));
  const cutting = result.cutting.filter((row) => !names || names.has(String(row.cell || row.cell_name || '').trim()));
  return { ...result, entries: [...entries, ...cuttingSheetEntries(cutting)], cutting };
}

// Chapa padrão de MDF quando o PCP não informa o formato da chapa do material.
export const DEFAULT_SHEET_MM = Object.freeze({ width: 2750, height: 1850 });
const DEFAULT_SHEET_M2 = DEFAULT_SHEET_MM.width * DEFAULT_SHEET_MM.height / 1e6;

/** Chapas equivalentes de um grupo do Corte: área das peças ÷ área da chapa do PCP;
 * a área das peças sem formato no PCP usa a chapa padrão. Peças sem medidas não
 * entram na área e deixam a medição pendente. */
export function cuttingSheetEquivalents(row) {
  const area = Number(row.area_m2) || 0;
  const known = Number(row.sheet_equivalents) || 0;
  const width = Number(row.sheet_width_mm), height = Number(row.sheet_height_mm);
  const formatArea = width > 0 && height > 0 ? width * height / 1e6 : 0;
  const remaining = Math.max(0, area - known * formatArea);
  return known + remaining / DEFAULT_SHEET_M2;
}

/** Chapas inteiras quando a área soma uma chapa; o restante é a sobra. */
export function splitSheetLeftover(sheets) {
  const total = Math.max(0, Number(sheets) || 0);
  const whole = Math.floor(total + 1e-9);
  return { whole, leftover: Math.max(0, total - whole) };
}

/** Lançamentos de chapas (somente leitura) derivados das baixas do Corte. */
export function cuttingSheetEntries(cutting = []) {
  const groups = new Map();
  for (const row of cutting) {
    const cell = String(row.cell || row.cell_name || '').trim().replace(/\s+/g, ' ');
    if (!cell || !validDate(row.date) || !/^\d{2}:\d{2}$/.test(row.hour || '')) continue;
    const key = JSON.stringify([row.source, row.date, row.hour, cell]);
    const group = groups.get(key) || { source: row.source, date: row.date, hour: row.hour, cell, produced: 0, pieces_quantity: 0, unmeasured_pieces: 0 };
    group.produced += cuttingSheetEquivalents(row);
    group.pieces_quantity += Number(row.pieces_quantity) || 0;
    group.unmeasured_pieces += Math.max(0, (Number(row.pieces_quantity) || 0) - (Number(row.area_known_pieces) || 0));
    groups.set(key, group);
  }
  return [...groups.values()].map((group) => {
    const admin = group.source === ADMIN_COMPLETION_SOURCE;
    return { ...group, id: `${admin ? 'admin-confirmation' : 'official-csv'}:sheets:${group.date}:${group.hour}:${group.cell}`,
      shift: admin ? ADMIN_COMPLETION_SHIFT : EXTERNAL_COMPLETION_SHIFT,
      source_label: admin ? 'Encerramento administrativo' : 'Conclusão por CSV oficial', entry_mode: 'external_completion',
      metric_unit: 'sheets', sheet_count: group.produced, sheet_equivalent: true, is_additive: true,
      measurement_complete: group.unmeasured_pieces === 0,
      target: 0, scrap: null, downtime: null, operator: null, approval_status: 'valid', _externalCompletion: true };
  });
}

export async function fetchDashboardExternalCompletionMetrics(referenceDate, year, options = {}) {
  if (options.cellNames?.length === 0) return empty();
  const before = snapshot();
  assertScope(before, options.signal);
  const { startDate, endDate } = getDashboardPeriodRange(referenceDate, year, options.period);
  const inclusiveEnd = new Date(`${endDate}T12:00:00Z`);
  inclusiveEnd.setUTCDate(inclusiveEnd.getUTCDate() - 1);
  const range = options.dateRange || { from: startDate, to: inclusiveEnd.toISOString().slice(0, 10) };
  if (!validDate(range.from) || !validDate(range.to) || range.to < range.from) throw new Error('Período inválido para as baixas confirmadas.');
  if (options.partitioned) {
    const read = (name, args) => {
      const operation = async (assertCurrent = () => {}) => {
        assertCurrent(); assertScope(before, options.signal);
        let request = supabase.rpc(name, args);
        if (options.signal) request = request.abortSignal(options.signal);
        const { data, error, status } = await request;
        assertCurrent(); assertScope(before, options.signal);
        if (error) throw Object.assign(error, { status });
        return data;
      };
      return options.runPartition ? options.runPartition(operation) : operation();
    };
    const args = { p_from: range.from, p_to: range.to };
    const manifest = validateDashboardBatchManifest(await read('get_dashboard_external_completion_manifest_v2', args), range, before.id);
    if (!manifest.batches.length) return normalizeExternalCompletionMetrics(mergeDashboardBatchMetrics(manifest, []), options);
    const parts = [];
    for (const batch of manifest.batches) {
      const part = await read('get_dashboard_external_completion_batch_v2', { ...args, p_batch_id: batch.id });
      assertDashboardBatchScope(batch, part);
      parts.push(part);
    }
    const final = validateDashboardBatchManifest(await read('get_dashboard_external_completion_manifest_v2', args), range, before.id);
    assertDashboardBatchSnapshot(manifest, final);
    assertScope(before, options.signal);
    return normalizeExternalCompletionMetrics(mergeDashboardBatchMetrics(manifest, parts), options);
  }
  let request = supabase.rpc('get_dashboard_external_completion_metrics_v1', {
    p_from: range.from, p_to: range.to,
  });
  if (options.signal) request = request.abortSignal(options.signal);
  const { data, error } = await request;
  assertScope(before, options.signal);
  if (error) throw error;
  return normalizeExternalCompletionMetrics(data, options);
}

