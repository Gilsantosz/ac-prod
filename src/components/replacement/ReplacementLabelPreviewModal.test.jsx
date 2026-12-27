import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
const mocks = vi.hoisted(() => ({ prepare: vi.fn(), print: vi.fn(), history: vi.fn(), direct: vi.fn() }));
vi.mock('@/lib/exportReplacementLabels', () => ({ prepareReplacementLabels: mocks.prepare, exportReplacementLabels: mocks.print, printReplacementLabelsDirect: mocks.direct }));
vi.mock('@/lib/replacementLabelService', () => ({ getReplacementLabelPrintHistory: mocks.history }));
vi.mock('@/lib/exportPieceLabels', () => ({ createPieceLabelPrintPages: async () => [new DOMParser().parseFromString('<svg xmlns="http://www.w3.org/2000/svg" width="105mm" height="90mm"><text>Prévia vetorial</text></svg>', 'image/svg+xml').documentElement] }));
import ReplacementLabelPreviewModal from './ReplacementLabelPreviewModal';
import { forgetStationPrinter, saveStationPrinter } from '@/lib/labelPrinting/stationPrinter';
const order = { id: 'order1', status: 'released' };
beforeEach(() => { forgetStationPrinter(); mocks.prepare.mockResolvedValue({ labels: [{}] }); mocks.history.mockResolvedValue([]); mocks.print.mockResolvedValue({ records: 1, warnings: [] }); mocks.direct.mockReset().mockResolvedValue({ records: 1, warnings: [] }); });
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
  it('com a Zebra desta estação salva, envia direto e mantém o PDF como alternativa', async () => {
    saveStationPrinter({ device: { name: 'ZD230', uid: 'usb-1', connection: 'usb' }, feedOrientation: 'wide' });
    const close = vi.fn();
    render(<ReplacementLabelPreviewModal open order={order} onOpenChange={close} />);
    await screen.findByLabelText('Prévia da etiqueta de reposição');
    expect(screen.getByRole('button', { name: 'Abrir PDF' })).toBeEnabled();
    await userEvent.click(screen.getByRole('button', { name: 'Enviar para ZD230' }));
    await waitFor(() => expect(close).toHaveBeenCalledWith(false));
    expect(mocks.direct).toHaveBeenCalledWith([order], expect.objectContaining({ reprintReason: null, choice: expect.objectContaining({ feedOrientation: 'wide' }) }));
    expect(mocks.print).not.toHaveBeenCalled();
  });
});
