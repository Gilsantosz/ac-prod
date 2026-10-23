import { describe, expect, it, vi } from 'vitest';
import { createPinnedLabelOcrWorker } from './pinnedLabelOcrWorker';
function fixture() {
  let native;
  class WorkerMock { constructor(url) { this.url = url; this.sent = []; this.terminate = vi.fn(); native = this; } postMessage(packet, transfer) { this.sent.push({ packet, transfer }); } }
  const logger = vi.fn();
  const handle = createPinnedLabelOcrWorker({ workerPath: '/worker.min.js', corePath: '/core', langPath: '/lang', cachePath: 'local', logger }, { WorkerClass: WorkerMock });
  const reply = (status = 'resolve', data = {}) => { const packet = native.sent.at(-1).packet; native.onmessage({ data: { ...packet, status, data } }); };
  return { native, handle, reply, logger };
}
describe('pinned Tesseract 7 worker ownership', () => {
  it('owns and can terminate the native worker before load or language initialization has resolved', async () => {
    const { native, handle } = fixture(); const init = handle.initialize();
    expect(native.sent[0].packet.action).toBe('load');
    const rejected = expect(init).rejects.toMatchObject({ name: 'AbortError' });
    handle.terminate(); await rejected; expect(native.terminate).toHaveBeenCalledOnce(); expect(native.onmessage).toBe(null);
  });
  it('uses the pinned load/language/initialize protocol, encodes text only and transfers the photo bytes once', async () => {
    const { native, handle, reply, logger } = fixture(); const init = handle.initialize();
    expect(native.sent[0].packet.payload).toEqual({ options: { lstmOnly: true, corePath: '/core', logging: false } });
    reply(); await vi.waitFor(() => expect(native.sent.at(-1).packet.action).toBe('loadLanguage'));
    expect(native.sent.at(-1).packet.payload).toMatchObject({ langs: 'por', options: { langPath: '/lang', lstmOnly: true, gzip: true } });
    reply(); await vi.waitFor(() => expect(native.sent.at(-1).packet.action).toBe('initialize')); reply(); await init;
    const bytes = new Uint8Array([137, 80, 78, 71]), result = handle.recognize(bytes);
    expect(native.sent.at(-1).packet.payload).toMatchObject({ image: bytes, options: {}, output: { text: true } }); expect(native.sent.at(-1).transfer).toEqual([bytes.buffer]);
    reply('progress', { status: 'recognizing text', progress: 0.5 }); expect(logger).toHaveBeenCalledWith({ status: 'recognizing text', progress: 0.5 });
    reply('resolve', { text: '0010012989' }); expect(await result).toEqual({ data: { text: '0010012989' } }); handle.terminate();
  });
  it('fails and terminates immediately on language rejection instead of leaving initialization pending', async () => {
    const { native, handle, reply } = fixture(); const init = handle.initialize(); const rejected = expect(init).rejects.toThrow('HTTP 404');
    reply(); await vi.waitFor(() => expect(native.sent.at(-1).packet.action).toBe('loadLanguage')); reply('reject', 'HTTP 404');
    await rejected; expect(native.terminate).toHaveBeenCalledOnce();
  });
});
