import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import CollectionBlockedPieceModal from '../CollectionBlockedPieceModal';

const mocks = vi.hoisted(() => ({ rpc: vi.fn() }));
vi.mock('@/lib/supabaseClient', () => ({ supabase: { rpc: mocks.rpc } }));

const piece = {
  id: 'piece-1', piece_uid: '76001748', lot_code: 'L-0042', order_number: 'P-981', customer_name: 'Cliente teste',
  piece_name: 'Lat. gaveteiro', color: 'Nogueira', route_steps: ['cut', 'edge', 'drill', 'separation', 'packaging'], completed_steps: [],
};
const block = { clientEventId: 'evt-1', pieceId: 'piece-1', stepCode: 'edge', pendingCodes: ['cut'], rawValue: '76001748' };

function show(props = {}) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={client}><CollectionBlockedPieceModal block={block} {...props} /></QueryClientProvider>);
}
afterEach(() => { cleanup(); vi.clearAllMocks(); });

describe('CollectionBlockedPieceModal', () => {
  it('explains the skipped step, the piece route and how to regularize', async () => {
    mocks.rpc.mockResolvedValue({ data: piece, error: null });
    show();
    const dialog = await screen.findByTestId('collection-blocked-modal');
    expect(within(dialog).getByText('Coleta bloqueada')).toBeTruthy();
    expect(within(dialog).getByText('1 etapa pendente')).toBeTruthy();
    expect(within(dialog).getByText('A peça foi lida em Bordo, mas não há registro de conclusão em Corte.')).toBeTruthy();
    expect(await within(dialog).findByText('P-981')).toBeTruthy();
    expect(within(dialog).getByText('Lat. gaveteiro • Nogueira')).toBeTruthy();
    const steps = within(dialog).getAllByRole('listitem').filter(item => item.dataset.state);
    expect(steps.map(item => item.dataset.state)).toEqual(['skipped', 'current', 'waiting', 'waiting', 'waiting']);
    expect(within(steps[0]).getByText('Etapa pulada')).toBeTruthy();
    expect(within(steps[1]).getByText('Você está aqui')).toBeTruthy();
    expect(within(steps[1]).getByText('Entrada bloqueada')).toBeTruthy();
    expect(within(dialog).getByText(/Confira a situação da peça no Corte/)).toBeTruthy();
    expect(within(dialog).getByText('Esta leitura não foi registrada como produção.')).toBeTruthy();
    expect(mocks.rpc).toHaveBeenCalledWith('get_collection_piece_details_v1', { p_piece_id: 'piece-1' });
  });

  it('keeps focus off the buttons so a scanner Enter cannot dismiss it, and closes only on the explicit actions', async () => {
    mocks.rpc.mockResolvedValue({ data: piece, error: null });
    const onClose = vi.fn();
    const onOpenHistory = vi.fn();
    show({ onClose, onOpenHistory });
    const dialog = await screen.findByTestId('collection-blocked-modal');
    expect(document.activeElement?.tagName).not.toBe('BUTTON');
    fireEvent.click(within(dialog).getByRole('button', { name: /Ver histórico da peça/ }));
    expect(onOpenHistory).toHaveBeenCalledWith('76001748');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Entendi, voltar à coleta' }));
    expect(onClose).toHaveBeenCalled();
  });

  it('still shows the server-reported steps when the piece cannot be loaded', async () => {
    mocks.rpc.mockResolvedValue({ data: null, error: { message: 'offline' } });
    show();
    const dialog = await screen.findByTestId('collection-blocked-modal');
    expect(await within(dialog).findByText(/Roteiro completo indisponível agora/, {}, { timeout: 4000 })).toBeTruthy();
    const steps = within(dialog).getAllByRole('listitem').filter(item => item.dataset.state);
    expect(steps.map(item => item.dataset.state)).toEqual(['skipped', 'current']);
    expect(within(dialog).getByText('76001748')).toBeTruthy();
  });
});
