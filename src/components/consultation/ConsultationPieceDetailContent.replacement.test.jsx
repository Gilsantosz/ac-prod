import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Dialog, DialogContent } from '@/components/ui/dialog';
import ConsultationPieceDetailContent from './ConsultationPieceDetailContent';

vi.mock('./PieceDrawingPreview', () => ({ default: () => <p>desenho</p> }));
vi.mock('./PieceConstructionDetails', () => ({ default: () => null }));
vi.mock('@/lib/supabaseClient', () => ({ supabase: { from: () => { const q = { select: () => q, eq: () => q, abortSignal: () => q, maybeSingle: async () => ({ data: { piece_code: 'FUN01.000239202', traceability_code: '10236772' }, error: null }) }; return q; } } }));
vi.mock('@/lib/pcpOrderLoadService', () => ({ getPcpOrderLoadCode: async () => null }));
afterEach(cleanup);

const base = { id: 'rep', piece_name: 'FUNDO GAVETA OCULTA', quantity: 1, route_steps: ['cut', 'drill'], completed_steps: [], current_stage: 'cut', status: 'in_progress',
  classification: { categories: [], reasons: [], review_reasons: [], packaging: null, version: 1 }, progress: { state: 'pending' } };

function show(piece) {
  render(<MemoryRouter><QueryClientProvider client={new QueryClient()}><Dialog open><DialogContent>
    <ConsultationPieceDetailContent piece={piece} sector={null} />
  </DialogContent></Dialog></QueryClientProvider></MemoryRouter>);
}

it('peça em reposição mantém o código original e mostra a reposição no roteiro', async () => {
  show({ ...base, is_replacement: true, replacement_status: 'in_production', traceability_code: '10236772.REP.D50B17F3', piece_code: '10236772', original_piece_id: 'orig' });
  expect(screen.queryByText(/REP\.D50B17F3/)).not.toBeInTheDocument();
  expect(within(screen.getByRole('group', { name: 'Código de barras' })).getByText('10236772')).toBeInTheDocument();
  expect(await within(screen.getByRole('group', { name: 'Código da peça' })).findByText('FUN01.000239202')).toBeInTheDocument();
  expect(within(screen.getByRole('group', { name: 'Código de rastreabilidade' })).getByText('10236772')).toBeInTheDocument();
  const route = screen.getByRole('region', { name: 'Roteiro e situação' });
  expect(within(route).getByRole('status', { name: 'Situação da reposição' })).toHaveTextContent('Em reposição');
  expect(within(route).getByText('Roteiro da reposição')).toBeInTheDocument();
});

it('peça original sem reposição não ganha aviso de reposição', () => {
  show({ ...base, id: 'orig', traceability_code: '10236772', piece_code: 'FUN01.000239202' });
  const route = screen.getByRole('region', { name: 'Roteiro e situação' });
  expect(within(route).queryByRole('status', { name: 'Situação da reposição' })).not.toBeInTheDocument();
  expect(within(screen.getByRole('group', { name: 'Código de barras' })).getByText('10236772')).toBeInTheDocument();
});
