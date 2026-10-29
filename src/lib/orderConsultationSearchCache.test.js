import { beforeEach, describe, expect, it, vi } from 'vitest';
const mock = vi.hoisted(() => ({ context: null, rpc: vi.fn(), from: vi.fn(), authorize: null, signals: [] }));
vi.mock('@/lib/supabaseClient', () => ({ supabase: { rpc: mock.rpc, from: mock.from } }));
vi.mock('@/lib/sectorWorkspaceRuntime.mjs', () => ({ getWorkspaceContext: () => mock.context }));
import { clearOrderConsultationSearchCache, searchOrderConsultation } from './orderConsultationService';
const row = { id: '00000000-0000-4000-8000-000000000001', order_number: '000123', created_at: '2026-01-01' };
const request = { mode: 'order', text: '000123' };
beforeEach(() => {
  vi.restoreAllMocks(); vi.clearAllMocks(); clearOrderConsultationSearchCache(); mock.signals = [];
  mock.context = { id: 'sector', generation: 1, accountId: 'actor' };
  mock.authorize = async () => ({ data: true, error: null });
  mock.rpc.mockImplementation(() => ({ abortSignal: signal => { mock.signals.push(signal); return mock.authorize(); } }));
  mock.from.mockImplementation(() => {
    const query = { select: () => query, or: () => query, order: () => query, limit: () => query,
      abortSignal: async () => ({ data: [row], error: null }) };
    return query;
  });
});

describe('identifier search shared by assistant and consultation', () => {
  it('coalesces concurrent lookups and reuses only the same account/sector/generation', async () => {
    const [a, b] = await Promise.all([searchOrderConsultation(request, 'sector'), searchOrderConsultation(request, 'sector')]);
    expect(a).toEqual(b); expect(mock.rpc).toHaveBeenCalledTimes(1); expect(mock.from).toHaveBeenCalledTimes(2);
    await searchOrderConsultation(request, 'sector');
    expect(mock.from).toHaveBeenCalledTimes(2);
    mock.context = { ...mock.context, generation: 2 };
    await searchOrderConsultation(request, 'sector');
    mock.context = { ...mock.context, accountId: 'other-actor' };
    await searchOrderConsultation(request, 'sector');
    expect(mock.from).toHaveBeenCalledTimes(6);
  });
  it('does not cancel another subscriber when only one preview closes', async () => {
    let finish;
    mock.authorize = () => new Promise(resolve => { finish = resolve; });
    const first = new AbortController(), second = new AbortController();
    const a = searchOrderConsultation(request, 'sector', first.signal);
    const b = searchOrderConsultation(request, 'sector', second.signal);
    await vi.waitFor(() => expect(mock.rpc).toHaveBeenCalledTimes(1));
    first.abort();
    await expect(a).rejects.toMatchObject({ name: 'AbortError' });
    expect(mock.signals[0].aborted).toBe(false);
    finish({ data: true, error: null });
    await expect(b).resolves.toMatchObject({ options: [{ id: row.id }] });
  });
  it('never reuses prior labels after a caller authorization revision changes', async () => {
    const first = { ...request, authorizationRevision: 'permissions:cell-a' };
    await searchOrderConsultation(first, 'sector');
    await searchOrderConsultation(first, 'sector');
    expect(mock.rpc).toHaveBeenCalledTimes(1);
    // A changed profile can still use consultation while losing access to a
    // different cell. It must revalidate identifiers, not reuse its old labels.
    mock.authorize = async () => ({ data: false, error: null });
    await expect(searchOrderConsultation({ ...request, authorizationRevision: 'permissions:cell-b' }, 'sector')).rejects.toThrow('Acesso não autorizado');
    expect(mock.rpc).toHaveBeenCalledTimes(2);
    expect(mock.from).toHaveBeenCalledTimes(2);
  });
  it('aborts the underlying request when its final subscriber closes and never caches the aborted result', async () => {
    let finish;
    mock.authorize = () => new Promise(resolve => { finish = resolve; });
    const controller = new AbortController();
    const pending = searchOrderConsultation(request, 'sector', controller.signal);
    await vi.waitFor(() => expect(mock.rpc).toHaveBeenCalledTimes(1));
    controller.abort();
    await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
    expect(mock.signals[0].aborted).toBe(true);
    finish({ data: true, error: null });
    mock.authorize = async () => ({ data: true, error: null });
    await expect(searchOrderConsultation(request, 'sector')).resolves.toMatchObject({ options: [{ id: row.id }] });
    expect(mock.rpc).toHaveBeenCalledTimes(2);
  });
  it('discards an in-flight answer after a permission-generation change', async () => {
    let finish;
    mock.authorize = () => new Promise(resolve => { finish = resolve; });
    const pending = searchOrderConsultation(request, 'sector');
    await vi.waitFor(() => expect(mock.rpc).toHaveBeenCalledTimes(1));
    mock.context = { ...mock.context, generation: 2 };
    finish({ data: true, error: null });
    await expect(pending).rejects.toThrow('O setor mudou');
  });
  it('explicit manual submissions refresh identifier data rather than reusing a prior assistant result', async () => {
    await searchOrderConsultation(request, 'sector');
    mock.from.mockImplementation(() => {
      const query = { select: () => query, or: () => query, order: () => query, limit: () => query,
        abortSignal: async () => ({ data: [{ ...row, customer_name: 'Atualizado' }], error: null }) };
      return query;
    });
    const updated = await searchOrderConsultation({ ...request, attempt: 1 }, 'sector');
    expect(updated.options[0].context).toBe('Atualizado');
    await searchOrderConsultation({ ...request, attempt: 2 }, 'sector');
    expect(mock.rpc).toHaveBeenCalledTimes(3);
  });
  it('explicit mutation invalidation discards the cached identifier result', async () => {
    await searchOrderConsultation(request, 'sector');
    clearOrderConsultationSearchCache();
    await searchOrderConsultation(request, 'sector');
    expect(mock.rpc).toHaveBeenCalledTimes(2);
  });
  it('does not cache authorization failures', async () => {
    mock.authorize = async () => ({ data: false, error: null });
    await expect(searchOrderConsultation(request, 'sector')).rejects.toThrow('Acesso não autorizado');
    mock.authorize = async () => ({ data: true, error: null });
    await searchOrderConsultation(request, 'sector');
    expect(mock.rpc).toHaveBeenCalledTimes(2);
  });
});
