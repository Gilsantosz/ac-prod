import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render, screen, waitFor } from '@testing-library/react';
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
afterEach(() => { vi.unstubAllGlobals(); });
describe('captura local para consulta, separada da coleta produtiva', () => {
  it('uses legible partial label fields together when no barcode or ERP is available', async () => {
    mocks.recognize.mockResolvedValue({ text: 'Ambiente: SALA SINTETICA\nPeça: PAINEL\nMedidas: 338x175x15', barcodes: [], hasReferences: true });
    const onReference = vi.fn();
    render(<MobilePieceCapture onReference={onReference} onClose={vi.fn()} />);
    await userEvent.upload(screen.getByLabelText('Escolher imagem da etiqueta'), new File(['image'], 'label.png', { type: 'image/png' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Consultar referências do texto' }));
    expect(onReference).toHaveBeenCalledWith(expect.objectContaining({ query: '', filters: { environment: 'SALA SINTETICA', measure_search: '338x175x15mm' }, searchPlan: expect.any(Array), origin: 'label_text' }));
  });
  it('reads a measure photo without a barcode, offers the normalized tuple and uses corrected text', async () => {
    mocks.recognize.mockResolvedValue({ text: '500x150.75x150,75mm', barcodes: [], hasReferences: true });
    const onReference = vi.fn();
    render(<MobilePieceCapture mode="measures" onReference={onReference} onClose={vi.fn()} />);
    await userEvent.upload(screen.getByLabelText('Tirar foto das medidas'), new File(['image'], 'medidas.png', { type: 'image/png' }));
    expect(await screen.findByRole('button', { name: 'Buscar medidas 500x150.75x150.75mm' })).toBeVisible();
    expect(mocks.recognize.mock.lastCall[1].preferMeasures).toBe(true);
    expect(onReference).not.toHaveBeenCalled();
    await userEvent.clear(screen.getByRole('textbox', { name: 'Texto extraído da etiqueta' }));
    await userEvent.type(screen.getByRole('textbox', { name: 'Texto extraído da etiqueta' }), '500x150,75x18mm');
    await userEvent.click(screen.getByRole('button', { name: 'Buscar medidas 500x150.75x18mm' }));
    expect(onReference).toHaveBeenCalledWith({ query: '', filters: {}, measureSearch: '500x150.75x18mm', origin: 'measure_photo' });
  });
  it('opens neither the camera nor OCR until the user chooses a reading action', () => {
    render(<MobilePieceCapture onReference={vi.fn()} onClose={vi.fn()} />);
    expect(mocks.connect).not.toHaveBeenCalled(); expect(mocks.recognize).not.toHaveBeenCalled();
    expect(screen.getByText(/Uma foto da peça sem medidas legíveis/)).toBeVisible();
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
    await userEvent.upload(screen.getByLabelText('Escolher imagem da etiqueta'), new File(['image'], 'label.png', { type: 'image/png' }));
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
    await userEvent.upload(screen.getByLabelText('Escolher imagem da etiqueta'), new File(['image'], 'label.png', { type: 'image/png' }));
    const signal = mocks.recognize.mock.calls[0][1].signal;
    page.unmount();
    expect(signal.aborted).toBe(true); expect(mocks.dispose).toHaveBeenCalled();
    resolve({ text: 'Cliente: OUTRO', barcodes: [], hasReferences: true });
    expect(onReference).not.toHaveBeenCalled();
  });
  it('offers the gallery without a capture attribute, separately from taking a new rear-camera photo', async () => {
    render(<MobilePieceCapture onReference={vi.fn()} onClose={vi.fn()} />);
    const gallery = screen.getByLabelText('Escolher imagem da etiqueta'), camera = screen.getByLabelText('Tirar foto da etiqueta');
    expect(gallery).not.toHaveAttribute('capture'); expect(camera).toHaveAttribute('capture', 'environment');
    expect(gallery).toHaveAttribute('type', 'file'); expect(gallery).toHaveAttribute('accept', 'image/jpeg,image/png,image/webp,image/bmp');
    await userEvent.upload(gallery, new File(['image'], 'galeria.jpg', { type: 'image/jpeg' }));
    expect(await screen.findByText('Imagem selecionada: galeria.jpg')).toBeVisible(); expect(mocks.recognize).toHaveBeenCalledOnce(); expect(mocks.connect).not.toHaveBeenCalled();
  });
  it('passes a prioritized text reference plus optional suggestions instead of all OCR fields as AND filters', async () => {
    mocks.recognize.mockResolvedValue({ text: 'Pedido: 143364\nCliente: NOMF MAL LIDO\nMaterial: MDF | Cor: CINZA\nRastreabilidade: 0010012989', barcodes: [], hasReferences: true });
    const onReference = vi.fn(); render(<MobilePieceCapture onReference={onReference} onClose={vi.fn()} />);
    await userEvent.upload(screen.getByLabelText('Escolher imagem da etiqueta'), new File(['image'], 'label.png', { type: 'image/png' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Consultar referências do texto' }));
    expect(onReference).toHaveBeenCalledWith(expect.objectContaining({ query: '0010012989', filters: {}, suggestedFilters: { order: '143364', customer: 'NOMF MAL LIDO', material: 'MDF', color: 'CINZA' }, origin: 'label_text' }));
  });
  it('allows choosing a complete decoded barcode while OCR is still pending and cancels the unused OCR job', async () => {
    let resolve, signal;
    mocks.recognize.mockImplementation((_file, options) => { signal = options.signal; options.onBarcodes(['0010012989', 'LAT00360661A']); return new Promise(done => { resolve = done; }); });
    const onReference = vi.fn(); render(<MobilePieceCapture onReference={onReference} onClose={vi.fn()} />);
    await userEvent.upload(screen.getByLabelText('Escolher imagem da etiqueta'), new File(['image'], 'label.png', { type: 'image/png' }));
    await userEvent.click(await screen.findByRole('button', { name: 'LAT00360661A', exact: true }));
    expect(onReference).toHaveBeenCalledWith({ query: 'LAT00360661A', filters: {}, origin: 'barcode_photo' }); expect(signal.aborted).toBe(true); expect(mocks.dispose).toHaveBeenCalled();
    await act(async () => resolve({ text: 'LATE INVALID', barcodes: [], hasReferences: false })); expect(screen.queryByDisplayValue('LATE INVALID')).not.toBeInTheDocument();
  });
  it('shows a local preview and releases each object URL on replacement and unmount', async () => {
    const create = vi.fn().mockReturnValueOnce('blob:photo-1').mockReturnValueOnce('blob:photo-2'), revoke = vi.fn(), RealURL = globalThis.URL;
    class LocalURL extends RealURL { static createObjectURL(file) { return create(file); } static revokeObjectURL(value) { revoke(value); } }
    vi.stubGlobal('URL', LocalURL);
    const page = render(<MobilePieceCapture onReference={vi.fn()} onClose={vi.fn()} />), input = screen.getByLabelText('Escolher imagem da etiqueta');
    await userEvent.upload(input, new File(['one'], 'one.jpg', { type: 'image/jpeg' })); expect(await screen.findByRole('img', { name: 'Prévia local da etiqueta selecionada' })).toHaveAttribute('src', 'blob:photo-1');
    await userEvent.upload(input, new File(['two'], 'two.jpg', { type: 'image/jpeg' })); expect(revoke).toHaveBeenCalledWith('blob:photo-1'); page.unmount(); expect(revoke).toHaveBeenCalledWith('blob:photo-2');
  });
});

