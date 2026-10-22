import { describe, expect, it } from 'vitest';
import { isConsultationProductionClosed, isPcpProductionClosed, pcpConsultationHref } from './orderConsultationLifecycle.mjs';
const id = '00000000-0000-4000-8000-000000000001';
describe('consulta dos lotes retidos no PCP', () => {
  it('uses production markers independently of import completion and stale planned children', () => {
    expect(isPcpProductionClosed({ status: 'completed' })).toBe(false);
    for (const state of [{ production_archived: true }, { production_closed_at: '2026-10-21T10:00:00Z' }]) {
      expect(isConsultationProductionClosed({ kind: 'general_lot', record: state, lots: [{ status: 'planned' }] })).toBe(true);
    }
    expect(isPcpProductionClosed({ production_archived: false, production_closed_at: null })).toBe(false);
  });
  it('inherits closure for orders/pieces while preserving open and reopened child lifecycles', () => {
    const batches = [{ id, production_archived: true }];
    expect(isConsultationProductionClosed({ kind: 'order', record: {}, lots: [{ status: 'planned', pcp_import_batch_id: id }], batches })).toBe(true);
    expect(isConsultationProductionClosed({ kind: 'piece', record: { pcp_import_batch_id: id }, batches })).toBe(true);
    expect(isConsultationProductionClosed({ kind: 'general_lot', record: {}, lots: [{ status: 'closed' }, { status: 'completed' }] })).toBe(true);
    expect(isConsultationProductionClosed({ kind: 'order', record: {}, lots: [{ status: 'closed' }, { status: 'in_progress', current_status: 'completed' }] })).toBe(false);
    expect(isConsultationProductionClosed({ kind: 'lot', record: { status: ' ', current_status: 'closed' } })).toBe(true);
    expect(isConsultationProductionClosed({ kind: 'general_lot', record: {}, lots: [] })).toBe(false);
  });
  it('builds existing consultation routes for finalized imports and orders, including closed retained batches', () => {
    for (const status of ['processed', 'imported', ' COMPLETED ']) {
      expect(pcpConsultationHref('general_lot', { id, status, general_lot_code: '0015921', production_archived: true })).toBe(`/consulta-pedidos?kind=general_lot&id=${id}&source=pcp`);
    }
    expect(pcpConsultationHref('order', { id, status: 'completed' })).toBe(`/consulta-pedidos?kind=order&id=${id}&source=pcp`);
    for (const status of ['pending', 'error', 'cancelled']) expect(pcpConsultationHref('general_lot', { id, status, general_lot_code: '15921' })).toBeNull();
    expect(pcpConsultationHref('general_lot', { id, status: 'processed', general_lot_code: ' ' })).toBeNull();
    expect(pcpConsultationHref('order', { id: 'display-code' })).toBeNull();
  });
});
