import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import ReplacementPieceDetailDialog from './ReplacementPieceDetailDialog';

const panel = vi.hoisted(() => vi.fn());
vi.mock('./ReplacementPieceDetails', () => ({ default: ({ embedded }) => <section aria-label="Detalhes da peça de reposição">{embedded ? 'embutido' : 'avulso'}</section> }));
vi.mock('@/components/assembly/PieceAssemblyPanel', () => ({ default: props => { panel(props); return <p>vista 3D</p>; } }));
const order = { id: 'r1', replacement_code: 'REP-1', status: 'approved', reason: 'Lascou',
  original_piece: { id: 'p1', pcp_import_batch_id: 'b1', traceability_code: '10093116', piece_name: 'FUNDO', length: 986.5, width: 500, thickness: 6 } };

describe('modal de detalhes da reposição', () => {
  it('uses the consultation modal shell with Detalhes and 3D views and the replacement drawing', async () => {
    const onPrint = vi.fn(), onOpenChange = vi.fn();
    render(<ReplacementPieceDetailDialog open order={order} onOpenChange={onOpenChange} onPrint={onPrint} />);
    const dialog = screen.getByRole('dialog', { name: 'Detalhes da peça' });
    expect(dialog.className).toMatch(/consultation-piece-dialog/);
    expect(screen.getByText('embutido')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: '3D' }));
    expect(await screen.findByText('vista 3D')).toBeInTheDocument();
    expect(panel).toHaveBeenLastCalledWith(expect.objectContaining({ replacementOrderId: 'r1', drawingPiece: expect.objectContaining({ id: 'p1', traceability_code: '10093116' }) }));
    await userEvent.click(screen.getByRole('button', { name: 'Imprimir etiqueta' }));
    expect(onPrint).toHaveBeenCalledWith(order);
    await userEvent.click(screen.getByRole('button', { name: 'Fechar detalhes' }));
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });
});
