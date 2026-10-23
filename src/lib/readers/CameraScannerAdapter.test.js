import { afterEach, describe, expect, it, vi } from 'vitest';
import CameraScannerAdapter from './CameraScannerAdapter';
const deferred = () => { let resolve; const promise = new Promise(done => { resolve = done; }); return { resolve, promise }; };
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });
function nativeFixture(Detector) {
  vi.stubGlobal('BarcodeDetector', Detector); vi.stubGlobal('requestAnimationFrame', vi.fn(() => 1)); vi.stubGlobal('cancelAnimationFrame', vi.fn());
  const stop = vi.fn(), loader = vi.fn(async () => ({ BrowserMultiFormatReader: class { async decodeFromStream() { return { stop }; } } }));
  const adapter = new CameraScannerAdapter({ videoElement: {}, zxingLoader: loader }); adapter.connected = true; adapter.stream = { getTracks: () => [{ stop: vi.fn() }] };
  return { adapter, loader, stop };
}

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
  it.each(['unsupported', 'probe-rejected', 'constructor-failed'])('falls back to local ZXing when the native engine is %s instead of assuming API existence proves Code128 support', async reason => {
    class Detector { static async getSupportedFormats() { if (reason === 'probe-rejected') throw new Error('Unsupported'); return reason === 'unsupported' ? ['qr_code'] : ['code_128']; } constructor() { if (reason === 'constructor-failed') throw new Error('Native failure'); } }
    const { adapter, loader, stop } = nativeFixture(Detector);
    expect(await adapter.startReading()).toMatchObject({ engine: 'zxing' }); expect(loader).toHaveBeenCalledOnce(); await adapter.disconnect(); expect(stop).toHaveBeenCalledOnce();
  });
  it('falls back after a nonresponding native detection and ignores its eventual result', async () => {
    vi.useFakeTimers(); const detection = deferred(), emitted = vi.fn();
    class Detector { static async getSupportedFormats() { return ['code_128']; } detect() { return detection.promise; } }
    const { adapter, loader, stop } = nativeFixture(Detector); adapter.onTagRead(emitted);
    expect(await adapter.startReading()).toMatchObject({ engine: 'native' }); await vi.advanceTimersByTimeAsync(2500);
    expect(loader).toHaveBeenCalledOnce(); detection.resolve([{ rawValue: 'WRONG-LATE-CODE', format: 'code_128' }]); await Promise.resolve(); expect(emitted).not.toHaveBeenCalled(); await adapter.disconnect(); expect(stop).toHaveBeenCalledOnce();
  });
  it('bounds a native supported-formats probe that never resolves, then starts exactly one local engine', async () => {
    vi.useFakeTimers(); class Detector { static getSupportedFormats() { return new Promise(() => {}); } }
    const { adapter, loader } = nativeFixture(Detector); const pending = adapter.startReading(); await vi.advanceTimersByTimeAsync(1200);
    expect(await pending).toMatchObject({ engine: 'zxing' }); expect(loader).toHaveBeenCalledOnce(); await adapter.disconnect();
  });
  it('settles and abandons a pending native probe when the camera is closed', async () => {
    class Detector { static getSupportedFormats() { return new Promise(() => {}); } }
    const { adapter, loader } = nativeFixture(Detector); const pending = adapter.startReading(), rejected = expect(pending).rejects.toMatchObject({ name: 'AbortError' });
    await adapter.disconnect(); await rejected; expect(loader).not.toHaveBeenCalled();
  });
  it('recovers from repeated detect errors and does not keep swallowing a broken native engine forever', async () => {
    class Detector { static async getSupportedFormats() { return ['code_128']; } async detect() { throw new Error('Not supported on this frame'); } }
    const { adapter, loader } = nativeFixture(Detector); await adapter.startReading(); await adapter.scanNative();
    await vi.waitFor(() => expect(loader).toHaveBeenCalledOnce()); await adapter.disconnect();
  });
  it('passes persistent decoding hints and translates ZXing numeric Code128 metadata without changing the actual code', async () => {
    let callback, receivedHints; const emitted = vi.fn();
    const adapter = new CameraScannerAdapter({ zxingLoader: async () => ({ BrowserMultiFormatReader: class { constructor(hints) { receivedHints = hints; } async decodeFromStream(_stream, _video, listener) { callback = listener; return { stop: vi.fn() }; } } }) });
    adapter.connected = true; adapter.stream = { getTracks: () => [{ stop: vi.fn() }] }; adapter.onTagRead(emitted);
    await adapter.startReading(); const { BarcodeFormat, DecodeHintType } = await import('@zxing/library');
    expect(receivedHints.get(DecodeHintType.TRY_HARDER)).toBe(true); expect(receivedHints.get(DecodeHintType.POSSIBLE_FORMATS)).toContain(BarcodeFormat.CODE_128);
    callback({ getText: () => '0010012989', getBarcodeFormat: () => BarcodeFormat.CODE_128 });
    expect(emitted).toHaveBeenCalledWith(expect.objectContaining({ rawValue: '0010012989', detectedTagFormat: 'code128' })); await adapter.disconnect();
  });
});
