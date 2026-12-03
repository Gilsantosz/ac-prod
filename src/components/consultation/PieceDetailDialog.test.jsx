import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import PieceDetailDialog from './PieceDetailDialog';
import { CONSULTATION_PIECE_DIALOG_CLASS } from './ConsultationPieceDetailContent';

const mocks = vi.hoisted(() => ({ props: vi.fn() }));
vi.mock('@/components/traceability/MesAlertFullDetailDialog', () => ({ default: props => { mocks.props(props); return <p>modal padrão</p>; } }));
afterEach(cleanup);

it('opens the Consulta de Lotes e Pedidos piece modal for the piece id', async () => {
  const onClose = vi.fn();
  render(<PieceDetailDialog pieceId="piece-1" onClose={onClose} />);
  await screen.findByText('modal padrão');
  expect(mocks.props).toHaveBeenLastCalledWith(expect.objectContaining({
    target: { kind: 'piece', id: 'piece-1' }, pieceDialogClassName: CONSULTATION_PIECE_DIALOG_CLASS, onClose,
  }));
});

it('renders nothing without a piece', () => {
  const { container } = render(<PieceDetailDialog pieceId={null} onClose={() => {}} />);
  expect(container).toBeEmptyDOMElement();
});

it('passes host-specific extra content through to the same modal', async () => {
  const pieceExtra = vi.fn();
  render(<PieceDetailDialog pieceId="piece-2" onClose={() => {}} pieceExtra={pieceExtra} />);
  await screen.findByText('modal padrão');
  expect(mocks.props).toHaveBeenLastCalledWith(expect.objectContaining({ target: { kind: 'piece', id: 'piece-2' }, pieceExtra }));
});
