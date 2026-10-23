import { afterEach, describe, expect, it, vi } from 'vitest';
import { decodeMobilePhotoBarcodes } from './mobilePhotoBarcode';
const canvas = { width: 2, height: 2, getContext: () => ({ getImageData: () => ({ data: new Uint8ClampedArray(16) }) }) };
afterEach(() => vi.useRealTimers());
describe('bounded photo barcode worker', () => {
  it('kills a nonresponding decoder at its budget and returns control to OCR', async () => {
    vi.useFakeTimers(); const terminate = vi.fn(), postMessage = vi.fn();
    const pending = decodeMobilePhotoBarcodes(canvas, { createWorker: () => ({ terminate, postMessage }), budgetMs: 3000 });
    await vi.advanceTimersByTimeAsync(3000); expect(await pending).toEqual({ barcodes: [], timedOut: true }); expect(terminate).toHaveBeenCalledOnce();
  });
  it('terminates synchronous decoding promptly on abort and ignores its eventual result', async () => {
    const controller = new AbortController(), worker = { terminate: vi.fn(), postMessage: vi.fn() };
    const pending = decodeMobilePhotoBarcodes(canvas, { signal: controller.signal, createWorker: () => worker });
    const rejected = expect(pending).rejects.toMatchObject({ name: 'AbortError' }); controller.abort(); await rejected;
    worker.onmessage({ data: { barcodes: ['OUTRO'] } }); expect(worker.terminate).toHaveBeenCalledOnce();
  });
  it('deduplicates real decoder results and releases the worker before resolving', async () => {
    const worker = { terminate: vi.fn(), postMessage: vi.fn() };
    const pending = decodeMobilePhotoBarcodes(canvas, { createWorker: () => worker }); worker.onmessage({ data: { barcodes: ['0010012989', '0010012989'] } });
    expect(await pending).toEqual({ barcodes: ['0010012989'], timedOut: false }); expect(worker.terminate).toHaveBeenCalledOnce();
  });
  it('retains checksum-validated partial results when the overall photo budget expires', async () => {
    vi.useFakeTimers(); const worker = { terminate: vi.fn(), postMessage: vi.fn() };
    const pending = decodeMobilePhotoBarcodes(canvas, { createWorker: () => worker }); worker.onmessage({ data: { barcodes: ['0010012989'], done: false } });
    worker.onmessage({ data: { barcodes: ['LAT00360661A'], done: false } }); await vi.advanceTimersByTimeAsync(3000);
    expect(await pending).toEqual({ barcodes: ['0010012989', 'LAT00360661A'], timedOut: true }); expect(worker.terminate).toHaveBeenCalledOnce();
  });
});
