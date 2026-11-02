import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getNonconformities } from '../qualityService';

const store = vi.hoisted(() => ({ rows: [], calls: [] }));
vi.mock('@/lib/supabaseClient', () => ({
  supabase: {
    from(table) {
      const filters = [];
      let page = null;
      const query = {
        select: () => query,
        eq(column, value) { store.calls.push(['eq', column, value]); filters.push(row => row[column] === value); return query; },
        gte(column, value) { store.calls.push(['gte', column, value]); filters.push(row => row[column] >= value); return query; },
        lte(column, value) { store.calls.push(['lte', column, value]); filters.push(row => row[column] <= value); return query; },
        ilike(column, value) { store.calls.push(['ilike', column, value]); filters.push(row => String(row[column]).toLowerCase().includes(value.replaceAll('%', '').toLowerCase())); return query; },
        or(value) { store.calls.push(['or', value]); return query; },
        in(column, value) { store.calls.push(['in', column, value]); return query; },
        order(column, options) { store.calls.push(['order', column, options]); return query; },
        range(from, to) { store.calls.push(['range', from, to]); page = [from, to]; return query; },
        then(resolve) {
          if (table === 'quality_actions') return Promise.resolve({ data: [], error: null }).then(resolve);
          const rows = store.rows.filter(row => filters.every(filter => filter(row))).sort((a, b) => b.created_at.localeCompare(a.created_at));
          return Promise.resolve({ data: page ? rows.slice(page[0], page[1] + 1) : rows, count: rows.length, error: null }).then(resolve);
        },
      };
      return query;
    },
  },
}));
vi.mock('@/lib/auditLog', () => ({ auditLog: vi.fn() }));

const at = (day, hour = 12, minute = 0) => new Date(2026, 9, day, hour, minute).toISOString();

describe('leituras de NC com datas', () => {
  beforeEach(() => {
    store.calls = [];
    store.rows = [
      { id: 'before', created_at: at(1), status: 'open', disposition: 'rework' },
      { id: 'start', created_at: at(2, 0), status: 'open', disposition: 'rework' },
      { id: 'middle', created_at: at(2), status: 'open', disposition: 'rework' },
      { id: 'end', created_at: at(2, 23, 59), status: 'open', disposition: 'rework' },
      { id: 'after', created_at: at(3), status: 'open', disposition: 'rework' },
      { id: 'closed', created_at: at(2), status: 'closed', disposition: 'rework' },
      { id: 'scrap', created_at: at(2), status: 'open', disposition: 'scrap' },
    ];
  });

  it('aplica os limites locais inclusivos e filtros existentes antes de contar e paginar', async () => {
    const result = await getNonconformities({ status: 'open', disposition: 'rework', dateFrom: '2026-10-02', dateTo: '2026-10-02', limit: 1, offset: 1 });
    expect(result.count).toBe(3);
    expect(result.nonconformities.map(row => row.id)).toEqual(['middle']);
    expect(result.nonconformities[0].actions).toEqual([]);
    expect(store.calls).toEqual(expect.arrayContaining([
      ['eq', 'status', 'open'], ['eq', 'disposition', 'rework'],
      ['gte', 'created_at', at(2, 0)],
      ['lte', 'created_at', new Date(2026, 9, 2, 23, 59, 59, 999).toISOString()],
      ['range', 1, 1],
      ['in', 'nonconformity_id', ['middle']],
    ]));
    expect(store.calls.findIndex(([method]) => method === 'lte')).toBeLessThan(store.calls.findIndex(([method]) => method === 'range'));
  });

  it('mantém a leitura e o offset anteriores quando nenhum limite é informado', async () => {
    store.rows = store.rows.map(row => ({ ...row, lot_code: 'LOT-A' }));
    const result = await getNonconformities({ status: 'open', disposition: 'rework', lotCode: 'LOT', limit: 2, offset: 2 });
    expect(result.count).toBe(5);
    expect(result.nonconformities.map(row => row.id)).toEqual(['middle', 'start']);
    expect(store.calls.some(([method]) => method === 'gte' || method === 'lte')).toBe(false);
    expect(store.calls).toContainEqual(['ilike', 'lot_code', '%LOT%']);
    expect(store.calls).toContainEqual(['range', 2, 3]);
  });
});
