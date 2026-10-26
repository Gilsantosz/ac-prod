import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import PieceDrawingPreview from './PieceDrawingPreview';
import userEvent from '@testing-library/user-event';

const mocks = vi.hoisted(() => ({ drawing: vi.fn() }));
vi.mock('@/lib/consultationDrawingService', () => ({ loadConsultationPieceDrawing: mocks.drawing }));
vi.mock('@/lib/replacementPieceDrawingService', () => ({ loadReplacementPieceDrawing: mocks.drawing }));
const sector = { id: 'lsm', generation: 1 };
const piece = { id: 'piece-1', piece_name: 'CN- FUNDO 381.5X6X6X692MM AMENDOLA RUSTICA',
  length: 692, width: 381.5, thickness: 6, material: 'MDF 2750X1840X6MM' };
beforeEach(() => { mocks.drawing.mockReset().mockResolvedValue({}); });
afterEach(cleanup);

it('keeps the real piece axes when the description has a different fourth measure', async () => {
  render(<PieceDrawingPreview piece={piece} sector={sector} />);
  await screen.findByText(/Desenho técnico indisponível/);
  const image = screen.getByRole('img', { name: 'Esquema proporcional com comprimento e largura' });
  const rectangle = image.querySelector('rect');
  expect(Number(rectangle.getAttribute('width')) / Number(rectangle.getAttribute('height'))).toBeCloseTo(692 / 381.5);
  expect(screen.getAllByText('692 mm')).toHaveLength(2);
  expect(screen.getAllByText('381,5 mm')).toHaveLength(2);
  expect(screen.getByText('Base: medidas cadastradas da peça', { exact: false })).toBeInTheDocument();
  expect(screen.getByText(/descrição contém medidas ambíguas/)).toBeInTheDocument();
  expect(screen.getByText('DESENHO NÃO OFICIAL')).toBeInTheDocument();
});

it('keeps the same caption after the official drawing finishes loading', async () => {
  mocks.drawing.mockResolvedValue({ label: { DESENHO_VETOR: { width: 100, height: 80, rects: [[5, 5, 80, 50]] } },
    source: { raw_cells: Array.from({ length: 33 }, (_, i) => i === 11 ? piece.piece_name : '') } });
  render(<PieceDrawingPreview piece={piece} sector={sector} />);
  await screen.findByRole('img', { name: 'Desenho real da peça importado no PCP' });
  expect(screen.getByText('692 mm')).toBeInTheDocument();
  expect(screen.getByText('381,5 mm')).toBeInTheDocument();
  expect(screen.queryByText('DESENHO NÃO OFICIAL')).not.toBeInTheDocument();
});

it('offers a complete enlarged drawing and wraps the source name below the preview', async () => {
  const user = userEvent.setup();
  const description = 'BASE SUPERIOR 790X800X15X800MM OFF WHITE SUAVE';
  mocks.drawing.mockResolvedValue({ label: { DESENHO_VETOR: { width: 240, height: 220, rects: [[10,10,200,100],[0,180,240,40]] } } });
  render(<PieceDrawingPreview piece={{ ...piece, piece_name: description }} sector={sector} />);
  const preview = await screen.findByRole('img', { name: 'Desenho real da peça importado no PCP' });
  expect(preview).toHaveAttribute('viewBox', '0 0 240 220');
  expect(preview.querySelector('path')).toHaveAttribute('d', expect.stringContaining('M0 180h240v40h-240z'));
  expect(screen.getByText(description)).toHaveClass('break-words');
  await user.click(screen.getByRole('button', { name: 'Ampliar desenho' }));
  const enlarged = screen.getByRole('img', { name: 'Desenho ampliado com todas as legendas do PCP' });
  expect(enlarged).toHaveAttribute('viewBox', '0 0 240 220');
  expect(enlarged.querySelector('path').getAttribute('d')).toBe(preview.querySelector('path').getAttribute('d'));
  await user.keyboard('{Escape}');
  await waitFor(() => expect(screen.queryByRole('img', { name: 'Desenho ampliado com todas as legendas do PCP' })).not.toBeInTheDocument());
});

it('still gives an unambiguous item description priority over registered dimensions and the board material', async () => {
  render(<PieceDrawingPreview piece={{ ...piece, piece_name: 'LATERAL 1030X380X15X380MM', length: 380, width: 1030 }} sector={sector} />);
  await waitFor(() => expect(screen.getByText(/Desenho técnico indisponível/)).toBeInTheDocument());
  expect(screen.getByText('15 mm')).toBeInTheDocument();
  expect(screen.getByText('Base: descrição do item · coluna L do PCP', { exact: false })).toBeInTheDocument();
  expect(screen.queryByText(/descrição contém medidas ambíguas/)).not.toBeInTheDocument();
  expect(screen.queryByText('2.750 mm')).not.toBeInTheDocument();
});
