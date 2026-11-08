import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ rpc: vi.fn(), scope: { id: 'sector', accountId: 'user' } }));
vi.mock('@/config/appRoutes', () => ({ canUserViewRoute: () => true }));
vi.mock('@/lib/sectorWorkspaceRuntime.mjs', () => ({ getWorkspaceContext: () => mocks.scope, workspaceError: () => new Error('O setor mudou.') }));
vi.mock('@/lib/supabaseClient', () => ({ supabase: { rpc: (...args) => ({ abortSignal: () => mocks.rpc(...args) }) } }));

import { answerPieceQuestion } from './aiPieceSearchService';

const piece = { id: 'p1', traceability_code: '10154168', piece_name: 'FILETE MIRANDA 2720X30X7', width: 2720, height: 30, thickness: 7, material: 'MDF ITAPUA' };
const user = { id: 'user', active: true };

describe('busca de peças pelo chat', () => {
  beforeEach(() => mocks.rpc.mockReset());

  it('responde as medidas da peça encontrada e oferece o desenho em modal', async () => {
    mocks.rpc.mockResolvedValue({ data: { rows: [piece], exact_piece_id: null, has_more: false, sector_id: 'sector' }, error: null });
    const answer = await answerPieceQuestion('Qual a espessura do filete miranda?', { user });
    expect(mocks.rpc).toHaveBeenCalledWith('search_mobile_pieces_v1', { p_query: 'filete miranda', p_filters: {}, p_limit: 5, p_offset: 0 });
    expect(answer.content).toContain('2.720 × 30 × 7 mm');
    expect(answer.actions[0]).toEqual({ action: 'open_piece_detail', pieceId: 'p1', label: 'Ver desenho e 3D' });
    expect(answer.openPieceId).toBeNull();
  });

  it('abre o desenho quando pedido', async () => {
    mocks.rpc.mockResolvedValue({ data: { rows: [piece], has_more: false, sector_id: 'sector' }, error: null });
    expect((await answerPieceQuestion('mostre o desenho do filete miranda', { user })).openPieceId).toBe('p1');
  });

  it('diz quando não encontra e não aceita resultado de outro setor', async () => {
    mocks.rpc.mockResolvedValue({ data: { rows: [], has_more: false, sector_id: 'sector' }, error: null });
    expect((await answerPieceQuestion('medida do filete inexistente', { user })).content).toMatch(/Não encontrei peças/);
    mocks.rpc.mockResolvedValue({ data: { rows: [piece], has_more: false, sector_id: 'outro' }, error: null });
    await expect(answerPieceQuestion('medida do filete miranda', { user })).rejects.toThrow(/setor/);
  });
});
