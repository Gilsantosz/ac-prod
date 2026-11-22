import { beforeEach, describe, expect, it, vi } from 'vitest';
const state = vi.hoisted(() => ({ scope: null, rpc: vi.fn() }));
vi.mock('@/lib/supabaseClient', () => ({ supabase: { rpc: state.rpc } }));
vi.mock('@/lib/sectorWorkspaceRuntime.mjs', () => ({ getWorkspaceContext: () => state.scope, workspaceError: () => new Error('SECTOR_CONTEXT_CHANGED') }));
vi.mock('./peopleWorkspaceService', () => ({ peopleErrorMessage: error => error.message }));
import { savePeopleBulk } from './peopleBulkService';
const input = { entity: 'allocation', records: [{ employment_id: 'ea' }, { employment_id: 'eb' }], requestId: 'request' };
const result = () => ({ request_id: 'request', sector_id: 's', entity: 'allocation', records: [{ id: 'a', employment_id: 'ea' }, { id: 'b', employment_id: 'eb' }] });
beforeEach(() => { state.scope = { id: 's', accountId: 'account', generation: 1 }; state.rpc.mockReset(); });
describe('confirmed group saves', () => {
  it('sends one request and requires a confirmation for every person', async () => {
    state.rpc.mockResolvedValue({ data: result() });
    await expect(savePeopleBulk(input)).resolves.toEqual(result());
    expect(state.rpc).toHaveBeenCalledWith('save_people_bulk_v1', { p_request_id: 'request', p_entity: 'allocation', p_records: input.records, p_approve: false });
  });
  it.each(['missing', 'duplicate', 'foreign', 'request'])('rejects an invalid receipt: %s', async kind => {
    const data = result();
    if (kind === 'missing') data.records.pop();
    if (kind === 'duplicate') data.records[1] = data.records[0];
    if (kind === 'foreign') data.sector_id = 'other';
    if (kind === 'request') data.request_id = 'other';
    state.rpc.mockResolvedValue({ data });
    await expect(savePeopleBulk(input)).rejects.toThrow('não confirmou');
  });
  it('discards a response after account or sector changes', async () => {
    state.rpc.mockImplementation(async () => { state.scope = { ...state.scope, generation: 2 }; return { data: result() }; });
    await expect(savePeopleBulk(input)).rejects.toThrow('SECTOR_CONTEXT_CHANGED');
  });
});
