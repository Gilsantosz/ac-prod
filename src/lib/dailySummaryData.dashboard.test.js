import { beforeEach, describe, expect, it, vi } from 'vitest';
const mocks = vi.hoisted(() => ({ from: vi.fn(), pages: [] }));
vi.mock('@/lib/supabaseClient', () => ({ supabase: { from: mocks.from } }));
import { fetchProductionEntriesRange } from './dailySummaryData';

beforeEach(() => {
  mocks.pages = [];
  mocks.from.mockImplementation(() => {
    const query = {};
    for (const key of ['select', 'gte', 'lte', 'order', 'abortSignal'])
      query[key] = vi.fn(() => query);
    query.range = vi.fn((from, to) => {
      mocks.pages.push({ from, to, query });
      return query;
    });
    query.then = (resolve, reject) => Promise.resolve({ data: [], error: null }).then(resolve, reject);
    return query;
  });
});

describe('leitura canônica paginada usada pelo dashboard de pessoas', () => {
  it('preserva select * e o período de um único dia para callers existentes', async () => {
    await fetchProductionEntriesRange('2026-10-05');
    const query = mocks.pages[0].query;
    expect(query.select).toHaveBeenCalledWith('*');
    expect(query.gte).toHaveBeenCalledWith('date', '2026-10-05');
    expect(query.lte).toHaveBeenCalledWith('date', '2026-10-05');
    expect(query.order.mock.calls).toEqual([
      ['created_at', { ascending: false }], ['id', { ascending: false }],
    ]);
    expect(query.abortSignal).not.toHaveBeenCalled();
  });
  it('carrega 2.501 registros, sem corte global em 2.000, e aplica projeção + abort em todas páginas', async () => {
    const all = Array.from({ length: 2501 }, (_, id) => ({ id }));
    const controller = new AbortController();
    const build = mocks.from.getMockImplementation();
    mocks.from.mockImplementation(() => {
      const query = build();
      query.then = (resolve, reject) => {
        const [from, to] = query.range.mock.calls[0];
        return Promise.resolve({ data: all.slice(from, to + 1), error: null }).then(resolve, reject);
      };
      return query;
    });
    const result = await fetchProductionEntriesRange('2026-10-01', '2026-10-05',
      { signal: controller.signal, columns: 'id,date,produced' });
    expect(result).toHaveLength(2501);
    expect(mocks.pages.map(({ from, to }) => [from, to])).toEqual([[0, 999], [1000, 1999], [2000, 2999]]);
    for (const { query } of mocks.pages) {
      expect(query.select).toHaveBeenCalledWith('id,date,produced');
      expect(query.abortSignal).toHaveBeenCalledWith(controller.signal);
    }
  });
  it('falha na segunda página descarta resultado parcial', async () => {
    const build = mocks.from.getMockImplementation();
    mocks.from.mockImplementation(() => {
      const query = build();
      query.then = (resolve, reject) => {
        const [from] = query.range.mock.calls[0];
        return Promise.resolve(from === 0
          ? { data: Array.from({ length: 1000 }, (_, id) => ({ id })), error: null }
          : { data: null, error: { code: '503', message: 'offline' } }).then(resolve, reject);
      };
      return query;
    });
    await expect(fetchProductionEntriesRange('2026-10-05')).rejects.toMatchObject({ code: '503' });
  });
  it('cancelamento anterior não inicia consulta; cancelamento após resposta não retorna dados antigos', async () => {
    const before = new AbortController(); before.abort();
    await expect(fetchProductionEntriesRange('2026-10-05', '2026-10-05', { signal: before.signal })).rejects.toMatchObject({ name: 'AbortError' });
    expect(mocks.from).not.toHaveBeenCalled();
    const after = new AbortController();
    const build = mocks.from.getMockImplementation();
    mocks.from.mockImplementation(() => {
      const query = build();
      query.then = (resolve, reject) => {
        after.abort();
        return Promise.resolve({ data: [{ id: 'old' }], error: null }).then(resolve, reject);
      };
      return query;
    });
    await expect(fetchProductionEntriesRange('2026-10-05', '2026-10-05', { signal: after.signal })).rejects.toMatchObject({ name: 'AbortError' });
  });
});
