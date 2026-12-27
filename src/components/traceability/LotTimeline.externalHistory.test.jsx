import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, cleanup } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import LotTimeline from './LotTimeline';

const state = vi.hoisted(() => ({ events: [], readings: [], profiles: [], selects: [], external: [], error: null, context: { id: 'sector-a', generation: 1 } }));
const fetchExternal = vi.hoisted(() => vi.fn());
vi.mock('@/lib/externalPackagingHistory', () => ({ fetchExternalPackagingHistory: fetchExternal }));
vi.mock('@/lib/sectorWorkspaceRuntime.mjs', () => ({
  getWorkspaceContext: () => state.context, workspaceError: () => new Error('O setor mudou.'),
}));
vi.mock('@/hooks/useTraceability', () => ({ KANBAN_STAGES: [{ code: 'packaging', label: 'Embalagem', color: 'text-green-500' }] }));
vi.mock('@/lib/supabaseClient', () => ({ supabase: {
  from: table => { const query = { select: columns => { state.selects.push([table, columns]); return query; }, eq: () => query, in: () => query, order: () => query,
    abortSignal: async () => ({ data: table === 'lot_step_events' ? state.events : table === 'profiles' ? state.profiles : state.readings, error: null }) }; return query; },
} }));
const externalEvent = {
  id: 'external-packaging-1', event_type: 'external_reconciliation', event_label: 'Conclusão por conciliação externa',
  step_code: 'packaging', step_name: 'Embalagem', created_at: '2026-10-17T12:00:00Z', quantity: 0,
  notes: 'Arquivo faltantes.csv: embalagem confirmada; etapas anteriores inferidas. Não representa coleta de operador.',
};
beforeEach(() => {
  cleanup(); state.events = []; state.readings = []; state.profiles = []; state.selects = []; state.external = []; state.error = null;
  state.context = { id: 'sector-a', generation: 1 };
  fetchExternal.mockImplementation(async () => { if (state.error) throw state.error; return state.external; });
});
const show = () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  render(<QueryClientProvider client={client}><LotTimeline trace={{ lots: { data: [
    { id: 'lot-1', lot_code: '15937', current_stage: 'packaging' },
  ] } }} /></QueryClientProvider>);
  fireEvent.click(screen.getByRole('button', { name: /15937/ }));
};
describe('LotTimeline external evidence', () => {
  it('carrega eventos sem junção com profiles e mostra o nome de quem registrou', async () => {
    state.events = [{ id: 'ev-1', lot_id: 'lot-1', step_code: 'packaging', event_type: 'block', notes: 'Lote bloqueado: falta peça',
      user_id: 'user-1', quantity: 0, created_at: '2026-10-17T12:00:00Z' }];
    state.profiles = [{ id: 'user-1', name: 'Maria Operadora', role: 'operator' }];
    show();
    expect(await screen.findByText('Lote bloqueado: falta peça')).toBeInTheDocument();
    expect(await screen.findByText('Maria Operadora')).toBeInTheDocument();
    expect(state.selects).toContainEqual(['lot_step_events', '*']);
    expect(screen.queryByText(/Histórico incompleto/)).not.toBeInTheDocument();
  });
  it('retira detalhes em cache quando o lote sai da rastreabilidade ativa', async () => {
    state.external = [externalEvent];
    const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
    const view = render(<QueryClientProvider client={client}><LotTimeline trace={{ lots: { data: [
      { id: 'lot-1', lot_code: '15937', current_stage: 'packaging' },
    ] } }} /></QueryClientProvider>);
    fireEvent.click(screen.getByRole('button', { name: /15937/ }));
    expect(await screen.findByText('Conclusão por conciliação externa')).toBeInTheDocument();
    const requests = fetchExternal.mock.calls.length;
    view.rerender(<QueryClientProvider client={client}><LotTimeline trace={{ lots: { data: [] } }} /></QueryClientProvider>);
    expect(screen.queryByText('Conclusão por conciliação externa')).not.toBeInTheDocument();
    expect(screen.getByText('Selecione um lote para ver o histórico')).toBeInTheDocument();
    expect(fetchExternal.mock.calls).toHaveLength(requests);
    client.clear();
  });
  it('shows external provenance in the timeline separately from the real collection history', async () => {
    state.external = [externalEvent]; show();
    expect(await screen.findByText('Conclusão por conciliação externa')).toBeInTheDocument();
    expect(screen.getByText(/Arquivo faltantes.csv/)).toBeInTheDocument();
    expect(screen.getByText('Nenhuma coleta registrada para este lote.')).toBeInTheDocument();
    expect(screen.queryByText('external_reconciliation')).not.toBeInTheDocument();
    expect(fetchExternal).toHaveBeenCalledWith(expect.objectContaining({ lotId: 'lot-1', signal: expect.any(AbortSignal) }));
  });
  it('shows a missing-piece replacement event without a collector approval badge or synthetic quantity', async () => {
    state.external = [{ ...externalEvent, event_label: 'Reposição por conciliação externa',
      notes: 'Arquivo faltantes.csv: peça indicada como faltante; reposição solicitada automaticamente.' }];
    show();
    expect(await screen.findByText('Reposição por conciliação externa')).toBeInTheDocument();
    expect(screen.getByText(/reposição solicitada automaticamente/)).toBeInTheDocument();
    expect(screen.queryByText('Aprovada')).not.toBeInTheDocument();
    expect(screen.queryByText('1 pç')).not.toBeInTheDocument();
  });
  it('describes group allocation as quantity equivalence without a collector approval or unit-production quantity', async () => {
    state.external = [{ ...externalEvent, event_label: 'Conclusão por quantidade equivalente',
      notes: 'Arquivo faltantes.csv: conciliação por quantidade de peças equivalentes; identidade unitária não comprovada.',
      metadata: { aggregate_packaging_proven: true, unit_identity_proven: false, proven_stage: null, inferred_stages: ['cut', 'packaging'], source_quantity: 3 } }];
    show();
    expect(await screen.findByText('Conclusão por quantidade equivalente')).toBeInTheDocument();
    expect(screen.getByText(/identidade unitária não comprovada/)).toBeInTheDocument();
    expect(screen.queryByText('Aprovada')).not.toBeInTheDocument();
    expect(screen.queryByText('3 pç')).not.toBeInTheDocument();
    expect(screen.getByText('Nenhuma coleta registrada para este lote.')).toBeInTheDocument();
  });
  it('displays an explicit incomplete-history error if external history fails', async () => {
    state.error = new Error('Falha de rede na conciliação externa.'); show();
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('Histórico incompleto'));
    expect(screen.getByRole('alert')).toHaveTextContent('Falha de rede na conciliação externa');
    expect(screen.queryByText('Nenhum evento de status registrado para este lote')).not.toBeInTheDocument();
  });
});
