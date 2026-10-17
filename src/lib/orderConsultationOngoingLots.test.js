import { beforeEach, describe, expect, it, vi } from 'vitest';
import { listOngoingConsultationLots, ONGOING_LOTS_PAGE_SIZE } from './orderConsultationService';

const mocks = vi.hoisted(() => ({ rpc: vi.fn(), from: vi.fn(), workspace: null }));
vi.mock('@/lib/supabaseClient', () => ({ supabase: { rpc: mocks.rpc, from: mocks.from } }));
vi.mock('@/lib/sectorWorkspaceRuntime.mjs', () => ({ getWorkspaceContext: () => mocks.workspace }));
const id = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const sector = id(900);
const row = n => ({ kind: 'general_lot', id: id(n), code: '001234', context: `arquivo-${n}.csv`, created_at: '2026-10-17T10:00:00+00:00' });
const respond = data => ({ abortSignal: vi.fn().mockResolvedValue({ data, error: null }) });
beforeEach(() => {
  mocks.workspace = { id: sector, generation: 1 };
  mocks.rpc.mockReset().mockImplementation(name => respond(name === 'can_view_order_consultation' ? true : [row(1)]));
  mocks.from.mockReset();
});

describe('ongoing consultation metadata', () => {
  it('authorizes first and reads only bounded metadata without piece/detail queries', async () => {
    const signal = new AbortController().signal;
    const result = await listOngoingConsultationLots({}, sector, signal);
    expect(mocks.rpc.mock.calls.map(([name]) => name)).toEqual(['can_view_order_consultation', 'list_order_consultation_lots_v1']);
    expect(mocks.rpc).toHaveBeenLastCalledWith('list_order_consultation_lots_v1', { p_limit: 13, p_after_created_at: null, p_after_id: null, p_after_kind: null });
    expect(mocks.from).not.toHaveBeenCalled();
    expect(result).toMatchObject({ sector_id: sector, sector_generation: 1, has_more: false, next_after: null });
    expect(result.options[0]).toMatchObject({ kind: 'general_lot', id: id(1), code: '001234' });
  });
  it('preserves duplicate codes and leading zeroes while paginating by identity', async () => {
    mocks.rpc.mockImplementation(name => respond(name === 'can_view_order_consultation' ? true : Array.from({ length: 13 }, (_, i) => row(i + 1))));
    const first = await listOngoingConsultationLots({}, sector);
    expect(first.options).toHaveLength(ONGOING_LOTS_PAGE_SIZE);
    expect(new Set(first.options.map(option => option.id)).size).toBe(12);
    expect(first.options.every(option => option.code === '001234')).toBe(true);
    expect(first.next_after).toEqual({ kind: 'general_lot', id: id(12), created_at: row(12).created_at });
    await listOngoingConsultationLots({ after: first.next_after }, sector);
    expect(mocks.rpc).toHaveBeenLastCalledWith('list_order_consultation_lots_v1', { p_limit: 13, p_after_created_at: row(12).created_at, p_after_id: id(12), p_after_kind: 'general_lot' });
  });
  it('labels PCP imports as Lote and strips non-metadata payloads', async () => {
    mocks.rpc.mockImplementation(name => respond(name === 'can_view_order_consultation' ? true : [{ ...row(4), pieces: [{ private: true }], total_parts: 10000 }]));
    const { options } = await listOngoingConsultationLots({}, sector);
    expect(options[0]).toMatchObject({ kind: 'general_lot', label: 'Lote', id: id(4) });
    expect(options[0]).not.toHaveProperty('pieces');
    expect(options[0]).not.toHaveProperty('total_parts');
  });
  it('fails closed if an older endpoint returns standalone or mixed legacy order cards', async () => {
    for (const data of [[{ ...row(4), kind: 'lot', code: '947001' }], [row(1), { ...row(4), kind: 'lot', code: '947001' }]]) {
      mocks.rpc.mockImplementation(name => respond(name === 'can_view_order_consultation' ? true : data));
      await expect(listOngoingConsultationLots({}, sector)).rejects.toThrow('confirmar a lista');
    }
  });
  it('allows a finalized PCP import without a legacy filename', async () => {
    mocks.rpc.mockImplementation(name => respond(name === 'can_view_order_consultation' ? true : [{ ...row(1), context: null }]));
    expect((await listOngoingConsultationLots({}, sector)).options[0]).toMatchObject({ code: '001234', context: null, label: 'Lote' });
  });
  it('does not read metadata after denial or a failed access check', async () => {
    mocks.rpc.mockReturnValue(respond(false));
    await expect(listOngoingConsultationLots({}, sector)).rejects.toThrow('Acesso não autorizado');
    expect(mocks.rpc).toHaveBeenCalledTimes(1);
    mocks.rpc.mockReset().mockReturnValue({ abortSignal: vi.fn().mockResolvedValue({ error: { code: 'NETWORK' } }) });
    await expect(listOngoingConsultationLots({}, sector)).rejects.toThrow('validar a permissão');
    expect(mocks.rpc).toHaveBeenCalledTimes(1);
    expect(mocks.from).not.toHaveBeenCalled();
  });
  it('rejects wrong sectors, aborted reads and malformed cursors before requesting', async () => {
    await expect(listOngoingConsultationLots({}, id(901))).rejects.toThrow('setor mudou');
    const controller = new AbortController(); controller.abort();
    await expect(listOngoingConsultationLots({}, sector, controller.signal)).rejects.toThrow('cancelada');
    for (const after of [{ ...row(1), kind: 'lot' }, { kind: 'piece', id: id(1), created_at: row(1).created_at }, { ...row(1), id: '001234' }, { ...row(1), created_at: 'no date' }]) {
      await expect(listOngoingConsultationLots({ after }, sector)).rejects.toThrow('Página de lotes inválida');
    }
    expect(mocks.rpc).not.toHaveBeenCalled();
  });
  it('discards metadata when the workspace changes during the request, including same-sector generations', async () => {
    for (const next of [{ id: id(901), generation: 2 }, { id: sector, generation: 2 }]) {
      mocks.workspace = { id: sector, generation: 1 };
      mocks.rpc.mockImplementation(name => name === 'can_view_order_consultation' ? respond(true) : {
        abortSignal: vi.fn().mockImplementation(async () => { mocks.workspace = next; return { data: [row(1)], error: null }; }),
      });
      await expect(listOngoingConsultationLots({}, sector)).rejects.toThrow('setor mudou');
    }
  });
  it('fails closed on unreadable, truncated or malformed metadata', async () => {
    for (const data of [null, [null], [{ ...row(1), context: { invalid: true } }], Array.from({ length: 14 }, (_, i) => row(i)), [{ ...row(1), id: 'display-code' }], [{ ...row(1), kind: 'order' }], [{ ...row(1), code: 1234 }], [{ ...row(1), code: null }], [{ ...row(1), code: '   ' }], [{ ...row(1), created_at: null }]]) {
      mocks.rpc.mockImplementation(name => respond(name === 'can_view_order_consultation' ? true : data));
      await expect(listOngoingConsultationLots({}, sector)).rejects.toThrow('confirmar a lista');
    }
    mocks.rpc.mockImplementation(name => name === 'can_view_order_consultation' ? respond(true) : { abortSignal: vi.fn().mockResolvedValue({ data: null, error: { code: '42501' } }) });
    await expect(listOngoingConsultationLots({}, sector)).rejects.toThrow('Acesso não autorizado');
  });
});
