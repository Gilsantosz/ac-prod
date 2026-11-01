export const DASHBOARD_BATCH_CONTRACT = 'dashboard-external-completion/2/batch/922d2731ecb1823d871bf0a59d3bb6cf';
const countKeys = ['cut_pieces', 'edge_pieces', 'area_known_pieces', 'edge_known_pieces', 'sheet_known_pieces',
  'source_import_count', 'edge_unmeasured_pieces', 'ambiguous_manual_pieces', 'excluded_overlap_pieces',
  'distinct_physical_pieces', 'unmapped_stage_operations', 'proven_piece_stage_operations',
  'additive_piece_stage_operations', 'inferred_piece_stage_operations'];
const sourceKeys = ['additive_piece_stage_operations', 'distinct_physical_pieces', 'source_import_count',
  'proven_piece_stage_operations', 'inferred_piece_stage_operations'];
const kinds = ['official_csv', 'admin_confirmation'];
const uuid = value => typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
const digest = value => typeof value === 'string' && /^[0-9a-f]{64}$/.test(value);
function invalid() {
  const error = new Error('A leitura completa das baixas confirmadas não foi validada.');
  error.code = 'DASHBOARD_AUDIT_PARTITION_INVALID';
  throw error;
}
function requireValue(value) { if (!value) invalid(); }
function count(value) { requireValue(Number.isSafeInteger(value) && value >= 0); return value; }
function add(a, b) { return count(count(a) + count(b)); }
function metrics(value) {
  requireValue(value?.version === 1 && Array.isArray(value.entries) && Array.isArray(value.cutting)
    && value.coverage && Array.isArray(value.warnings) && value.warnings.length >= 2
    && value.warnings.every(item => typeof item === 'string' && item.length));
  requireValue(Object.keys(value.coverage).sort().join('/') === [...countKeys, 'edge_meters', 'actual_sheet_count'].sort().join('/'));
  countKeys.forEach(key => count(value.coverage[key]));
  requireValue(value.coverage.actual_sheet_count === null);
  return value;
}

export function validateDashboardBatchManifest(value, range, sectorId) {
  requireValue(value?.version === 2 && value.contract === DASHBOARD_BATCH_CONTRACT
    && value.ordering === 'unicode-codepoint/1' && value.from === range.from && value.to === range.to
    && uuid(value.sector_id) && (!sectorId || value.sector_id === sectorId)
    && digest(value.source_snapshot) && Array.isArray(value.batches));
  const empty = metrics(value.empty);
  requireValue(empty.from === range.from && empty.to === range.to && empty.entries.length === 0
    && empty.cutting.length === 0 && empty.source === 'official_missing_csv'
    && empty.coverage.edge_meters === null && empty.warnings.length === 2);
  countKeys.forEach(key => requireValue(empty.coverage[key] === 0));
  const seen = new Set();
  for (const batch of value.batches) {
    requireValue(uuid(batch?.id) && digest(batch.scope) && !seen.has(batch.id));
    seen.add(batch.id);
  }
  return value;
}

export function assertDashboardBatchSnapshot(before, after) {
  if (before.source_snapshot !== after.source_snapshot || before.sector_id !== after.sector_id
    || JSON.stringify(before.batches) !== JSON.stringify(after.batches)) {
    const error = new Error('A base das baixas foi atualizada durante a consulta. Atualize novamente.');
    error.code = '40001';
    throw error;
  }
}

export function assertDashboardBatchScope(expected, part) {
  if (part?.scope_token !== expected.scope) {
    const error = new Error('O acesso aos lotes mudou durante a consulta das baixas confirmadas.');
    error.code = '40001'; throw error;
  }
}

// The API supplies PostgreSQL NUMERIC as decimal text for the one summed measure.
// Round to a JS number only after summing, preserving unknown versus known zero.
function sumDecimal(values) {
  let units = 0n, scale = 0, known = false;
  for (const value of values) {
    if (value === null) continue;
    requireValue(typeof value === 'string' && value.length <= 120 && /^\d+(?:\.\d+)?$/.test(value));
    const [whole, fraction = ''] = value.split('.');
    const nextScale = fraction.length;
    if (nextScale > scale) { units *= 10n ** BigInt(nextScale - scale); scale = nextScale; }
    units += BigInt(whole + fraction) * 10n ** BigInt(scale - nextScale);
    known = true;
  }
  if (!known) return null;
  const digits = units.toString().padStart(scale + 1, '0');
  const result = Number(scale ? `${digits.slice(0, -scale)}.${digits.slice(-scale)}` : digits);
  requireValue(Number.isFinite(result) && result >= 0);
  return result;
}
function compareText(a, b) {
  a = String(a); b = String(b);
  let i = 0, j = 0;
  while (i < a.length && j < b.length) {
    const left = a.codePointAt(i), right = b.codePointAt(j);
    if (left !== right) return left < right ? -1 : 1;
    i += left > 65535 ? 2 : 1; j += right > 65535 ? 2 : 1;
  }
  return i < a.length ? 1 : j < b.length ? -1 : 0;
}
function compareField(a, b, numeric = false) {
  if (a === null || a === undefined) return b === null || b === undefined ? 0 : 1;
  if (b === null || b === undefined) return -1;
  return numeric ? Number(a) - Number(b) : compareText(a, b);
}
const entryOrder = (a, b) => compareText(a.date, b.date) || compareText(a.hour, b.hour) || compareText(a.id, b.id);
const cuttingFields = ['date', 'hour', 'batch_id', 'lot_id', 'material', 'thickness_mm', 'sheet_width_mm', 'sheet_height_mm', 'source', 'date_basis'];
function cuttingOrder(a, b) {
  for (const key of cuttingFields) {
    const value = compareField(a[key], b[key], ['thickness_mm', 'sheet_width_mm', 'sheet_height_mm'].includes(key));
    if (value) return value;
  }
  return 0;
}

export function mergeDashboardBatchMetrics(manifest, parts) {
  requireValue(parts.length === manifest.batches.length);
  const coverage = { ...manifest.empty.coverage }, entries = [], cutting = [], decimals = [];
  const sourceTotals = new Map(), presence = new Set(), entryIds = new Set(), cuttingIds = new Set(), received = new Set();
  let adminWarning;
  const extraWarnings = new Map();
  for (const part of parts) {
    const expected = manifest.batches.find(item => item.id === part?.batch_id);
    requireValue(expected && !received.has(expected.id) && part.version === 2 && part.contract === manifest.contract
      && part.from === manifest.from && part.to === manifest.to && part.sector_id === manifest.sector_id);
    assertDashboardBatchScope(expected, part);
    received.add(expected.id);
    const value = metrics(part.metrics);
    requireValue(value.from === manifest.from && value.to === manifest.to && Array.isArray(part.observed_sources)
      && new Set(part.observed_sources).size === part.observed_sources.length && part.observed_sources.every(kind => kinds.includes(kind)));
    if (!part.observed_sources.length) requireValue(value.entries.length === 0 && value.cutting.length === 0
      && countKeys.every(key => value.coverage[key] === 0) && value.coverage.edge_meters === null);
    for (const kind of part.observed_sources) presence.add(kind);
    for (const row of value.entries) {
      requireValue(row.batch_id === expected.id && row.sector_id === manifest.sector_id && typeof row.id === 'string' && row.id && !entryIds.has(row.id)
        && row.date >= manifest.from && row.date <= manifest.to);
      entryIds.add(row.id); entries.push(row);
    }
    for (const row of value.cutting) {
      const key = JSON.stringify(cuttingFields.map(field => row[field] ?? null));
      requireValue(row.batch_id === expected.id && !cuttingIds.has(key) && row.date >= manifest.from && row.date <= manifest.to);
      cuttingIds.add(key); cutting.push(row);
    }
    for (const key of countKeys) coverage[key] = add(coverage[key], value.coverage[key]);
    requireValue(part.edge_meters_decimal === null || typeof part.edge_meters_decimal === 'string');
    requireValue((part.edge_meters_decimal === null) === (value.coverage.edge_meters === null));
    if (part.edge_meters_decimal !== null) requireValue(Number(part.edge_meters_decimal) === value.coverage.edge_meters);
    decimals.push(part.edge_meters_decimal);
    if (part.observed_sources.includes('admin_confirmation')) adminWarning ??= value.warnings[0];
    requireValue(value.warnings[1] === manifest.empty.warnings[1]);
    let warningIndex = 2;
    for (const key of ['edge_unmeasured_pieces', 'ambiguous_manual_pieces', 'unmapped_stage_operations']) {
      if (value.coverage[key] > 0) {
        const warning = value.warnings[warningIndex++]; requireValue(typeof warning === 'string' && warning.length);
        if (extraWarnings.has(key)) requireValue(extraWarnings.get(key) === warning);
        extraWarnings.set(key, warning);
      }
    }
    requireValue(warningIndex === value.warnings.length);
    const breakdown = value.source_breakdown || (part.observed_sources.includes('official_csv') ? [{
      source: 'official_missing_csv', source_kind: 'official_csv', date_basis: 'reconciliation_completed_at',
      ...Object.fromEntries(sourceKeys.map(key => [key, value.coverage[key]])),
    }] : []);
    requireValue(Array.isArray(breakdown) && breakdown.length === part.observed_sources.length);
    const seenSources = new Set();
    for (const source of breakdown) {
      requireValue(part.observed_sources.includes(source?.source_kind) && !seenSources.has(source.source_kind));
      requireValue(source.source === (source.source_kind === 'admin_confirmation' ? 'admin_production_confirmation' : 'official_missing_csv')
        && source.date_basis === (source.source_kind === 'admin_confirmation' ? 'administrative_piece_processed_at' : 'reconciliation_completed_at'));
      seenSources.add(source.source_kind);
      const total = sourceTotals.get(source.source_kind) || { ...source, ...Object.fromEntries(sourceKeys.map(key => [key, 0])) };
      for (const key of sourceKeys) total[key] = add(total[key], source[key]);
      sourceTotals.set(source.source_kind, total);
    }
  }
  coverage.edge_meters = sumDecimal(decimals);
  const admin = presence.has('admin_confirmation'), csv = presence.has('official_csv');
  const result = { ...manifest.empty, entries: entries.sort(entryOrder), cutting: cutting.sort(cuttingOrder), coverage,
    source: admin ? csv ? 'mixed_external_completion' : 'admin_production_confirmation' : 'official_missing_csv',
    date_basis: admin ? csv ? 'audited_external_event_time' : 'administrative_piece_processed_at' : 'reconciliation_completed_at',
    warnings: [admin ? adminWarning : manifest.empty.warnings[0], manifest.empty.warnings[1],
      ...['edge_unmeasured_pieces', 'ambiguous_manual_pieces', 'unmapped_stage_operations'].filter(key => coverage[key] > 0).map(key => extraWarnings.get(key))] };
  if (admin) result.source_breakdown = [...sourceTotals.values()].sort((a, b) => compareText(a.source_kind, b.source_kind));
  return result;
}
