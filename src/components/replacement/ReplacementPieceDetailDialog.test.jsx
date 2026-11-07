import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import ReplacementPieceDetailDialog, { replacementConsultationPiece } from './ReplacementPieceDetailDialog';

const calls = vi.hoisted(() => ({ preview: vi.fn(), panel: vi.fn() }));
vi.mock('@/components/consultation/PieceDrawingPreview', () => ({ default: props => { calls.preview(props); return <p>desenho</p>; } }));
vi.mock('@/components/assembly/PieceAssemblyPanel', () => ({ default: props => { calls.panel(props); return <p>vista 3D</p>; } }));
vi.mock('@/lib/pcpOrderLoadService', () => ({ getPcpOrderLoadCode: vi.fn(async () => null) }));
const order = { id: 'r1', replacement_code: 'REP-1', status: 'approved', reason: 'Lascou na furação', general_lot_code: '15992', order_number: '147006', pcp_order_load_code: '424603',
  route_steps: ['cut', 'edge', 'drill'],
  original_piece: { id: 'p1', pcp_import_batch_id: 'b1', traceability_code: '10093116', piece_name: 'LATERAL DIREITA', length: 450, width: 580, thickness: 15, material: 'MDF', color: 'Branco TX' } };
const wrap = node => <QueryClientProvider client={new QueryClient()}><MemoryRouter>{node}</MemoryRouter></QueryClientProvider>;

describe('modal de detalhes da reposição', () => {
  it('renders the same consultation piece modal, with the replacement drawing and replacement data', async () => {
    const onPrint = vi.fn(), onOpenChange = vi.fn();
    render(wrap(<ReplacementPieceDetailDialog open order={order} onOpenChange={onOpenChange} onPrint={onPrint} />));
    const dialog = screen.getByRole('dialog', { name: 'Detalhes da peça' });
    expect(dialog.className).toMatch(/consultation-piece-dialog/);
    expect(screen.getByRole('region', { name: 'Identificação da peça' })).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'Roteiro e situação' })).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'Dados da reposição' })).toHaveTextContent('Lascou na furação');
    expect(calls.preview).toHaveBeenLastCalledWith(expect.objectContaining({ replacementOrderId: 'r1', piece: expect.objectContaining({ id: 'p1' }) }));
    await userEvent.click(screen.getByRole('button', { name: '3D' }));
    expect(await screen.findByText('vista 3D')).toBeInTheDocument();
    expect(calls.panel).toHaveBeenLastCalledWith(expect.objectContaining({ replacementOrderId: 'r1' }));
    await userEvent.click(screen.getByRole('button', { name: 'Imprimir etiqueta' }));
    expect(onPrint).toHaveBeenCalledWith(order);
    await userEvent.click(screen.getByRole('button', { name: 'Fechar detalhes' }));
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });
  it('marks every step done for a completed replacement', () => {
    expect(replacementConsultationPiece(order, { completed: true }).progress.state).toBe('completed');
    expect(replacementConsultationPiece(order).progress.pending_steps).toEqual(['cut', 'edge', 'drill']);
  });
});

describe('medidas da reposição no 3D', () => {
  it('keeps the stored PCP axes so the 3D matches the drawing (510 × 80 × 15, not 80 × 80 × 15)', async () => {
    const { pieceBoxDimensions } = await import('@/lib/pieceAssemblyModel.mjs');
    const travessa = { id: 'r2', status: 'approved', route_steps: ['cut'],
      original_piece: { id: 'p2', pcp_import_batch_id: 'b1', traceability_code: '10135487', piece_name: 'TRAVESSA 510X80X15X80MM BRANCO TX', length: '80.00', width: '510.00', height: '80.00', thickness: '15.00' } };
    expect(pieceBoxDimensions(replacementConsultationPiece(travessa))).toEqual([510, 80, 15]);
  });
});
