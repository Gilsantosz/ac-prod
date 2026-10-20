import { beforeEach, describe, expect, it, vi } from 'vitest';
import { canRequestConsultationReplacements, requestConsultationReplacements } from './consultationReplacementService';
const mocks = vi.hoisted(() => ({ rpc: vi.fn(), context: null }));
vi.mock('@/lib/supabaseClient', () => ({ supabase: { rpc: mocks.rpc } }));
vi.mock('@/lib/sectorWorkspaceRuntime.mjs', () => ({ getWorkspaceContext: () => mocks.context }));
const id = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const sector = { id: id(1), generation: 2 };
const input = () => ({ sector, kind: 'order', targetId: id(2), pieceIds: [id(3), id(4)], reason: '  Peças faltantes  ' });
beforeEach(() => { mocks.context = sector; mocks.rpc.mockReset().mockResolvedValue({ data: { success: true, requested_count: 2, existing_count: 0, results: [{}, {}] } }); });
describe('envio de reposições da consulta', () => {
  it('sends one atomic request with unique physical IDs, reason and explicit consultation scope', async () => {
    await requestConsultationReplacements({ ...input(), pieceIds: [id(3), id(4), id(3)] });
    expect(mocks.rpc).toHaveBeenCalledOnce();
    expect(mocks.rpc).toHaveBeenCalledWith('request_consultation_replacements_v1', { p_sector_id: sector.id, p_kind: 'order', p_target_id: id(2), p_piece_ids: [id(3), id(4)], p_reason: 'Peças faltantes' });
  });
  it('rejects stale workspace generations before writing', async () => {
    mocks.context = { ...sector, generation: 3 };
    await expect(requestConsultationReplacements(input())).rejects.toThrow('O setor mudou');
    expect(mocks.rpc).not.toHaveBeenCalled();
  });
  it('requires valid physical selection, target and reason', async () => {
    for (const change of [{ pieceIds: [] }, { pieceIds: ['invalid'] }, { pieceIds: Array.from({ length: 201 }, (_, n) => id(n)) }, { targetId: '' }, { reason: '' }, { reason: 'a'.repeat(1001) }]) {
      await expect(requestConsultationReplacements({ ...input(), ...change })).rejects.toThrow();
    }
    expect(mocks.rpc).not.toHaveBeenCalled();
  });
  it('does not report a partial or unconfirmed response as saved', async () => {
    mocks.rpc.mockResolvedValue({ data: { success: true, results: [{}] } });
    await expect(requestConsultationReplacements(input())).rejects.toThrow('não confirmou todas');
    mocks.rpc.mockResolvedValue({ error: { message: 'Sem permissão neste setor' } });
    await expect(requestConsultationReplacements(input())).rejects.toThrow('Sem permissão');
  });
  it('reads capability separately without writing or delaying consultation data', async () => {
    const signal = new AbortController().signal;
    const abortSignal = vi.fn().mockResolvedValue({ data: false }); mocks.rpc.mockReturnValue({ abortSignal });
    expect(await canRequestConsultationReplacements(sector, signal)).toBe(false);
    expect(abortSignal).toHaveBeenCalledWith(signal);
    expect(mocks.rpc).toHaveBeenCalledWith('can_request_consultation_replacements_v1');
  });
});
