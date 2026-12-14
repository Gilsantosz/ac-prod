import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
const mocks = vi.hoisted(() => ({ user: null, from: vi.fn() }));
vi.mock('@/lib/AuthContext', () => ({ useAuth: () => ({ user: mocks.user }) }));
vi.mock('@/components/people/PeopleCoverageSummary', () => ({ default: () => null }));
vi.mock('@/lib/supabaseClient', () => ({ supabase: { from: mocks.from } }));
import LotKanban from '../LotKanban';

afterEach(() => { cleanup(); vi.clearAllMocks(); });
const lot = { id: 'lot-one', lot_code: '00146389', pcp_import_batch_id: 'batch-one', current_stage: 'cut', pcp_import_batch: { id: 'batch-one', general_lot_code: '0015921' } };
const trace = { lots: { data: [lot], dataUpdatedAt: 1 }, lotsByStage: { cut: [lot] } };

describe('acesso aos códigos do pedido a partir do Kanban', () => {
  it('offers the authorized order detail without loading identifiers for every Kanban card', async () => {
    mocks.user = { id: 'packing-user', role: 'user', active: true, permissions: { view_traceability: true } };
    render(<MemoryRouter><LotKanban trace={trace} /></MemoryRouter>);
    expect(mocks.from).not.toHaveBeenCalled();
    await userEvent.setup().click(screen.getByRole('button', { name: 'Abrir lote 00146389' }));
    const href = new URL(screen.getByRole('link', { name: 'Detalhes do pedido' }).getAttribute('href'), 'https://leoflow.net');
    expect(href.searchParams.get('batchId')).toBe('batch-one');
    expect(href.searchParams.get('clientLot')).toBe('00146389');
    expect(mocks.from).not.toHaveBeenCalled();
  });

  it('hides the detail action when its route permission is disabled', async () => {
    mocks.user = { id: 'restricted-user', role: 'user', active: true, permissions: { view_traceability: false } };
    render(<MemoryRouter><LotKanban trace={trace} /></MemoryRouter>);
    await userEvent.setup().click(screen.getByRole('button', { name: 'Abrir lote 00146389' }));
    expect(screen.getByRole('heading', { name: 'Lote 00146389' })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Detalhes do pedido' })).not.toBeInTheDocument();
    expect(mocks.from).not.toHaveBeenCalled();
  });
});
