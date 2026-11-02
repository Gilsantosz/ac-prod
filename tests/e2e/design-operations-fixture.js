import { pageInteractivityFixture } from './page-interactivity-fixture';
import { LSM, PCP_BATCH } from './pcp-fixture';
const lot = { id: 'design-lot', sector_id: LSM, is_active: true, lot_code: 'L1001', general_lot_code: '16001', status: 'in_progress', current_stage: 'edge', production_order_id: 'design-order', pcp_import_batch_id: PCP_BATCH, order_number: '2048', customer_name: 'Cliente sintético', total_quantity: 6, completed_quantity: 2 };
const pieces = Array.from({ length: 6 }, (_, index) => ({ id: `design-piece-${index}`, sector_id: LSM, piece_uid: `1234567${index}`, traceability_code: `1234567${index}`, piece_name: ['Lateral direita', 'Prateleira', 'Fundo', 'Porta', 'Base', 'Travessa'][index], description: 'Peça sintética de design', is_active: true, lot_id: lot.id, production_order_id: 'design-order', pcp_import_batch_id: PCP_BATCH, general_lot_code: '16001', order_number: '2048', customer_name: 'Cliente sintético', machining_side_a: 'PROG_A', machining_side_b: 'PROG_B', status: 'in_progress', current_stage: 'edge', route_steps: ['cut', 'edge', 'drill', 'cnc', 'joinery', 'separation', 'packaging'], completed_steps: ['cut'], length: 720, width: 450, thickness: 18, quantity: 1 }));
const reading = { id: 'design-reading', piece_id: pieces[0].id, lot_id: lot.id, tag_value: '12345670', step_name: 'cut', cell_name: 'Corte', machine_name: 'Serra 01', operator: 'Colaborador sintético', status: 'approved', quantity: 1, created_at: '2026-11-02T10:00:00Z' };

export async function operationDesignFixture(page, baseURL, theme, options) {
  await page.addInitScript(value => localStorage.setItem('theme', value), theme);
  const state = await pageInteractivityFixture(page, baseURL, options);
  await page.route('**/rest/v1/**', async route => {
    const request = route.request(), url = new URL(request.url()), name = url.pathname.split('/').pop().replace(/^ws_data_/, '');
    const json = value => route.fulfill({ contentType: 'application/json', headers: { 'content-range': Array.isArray(value) ? `0-${Math.max(0, value.length - 1)}/${value.length}` : '0-0/1', 'access-control-expose-headers': 'content-range' }, body: JSON.stringify(value) });
    const relation = name.replace(/^active_traceability_(lots|pieces)$/, 'production_$1');
    const tables = { production_lots: [lot], production_pieces: pieces, production_orders: [{ id: 'design-order', order_number: '2048', customer_name: 'Cliente sintético' }], production_stage_readings: [reading], lot_step_events: [{ id: 'design-event', lot_id: lot.id, event_type: 'start', step_name: 'Corte', created_at: reading.created_at, operator: reading.operator, notes: 'Lote iniciado na etapa de Corte.' }] };
    if (tables[relation] && request.method() === 'GET') {
      let rows = tables[relation].filter(row => [...url.searchParams.entries()].every(([key, value]) => {
        if (['select', 'order', 'offset', 'limit', 'or'].includes(key)) return true;
        if (value.startsWith('eq.')) return row[key] === undefined || String(row[key]) === value.slice(3);
        if (value.startsWith('in.(')) return value.slice(4, -1).split(',').includes(String(row[key]));
        if (value.startsWith('ilike.')) return String(row[key] || '').toLowerCase() === value.slice(6).replace(/\\([\\%_])/g, '$1').toLowerCase();
        return true;
      }));
      rows = rows.slice(Number(url.searchParams.get('offset') || 0), Number(url.searchParams.get('limit') || 500));
      return json(rows);
    }
    if (name === 'get_traceability_piece_groups_v1') return route.fulfill({ status: 404, contentType: 'application/json', body: JSON.stringify({ code: 'PGRST202', message: 'Synthetic backend uses table fallback' }) });
    if (name === 'get_replacement_kpis_v1') return json({ version: 1, complete: true, as_of: reading.created_at, total: 4, active: 3, closed: 1, requested: 1, approved: 1, inProduction: 1, underReview: 0, released: 0, cancelled: 0, completed: 1, delayed: 1, completedHours: 6.5, avgHours: 7 });
    if (name === 'get_external_packaging_history_v1') return json([]);
    if (name === 'can_view_order_consultation') return json(true);
    if (name === 'get_general_lot_consultation_v1') return json({ version: 1, complete: true, found: true, sector_id: LSM, batch_id: PCP_BATCH, as_of: reading.created_at, record: { id: PCP_BATCH, general_lot_code: '16001', file_name: 'synthetic.csv' }, lots: [lot], pieces, orders: [], batches: [{ id: PCP_BATCH, general_lot_code: '16001' }], piece_count: pieces.length });
    if (['get_external_packaging_v1', 'get_external_packaging_status_v2'].includes(name)) return json({ batch_id: PCP_BATCH, sector_id: LSM, lot_code: '16001', latest: null, active: null, history: [], rows: [], can_mutate: true });
    return route.fallback();
  });
  return state;
}
