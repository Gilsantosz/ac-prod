// Dados sintéticos da Coleta, do Modo Foco e da consulta de peças. Nada sai para a rede: todo o Supabase é respondido aqui.
import { sectorFixture } from './sector-fixture';

const CELL = { id: '10000000-0000-4000-8000-000000000201', name: 'Usinagem' };
const MACHINE = { id: '10000000-0000-4000-8000-000000000301', name: 'Nanxing 1' };
const USER = { id: '10000000-0000-4000-8000-000000000001', email: 'usinagem@example.invalid' };
const LOT = { batch: '10000000-0000-4000-8000-000000000401', id: '10000000-0000-4000-8000-000000000501', order: '10000000-0000-4000-8000-000000000601' };
const id = n => `20000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

const PIECES = [
  ['Lateral direita', 700, 350, 18, 'LD700A', 'LD700B', 'in_progress'],
  ['Lateral esquerda', 700, 350, 18, 'LE700A', 'LE700B', 'in_progress'],
  ['Base inferior', 864, 560, 18, 'BI864A', null, 'completed'],
  ['Prateleira fixa', 864, 330, 15, 'PF864A', null, 'in_progress'],
  ['Frente de gaveta', 896, 176, 18, null, null, 'rejected'],
  ['Travessa frontal', 864, 90, 18, 'TF864A', null, 'pending'],
].map(([piece_name, length, width, thickness, a, b, status], index) => ({
  id: id(index + 1), piece_uid: String(58024176 - index), traceability_code: String(58024176 - index), piece_code: a,
  piece_name, description: piece_name.toUpperCase(), material: 'MDF Branco TX', color: 'Branco', length, width, height: null, thickness,
  machining_side_a: a, machining_side_b: b, machining_code: null, lot_id: LOT.id, production_order_id: LOT.order, pcp_import_batch_id: LOT.batch,
  customer_name: 'Casa Modelo', order_number: '143352', general_lot_code: '26072640', environment: 'Cozinha', status, quantity: 1,
  current_stage: 'cnc', route_steps: ['cut', 'edge', 'cnc', 'separation'], completed_steps: ['cut', 'edge'], is_replacement: false, is_active: true,
  matched_measure_orientation: null, matched_fields: [],
}));

const READINGS = Array.from({ length: 34 }, (_, index) => {
  const piece = PIECES[index % PIECES.length];
  const status = ['approved', 'approved', 'duplicated', 'approved', 'rejected', 'approved', 'blocked'][index % 7];
  return {
    id: `reading-${index}`, event_id: `reading-${index}`, piece_id: piece.id, raw_value: String(58024176 - index), traceability_code: String(58024176 - index),
    event_status: status, reading_status: status, created_at: new Date(Date.now() - index * 47 * 60_000).toISOString(), piece_name: piece.piece_name,
    cell_name: CELL.name, shift: '1º Turno', pcp_batch_name: '26072640', lot_code: '143352', order_number: '143352', client_name: 'Casa Modelo',
    operator_name: index % 3 ? 'Ana Souza' : 'Bruno Lima', machine_name: MACHINE.name, route_steps: [], completed_steps: [],
  };
});

export async function installCollectionBackend(page, { settings = {}, history = READINGS } = {}) {
  const state = { logins: 0, logouts: 0, searches: [], saved: null, exitMinutes: 30, ...settings };
  const user = { ...USER, aud: 'authenticated', role: 'authenticated', user_metadata: {}, app_metadata: { provider: 'email' }, created_at: new Date().toISOString() };
  const profile = { ...USER, name: 'Posto Usinagem', role: state.role || 'operator', cell: CELL.name, active: true, permissions: {} };
  const settingsRow = () => ({ id: 'session', default_timeout_minutes: 30, warning_seconds: 60, role_timeouts: {}, cell_timeouts: {}, sectors: [],
    collection_exit_minutes: state.exitMinutes, version: 3, updated_at: new Date().toISOString() });
  const encode = value => Buffer.from(JSON.stringify(value)).toString('base64url');
  const token = `${encode({ alg: 'HS256', typ: 'JWT' })}.${encode({ sub: USER.id, role: 'authenticated', exp: Math.floor(Date.now() / 1000) + 7200 })}.x`;
  await page.routeWebSocket('**supabase.co/**', socket => socket.close());
  await page.route('**://*.supabase.co/**', async route => {
    const request = route.request();
    const url = new URL(request.url());
    const name = url.pathname.split('/').pop().replace(/^ws_data_/, '');
    const wantsObject = request.headers().accept?.includes('object+json');
    const json = (data, status = 200) => route.fulfill({ status, contentType: 'application/json',
      headers: { 'content-range': Array.isArray(data) ? `0-${Math.max(0, data.length - 1)}/${data.length}` : '0-0/1', 'access-control-expose-headers': 'content-range' },
      body: request.method() === 'HEAD' || data == null ? '' : JSON.stringify(data) });
    const rows = list => {
      const filtered = list.filter(row => [...url.searchParams].every(([key, value]) => value.startsWith('eq.') && key in row ? String(row[key]) === value.slice(3)
        : value.startsWith('in.(') && key in row ? value.slice(4, -1).split(',').map(item => item.replaceAll('"', '')).includes(String(row[key])) : true));
      return json(wantsObject ? filtered[0] || null : filtered);
    };
    const workspace = sectorFixture(url.pathname, CELL);
    if (workspace !== undefined) return json(workspace);
    if (url.pathname.endsWith('/auth/v1/token')) return json({ access_token: token, token_type: 'bearer', expires_in: 7200, expires_at: Math.floor(Date.now() / 1000) + 7200, refresh_token: 'refresh', user });
    if (url.pathname.endsWith('/auth/v1/user')) return json(user);
    if (url.pathname.endsWith('/auth/v1/logout')) return json(null, 204);
    if (url.pathname.includes('/functions/v1/')) return json({ success: true });
    const body = () => request.postDataJSON() || {};
    switch (name) {
      case 'profiles': return json(wantsObject ? profile : [profile]);
      case 'system_settings': return json(wantsObject ? settingsRow() : [settingsRow()]);
      case 'save_system_settings': state.saved = body().p_settings; state.exitMinutes = state.saved.collection_exit_minutes; return json({ ...settingsRow(), version: 4 });
      case 'cells': return json([{ ...CELL, active: true, shift_hours: { shift1: 8, shift2: 8, shift3: 8 }, notes: '' }]);
      case 'production_machines': return json([{ ...MACHINE, station_name: CELL.name, cell_name: CELL.name, cell_id: CELL.id, active: true }]);
      case 'operator_login_v2': state.logins += 1; return json({ success: true, session_id: `session-${state.logins}`, session_token: `token-${state.logins}`,
        expires_at: new Date(Date.now() + 8 * 3600_000).toISOString(), operator: { id: id(900), name: 'Ana Souza', login_name: 'ana', registration_masked: '***01', shift: '1º Turno',
          primary_cell_id: CELL.id, primary_machine_id: MACHINE.id, cells: [{ ...CELL, is_primary: true }], machines: [{ ...MACHINE, cell_id: CELL.id, cell_name: CELL.name, is_primary: true }] } });
      case 'set_operator_session_context': return json({ success: true, cell_name: CELL.name, machine_name: MACHINE.name });
      case 'logout_operator_session': state.logouts += 1; return json({ success: true });
      case 'heartbeat_operator_session': return json({ success: true, expires_at: new Date(Date.now() + 8 * 3600_000).toISOString() });
      case 'get_collection_pipeline_flags_v3': return json({ collection_pipeline_v3_ingress: { enabled: false }, collection_pipeline_v3_broadcast: { enabled: false } });
      case 'get_collection_dashboard_snapshot_v2': return json({ state_version: 'v1', lot_kpis: { expected: 2113, approved: 1476, rejected: 12, pending: 625, rework: 4, replacement: 3 },
        active_context: { cell_id: CELL.id, cell_name: CELL.name, machine_id: MACHINE.id, active_pcp_import_batch_id: LOT.batch, active_general_lot_code: '26072640', active_lot_id: LOT.id, active_lot_code: '143352', customer_name: 'Casa Modelo', progress_percent: 69.8 },
        active_general_lots: [{ id: LOT.batch, general_lot_code: '26072640', lot_id: LOT.id, lot_code: '143352', customer_name: 'Casa Modelo', progress_percent: 69.8 }] });
      case 'get_collection_history': { const { p_status: status, p_limit: limit = 50, p_offset: offset = 0 } = body(); return json(history.filter(row => !status || row.event_status === status).slice(offset, offset + limit)); }
      case 'get_collection_history_count': { const { p_status: status } = body(); return json(history.filter(row => !status || row.event_status === status).length); }
      case 'get_operator_shift_kpis_v2': return json({ approved: 186, rejected: 5, blocked: 3, shift_goal: 420 });
      case 'search_mobile_pieces_v1': {
        const { p_query: query, p_filters: filters } = body();
        state.searches.push({ query, filters });
        const text = row => [row.piece_name, row.traceability_code, row.machining_side_a, row.machining_side_b, row.general_lot_code, row.order_number].join(' ').toLowerCase();
        const found = PIECES.filter(row => (!query || text(row).includes(query.toLowerCase()))
          && (!filters.name || row.piece_name.toLowerCase().includes(filters.name.toLowerCase())) && (!filters.lot || row.general_lot_code.includes(filters.lot))
          && (!filters.order || row.order_number.includes(filters.order)) && (!filters.machining || text(row).includes(filters.machining.toLowerCase()))
          && (!filters.traceability || row.traceability_code.includes(filters.traceability))
          && (!filters.measure_search || [row.length, row.width, row.thickness].join('x').startsWith(filters.measure_search.replace('mm', ''))));
        const exact = found.find(row => [query, filters.traceability].includes(row.traceability_code));
        return json({ sector_id: 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', rows: (exact ? [exact] : found).map(({ quantity: _quantity, ...row }) => ({ ...row, matched_fields: row === exact || exact?.id === row.id ? ['traceability_code'] : [] })),
          has_more: false, match_kind: exact ? 'exact_identifier' : 'candidates', exact_piece_id: exact?.id || null });
      }
      case 'record_client_activity_v1': return json({ id: body().p_event?.id, confirmed: true });
      case 'can_view_order_consultation': return json(true);
      case 'list_order_consultation_lots_v1': return json([{ kind: 'general_lot', id: LOT.batch, code: '26072640', context: 'Casa Modelo · plano_26072640.csv', created_at: new Date().toISOString() }]);
      case 'active_traceability_pieces': case 'production_pieces': return rows(PIECES);
      case 'production_lots': return rows([{ id: LOT.id, lot_code: '143352', order_number: '143352', customer_name: 'Casa Modelo', production_order_id: LOT.order, pcp_import_batch_id: LOT.batch, general_lot_code: '26072640' }]);
      case 'production_orders': return rows([{ id: LOT.order, order_code: '143352', order_number: '143352', customer_name: 'Casa Modelo' }]);
      case 'pcp_order_load_assignments': return rows(settings.load === null ? [] : [{ batch_id: LOT.batch, order_number: '143352', load_code: '158204' }]);
      case 'promob_import_batches': return rows([{ id: LOT.batch, general_lot_code: '26072640', file_name: 'plano_26072640.csv' }]);
      default: return json(['GET', 'HEAD'].includes(request.method()) ? (wantsObject ? null : []) : {});
    }
  });
  return state;
}

export const COLLECTION_USER = USER;
