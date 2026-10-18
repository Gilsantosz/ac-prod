import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
const mocks = vi.hoisted(() => ({ prepare: vi.fn(), print: vi.fn(), history: vi.fn() }));
vi.mock('@/lib/exportReplacementLabels', () => ({ prepareReplacementLabels: mocks.prepare, exportReplacementLabels: mocks.print }));
vi.mock('@/lib/replacementLabelService', () => ({ getReplacementLabelPrintHistory: mocks.history }));
vi.mock('@/lib/exportPieceLabels', () => ({ createPieceLabelPrintPages: async () => [new DOMParser().parseFromString('<svg xmlns="http://www.w3.org/2000/svg" width="105mm" height="90mm"><text>Prévia vetorial</text></svg>', 'image/svg+xml').documentElement] }));
import ReplacementLabelPreviewModal from './ReplacementLabelPreviewModal';
const order = { id: 'order1', status: 'released' };
beforeEach(() => { mocks.prepare.mockResolvedValue({ labels: [{}] }); mocks.history.mockResolvedValue([]); mocks.print.mockResolvedValue({ records: 1, warnings: [] }); });
describe('etiqueta de reposição no formato validado', () => {
  it('prepara a prévia sem registrar via e abre o PDF antes de fechar o diálogo', async () => {
    const close = vi.fn();
    render(<ReplacementLabelPreviewModal open order={order} onOpenChange={close} />);
    await screen.findByLabelText('Prévia da etiqueta de reposição');
    expect(mocks.print).not.toHaveBeenCalled();
    expect(screen.getByRole('heading')).toHaveTextContent('105 × 90 mm');
    await userEvent.click(screen.getByRole('button', { name: 'Imprimir etiqueta', exact: true }));
    await waitFor(() => expect(close).toHaveBeenCalledWith(false));
    expect(mocks.print).toHaveBeenCalledWith([order], { feedOrientation: 'wide', reprintReason: null });
    expect(document.querySelector('style')?.textContent || '').not.toContain('100mm 50mm');
  });
  it('exige motivo para uma nova via e mantém a prévia aberta quando o servidor recusa', async () => {
    mocks.history.mockResolvedValue([{ copy_number: 1 }]);
    mocks.print.mockRejectedValue(new Error('Sem autorização'));
    const close = vi.fn();
    render(<ReplacementLabelPreviewModal open order={order} onOpenChange={close} />);
    const button = await screen.findByRole('button', { name: 'Reimprimir etiqueta', exact: true });
    expect(button).toBeDisabled();
    await userEvent.type(screen.getByLabelText('Motivo da reimpressão'), 'Etiqueta danificada');
    await userEvent.click(button);
    await screen.findByRole('alert');
    expect(mocks.print).toHaveBeenCalledWith([order], expect.objectContaining({ reprintReason: 'Etiqueta danificada' }));
    expect(close).not.toHaveBeenCalled();
  });
});
