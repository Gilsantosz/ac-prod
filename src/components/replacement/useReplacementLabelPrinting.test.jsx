import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
const mocks = vi.hoisted(() => ({ direct: vi.fn(), history: vi.fn(), toast: { loading: vi.fn(), success: vi.fn(), error: vi.fn(), info: vi.fn(), dismiss: vi.fn() } }));
vi.mock('@/lib/exportReplacementLabels', () => ({ printReplacementLabelsDirect: mocks.direct }));
vi.mock('@/lib/replacementLabelService', () => ({ getReplacementLabelPrintHistory: mocks.history }));
vi.mock('./ReplacementLabelPreviewModal', () => ({ default: ({ order, autoReprintReason }) => <div>Prévia em PDF de {order.id}{autoReprintReason ? ` · motivo automático: ${autoReprintReason}` : ''}</div> }));
vi.mock('sonner', () => ({ toast: mocks.toast }));
import { useReplacementLabelPrinting } from './useReplacementLabelPrinting';
import { forgetStationPrinter, saveStationPrinter } from '@/lib/labelPrinting/stationPrinter';
import { BrowserPrintUnavailableError } from '@/lib/labelPrinting/browserPrintClient';

const order = { id: 'o1', status: 'released', replacement_code: 'REP-1', original_piece: { piece_name: 'FUNDO', traceability_code: '10093116' } };
function Station() {
  const printing = useReplacementLabelPrinting();
  return <><button type="button" onClick={() => printing.requestPrint(order)}>Imprimir etiqueta da peça</button>{printing.element}</>;
}
const zebra = { device: { name: 'ZD230', uid: 'usb-1', connection: 'usb' }, feedOrientation: 'wide' };

beforeEach(() => {
  mocks.direct.mockReset().mockResolvedValue({ records: 1, warnings: [] });
  mocks.history.mockReset().mockResolvedValue([]);
  Object.values(mocks.toast).forEach(fn => fn.mockReset());
});
afterEach(() => { cleanup(); forgetStationPrinter(); });

describe('botão "Imprimir etiqueta da peça" no Posto', () => {
  it('sem impressora salva neste computador abre a prévia e o PDF, como antes', async () => {
    render(<Station />);
    await userEvent.click(screen.getByRole('button', { name: 'Imprimir etiqueta da peça' }));
    expect(screen.getByText('Prévia em PDF de o1')).toBeInTheDocument();
    expect(mocks.direct).not.toHaveBeenCalled();
  });

  it('com a Zebra salva, a 1ª via vai direto, sem prévia nem motivo', async () => {
    saveStationPrinter(zebra);
    render(<Station />);
    await userEvent.click(screen.getByRole('button', { name: 'Imprimir etiqueta da peça' }));
    await waitFor(() => expect(mocks.direct).toHaveBeenCalledWith([order], expect.objectContaining({ choice: expect.objectContaining({ device: zebra.device }), reprintReason: null })));
    expect(mocks.toast.success).toHaveBeenCalledWith('Etiqueta enviada para ZD230.', expect.anything());
    expect(screen.queryByText(/Prévia em PDF/)).not.toBeInTheDocument();
  });

  it('com a impressão automática do Chrome salva, envia direto e avisa com o nome da estação', async () => {
    saveStationPrinter({ method: 'chrome', name: 'ZD230 Reposição' });
    render(<Station />);
    await userEvent.click(screen.getByRole('button', { name: 'Imprimir etiqueta da peça' }));
    await waitFor(() => expect(mocks.direct).toHaveBeenCalledWith([order], expect.objectContaining({ choice: expect.objectContaining({ method: 'chrome', name: 'ZD230 Reposição' }), reprintReason: null })));
    expect(mocks.toast.loading).toHaveBeenCalledWith('Enviando etiqueta para ZD230 Reposição…', expect.anything());
    expect(mocks.toast.success).toHaveBeenCalledWith('Etiqueta enviada para ZD230 Reposição.', expect.anything());
  });

  it('peça já impressa pede o motivo antes de enviar', async () => {
    saveStationPrinter(zebra);
    mocks.history.mockResolvedValue([{ copy_number: 1 }]);
    render(<Station />);
    await userEvent.click(screen.getByRole('button', { name: 'Imprimir etiqueta da peça' }));
    const reprint = await screen.findByRole('button', { name: 'Reimprimir' });
    expect(reprint).toBeDisabled();
    expect(mocks.direct).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole('radio', { name: 'Etiqueta danificada ou ilegível' }));
    await userEvent.type(screen.getByLabelText('Detalhe do motivo da reimpressão'), 'molhou');
    await userEvent.click(reprint);
    await waitFor(() => expect(mocks.direct).toHaveBeenCalledWith([order], expect.objectContaining({ reprintReason: 'Etiqueta danificada ou ilegível', reprintReasonDetails: 'molhou' })));
  });

  it('se o servidor exigir motivo (histórico não lido), abre o pedido de motivo', async () => {
    saveStationPrinter(zebra);
    mocks.direct.mockRejectedValueOnce(new Error('Toda reimpressao (2a via em diante) exige motivo obrigatorio.'));
    render(<Station />);
    await userEvent.click(screen.getByRole('button', { name: 'Imprimir etiqueta da peça' }));
    expect(await screen.findByRole('heading', { name: 'Reimprimir etiqueta' })).toBeInTheDocument();
    expect(mocks.toast.error).not.toHaveBeenCalled();
  });

  it('Browser Print fechado: avisa e oferece o PDF; falha depois do registro sugere o motivo certo', async () => {
    saveStationPrinter(zebra);
    mocks.direct.mockRejectedValueOnce(new BrowserPrintUnavailableError());
    render(<Station />);
    await userEvent.click(screen.getByRole('button', { name: 'Imprimir etiqueta da peça' }));
    await waitFor(() => expect(mocks.toast.error).toHaveBeenCalled());
    const [message, options] = mocks.toast.error.mock.lastCall;
    expect(message).toMatch(/Browser Print.*use o PDF/);
    expect(options.action.label).toBe('Abrir PDF');

    mocks.direct.mockRejectedValueOnce(Object.assign(new Error('O Browser Print não confirmou o envio a tempo.'), { registeredBeforeFailure: true }));
    await userEvent.click(screen.getByRole('button', { name: 'Imprimir etiqueta da peça' }));
    await waitFor(() => expect(mocks.toast.error).toHaveBeenCalledTimes(2));
    expect(mocks.toast.error.mock.lastCall[1].action).toBeUndefined();
    mocks.history.mockResolvedValue([{ copy_number: 1 }]);
    await userEvent.click(screen.getByRole('button', { name: 'Imprimir etiqueta da peça' }));
    expect(await screen.findByRole('radio', { name: 'Falha no envio à impressora' })).toBeChecked();
  });

  it('ordem cancelada não imprime', async () => {
    saveStationPrinter(zebra);
    function Cancelled() { const printing = useReplacementLabelPrinting(); return <button type="button" onClick={() => printing.requestPrint({ ...order, status: 'cancelled' })}>Imprimir</button>; }
    render(<Cancelled />);
    await userEvent.click(screen.getByRole('button', { name: 'Imprimir' }));
    expect(mocks.history).not.toHaveBeenCalled();
    expect(mocks.direct).not.toHaveBeenCalled();
  });
});

describe('Posto de Reposição: 2ª via sem pedir motivo', () => {
  const AUTO = 'Reimpressão no Posto de Reposição';
  function AutoStation() {
    const printing = useReplacementLabelPrinting({ autoReprintReason: AUTO });
    return <><button type="button" onClick={() => printing.requestPrint(order)}>Imprimir etiqueta da peça</button>{printing.element}</>;
  }

  it('peça já impressa vai direto com o motivo automático, sem abrir a janela', async () => {
    saveStationPrinter(zebra);
    mocks.history.mockResolvedValue([{ copy_number: 1 }]);
    render(<AutoStation />);
    await userEvent.click(screen.getByRole('button', { name: 'Imprimir etiqueta da peça' }));
    await waitFor(() => expect(mocks.direct).toHaveBeenCalledWith([order], expect.objectContaining({ reprintReason: AUTO })));
    expect(screen.queryByRole('heading', { name: 'Reimprimir etiqueta' })).not.toBeInTheDocument();
  });

  it('1ª via continua sem motivo', async () => {
    saveStationPrinter(zebra);
    render(<AutoStation />);
    await userEvent.click(screen.getByRole('button', { name: 'Imprimir etiqueta da peça' }));
    await waitFor(() => expect(mocks.direct).toHaveBeenCalledWith([order], expect.objectContaining({ reprintReason: null })));
  });

  it('se o servidor exigir motivo, repete uma vez com o motivo automático', async () => {
    saveStationPrinter(zebra);
    mocks.direct.mockRejectedValueOnce(new Error('Toda reimpressao (2a via em diante) exige motivo obrigatorio.'));
    render(<AutoStation />);
    await userEvent.click(screen.getByRole('button', { name: 'Imprimir etiqueta da peça' }));
    await waitFor(() => expect(mocks.direct).toHaveBeenCalledTimes(2));
    expect(mocks.direct.mock.lastCall[1]).toMatchObject({ reprintReason: AUTO });
    expect(screen.queryByRole('heading', { name: 'Reimprimir etiqueta' })).not.toBeInTheDocument();
  });

  it('pelo PDF, a prévia recebe o motivo automático', async () => {
    render(<AutoStation />);
    await userEvent.click(screen.getByRole('button', { name: 'Imprimir etiqueta da peça' }));
    expect(screen.getByText(`Prévia em PDF de o1 · motivo automático: ${AUTO}`)).toBeInTheDocument();
  });
});
