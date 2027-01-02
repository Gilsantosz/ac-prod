import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ searchMobilePieces: vi.fn() }));
vi.mock('@/lib/mobilePieceSearchService', () => ({ searchMobilePieces: mocks.searchMobilePieces, MOBILE_PIECE_SEARCH_MAX_OFFSET: 300 }));
vi.mock('@/lib/sectorWorkspaceRuntime.mjs', async original => ({ ...(await original()), getWorkspaceContext: () => ({ id: 'sector-1', accountId: 'account-1' }) }));

import CollectionPieceSearch from '../CollectionPieceSearch';

const piece = (id, extra = {}) => ({ id, piece_name: `Peça ${id}`, traceability_code: `5802417${id}`, length: 700, width: 350, thickness: 18,
  general_lot_code: '26072640', order_number: '143352', machining_side_a: 'LD700A', machining_side_b: null, status: 'in_progress', ...extra });
const setup = props => {
  const onOpenPiece = vi.fn();
  const view = render(<CollectionPieceSearch open onOpenChange={vi.fn()} onOpenPiece={onOpenPiece} lotCode="26072640" {...props} />);
  return { onOpenPiece, view };
};
const field = () => screen.getByRole('textbox');
const searchFor = text => { fireEvent.change(field(), { target: { value: text } }); fireEvent.submit(screen.getByRole('search')); };

describe('janela de consulta de peças', () => {
  beforeEach(() => mocks.searchMobilePieces.mockReset());
  afterEach(cleanup);

  it('lista as peças com lote, pedido, usinagem e código, e abre o detalhamento da escolhida', async () => {
    mocks.searchMobilePieces.mockResolvedValue({ rows: [piece('1'), piece('2')], has_more: false, exact_piece_id: null });
    const { onOpenPiece } = setup();
    fireEvent.click(screen.getByRole('button', { name: 'Modelo' }));
    searchFor('peça');
    const result = await screen.findByRole('button', { name: 'Abrir detalhes de Peça 2, código 58024172' });
    expect(result).toHaveTextContent('26072640 · 143352');
    expect(result).toHaveTextContent('LD700A');
    expect(onOpenPiece).not.toHaveBeenCalled();
    expect(mocks.searchMobilePieces.mock.calls[0][0]).toMatchObject({ query: '', filters: { name: 'peça' }, limit: 20, offset: 0, sectorId: 'sector-1' });
    fireEvent.click(result);
    expect(onOpenPiece).toHaveBeenCalledWith('2');
  });

  it('abre o detalhamento direto com código exato ou peça única', async () => {
    mocks.searchMobilePieces.mockResolvedValue({ rows: [piece('1')], has_more: false, exact_piece_id: '1' });
    const { onOpenPiece } = setup();
    searchFor('58024171');
    await waitFor(() => expect(onOpenPiece).toHaveBeenCalledWith('1'));
  });

  it('sem resultado em um campo, oferece procurar em tudo', async () => {
    mocks.searchMobilePieces.mockResolvedValueOnce({ rows: [], has_more: false, exact_piece_id: null })
      .mockResolvedValueOnce({ rows: [piece('1'), piece('2')], has_more: false, exact_piece_id: null });
    setup();
    fireEvent.click(screen.getByRole('button', { name: 'Lote' }));
    searchFor('58024171');
    fireEvent.click(await screen.findByRole('button', { name: 'Procurar em tudo' }));
    expect(await screen.findByText('2 peças encontradas')).toBeInTheDocument();
    expect(mocks.searchMobilePieces.mock.calls[1][0]).toMatchObject({ query: '58024171', filters: {} });
  });

  it('carrega mais sem repetir peças e mostra falha com clareza', async () => {
    mocks.searchMobilePieces.mockResolvedValueOnce({ rows: [piece('1'), piece('2')], has_more: true, exact_piece_id: null })
      .mockResolvedValueOnce({ rows: [piece('2'), piece('3')], has_more: false, exact_piece_id: null })
      .mockRejectedValueOnce(new Error('Você não tem permissão para consultar peças.'));
    setup();
    searchFor('peça');
    fireEvent.click(await screen.findByRole('button', { name: 'Carregar mais peças' }));
    await waitFor(() => expect(screen.getAllByRole('listitem')).toHaveLength(3));
    expect(mocks.searchMobilePieces.mock.calls[1][0].offset).toBe(20);
    searchFor('outra');
    expect(await screen.findByRole('alert')).toHaveTextContent('Você não tem permissão');
  });

  it('recomeça limpa a cada abertura e leva a bipagem de volta ao campo', async () => {
    mocks.searchMobilePieces.mockResolvedValue({ rows: [piece('1'), piece('2')], has_more: false, exact_piece_id: null });
    const { view } = setup();
    fireEvent.click(screen.getByRole('button', { name: 'Pedido' }));
    searchFor('143352');
    const result = await screen.findByRole('button', { name: /Peça 1/ });
    result.focus(); fireEvent.keyDown(result, { key: '5' });
    expect(field()).toHaveFocus();
    view.rerender(<CollectionPieceSearch open={false} onOpenChange={vi.fn()} onOpenPiece={vi.fn()} />);
    view.rerender(<CollectionPieceSearch open onOpenChange={vi.fn()} onOpenPiece={vi.fn()} />);
    expect(field()).toHaveValue('');
    expect(screen.getByRole('button', { name: 'Tudo' })).toHaveAttribute('aria-pressed', 'true');
  });
});
