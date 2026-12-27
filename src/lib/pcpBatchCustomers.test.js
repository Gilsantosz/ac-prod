import { beforeEach, describe, expect, it, vi } from 'vitest';
import { batchCustomerLabel, fetchBatchCustomers } from './pcpBatchCustomers';

const db = vi.hoisted(() => ({ rows: [], calls: [] }));
vi.mock('@/lib/supabaseClient', () => ({
  supabase: { from(table) {
    const query = {
      select: () => query,
      in(column, values) { db.calls.push([table, column, values]); return query; },
      range: () => Promise.resolve({ data: db.rows, error: null }),
    };
    return query;
  } },
}));

describe('clientes do lote geral no Histórico do PCP', () => {
  beforeEach(() => { db.rows = []; db.calls = []; });

  it('só consulta os lotes marcados como "Múltiplos clientes"', async () => {
    expect(await fetchBatchCustomers([{ id: 'a', customer_name: 'Cliente A' }])).toEqual({});
    expect(db.calls).toEqual([]);
  });

  it('lote de vários pedidos do mesmo cliente mostra o nome do cliente', async () => {
    db.rows = [{ pcp_import_batch_id: 'b1', customer_name: 'CLIENTE QA' }, { pcp_import_batch_id: 'b1', customer_name: 'cliente qa ' },
      { pcp_import_batch_id: 'b2', customer_name: 'Beta' }, { pcp_import_batch_id: 'b2', customer_name: 'Alfa' }];
    const map = await fetchBatchCustomers([{ id: 'b1', customer_name: 'Múltiplos clientes' }, { id: 'b2', customer_name: 'Múltiplos clientes' }]);
    expect(db.calls).toEqual([['production_lots', 'pcp_import_batch_id', ['b1', 'b2']]]);
    expect(batchCustomerLabel({ id: 'b1', customer_name: 'Múltiplos clientes' }, map)).toEqual({ label: 'CLIENTE QA', title: undefined });
    expect(batchCustomerLabel({ id: 'b2', customer_name: 'Múltiplos clientes' }, map)).toEqual({ label: '2 clientes', title: 'Alfa, Beta' });
  });

  it('sem dados dos pedidos, mantém o que está gravado', () => {
    expect(batchCustomerLabel({ id: 'x', customer_name: 'Múltiplos clientes' }, {})).toEqual({ label: 'Múltiplos clientes', title: undefined });
    expect(batchCustomerLabel({ id: 'y', customer_name: '' }, {})).toEqual({ label: '—', title: undefined });
  });
});
