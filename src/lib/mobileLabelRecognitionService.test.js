import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createMobileLabelRecognizer } from './mobileLabelRecognitionService';
const deferred = () => { let resolve; const promise = new Promise(done => { resolve = done; }); return { resolve, promise }; };
const file = () => new File(['photo pixels'], 'etiqueta.png', { type: 'image/png' });
let close;
beforeEach(() => {
  close = vi.fn();
  vi.stubGlobal('createImageBitmap', vi.fn(async () => ({ width: 1200, height: 800, close })));
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ drawImage: vi.fn() });
  vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation(callback => callback({ arrayBuffer: async () => new Uint8Array([137, 80, 78, 71]).buffer }));
});
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });
describe('reconhecimento local e cancelável da etiqueta', () => {
  it('recovers a cache or optimized-core initialization failure using the portable core without cache', async () => {
    const failed = { initialize: vi.fn(async () => { throw new Error('Engine initialization failed'); }), recognize: vi.fn(), terminate: vi.fn() };
    const compatible = { initialize: vi.fn(async () => {}), recognize: vi.fn(async () => ({ data: { text: 'ID.ERP: 00127422' } })), terminate: vi.fn() };
    const createOcr = vi.fn().mockReturnValueOnce(failed).mockReturnValueOnce(compatible);
    const result = await createMobileLabelRecognizer({ createOcr, decodeBarcodes: async () => ({ barcodes: [] }) }).recognize(file());
    expect(result.query).toBe('00127422');
    expect(failed.terminate).toHaveBeenCalledOnce(); expect(failed.recognize).not.toHaveBeenCalled();
    expect(createOcr.mock.calls[1][0]).toMatchObject({ corePath: expect.stringContaining('tesseract-core-lstm.wasm.js'), cacheMethod: 'none' });
    expect(compatible.terminate).toHaveBeenCalledOnce();
  });
  it('reads numeric measures from OCR without spending a barcode pass in the measure-photo mode', async () => {
    const createOcr = vi.fn(() => ({ initialize: async () => {}, recognize: async () => ({ data: { text: '500x150.75x150,75mm' } }), terminate: vi.fn() }));
    const decodeBarcodes = vi.fn();
    const reader = createMobileLabelRecognizer({ createOcr, decodeBarcodes });
    const answer = await reader.recognize(file(), { preferMeasures: true });
    expect(decodeBarcodes).not.toHaveBeenCalled();
    expect(answer.measureCandidates).toEqual(['500x150.75x150.75mm']);
    expect(answer.barcodes).toEqual([]); expect(answer.hasReferences).toBe(true);
  });
  it('loads no engine until requested, uses same-origin worker assets and releases all resources', async () => {
    const terminate = vi.fn(), initialize = vi.fn(async () => {}), recognize = vi.fn(async () => ({ data: { text: 'Pedido: 00143364\nRastreabilidade: 0010012989' } }));
    const createOcr = vi.fn(() => ({ initialize, recognize, terminate }));
    const decodeBarcodes = vi.fn(async () => ({ barcodes: [], timedOut: false }));
    const reader = createMobileLabelRecognizer({ createOcr, decodeBarcodes });
    expect(createOcr).not.toHaveBeenCalled(); expect(decodeBarcodes).not.toHaveBeenCalled();
    const answer = await reader.recognize(file());
    expect(answer).toMatchObject({ query: '0010012989', filters: {}, suggestedFilters: { order: '00143364' }, barcodes: [] });
    const options = createOcr.mock.calls[0][0];
    for (const field of ['workerPath', 'corePath', 'langPath']) expect(new URL(options[field]).origin).toBe(window.location.origin);
    expect(recognize.mock.calls[0][0]).toBeInstanceOf(Uint8Array);
    expect(decodeBarcodes).toHaveBeenCalledWith(expect.any(HTMLCanvasElement), { signal: expect.any(AbortSignal), budgetMs: 3000 });
    expect(terminate).toHaveBeenCalledOnce(); expect(close).toHaveBeenCalledOnce();
  });
  it('terminates immediately even when OCR initialization never resolves', async () => {
    const initialization = deferred(), terminate = vi.fn(), recognize = vi.fn();
    const createOcr = vi.fn(() => ({ initialize: () => initialization.promise, terminate, recognize }));
    const reader = createMobileLabelRecognizer({ createOcr, decodeBarcodes: async () => ({ barcodes: [] }) });
    const pending = reader.recognize(file()); const rejected = expect(pending).rejects.toMatchObject({ name: 'AbortError' });
    await vi.waitFor(() => expect(createOcr).toHaveBeenCalledOnce());
    reader.dispose(); await rejected;
    expect(terminate).toHaveBeenCalledOnce(); expect(recognize).not.toHaveBeenCalled(); initialization.resolve();
  });
  it('cancels promptly during a stuck OCR job without waiting for a final engine result', async () => {
    const job = deferred(), terminate = vi.fn(), recognize = vi.fn(() => job.promise);
    const reader = createMobileLabelRecognizer({ createOcr: () => ({ initialize: async () => {}, terminate, recognize }), decodeBarcodes: async () => ({ barcodes: [] }) });
    const controller = new AbortController(), pending = reader.recognize(file(), { signal: controller.signal });
    const rejected = expect(pending).rejects.toMatchObject({ name: 'AbortError' });
    await vi.waitFor(() => expect(recognize).toHaveBeenCalledOnce()); controller.abort(); await rejected;
    expect(terminate).toHaveBeenCalledOnce(); expect(close).toHaveBeenCalledOnce(); job.resolve({ data: { text: 'OUTRO' } });
  });
  it('stops the barcode worker path as well when disposed before OCR has started', async () => {
    let barcodeSignal;
    const decodeBarcodes = vi.fn((_canvas, { signal }) => { barcodeSignal = signal; return new Promise((_, reject) => signal.addEventListener('abort', () => reject(new DOMException('Cancelado', 'AbortError')))); });
    const createOcr = vi.fn(), reader = createMobileLabelRecognizer({ createOcr, decodeBarcodes });
    const pending = reader.recognize(file()); const rejected = expect(pending).rejects.toMatchObject({ name: 'AbortError' });
    await vi.waitFor(() => expect(decodeBarcodes).toHaveBeenCalledOnce()); reader.dispose(); await rejected;
    expect(barcodeSignal.aborted).toBe(true); expect(createOcr).not.toHaveBeenCalled();
  });
  it('preserves all photo barcode candidates without manufacturing a client or physical identity', async () => {
    const reader = createMobileLabelRecognizer({ createOcr: () => ({ initialize: async () => {}, terminate: vi.fn(), recognize: async () => ({ data: { text: '' } }) }), decodeBarcodes: async () => ({ barcodes: ['0010012989', 'LAT00360661A'] }) });
    const answer = await reader.recognize(file());
    expect(answer.barcodes).toEqual(['0010012989', 'LAT00360661A']); expect(answer.query).toBe(''); expect(answer.filters).toEqual({});
  });
  it('continues to OCR when barcode decoding exhausts its fixed budget', async () => {
    const reader = createMobileLabelRecognizer({ createOcr: () => ({ initialize: async () => {}, terminate: vi.fn(), recognize: async () => ({ data: { text: 'Rastreabilidade: 0010012989' } }) }), decodeBarcodes: async () => ({ barcodes: [], timedOut: true }) });
    const answer = await reader.recognize(file()); expect(answer.query).toBe('0010012989'); expect(answer.warning).toContain('excedeu o tempo');
  });
  it('rejects excessive decoded pixels before starting any OCR or barcode engine', async () => {
    vi.stubGlobal('createImageBitmap', vi.fn(async () => ({ width: 7000, height: 5000, close })));
    const createOcr = vi.fn(), decodeBarcodes = vi.fn();
    await expect(createMobileLabelRecognizer({ createOcr, decodeBarcodes }).recognize(file())).rejects.toThrow('24 megapixels');
    expect(createOcr).not.toHaveBeenCalled(); expect(decodeBarcodes).not.toHaveBeenCalled(); expect(close).toHaveBeenCalledOnce();
  });
  it('offers already decoded barcodes before a slow OCR job completes, without selecting one automatically', async () => {
    const job = deferred(), controller = new AbortController(), onBarcodes = vi.fn();
    const reader = createMobileLabelRecognizer({ createOcr: () => ({ initialize: async () => {}, terminate: vi.fn(), recognize: () => job.promise }), decodeBarcodes: async () => ({ barcodes: ['0010012989', 'LAT00360661A'] }) });
    const pending = reader.recognize(file(), { signal: controller.signal, onBarcodes }); const rejected = expect(pending).rejects.toMatchObject({ name: 'AbortError' });
    await vi.waitFor(() => expect(onBarcodes).toHaveBeenCalledWith(['0010012989', 'LAT00360661A'])); controller.abort(); await rejected; job.resolve({ data: { text: '' } });
  });
  it('falls back to HTML image decoding if createImageBitmap exists but rejects a valid mobile photo', async () => {
    vi.stubGlobal('createImageBitmap', vi.fn(async () => { throw new Error('Unsupported image decoder'); }));
    const revoke = vi.fn(), RealURL = globalThis.URL;
    class LocalURL extends RealURL { static createObjectURL() { return 'blob:local-photo'; } static revokeObjectURL(value) { revoke(value); } }
    vi.stubGlobal('URL', LocalURL);
    vi.stubGlobal('Image', class { width = 1200; height = 800; set src(_value) { queueMicrotask(() => this.onload()); } });
    const reader = createMobileLabelRecognizer({ createOcr: () => ({ initialize: async () => {}, terminate: vi.fn(), recognize: async () => ({ data: { text: 'Cliente: TESTE' } }) }), decodeBarcodes: async () => ({ barcodes: [] }) });
    expect((await reader.recognize(file())).filters).toEqual({ customer: 'TESTE' }); expect(revoke).toHaveBeenCalledWith('blob:local-photo');
  });
});

