import { beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import LotTimeline from './LotTimeline';

const state = vi.hoisted(() => ({ selects: {}, events: [], profiles: [], profilesError: null }));
vi.mock('@/lib/externalPackagingHistory', () => ({ fetchExternalPackagingHistory: async () => [] }));
vi.mock('@/lib/sectorWorkspaceRuntime.mjs', () => ({ getWorkspaceContext: () => ({ id: 's', generation: 1 }), workspaceError: () => new Error('O setor mudou.') }));
vi.mock('@/hooks/useTraceability', () => ({ KANBAN_STAGES: [{ code: 'cut', label: 'Corte', color: 'text-orange-600' }] }));
vi.mock('@/lib/supabaseClient', () => ({ supabase: {
  from: (table) => {
    const query = {
      select: (columns) => { state.selects[table] = columns; return query; },
      eq: () => query, order: () => query, in: () => query,
      abortSignal: async () => {
        if (table === 'lot_step_events') return { data: state.events, error: null };
        if (table === 'profiles') return state.profilesError ? { data: null, error: state.profilesError } : { data: state.profiles, error: null };
        return { data: [], error: null };
      },
    };
    return query;
  },
} }));

beforeEach(() => {
  cleanup();
  state.selects = {};
  state.events = [{ id: 'e1', lot_id: 'lot-1', step_code: 'cut', event_type: 'block', notes: 'Falta de chapa', quantity: 0, user_id: 'user-1', created_at: '2026-12-14T10:00:00Z' }];
  state.profiles = [{ id: 'user-1', name: 'Supervisora do Corte', role: 'supervisor' }];
  state.profilesError = null;
});

const show = () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  render(<QueryClientProvider client={client}><LotTimeline trace={{ lots: { data: [{ id: 'lot-1', lot_code: '148331', current_stage: 'cut' }] } }} /></QueryClientProvider>);
  fireEvent.click(screen.getByRole('button', { name: /148331/ }));
};

describe('linha do tempo de eventos do lote', () => {
  it('carrega os eventos sem a relação inexistente com profiles e mostra o autor', async () => {
    show();
    expect(await screen.findByText('Falta de chapa')).toBeInTheDocument();
    expect(screen.getByText('Supervisora do Corte')).toBeInTheDocument();
    expect(state.selects.lot_step_events).toBe('*');
    expect(screen.queryByText(/Histórico incompleto/)).not.toBeInTheDocument();
  });

  it('mantém os eventos quando os nomes dos autores não podem ser lidos', async () => {
    state.profilesError = { message: 'sem permissão' };
    show();
    expect(await screen.findByText('Falta de chapa')).toBeInTheDocument();
    expect(screen.queryByText(/Histórico incompleto/)).not.toBeInTheDocument();
  });
});
