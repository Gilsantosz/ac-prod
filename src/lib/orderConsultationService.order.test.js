import { beforeEach, describe, expect, it, vi } from 'vitest';
import { loadPieceOrder } from './orderConsultationService';

const mocks = vi.hoisted(() => ({ from: vi.fn(), rpc: vi.fn(), scope: null, tables: {}, calls: [], failLoad: false }));
vi.mock('@/lib/supabaseClient', () => ({ supabase: { from: mocks.from, rpc: mocks.rpc } }));
vi.mock('@/lib/sectorWorkspaceRuntime.mjs', () => ({ getWorkspaceContext: () => mocks.scope }));

const id = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`, sectorId = id(900), code = n => String(10000000 + n);
const piece = (n, extra = {}) => ({ id: id(n), traceability_code: code(n), pcp_import_batch_id: 'b', production_order_id: 'o', ...extra });
const row = (n, order = '77', context = 'CLIENTE EXEMPLO - SALA') => { const raw_cells = Array(34).fill(''); raw_cells[1] = context; raw_cells[28] = order; raw_cells[31] = '5'; return { batch_id: 'b', barcode_normalized: code(n), row_number: n, raw_cells }; };
const moduleKey = { batch_id: 'b', order: '77', item: '5', customer_context: 'CLIENTE EXEMPLO - SALA' };

beforeEach(() => {
  mocks.scope = { id: sectorId, accountId: id(901), generation: 1 }; mocks.calls = []; mocks.failLoad = false;
  mocks.rpc.mockReset().mockImplementation(() => ({ abortSignal: async () => ({ data: true, error: null }) }));
  mocks.from.mockReset().mockImplementation(table => {
    const call = { table, filters: {} }; mocks.calls.push(call);
    const reply = async () => table === 'pcp_order_load_assignments' && mocks.failLoad ? { data: null, error: { code: '42501', message: 'sem permissão' } }
      : { data: (mocks.tables[table] || []).filter(item => Object.entries(call.filters).every(([key, value]) => Array.isArray(value) ? value.includes(item[key]) : item[key] === value)), error: null };
    const query = { select: () => query, eq: (key, value) => { call.filters[key] = value; return query; }, in: (key, value) => { call.filters[key] = value; return query; }, order: () => query, limit: () => query,
      abortSignal: reply, then: (done, fail) => reply().then(done, fail) };
    return query;
  });
  mocks.tables = { production_pieces: [piece(1), piece(2), piece(3)], pcp_import_rows: [row(1), row(2), row(3)], pcp_order_load_assignments: [{ batch_id: 'b', order_number: '77', load_code: 'C9' }] };
});

describe('peças do pedido para o módulo montado', () => {
  it('traz as peças do pedido, a linha de cada uma e a carga', async () => {
    const result = await loadPieceOrder(piece(1), moduleKey, sectorId);
    expect(result.pieces.map(item => item.id)).toEqual([id(1), id(2), id(3)]);
    expect(result.rowByCode.get(code(2)).row_number).toBe(2);
    expect(result.load).toBe('C9');
  });
  it('confere cliente, ambiente e pedido pela própria linha', async () => {
    mocks.tables.pcp_import_rows = [row(1), row(2, '78'), row(3, '77', 'OUTRO CLIENTE - SALA')];
    expect((await loadPieceOrder(piece(1), moduleKey, sectorId)).pieces.map(item => item.id)).toEqual([id(1)]);
  });
  it('busca em blocos de 100 códigos e nunca repete uma peça', async () => {
    const all = Array.from({ length: 230 }, (_, i) => i + 1);
    mocks.tables.production_pieces = all.map(n => piece(n)); mocks.tables.pcp_import_rows = all.map(n => row(n));
    const { pieces } = await loadPieceOrder(piece(1), moduleKey, sectorId), reads = mocks.calls.filter(call => call.table === 'pcp_import_rows');
    expect(reads.map(call => call.filters.barcode_normalized.length)).toEqual([100, 100, 30]);
    expect(new Set(pieces.map(item => item.id)).size).toBe(230);
  });
  it('a reposição não duplica a peça original', async () => {
    mocks.tables.production_pieces = [piece(1), piece(2), piece(3, { is_replacement: true })];
    expect((await loadPieceOrder(piece(1), moduleKey, sectorId)).pieces.map(item => item.id)).toEqual([id(1), id(2)]);
  });
  it('sem acesso à carga a montagem continua; pedido grande demais é recusado', async () => {
    mocks.failLoad = true;
    expect(await loadPieceOrder(piece(1), moduleKey, sectorId)).toMatchObject({ load: null, pieces: { length: 3 } });
    mocks.tables.production_pieces = Array.from({ length: 801 }, (_, i) => piece(i + 1));
    await expect(loadPieceOrder(piece(1), moduleKey, sectorId)).rejects.toThrow(/mais de 800/);
  });
  it('sem pedido não consulta nada', async () => {
    expect(await loadPieceOrder(piece(1), { batch_id: 'b' }, sectorId)).toBeNull();
    expect(mocks.from).not.toHaveBeenCalled();
  });
});
