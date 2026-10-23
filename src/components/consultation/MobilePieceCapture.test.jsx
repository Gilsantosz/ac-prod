import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
const mocks = vi.hoisted(() => ({ connect: vi.fn(), disconnect: vi.fn(), start: vi.fn(), recognize: vi.fn(), dispose: vi.fn(), onTagRead: vi.fn() }));
vi.mock('@/lib/readers/CameraScannerAdapter', () => ({ default: class { connect = mocks.connect; disconnect = mocks.disconnect; startReading = mocks.start; onTagRead = mocks.onTagRead; } }));
vi.mock('@/lib/mobileLabelRecognitionService', () => ({ createMobileLabelRecognizer: () => ({ recognize: mocks.recognize, dispose: mocks.dispose }) }));
import MobilePieceCapture from './MobilePieceCapture';
beforeEach(() => {
  for (const method of Object.values(mocks)) method.mockReset();
  mocks.connect.mockResolvedValue({}); mocks.disconnect.mockResolvedValue({}); mocks.start.mockResolvedValue({});
  mocks.recognize.mockResolvedValue({ text: 'Pedido: 143364\nRastreabilidade: 0010012989', barcodes: ['0010012989', 'LAT00360661A'], hasReferences: true });
});
describe('captura local para consulta, separada da coleta produtiva', () => {
  it('opens neither the camera nor OCR until the user chooses a reading action', () => {
    render(<MobilePieceCapture onReference={vi.fn()} onClose={vi.fn()} />);
    expect(mocks.connect).not.toHaveBeenCalled(); expect(mocks.recognize).not.toHaveBeenCalled();
    expect(screen.getByText(/uma foto da peça não comprova medidas/)).toBeVisible();
  });
  it('disconnects immediately after a barcode, emits a search reference and never rearms for a productive collection', async () => {
    const onReference = vi.fn();
    const page = render(<MobilePieceCapture onReference={onReference} onClose={vi.fn()} />);
    await userEvent.click(screen.getByRole('button', { name: 'Ler código ao vivo' }));
    await waitFor(() => expect(mocks.start).toHaveBeenCalledOnce());
    await mocks.onTagRead.mock.calls[0][0]({ rawValue: '0010012989' });
    expect(mocks.disconnect).toHaveBeenCalled();
    expect(onReference).toHaveBeenCalledWith({ query: '0010012989', filters: {}, origin: 'barcode_camera' });
    expect(mocks.start).toHaveBeenCalledOnce();
    page.unmount(); expect(mocks.disconnect).toHaveBeenCalled();
  });
  it('keeps all photographed barcodes for explicit user choice without auto-search or auto-print', async () => {
    const onReference = vi.fn();
    render(<MobilePieceCapture onReference={onReference} onClose={vi.fn()} />);
    await userEvent.upload(screen.getByLabelText('Foto da etiqueta'), new File(['image'], 'label.png', { type: 'image/png' }));
    const first = await screen.findByRole('button', { name: '0010012989', exact: true });
    expect(screen.getByRole('button', { name: 'LAT00360661A' })).toBeVisible();
    expect(onReference).not.toHaveBeenCalled();
    await userEvent.click(first);
    expect(onReference).toHaveBeenCalledWith({ query: '0010012989', filters: {}, origin: 'barcode_photo' });
  });
  it('aborts and disposes an in-flight photo when closing the page, ignoring late extracted text', async () => {
    let resolve;
    mocks.recognize.mockImplementation(() => new Promise(done => { resolve = done; }));
    const onReference = vi.fn();
    const page = render(<MobilePieceCapture onReference={onReference} onClose={vi.fn()} />);
    await userEvent.upload(screen.getByLabelText('Foto da etiqueta'), new File(['image'], 'label.png', { type: 'image/png' }));
    const signal = mocks.recognize.mock.calls[0][1].signal;
    page.unmount();
    expect(signal.aborted).toBe(true); expect(mocks.dispose).toHaveBeenCalled();
    resolve({ text: 'Cliente: OUTRO', barcodes: [], hasReferences: true });
    expect(onReference).not.toHaveBeenCalled();
  });
});
