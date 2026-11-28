import { beforeEach, describe, expect, it, vi } from 'vitest';
import { defaultLoadsTab, loadDetail, lotLoadsLabel, lotLoadsSentence, summarizeLotLoads } from './consultationLotLoads.mjs';
import { loadConsultationLotLoads } from './orderConsultationService';

const mocks = vi.hoisted(() => ({ rpc: vi.fn(), from: vi.fn(), workspace: null }));
vi.mock('@/lib/supabaseClient', () => ({ supabase: { rpc: mocks.rpc, from: mocks.from } }));
vi.mock('@/lib/sectorWorkspaceRuntime.mjs', () => ({ getWorkspaceContext: () => mocks.workspace }));

const id = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const sector = id(900);
const load = (batch, code, extra = {}) => ({ batch_id: id(batch), load_code: code, order_count: 1, completed_orders: 1,
  piece_count: 104, pending_pieces: 0, closed: true, ...extra });
const open = (batch, code, extra = {}) => load(batch, code, { completed_orders: 0, pending_pieces: 4, closed: false, ...extra });
const respond = (data, error = null) => ({ abortSignal: vi.fn().mockResolvedValue({ data, error }) });

beforeEach(() => {
  mocks.workspace = { id: sector, generation: 1 };
  mocks.rpc.mockReset().mockImplementation(() => respond([load(1, '424727')]));
  mocks.from.mockReset();
});

describe('summarizeLotLoads', () => {
  it('groups loads per lot, counts closed loads and pending pieces of the open ones', () => {
    const result = summarizeLotLoads([
      load(1, '424727', { order_count: 8, completed_orders: 8, piece_count: 604 }),
      open(1, '424726', { piece_count: 136 }),
      open(1, '424735', { piece_count: 271, pending_pieces: 2 }),
      open(2, '424790', { pending_pieces: 3 }),
    ], [id(1), id(2), id(3)]);
    expect(result[id(1)]).toMatchObject({ total: 3, closed: 1, open: 2, pendingPieces: 6, allClosed: false });
    expect(result[id(2)]).toMatchObject({ total: 1, closed: 0, open: 1, pendingPieces: 3 });
    // Lote sem planilha de cargas: sem entrada, o card não mostra a linha.
    expect(result).not.toHaveProperty(id(3));
  });
  it('orders load codes naturally, so 424799 comes before 4247800', () => {
    const result = summarizeLotLoads([open(1, '4247800'), open(1, '424799'), open(1, '424789'), load(1, '4247802')], [id(1)]);
    expect(result[id(1)].loads.map(item => item.code)).toEqual(['424789', '424799', '4247800', '4247802']);
  });
  it('fails closed on any inconsistent row instead of showing a partial count', () => {
    const invalid = [
      [{ ...load(1, '1'), closed: false }],
      [{ ...open(1, '1'), closed: true }],
      [{ ...load(1, '1'), completed_orders: 2 }],
      [{ ...load(1, '1'), pending_pieces: 105 }],
      [{ ...load(1, '1'), order_count: 0, completed_orders: 0 }],
      [{ ...load(1, '1'), load_code: ' 1' }],
      [{ ...load(1, '1'), batch_id: 'x' }],
      [load(1, '1'), load(1, '1')],
      [load(9, '1')],
      null,
    ];
    for (const rows of invalid) expect(() => summarizeLotLoads(rows, [id(1)])).toThrow('confirmar as cargas');
  });
  it('treats an order without visible pieces as not concluded', () => {
    const rows = [open(1, '1', { order_count: 2, completed_orders: 1, piece_count: 50, pending_pieces: 0 })];
    expect(summarizeLotLoads(rows, [id(1)])[id(1)]).toMatchObject({ closed: 0, pendingPieces: 0 });
  });
});

describe('textos das cargas', () => {
  const summary = rows => summarizeLotLoads(rows, [id(1)])[id(1)];
  it('builds the short card label and the full sentence', () => {
    const some = summary([load(1, 'A'), open(1, 'B')]);
    expect(lotLoadsLabel(some)).toBe('1/2 cargas fechadas');
    expect(lotLoadsSentence(some)).toBe('1 de 2 cargas fechadas');
    const one = summary([load(1, 'A')]);
    expect(lotLoadsLabel(one)).toBe('1/1 carga fechada');
    expect(lotLoadsSentence(one)).toBe('A carga está fechada');
    expect(lotLoadsSentence(summary([load(1, 'A'), load(1, 'B')]))).toBe('Todas as 2 cargas estão fechadas');
    expect(lotLoadsLabel(summary([open(1, 'A')]))).toBe('0/1 carga fechada');
  });
  it('describes closed and open loads', () => {
    expect(loadDetail({ closed: true, orders: 8, pieces: 1604 })).toBe('8 pedidos · 1.604 peças concluídas');
    expect(loadDetail({ closed: false, orders: 1, completedOrders: 0, pendingPieces: 4 })).toBe('0 de 1 pedido concluído · 4 peças faltantes');
    expect(loadDetail({ closed: false, orders: 5, completedOrders: 3, pendingPieces: 1 })).toBe('3 de 5 pedidos concluídos · 1 peça faltante');
    expect(loadDetail({ closed: false, orders: 2, completedOrders: 1, pendingPieces: 0 })).toBe('1 de 2 pedidos concluídos');
  });
  it('opens on Fechadas unless no load has closed yet', () => {
    expect(defaultLoadsTab({ closed: 3 })).toBe('closed');
    expect(defaultLoadsTab({ closed: 0 })).toBe('open');
  });
});

describe('loadConsultationLotLoads', () => {
  it('reads the bounded RPC for the lots on the page and returns the grouped summary', async () => {
    const result = await loadConsultationLotLoads([id(1), id(1), id(2)], sector, new AbortController().signal);
    expect(mocks.rpc).toHaveBeenCalledTimes(1);
    expect(mocks.rpc).toHaveBeenCalledWith('get_consultation_lot_loads_v1', { p_batch_ids: [id(1), id(2)] });
    expect(mocks.from).not.toHaveBeenCalled();
    expect(result[id(1)]).toMatchObject({ total: 1, closed: 1 });
  });
  it('rejects invalid or oversized lot lists without calling the database', async () => {
    for (const ids of [[], ['x'], Array.from({ length: 32 }, (_, i) => id(i + 1))]) {
      await expect(loadConsultationLotLoads(ids, sector)).rejects.toThrow('Lotes inválidos');
    }
    expect(mocks.rpc).not.toHaveBeenCalled();
  });
  it('reports access denial and discards answers from a previous sector session', async () => {
    mocks.rpc.mockReturnValue(respond(null, { code: '42501' }));
    await expect(loadConsultationLotLoads([id(1)], sector)).rejects.toThrow('Acesso não autorizado');
    mocks.rpc.mockImplementation(() => { mocks.workspace = { id: sector, generation: 2 }; return respond([load(1, '1')]); });
    await expect(loadConsultationLotLoads([id(1)], sector)).rejects.toThrow('O setor mudou');
  });
});
