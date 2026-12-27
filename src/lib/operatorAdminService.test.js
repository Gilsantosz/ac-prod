import { beforeEach, describe, expect, it, vi } from 'vitest';
const mocks = vi.hoisted(() => ({ rpc: vi.fn(), from: vi.fn() }));
vi.mock('@/lib/supabaseClient', () => ({ supabase: mocks }));
vi.mock('@/lib/sectorWorkspaceRuntime.mjs', () => ({ getWorkspaceContext: () => ({ id: 'lsm', accountId: 'actor', generation: 1 }), workspaceError: () => new Error('sector changed') }));
import { createOperator, updateOperator, fetchOperators, ACTIVE_OR_DEACTIVATED_OPERATORS_FILTER } from './operatorAdminService';
beforeEach(() => { mocks.rpc.mockReset(); mocks.from.mockReset(); });
describe('integrated operator save service', () => {
  it('uses the atomic personnel RPC for a new manually entered employee', async () => {
    mocks.rpc.mockResolvedValue({ data: { success: true, operator: { id: 'new' } }, error: null });
    await createOperator({ name: ' Ana ', login_name: 'ANA NOVA', corporate_id: '000123', employer_id: 'employer', registration: '7249', employee_request_id: 'request', cell_ids: ['emb'] });
    expect(mocks.rpc).toHaveBeenCalledWith('admin_upsert_operator_employee_v1', expect.objectContaining({ p_operator_id: null, p_employee_id: null, p_employee_revision: null, p_request_id: 'request', p_data: expect.objectContaining({ name: 'Ana', login_name: 'ana.nova', corporate_id: '000123', registration: '7249' }) }));
  });
  it('sends a blank PIN as null and retains the linked identity and optimistic revision', async () => {
    mocks.rpc.mockResolvedValue({ data: { success: true, operator: { id: 'op' } }, error: null });
    await updateOperator('op', { name: 'Ana', login_name: 'ana', employee_id: 'person', employee_revision: 4, employee_request_id: 'request', corporate_id: '000456', registration: '' });
    expect(mocks.rpc).toHaveBeenCalledWith('admin_upsert_operator_employee_v1', expect.objectContaining({ p_operator_id: 'op', p_employee_id: 'person', p_employee_revision: 4, p_data: expect.objectContaining({ corporate_id: '000456', registration: null }) }));
  });
  it('uses the HR number for the operator list rather than its PIN', async () => {
    mocks.rpc.mockResolvedValue({ data: { sector_id: 'lsm', candidates: [{ id: 'person', operator_id: 'op', corporate_id: '000123', revision: 7 }] }, error: null });
    const order = vi.fn().mockResolvedValue({ data: [{ id: 'op', registration_normalized: '7249' }], error: null });
    const or = vi.fn(() => ({ order }));
    mocks.from.mockReturnValue({ select: () => ({ or }) });
    expect(await fetchOperators()).toEqual([{ id: 'op', registration_normalized: '7249', corporate_id: '000123', employee_id: 'person', employee_revision: 7 }]);
    expect(or).toHaveBeenCalledWith(ACTIVE_OR_DEACTIVATED_OPERATORS_FILTER);
  });
  it('keeps deactivated operators in the list and leaves only archived (deleted) ones out', () => {
    // Desativar grava deactivated_at; só a exclusão troca o login para "<login>.arquivado.<id>".
    expect(ACTIVE_OR_DEACTIVATED_OPERATORS_FILTER).toBe('deactivated_at.is.null,login_name.not.like.*.arquivado.*');
  });
});
