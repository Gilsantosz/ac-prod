export const options = { actor: 'actor-a', cells: ['Corte', 'Bordo'], sector: { id: 'sector-a', name: 'LSM' },
  selection: { contactId: 'contact-a', date: '2026-11-16', shifts: ['1º Turno'], reportType: 'lot_progress' },
  reference: '2026-11-16T14:30:48Z' };

// Synthetic numbers only. One load crosses two lots, and the same order code
// exists in both lots; neither relationship may erase or duplicate a piece.
export function fixture() {
  return { schema_version: 'cometa_progress_v1', sector_id: 'sector-a', sector_name: 'LSM',
    source_updated_at: '2026-11-16T14:30:48Z', scope_cells: ['Bordo', 'Corte'], excluded_pending_batches: 0,
    lots: [{ batch_id: 'batch-a', general_lot_code: '27001', planned: 114, completed: 114 },
      { batch_id: 'batch-b', general_lot_code: '27002', planned: 886, completed: 443 }],
    orders: [{ batch_id: 'batch-a', order_number: '810001', load_code: '920001', planned: 114, completed: 114 },
      { batch_id: 'batch-b', order_number: '810001', load_code: '920001', planned: 800, completed: 400 },
      { batch_id: 'batch-b', order_number: '810003', load_code: null, planned: 86, completed: 43 }],
    totals: { planned: 1000, completed: 557, lot_count: 2, order_count: 3, load_count: 1 } };
}

export function emptyFixture() {
  return { ...fixture(), lots: [], orders: [], source_updated_at: null,
    totals: { planned: 0, completed: 0, lot_count: 0, order_count: 0, load_count: 0 } };
}
