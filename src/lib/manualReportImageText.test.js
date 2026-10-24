import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { readManualReportImage } from './manualReportImageText';
const file = () => new File(['synthetic image'], 'relatorio.png', { type: 'image/png' });
let close;
beforeEach(() => {
  close = vi.fn();
  vi.stubGlobal('createImageBitmap', vi.fn(async () => ({ width: 1200, height: 800, close })));
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ fillRect: vi.fn(), drawImage: vi.fn() });
  vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation(callback => callback({ arrayBuffer: async () => new Uint8Array([137, 80, 78, 71]).buffer }));
});
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });
it('uses bundled same-origin assets, returns editable text, and releases image/worker resources', async () => {
  const terminate = vi.fn(), recognize = vi.fn(async () => ({ data: { text: 'Peças embaladas: 150' } }));
  const createOcr = vi.fn(() => ({ initialize: async () => {}, recognize, terminate }));
  expect(await readManualReportImage(file(), { createOcr })).toBe('Peças embaladas: 150');
  for (const key of ['workerPath', 'corePath', 'langPath']) expect(new URL(createOcr.mock.calls[0][0][key]).origin).toBe(window.location.origin);
  expect(recognize.mock.calls[0][0]).toBeInstanceOf(Uint8Array);
  expect(terminate).toHaveBeenCalledOnce(); expect(close).toHaveBeenCalledOnce();
});
it('cancels without waiting for initialization and ignores a late completion', async () => {
  const terminate = vi.fn(), controller = new AbortController(); let resolve;
  const createOcr = vi.fn(() => ({ initialize: () => new Promise(done => { resolve = done; }), recognize: vi.fn(), terminate }));
  const pending = readManualReportImage(file(), { signal: controller.signal, createOcr });
  const rejected = expect(pending).rejects.toMatchObject({ name: 'AbortError' });
  await vi.waitFor(() => expect(createOcr).toHaveBeenCalledOnce());
  controller.abort(); await rejected;
  expect(terminate).toHaveBeenCalledOnce(); expect(close).toHaveBeenCalledOnce(); resolve();
});
it('bounds a stuck recognition job and permits another attempt', async () => {
  const terminate = vi.fn();
  const createOcr = () => ({ initialize: async () => {}, recognize: () => new Promise(() => {}), terminate });
  await expect(readManualReportImage(file(), { createOcr, timeoutMs: 20 })).rejects.toThrow('Recorte a imagem');
  expect(terminate).toHaveBeenCalledOnce(); expect(close).toHaveBeenCalledOnce();
});
it('rejects unsupported files, excessive decoded pixels and empty recognition', async () => {
  const createOcr = vi.fn();
  await expect(readManualReportImage(new File(['x'], 'arquivo.pdf', { type: 'application/pdf' }), { createOcr })).rejects.toThrow('foto');
  vi.stubGlobal('createImageBitmap', vi.fn(async () => ({ width: 7000, height: 5000, close })));
  await expect(readManualReportImage(file(), { createOcr })).rejects.toThrow('24 megapixels');
  expect(createOcr).not.toHaveBeenCalled();
  vi.stubGlobal('createImageBitmap', vi.fn(async () => ({ width: 1200, height: 800, close })));
  await expect(readManualReportImage(file(), { createOcr: () => ({ initialize: async () => {}, recognize: async () => ({ data: { text: '' } }), terminate: vi.fn() }) })).rejects.toThrow('Nenhum texto');
});
