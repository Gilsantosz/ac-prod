import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
import { fetchLotIntegrityReportColors, fetchLotIntegrityReportLoads } from './lotIntegrityReportData';

const mocks = vi.hoisted(() => ({ context: { id: 'sector-1', generation: 1 }, rows: [], queries: [], result: null, read: null }));
vi.mock('@/lib/sectorWorkspaceRuntime.mjs', () => ({
  getWorkspaceContext: () => mocks.context,
  workspaceError: message => Object.assign(new Error(message), { code: 'SECTOR_CONTEXT_CHANGED' }),
}));
vi.mock('@/lib/supabaseClient', () => ({
  supabase: { from(table) {
    const record = { table };
    mocks.queries.push(record);
    const query = {
      select(columns) { record.columns = columns; return query; },
      eq(column, value) { record[column] = value; return query; },
      in(column, value) { record[column] = value; return query; },
      or(value) { record.or = value; return query; },
      order(column, options) { record.order = [column, options]; return query; },
      limit(value) { record.limit = value; return query; },
      gt(column, value) { record.after = [column, value]; return query; },
      abortSignal(signal) {
        record.signal = signal;
        if (mocks.read) return mocks.read(record);
        if (mocks.result) return Promise.resolve(mocks.result);
        const data = mocks.rows.filter(row => row.pcp_import_batch_id === record.pcp_import_batch_id
          && record.lot_id.includes(row.lot_id) && row.is_replacement !== true
          && (!record.after || row.id > record.after[1])).slice(0, record.limit);
        return Promise.resolve({ data, error: null });
      },
    };
    return query;
  } },
}));

const id = number => `00000000-0000-4000-8000-${String(number).padStart(12, '0')}`;
const BATCH = id(900_000);
const LOT_A = id(800_000);
const LOT_B = id(800_001);
const piece = (number, patch = {}) => ({ id: id(number), pcp_import_batch_id: BATCH, lot_id: LOT_A,
  color: 'Branco', material: 'MDF Branco 2750x1850x18', status: 'in_progress', is_replacement: false, ...patch });
const input = (patch = {}) => ({ batchId: BATCH, clientLots: [{ lot_id: LOT_A }], ...patch });

beforeEach(() => { mocks.context = { id: 'sector-1', generation: 1 }; mocks.rows = []; mocks.queries = []; mocks.result = null; mocks.read = null; });
afterEach(() => vi.useRealTimers());

describe('cores por pedido na exportação de integridade', () => {
  it('consulta somente lote e pedidos filtrados, sem quantidade agregada nem reposição em dobro', async () => {
    mocks.rows = [piece(1, { quantity: 99 }), piece(2, { status: 'replaced' }),
      piece(3, { status: 'cancelled' }), piece(4, { status: 'canceled' }),
      piece(5, { is_replacement: true }), piece(6, { is_replacement: null }),
      piece(7, { lot_id: LOT_B }), piece(8, { pcp_import_batch_id: id(900_001) })];
    const result = await fetchLotIntegrityReportColors(input({ clientLots: [{ lot_id: LOT_A, total_pieces: 3 }] }));
    expect(result[LOT_A]).toEqual([{ color: 'Branco', material: 'MDF Branco 2750x1850x18', colorSource: 'cadastro', cavaColor: '', quantity: 3,
      sheetUsage: { material: 'MDF Branco 2750x1850x18', materialType: 'MDF',
        sheetLengthMm: null, sheetWidthMm: null, sheetThicknessMm: null,
        pieces: 3, areaKnownPieces: 0, areaM2: 0, sheetKnownPieces: 0, sheetEquivalents: 0 },
    }]);
    expect(Object.keys(result)).toEqual([LOT_A]);
    expect(mocks.queries).toHaveLength(1);
    expect(mocks.queries[0]).toMatchObject({ table: 'production_pieces', pcp_import_batch_id: BATCH, lot_id: [LOT_A],
      columns: 'id,lot_id,pcp_import_batch_id,color,material,width,height,thickness,is_replacement,status',
      or: 'is_replacement.eq.false,is_replacement.is.null', order: ['id', { ascending: true }], limit: 500 });
    expect(mocks.queries[0].signal).toBeInstanceOf(AbortSignal);
  });

  it('usa o acabamento literal do material conhecido e preserva cor/cava não informada', async () => {
    mocks.rows = [piece(1, { color: '0', material: 'MDF Freijó 2750x1850x18' }),
      piece(2, { color: null, material: 'Chapa especial' }),
      piece(3, { color: 'Cor da Cava: Preto', material: 'MDF Sorrento 2750x1850x18' }),
      piece(4, { color: '', material: null })];
    const result = await fetchLotIntegrityReportColors(input());
    expect(result[LOT_A]).toEqual(expect.arrayContaining([
      expect.objectContaining({ color: 'Freijó', material: 'MDF Freijó 2750x1850x18', colorSource: 'material', cavaColor: '', quantity: 1 }),
      expect.objectContaining({ color: 'Não informada', material: 'Chapa especial', colorSource: null, cavaColor: '', quantity: 1 }),
      expect.objectContaining({ color: 'Não informada', material: 'Não informado', colorSource: null, cavaColor: '', quantity: 1 }),
      expect.objectContaining({ color: 'Sorrento', material: 'MDF Sorrento 2750x1850x18', colorSource: 'material', cavaColor: 'Preto', quantity: 1 }),
    ]));
  });

  it('aproveita a mesma leitura para calcular chapas por material dos pedidos filtrados, contando cada raiz uma vez', async () => {
    const eighteen = { material: 'MDF Branco 2750x1850x18 MM', width: 2750, height: 925, thickness: 18 };
    const six = { material: 'MDF Branco 2750x1840x6 MM', width: 2750, height: 1840, thickness: 6 };
    mocks.rows = [piece(1, { ...eighteen, quantity: 99 }), piece(2, { ...eighteen, height: null, status: 'replaced' }),
      piece(3, six), piece(4, { ...eighteen, status: 'cancelled' }),
      piece(5, { ...eighteen, is_replacement: true }), piece(6, { ...eighteen, lot_id: LOT_B }),
      piece(7, { ...six, lot_id: LOT_B }), piece(8, { ...eighteen, lot_id: id(800_002) })];
    const result = await fetchLotIntegrityReportColors(input({
      clientLots: [{ lot_id: LOT_A, total_pieces: 3 }, { lot_id: LOT_B, total_pieces: 2 }],
    }));
    const a18 = result[LOT_A].find(group => group.material === eighteen.material);
    const a6 = result[LOT_A].find(group => group.material === six.material);
    expect(a18).toMatchObject({ quantity: 2, sheetUsage: {
      material: eighteen.material, materialType: 'MDF', sheetLengthMm: 2750,
      sheetWidthMm: 1850, sheetThicknessMm: 18, pieces: 2, areaKnownPieces: 1,
      areaM2: 2.54375, sheetKnownPieces: 1, sheetEquivalents: 0.5,
    } });
    expect(a6).toMatchObject({ quantity: 1, sheetUsage: {
      sheetLengthMm: 2750, sheetWidthMm: 1840, sheetThicknessMm: 6,
      pieces: 1, areaKnownPieces: 1, areaM2: 5.06, sheetKnownPieces: 1, sheetEquivalents: 1,
    } });
    expect(result[LOT_B].map(group => group.quantity)).toEqual([1, 1]);
    expect(Object.keys(result)).toEqual([LOT_A, LOT_B]);
    expect(mocks.queries).toHaveLength(1);
    expect(mocks.queries[0].lot_id).toEqual([LOT_A, LOT_B]);
    expect(mocks.queries[0].columns.split(',')).toEqual([
      'id', 'lot_id', 'pcp_import_batch_id', 'color', 'material',
      'width', 'height', 'thickness', 'is_replacement', 'status',
    ]);
    mocks.rows[0].width = 1;
    expect(a18.sheetUsage.areaM2).toBe(2.54375);
  });

  it('pagina por chave todos os 1205 originais com no máximo uma consulta em execução', async () => {
    mocks.rows = Array.from({ length: 1205 }, (_, index) => piece(index + 1));
    const result = await fetchLotIntegrityReportColors(input({ clientLots: [{ lot_id: LOT_A, total_pieces: '1205' }] }));
    expect(result[LOT_A][0].quantity).toBe(1205);
    expect(result[LOT_A][0].sheetUsage).toMatchObject({ pieces: 1205, areaKnownPieces: 0,
      areaM2: 0, sheetKnownPieces: 0, sheetEquivalents: 0 });
    expect(mocks.queries.map(query => query.after?.[1])).toEqual([undefined, id(500), id(1000)]);
    expect(mocks.queries).toHaveLength(3);
  });

  it('divide filtros de 101 pedidos em grupos de 100 e inclui os pedidos sem peças', async () => {
    const clientLots = Array.from({ length: 101 }, (_, index) => ({ lot_id: id(800_000 + index), total_pieces: 0 }));
    const result = await fetchLotIntegrityReportColors(input({ clientLots }));
    expect(mocks.queries.map(query => query.lot_id.length)).toEqual([100, 1]);
    expect(Object.keys(result)).toHaveLength(101);
    expect(result[LOT_A]).toEqual([]);
  });

  it('recusa resultado parcial ou total alterado em vez de exportar cores incompletas', async () => {
    mocks.rows = [piece(1)];
    await expect(fetchLotIntegrityReportColors(input({ clientLots: [{ lot_id: LOT_A, total_pieces: 2 }] }))).rejects.toThrow('As peças dos pedidos mudaram');
  });

  it.each([
    piece(1, { pcp_import_batch_id: id(900_001) }), piece(1, { lot_id: LOT_B }),
    { ...piece(1), id: 'invalid' },
  ])('recusa vínculos inesperados mesmo que o servidor retorne linhas: %j', async row => {
    mocks.result = { data: [row], error: null };
    await expect(fetchLotIntegrityReportColors(input())).rejects.toThrow('Os vínculos dos pedidos mudaram');
  });

  it('recusa paginação que repete um registro', async () => {
    mocks.result = { data: [piece(1), piece(1)], error: null };
    await expect(fetchLotIntegrityReportColors(input())).rejects.toThrow('Os vínculos dos pedidos mudaram');
  });

  it('interrompe sem devolver dados se o setor ou a geração mudar durante a consulta', async () => {
    mocks.read = () => { mocks.context = { ...mocks.context, generation: 2 }; return Promise.resolve({ data: [piece(1)], error: null }); };
    await expect(fetchLotIntegrityReportColors(input())).rejects.toMatchObject({ code: 'SECTOR_CONTEXT_CHANGED' });
  });

  it('não consulta quando cancelado antes de iniciar e interrompe uma leitura pendente', async () => {
    const controller = new AbortController();
    controller.abort();
    await expect(fetchLotIntegrityReportColors(input({ signal: controller.signal }))).rejects.toMatchObject({ name: 'AbortError' });
    expect(mocks.queries).toHaveLength(0);
    const current = new AbortController();
    mocks.read = () => new Promise(() => {});
    const running = fetchLotIntegrityReportColors(input({ signal: current.signal }));
    current.abort();
    await expect(running).rejects.toMatchObject({ name: 'AbortError' });
    expect(mocks.queries[0].signal.aborted).toBe(true);
  });

  it('expira a leitura pendente sem bloquear outras operações', async () => {
    vi.useFakeTimers();
    mocks.read = () => new Promise(() => {});
    const running = fetchLotIntegrityReportColors(input());
    const failure = expect(running).rejects.toThrow('Tempo limite');
    await vi.advanceTimersByTimeAsync(15_000);
    await failure;
    expect(mocks.queries[0].signal.aborted).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('recusa erro de acesso, dados ausentes e entradas inválidas', async () => {
    mocks.result = { data: null, error: { code: '42501' } };
    await expect(fetchLotIntegrityReportColors(input())).rejects.toMatchObject({ code: '42501' });
    mocks.result = { data: null, error: null };
    await expect(fetchLotIntegrityReportColors(input())).rejects.toThrow('Não foi possível confirmar');
    await expect(fetchLotIntegrityReportColors(input({ batchId: '' }))).rejects.toThrow('Selecione um lote válido');
    mocks.context = null;
    await expect(fetchLotIntegrityReportColors(input())).rejects.toMatchObject({ code: 'SECTOR_CONTEXT_CHANGED' });
  });

  it('não consulta quando nenhum pedido atende aos filtros', async () => {
    const result = await fetchLotIntegrityReportColors(input({ clientLots: [] }));
    expect(Object.keys(result)).toEqual([]);
    expect(mocks.queries).toHaveLength(0);
  });

  it('limita a carga total sem devolver relatório truncado', async () => {
    mocks.rows = Array.from({ length: 50_001 }, (_, index) => piece(index + 1));
    await expect(fetchLotIntegrityReportColors(input())).rejects.toThrow('Relatório muito grande');
    expect(mocks.queries).toHaveLength(101);
  });
});


describe('cargas no PDF de integridade', () => {
  it('busca somente pedidos autorizados do lote pelo número de origem e preserva zeros à esquerda', async () => {
    mocks.read = async ({ table }) => table === 'production_lots' ? { data: [
      { id: LOT_A, pcp_import_batch_id: BATCH, order_number: '00146991' },
      { id: LOT_B, pcp_import_batch_id: BATCH, order_number: '00147069' },
    ] } : { data: [{ batch_id: BATCH, order_number: '00146991', load_code: '00424601' }] };
    const result = await fetchLotIntegrityReportLoads(input({
      clientLots: [{ lot_id: LOT_A, lot_code: 'OUTRO-CODIGO' }, { lot_id: LOT_B }],
    }));
    expect(result).toEqual({ [LOT_A]: '00424601' });
    expect(mocks.queries).toEqual([
      expect.objectContaining({ table: 'production_lots', pcp_import_batch_id: BATCH, id: [LOT_A, LOT_B] }),
      expect.objectContaining({ table: 'pcp_order_load_assignments', batch_id: BATCH, order_number: ['00146991', '00147069'] }),
    ]);
  });

  it('interrompe quando um pedido do relatório já não pertence ao lote autorizado', async () => {
    mocks.result = { data: [] };
    await expect(fetchLotIntegrityReportLoads(input())).rejects.toThrow('Os vínculos dos pedidos mudaram');
    expect(mocks.queries).toHaveLength(1);
  });
});
