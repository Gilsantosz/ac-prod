import { afterEach, describe, expect, it, vi } from 'vitest';
import CameraScannerAdapter from './CameraScannerAdapter';
const deferred = () => { let resolve; const promise = new Promise(done => { resolve = done; }); return { resolve, promise }; };
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('camera lifecycle and local ZXing', () => {
  it('stops a stream whose permission resolves after disconnect, instead of reopening the camera', async () => {
    const permission = deferred(), stop = vi.fn();
    vi.stubGlobal('navigator', { mediaDevices: { getUserMedia: () => permission.promise } });
    const adapter = new CameraScannerAdapter();
    const pending = adapter.connect();
    const rejected = expect(pending).rejects.toMatchObject({ name: 'AbortError' });
    await adapter.disconnect();
    permission.resolve({ getTracks: () => [{ stop }] });
    await rejected; expect(stop).toHaveBeenCalledOnce(); expect(adapter.connected).toBe(false);
  });
  it('loads an injected local decoder only when reading is started and stops decoder controls on disconnect', async () => {
    const stop = vi.fn(), streamStop = vi.fn();
    vi.stubGlobal('navigator', { mediaDevices: { getUserMedia: async () => ({ getTracks: () => [{ stop: streamStop }] }) } });
    const loader = vi.fn(async () => ({ BrowserMultiFormatReader: class { async decodeFromStream() { return { stop }; } } }));
    const adapter = new CameraScannerAdapter({ zxingLoader: loader });
    expect(loader).not.toHaveBeenCalled();
    await adapter.connect(); expect(loader).not.toHaveBeenCalled();
    expect(await adapter.startReading()).toMatchObject({ engine: 'zxing' });
    await adapter.disconnect(); expect(stop).toHaveBeenCalledOnce(); expect(streamStop).toHaveBeenCalledOnce();
  });
  it('discards a decoder that finishes initialization after the camera was closed', async () => {
    const controls = deferred(), stop = vi.fn(), emitted = vi.fn();
    vi.stubGlobal('navigator', { mediaDevices: { getUserMedia: async () => ({ getTracks: () => [{ stop: vi.fn() }] }) } });
    let callback;
    const adapter = new CameraScannerAdapter({ zxingLoader: async () => ({ BrowserMultiFormatReader: class { decodeFromStream(_stream, _video, listener) { callback = listener; return controls.promise; } } }) });
    adapter.onTagRead(emitted); await adapter.connect();
    const pending = adapter.startReading(); const rejected = expect(pending).rejects.toMatchObject({ name: 'AbortError' });
    await vi.waitFor(() => expect(callback).toBeTypeOf('function'));
    await adapter.disconnect(); controls.resolve({ stop }); await rejected;
    callback({ getText: () => '10001234' });
    expect(stop).toHaveBeenCalledOnce(); expect(emitted).not.toHaveBeenCalled();
  });
  it('does not emit a late native detection or schedule another frame after pause', async () => {
    const frame = deferred(), emitted = vi.fn(), raf = vi.fn();
    const adapter = new CameraScannerAdapter({ videoElement: {} });
    adapter.onTagRead(emitted); adapter.connected = true; adapter.detector = { detect: () => frame.promise };
    vi.stubGlobal('requestAnimationFrame', raf);
    const scan = adapter.scanNative(); await adapter.stopReading();
    frame.resolve([{ rawValue: '10001234', format: 'code_128' }]); await scan;
    expect(emitted).not.toHaveBeenCalled(); expect(raf).not.toHaveBeenCalled();
  });
  it('closes acquired tracks if the video cannot play', async () => {
    const stop = vi.fn();
    vi.stubGlobal('navigator', { mediaDevices: { getUserMedia: async () => ({ getTracks: () => [{ stop }] }) } });
    const video = { srcObject: null, setAttribute: vi.fn(), play: vi.fn().mockRejectedValue(new Error('Playback denied')) };
    const adapter = new CameraScannerAdapter({ videoElement: video });
    await expect(adapter.connect()).rejects.toThrow('Playback denied');
    expect(stop).toHaveBeenCalledOnce(); expect(adapter.connected).toBe(false); expect(video.srcObject).toBe(null);
  });
  it('reconnects when restarting ZXing after its stop controls ended the old stream', async () => {
    const streams = [0, 1].map(() => { const track = { readyState: 'live', stop() { this.readyState = 'ended'; } }; return { getTracks: () => [track] }; });
    const getUserMedia = vi.fn().mockResolvedValueOnce(streams[0]).mockResolvedValueOnce(streams[1]);
    vi.stubGlobal('navigator', { mediaDevices: { getUserMedia } });
    const adapter = new CameraScannerAdapter({ zxingLoader: async () => ({ BrowserMultiFormatReader: class { async decodeFromStream(stream) { return { stop: () => stream.getTracks().forEach(track => track.stop()) }; } } }) });
    await adapter.startReading(); await adapter.stopReading();
    await adapter.startReading();
    expect(getUserMedia).toHaveBeenCalledTimes(2); expect(adapter.stream).toBe(streams[1]); await adapter.disconnect();
  });
});
