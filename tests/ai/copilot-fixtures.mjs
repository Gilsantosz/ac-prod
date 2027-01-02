// Mini-banco FICTÍCIO para a bateria do Copilot: imita o PostgREST (filtros eq,
// neq, gt/gte/lt/lte, in, is, ilike, and, order, limit, offset, count) e as RPCs
// que as ferramentas usam. Nenhum dado real: códigos, clientes e operadores são
// inventados, no formato dos reais (lote geral 5 dígitos, pedido 6, carga 6, peça 8).
export const SECTOR = '11111111-1111-4111-8111-111111111111';
const DB = 'https://srv2241651.hstgr.cloud';

const uuid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const brtDate = (now, days = 0) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit' })
  .format(new Date(now.getTime() - days * 86400000));
const minutesBefore = (now, minutes) => new Date(now.getTime() - minutes * 60000).toISOString();
// "Hoje" em Brasília: recua até `minutes`, sem atravessar a meia-noite local (o CI roda a qualquer hora).
const todayBefore = (now, minutes) => {
  const midnight = new Date(`${brtDate(now)}T00:00:00-03:00`).getTime();
  return new Date(Math.max(now.getTime() - minutes * 60000, Math.min(midnight + 60000, now.getTime()))).toISOString();
};

/** Dados fictícios relativos a `now` (hoje, ontem e últimos dias no horário de Brasília). */
export function buildFixtures(now = new Date()) {
  const cells = ['Corte', 'Bordo', 'Usinagem CNC', 'Embalagem', 'Expedição'].map((name, index) => ({ id: uuid(100 + index), name, active: true }));
  const daily = { Corte: ['sheets', 85, 92], Bordo: ['meters', 1840, 2010], 'Usinagem CNC': ['pieces', 640, 700], Embalagem: ['pieces', 410, 380], 'Expedição': ['covers', 12, 15] };
  const entries = []; let id = 1;
  for (let day = 0; day < 10; day++) {
    for (const [cell, [unit, today, yesterday]] of Object.entries(daily)) {
      const total = day === 0 ? today : day === 1 ? yesterday : Math.round(yesterday * (0.8 + (day % 4) * 0.1));
      for (const [shift, share] of [['1º Turno', 0.6], ['2º Turno', 0.4]]) {
        entries.push({ id: id++, date: brtDate(now, day), hour: 10, shift, cell, produced: Math.round(total * share), realized_quantity: Math.round(total * share), metric_unit: unit,
          scrap: cell === 'Usinagem CNC' && day < 2 ? 3 : 0, is_rework: false, approval_status: 'valid', source: 'collection_fabric_v3', entry_mode: 'automatic', is_manual: false,
          operator_name_snapshot: null, lot_code: null, order_number: null, created_at: minutesBefore(now, day * 1440 + (shift === '1º Turno' ? 240 : 30)) });
      }
    }
  }
  entries.push({ id: id++, date: brtDate(now, 0), hour: 9, shift: '1º Turno', cell: 'Embalagem', produced: 50, realized_quantity: 50, metric_unit: 'pieces', approval_status: 'cancelled', source: 'manual_daily_report', entry_mode: 'manual', is_manual: true, created_at: minutesBefore(now, 300) });
  const goals = [];
  for (let day = 0; day < 10; day++) {
    goals.push({ date: brtDate(now, day), shift: '1º Turno', cell_name: 'Usinagem CNC', metric_unit: 'pieces', target: 420 }, { date: brtDate(now, day), shift: '2º Turno', cell_name: 'Usinagem CNC', metric_unit: 'pieces', target: 300 },
      { date: brtDate(now, day), shift: '1º Turno', cell_name: 'Embalagem', metric_unit: 'pieces', target: 300 }, { date: brtDate(now, day), shift: '2º Turno', cell_name: 'Embalagem', metric_unit: 'pieces', target: 200 });
  }
  const occurrences = [
    { id: 1, date: brtDate(now, 0), shift: '1º Turno', cell: 'Corte', reason: 'Troca de serra', reason_category: 'setup', duration_minutes: 35, status: 'resolved', created_at: minutesBefore(now, 200) },
    { id: 2, date: brtDate(now, 0), shift: '1º Turno', cell: 'Usinagem CNC', reason: 'Falta de material', reason_category: 'material', duration_minutes: 50, status: 'resolved', created_at: minutesBefore(now, 150) },
    { id: 3, date: brtDate(now, 2), shift: '2º Turno', cell: 'Bordo', reason: 'Manutenção corretiva', reason_category: 'maintenance', duration_minutes: 95, status: 'resolved', created_at: minutesBefore(now, 3000) },
  ];
  const nonconformities = [
    { id: 1, nc_code: 'NC-0091', cell_name: 'Usinagem CNC', defect_name: 'Furação fora de posição', quantity: 6, status: 'open', created_at: todayBefore(now, 120) },
    { id: 2, nc_code: 'NC-0090', cell_name: 'Bordo', defect_name: 'Fita descolando', quantity: 4, status: 'closed', created_at: minutesBefore(now, 2900) },
  ];
  const scans = [
    { id: 1, created_at: minutesBefore(now, 7), occurred_at: minutesBefore(now, 7), cell_name: 'Embalagem', operator_name_snapshot: 'Operador Teste A', station_name: 'EMB-01', piece_code: '00770012', lot_code: '900102', general_lot_code: '90010', order_number: '900102', customer_name: 'Cliente Fictício Alfa', status: 'processed', result_status: 'accepted' },
    { id: 2, created_at: minutesBefore(now, 9), occurred_at: minutesBefore(now, 9), cell_name: 'Usinagem CNC', operator_name_snapshot: 'Operador Teste B', station_name: 'CNC-02', piece_code: '00770031', lot_code: '900103', general_lot_code: '90010', order_number: '900103', customer_name: 'Cliente Fictício Beta', status: 'processed', result_status: 'accepted' },
    { id: 3, created_at: minutesBefore(now, 95), occurred_at: minutesBefore(now, 95), cell_name: 'Corte', operator_name_snapshot: 'Operador Teste C', station_name: 'COR-01', piece_code: '00770044', lot_code: '900104', general_lot_code: '90011', order_number: '900104', customer_name: 'Cliente Fictício Gama', status: 'processed', result_status: 'accepted' },
  ];
  const batches = [
    { id: uuid(1), general_lot_code: '90010', status: 'processed', total_parts: 1200, completed_parts: 1080, pending_parts: 120, progress_percent: 90, documented_missing_parts: 2, production_archived: false, created_at: minutesBefore(now, 6 * 1440) },
    { id: uuid(2), general_lot_code: '90011', status: 'processed', total_parts: 900, completed_parts: 315, pending_parts: 585, progress_percent: 35, documented_missing_parts: 0, production_archived: false, created_at: minutesBefore(now, 3 * 1440) },
    { id: uuid(3), general_lot_code: '90012', status: 'processed', total_parts: 640, completed_parts: 32, pending_parts: 608, progress_percent: 5, documented_missing_parts: 0, production_archived: false, created_at: minutesBefore(now, 1 * 1440) },
  ];
  const lots = [
    { id: uuid(11), lot_code: '900102', general_lot_code: null, order_number: '900102', customer_name: 'Cliente Fictício Alfa', pcp_import_batch_id: uuid(1), status: 'in_progress', current_stage: 'edge' },
    { id: uuid(12), lot_code: '900103', general_lot_code: null, order_number: '900103', customer_name: 'Cliente Fictício Beta', pcp_import_batch_id: uuid(1), status: 'in_progress', current_stage: 'cut' },
    { id: uuid(13), lot_code: '900104', general_lot_code: null, order_number: '900104', customer_name: 'Cliente Fictício Gama', pcp_import_batch_id: uuid(2), status: 'planned', current_stage: 'cut' },
  ];
  const loads = [
    { batch_id: uuid(1), order_number: '900102', load_code: '880001', updated_at: minutesBefore(now, 3000) },
    { batch_id: uuid(1), order_number: '900103', load_code: '880001', updated_at: minutesBefore(now, 3000) },
    { batch_id: uuid(2), order_number: '900104', load_code: '880002', updated_at: minutesBefore(now, 2000) },
  ];
  const pieces = []; let pieceId = 1;
  const addPieces = (lot, count, status, stage, extra = {}) => { for (let i = 0; i < count; i++) pieces.push({ id: uuid(1000 + pieceId), lot_id: lot, traceability_code: String(770000 + pieceId).padStart(8, '0'), status, current_stage: stage, is_active: true, is_replacement: false, is_blocked: false, ...extra }), pieceId++; };
  addPieces(uuid(11), 40, 'completed', 'Concluída'); addPieces(uuid(11), 6, 'planned', 'edge'); addPieces(uuid(11), 2, 'replacement_requested', 'cut', { is_replacement: true });
  addPieces(uuid(12), 30, 'completed', 'Concluída'); addPieces(uuid(12), 12, 'planned', 'cut'); addPieces(uuid(12), 1, 'planned', 'cut', { is_blocked: true });
  addPieces(uuid(13), 5, 'completed', 'Concluída'); addPieces(uuid(13), 25, 'planned', 'cut');
  const replacements = [
    ...Array.from({ length: 7 }, (_, i) => ({ id: uuid(2000 + i), replacement_code: `REP-T-${100 + i}`, status: 'requested', reason: i < 4 ? 'Peça danificada no manuseio' : 'Peça retida em alerta MES', origin_cell_name: i < 3 ? 'Usinagem CNC' : 'Bordo', general_lot_code: i < 5 ? '90010' : '90011', order_number: i < 5 ? '900102' : '900104', created_at: minutesBefore(now, 60 * (i + 1)) })),
    ...Array.from({ length: 20 }, (_, i) => ({ id: uuid(2100 + i), replacement_code: `REP-T-${200 + i}`, status: 'completed', reason: 'Peça danificada no manuseio', origin_cell_name: 'Corte', general_lot_code: '90010', created_at: minutesBefore(now, 3000 + i) })),
  ];
  const alerts = [
    { id: 1, message: 'Peça parada há mais de 48 h na Usinagem CNC', severity: 'high', cell: 'Usinagem CNC', resolved: false, occurrence_count: 3, last_detected_at: minutesBefore(now, 15) },
    { id: 2, message: 'Leitura duplicada na Embalagem', severity: 'warning', cell: 'Embalagem', resolved: false, occurrence_count: 1, last_detected_at: minutesBefore(now, 40) },
    { id: 3, message: 'Sequência de etapas violada no Bordo', severity: 'critical', cell: 'Bordo', resolved: false, occurrence_count: 2, last_detected_at: minutesBefore(now, 70) },
    { id: 4, message: 'Alerta antigo já tratado', severity: 'high', cell: 'Corte', resolved: true, occurrence_count: 1, last_detected_at: minutesBefore(now, 5000) },
  ];
  const operators = [
    { id: uuid(300), name: 'Operador Teste A', role: 'operator', active: true, primary_cell: 'Embalagem', shift: '1º Turno' },
    { id: uuid(301), name: 'Operador Teste B', role: 'operator', active: true, primary_cell: 'Usinagem CNC', shift: '1º Turno' },
    { id: uuid(302), name: 'Operador Teste C', role: 'operator', active: true, primary_cell: 'Corte', shift: '2º Turno' },
    { id: uuid(303), name: 'Operador Teste D', role: 'operator', active: false, primary_cell: 'Corte', shift: '1º Turno' },
  ];
  const piecesForSearch = [
    { id: uuid(1001), traceability_code: '00770001', piece_uid: '00770001', piece_name: 'LATERAL ESQ', material: 'MDF 18mm', color: 'Branco TX', width: 700, height: 550, thickness: 18,
      order_number: '900102', general_lot_code: '90010', customer_name: 'Cliente Fictício Alfa', route_steps: ['cut', 'edge', 'cnc', 'packaging'], completed_steps: ['cut', 'edge'], status: 'in_progress', current_stage: 'cnc' },
  ];
  return {
    tables: { sectors: [{ id: SECTOR, name: 'LSM', active: true }], sector_profiles: [{ sector_id: SECTOR, profile_id: 'eval-user' }], sector_cells: cells.map((cell) => ({ sector_id: SECTOR, cell_id: cell.id })), cells,
      production_entries: entries, production_daily_goals: goals, occurrences, quality_nonconformities: nonconformities, production_collection_events: scans,
      promob_import_batches: batches, production_lots: lots, pcp_order_load_assignments: loads, production_pieces: pieces, replacement_orders: replacements, alert_logs: alerts, operators },
    piecesForSearch,
    lotsRpc: batches.map((batch) => ({ kind: 'general_lot', id: batch.id, code: batch.general_lot_code, context: '', created_at: batch.created_at })),
  };
}

// ---------------------------------------------------------------- filtros PostgREST
function splitTop(text) {
  const parts = []; let depth = 0; let current = ''; let quoted = false;
  for (const char of text) {
    if (char === '"') quoted = !quoted;
    if (!quoted && char === '(') depth++;
    if (!quoted && char === ')') depth--;
    if (!quoted && char === ',' && depth === 0) { parts.push(current); current = ''; } else current += char;
  }
  if (current) parts.push(current);
  return parts;
}
const listOf = (text) => splitTop(text.replace(/^\(|\)$/g, '')).map((item) => item.trim().replace(/^"|"$/g, ''));
function compare(a, b) {
  if (a == null) return null;
  const da = Date.parse(a); const db = Date.parse(b);
  if (/\d{4}-\d{2}-\d{2}/.test(String(a)) && /\d{4}-\d{2}-\d{2}/.test(String(b)) && Number.isFinite(da) && Number.isFinite(db)) {
    // Datas sem hora comparam como texto (AAAA-MM-DD); com hora, como instante.
    return String(a).length <= 10 && String(b).length <= 10 ? String(a).localeCompare(String(b)) : da - db;
  }
  if (Number.isFinite(Number(a)) && Number.isFinite(Number(b))) return Number(a) - Number(b);
  return String(a).localeCompare(String(b));
}
function test(row, column, expression) {
  const dot = expression.indexOf('.');
  const op = expression.slice(0, dot); const value = expression.slice(dot + 1);
  const cell = row[column];
  switch (op) {
    case 'eq': return cell != null && String(cell) === value;
    case 'neq': return cell != null && String(cell) !== value;
    case 'gt': return compare(cell, value) > 0;
    case 'gte': return compare(cell, value) >= 0;
    case 'lt': return compare(cell, value) < 0;
    case 'lte': return compare(cell, value) <= 0;
    case 'in': return cell != null && listOf(value).includes(String(cell));
    case 'is': return value === 'null' ? cell == null : String(cell) === value;
    case 'ilike': case 'like': {
      const pattern = new RegExp(`^${value.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/%/g, '.*')}$`, op === 'ilike' ? 'i' : '');
      return cell != null && pattern.test(String(cell));
    }
    case 'not': return !test(row, column, value);
    default: throw new Error(`operador não suportado no mock: ${op}`);
  }
}
function applyFilters(rows, params) {
  const reserved = new Set(['select', 'order', 'limit', 'offset', 'and', 'or']);
  let out = rows;
  for (const [key, value] of params) {
    if (key === 'and') {
      for (const clause of listOf(value)) { const [column, ...rest] = clause.split('.'); out = out.filter((row) => test(row, column, rest.join('.'))); }
    } else if (!reserved.has(key)) out = out.filter((row) => test(row, key, value));
  }
  const order = params.get('order');
  if (order) {
    const keys = order.split(',').map((item) => item.split('.'));
    out = [...out].sort((a, b) => { for (const [column, dir = 'asc'] of keys) { const result = compare(a[column], b[column]) ?? (a[column] == null ? 1 : -1); if (result) return dir === 'desc' ? -result : result; } return 0; });
  }
  return out;
}
const project = (rows, select) => (!select || select === '*' ? rows : rows.map((row) => Object.fromEntries(select.split(',').map((column) => [column, row[column] ?? null]))));

/**
 * fetch falso: autenticação, perfis, tabelas, RPCs e a descoberta. `log` recebe cada leitura.
 * Qualquer método diferente de GET no banco é erro (as ferramentas só leem).
 */
export function fixtureFetch({ now = new Date(), profile = { id: 'eval-user', role: 'admin', active: true, permissions: {} }, log = () => {} } = {}) {
  const data = buildFixtures(now);
  return async (url, options = {}) => {
    const parsed = new URL(String(url));
    if (!String(url).startsWith(`${DB}/`)) throw new Error(`host fora do banco: ${parsed.host}`);
    if ((options.method || 'GET') !== 'GET') throw new Error('o banco só pode ser lido (GET)');
    log({ path: parsed.pathname, query: Object.fromEntries(parsed.searchParams) });
    if (parsed.pathname === '/auth/v1/user') return Response.json({ id: profile.id });
    const name = parsed.pathname.split('/').pop();
    if (name === 'profiles') return Response.json([profile]);
    if (parsed.pathname.includes('/rpc/')) {
      if (name === 'can_view_order_consultation') return Response.json(true);
      if (name === 'list_order_consultation_lots_v1') return Response.json(data.lotsRpc);
      if (name === 'search_mobile_pieces_v1') {
        // Como a busca real: todas as palavras precisam bater (descrição, medida, código, pedido ou lote).
        const tokens = (parsed.searchParams.get('p_query') || '').toLowerCase().split(/\s+/).filter(Boolean);
        const hit = (row, token) => /^\d+(x\d+)+$/.test(token) ? `${row.width}x${row.height}x${row.thickness}`.startsWith(token)
          : [row.traceability_code, row.order_number, row.general_lot_code].includes(token) || String(row.traceability_code).includes(token)
            || [row.piece_name, row.material, row.color].some((value) => String(value || '').toLowerCase().includes(token.slice(0, Math.max(4, token.length - 2))));
        const rows = data.piecesForSearch.filter((row) => tokens.length && tokens.every((token) => hit(row, token)));
        return Response.json({ rows, has_more: false, exact_piece_id: rows.length === 1 ? rows[0].id : null, sector_id: SECTOR });
      }
      if (name === 'copilot_discover_v1') return Response.json({ relations: [], functions: [
        { name: 'get_replacement_kpis_v1', description: 'Indicadores das reposições (abertas, concluídas, tempo médio).', args: [], returns: 'jsonb' },
        { name: 'get_shift_center_summary_v1', description: 'Resumo do turno por célula numa data.', args: [{ name: 'p_date', type: 'date', required: false }], returns: 'jsonb' }] });
      if (name === 'get_replacement_kpis_v1') return Response.json({ abertas: 7, concluidas_30_dias: 20, tempo_medio_horas: 5.5 });
      if (name === 'get_shift_center_summary_v1') return Response.json({ data: parsed.searchParams.get('p_date'), celulas: [] });
      return Response.json({ message: 'função desconhecida no mock' }, { status: 404 });
    }
    const table = data.tables[name];
    if (!table) return Response.json({ message: `tabela desconhecida no mock: ${name}` }, { status: 404 });
    const filtered = applyFilters(table, parsed.searchParams);
    const offset = Number(parsed.searchParams.get('offset') || 0); const limit = Number(parsed.searchParams.get('limit') || 1000);
    const page = project(filtered.slice(offset, offset + limit), parsed.searchParams.get('select'));
    return Response.json(page, { headers: { 'Content-Range': `${page.length ? `${offset}-${offset + page.length - 1}` : '*'}/${filtered.length}` } });
  };
}
