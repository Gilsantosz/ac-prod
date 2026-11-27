import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
const { from } = vi.hoisted(() => ({ from: vi.fn() }));
vi.mock('@/lib/supabaseClient', () => ({ supabase: { from } }));
import GeneralLotProgressPanel, { canShowOperationalLotProgress, fetchPcpBatchProgress } from './GeneralLotProgressPanel';

beforeEach(() => from.mockReset());

describe('lotes do recorte selecionado', () => {
  it('consulta a relação com os lotes filtrados e limpa o resultado ao selecionar um recorte vazio', async () => {
    const inFilter = vi.fn();
    from.mockImplementation(() => {
      let ids = [];
      const query = { select: () => query, order: () => query, or: () => query, in: (column, values) => {
        inFilter(column, values);
        if (column === 'production_lots.id') ids = values;
        return query;
      }, limit: async () => ({ data: ids.map(id => ({ id, general_lot_code: `LOTE-${id}`, progress_percent: 50, completed_parts: 5, total_parts: 10 })), error: null }) };
      return query;
    });
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const Page = ({ ids }) => <QueryClientProvider client={client}><GeneralLotProgressPanel lotIds={ids} /></QueryClientProvider>;
    const view = render(<Page ids={['A']} />);
    expect(await screen.findByText('LOTE-A')).toBeInTheDocument();
    view.rerender(<Page ids={['B']} />);
    expect(await screen.findByText('LOTE-B')).toBeInTheDocument();
    expect(screen.queryByText('LOTE-A')).not.toBeInTheDocument();
    expect(inFilter).toHaveBeenCalledWith('production_lots.id', ['B']);
    view.rerender(<Page ids={[]} />);
    await waitFor(() => expect(screen.getByText('Nenhum lote PCP vinculado aos registros selecionados.')).toBeInTheDocument());
    expect(screen.queryByText('LOTE-B')).not.toBeInTheDocument();
    expect(from).toHaveBeenCalledTimes(2);
  });
});

describe('andamento operacional com baixas externas', () => {
  it('mostra um lote sem apontamentos de operador e separa peças faltantes do avanço de operações', async () => {
    const calls = [];
    from.mockImplementation(table => {
      calls.push(['from', table]);
      const query = {
        select: (...args) => { calls.push(['select', ...args]); return query; },
        in: (...args) => { calls.push(['in', ...args]); return query; },
        or: (...args) => { calls.push(['or', ...args]); return query; },
        order: (...args) => { calls.push(['order', ...args]); return query; },
        limit: async count => { calls.push(['limit', count]); return { data: [{
          id: 'batch-15921', general_lot_code: '15921', status: 'processed', total_parts: 2103,
          completed_parts: 2096, pending_parts: 7, progress_percent: 99.5,
          total_operations: 9507, completed_operations: 9460, client_lots_count: 26,
        }], error: null }; },
      };
      return query;
    });
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(<QueryClientProvider client={client}><GeneralLotProgressPanel operational scopeKey="user-one:LSM" /></QueryClientProvider>);
    expect(await screen.findByText('15921')).toBeInTheDocument();
    expect(screen.getByText('2096/2103')).toBeInTheDocument();
    expect(screen.getByText('Peças faltantes').previousElementSibling).toHaveTextContent('7');
    expect(screen.getByText('99.67%')).toBeInTheDocument();
    expect(screen.getByText('99.5% das operações')).toBeInTheDocument();
    expect(screen.getByText(/Até os 20 lotes PCP mais recentes autorizados neste setor/)).toBeInTheDocument();
    expect(screen.getByText(/2096\/2103 peças finalizadas · 7 faltantes/)).toBeInTheDocument();
    expect(calls.filter(call => call[0] === 'from')).toEqual([['from', 'promob_import_batches']]);
    expect(calls).toContainEqual(['in', 'status', ['parsed', 'processed']]);
    // Lotes concluídos ficam 1 dia no painel e depois só no Histórico do PCP.
    expect(calls.find(call => call[0] === 'or')?.[1]).toMatch(/^production_archived\.eq\.false,production_completed_at\.gt\./);
    expect(calls).toContainEqual(['limit', 20]);
    expect(calls.some(call => call[0] === 'in' && call[1] === 'production_lots.id')).toBe(false);
    expect(client.getQueryCache().getAll()[0].queryKey).toEqual(['pcp-batches', 'dashboard', 'current', 'user-one:LSM', []]);
  });

  it('isola o resultado ao mudar de usuário ou setor e consulta novamente o estado autorizado', async () => {
    let code = 'LSM-15921';
    from.mockImplementation(() => {
      const query = { select: () => query, in: () => query, or: () => query, order: () => query,
        limit: async () => ({ data: [{ id: code, general_lot_code: code }], error: null }) };
      return query;
    });
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const Page = ({ scope }) => <QueryClientProvider client={client}><GeneralLotProgressPanel operational scopeKey={scope} /></QueryClientProvider>;
    const view = render(<Page scope="user-one:LSM" />);
    expect(await screen.findByText('LSM-15921')).toBeInTheDocument();
    code = 'CS-16000';
    view.rerender(<Page scope="user-two:CS" />);
    expect(await screen.findByText('CS-16000')).toBeInTheDocument();
    expect(screen.queryByText('LSM-15921')).not.toBeInTheDocument();
    expect(from).toHaveBeenCalledTimes(2);
  });

  it('propaga a negativa do servidor sem tentar consultar produção como alternativa', async () => {
    const denied = { code: '42501', message: 'Sem acesso ao setor.' };
    from.mockImplementation(() => {
      const query = { select: () => query, in: () => query, or: () => query, order: () => query,
        limit: async () => ({ data: null, error: denied }) };
      return query;
    });
    await expect(fetchPcpBatchProgress([], { operational: true })).rejects.toEqual(denied);
    expect(from).toHaveBeenCalledTimes(1);
  });

  it.each([
    [null, false],
    [{ role: 'operator', active: false, permissions: { view_order_consultation: true } }, false],
    [{ role: 'operator', permissions: { view_dashboards: true, view_order_consultation: false, view_traceability: false } }, false],
    [{ role: 'operator', permissions: { view_order_consultation: true, view_traceability: false } }, true],
    [{ role: 'operator', permissions: { view_order_consultation: false, view_traceability: true } }, true],
    [{ role: 'admin', active: true, permissions: {} }, true],
  ])('usa as permissões de consulta/rastreabilidade já existentes para %j', (user, expected) => {
    expect(canShowOperationalLotProgress(user)).toBe(expected);
  });
});
