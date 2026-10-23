import ReaderAdapter from './BaseReaderAdapter';

const DEFAULT_FORMATS = [
  'qr_code', 'code_128', 'code_39', 'ean_13', 'ean_8', 'data_matrix', 'upc_a', 'upc_e',
];

export class CameraScannerAdapter extends ReaderAdapter {
  constructor(config = {}) {
    super(config);
    this.stream = null;
    this.videoElement = config.videoElement || null;
    this.detector = null;
    this.animationFrame = null;
    this.zxingControls = null;
    this.paused = false;
    this.lastValue = '';
    this.lastReadAt = 0;
    this.lastDetectedAt = 0;
    this.debounceMs = config.debounceMs || 2000;
    this.rearmAfterClearMs = config.rearmAfterClearMs || 700;
    this.deviceId = config.deviceId || null;
    this.fallback = false;
    this.connectionGeneration = 0;
    this.readGeneration = 0;
  }

  async connect() {
    if (!navigator.mediaDevices?.getUserMedia) {
      throw new Error('Este navegador não oferece acesso à câmera.');
    }
    const constraints = {
      audio: false,
      video: this.deviceId
        ? { deviceId: { exact: this.deviceId } }
        : { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } },
    };
    const generation = ++this.connectionGeneration;
    const stream = await navigator.mediaDevices.getUserMedia(constraints);
    if (generation !== this.connectionGeneration) {
      stream.getTracks().forEach(track => track.stop());
      throw new DOMException('Câmera encerrada.', 'AbortError');
    }
    this.stream = stream;
    this.connected = true;
    try {
      if (this.videoElement) {
        this.videoElement.srcObject = this.stream;
        this.videoElement.setAttribute('playsinline', 'true');
        await this.videoElement.play();
      }
      if (generation !== this.connectionGeneration) throw new DOMException('Câmera encerrada.', 'AbortError');
    } catch (error) {
      stream.getTracks().forEach(track => track.stop());
      if (this.stream === stream) {
        if (this.videoElement) this.videoElement.srcObject = null;
        this.stream = null;
        this.connected = false;
      }
      throw error;
    }
    return { connected: true, stream: this.stream };
  }

  async disconnect() {
    this.connectionGeneration += 1;
    await this.stopReading();
    this.stream?.getTracks().forEach((track) => track.stop());
    if (this.videoElement) this.videoElement.srcObject = null;
    this.stream = null;
    this.connected = false;
  }

  async startReading() {
    const generation = ++this.readGeneration;
    // ZXing's stop controls may also end the supplied tracks. Reconnect on a
    // later read rather than trying to decode a permanently ended stream.
    if (this.stream?.getTracks?.().some(track => track.readyState === 'ended')) this.connected = false;
    if (!this.connected) await this.connect();
    const isCurrent = () => generation === this.readGeneration && this.connected;
    if (!isCurrent()) throw new DOMException('Leitura encerrada.', 'AbortError');
    this.paused = false;

    if (typeof window.BarcodeDetector === 'function') {
      let formats = DEFAULT_FORMATS;
      if (window.BarcodeDetector.getSupportedFormats) {
        const supported = await window.BarcodeDetector.getSupportedFormats();
        if (!isCurrent()) throw new DOMException('Leitura encerrada.', 'AbortError');
        if (Array.isArray(supported) && supported.length > 0) {
          const compatibleFormats = DEFAULT_FORMATS.filter((format) => supported.includes(format));
          formats = compatibleFormats.length > 0 ? compatibleFormats : DEFAULT_FORMATS;
        }
      }
      this.detector = new window.BarcodeDetector({ formats });
      this.scanNative();
      return { started: true, engine: 'native' };
    }

    this.fallback = true;
    try {
      const module = await (this.config.zxingLoader ? this.config.zxingLoader() : import('@zxing/browser'));
      if (!isCurrent()) throw new DOMException('Leitura encerrada.', 'AbortError');
      const reader = new module.BrowserMultiFormatReader();
      let controls;
      if (typeof reader.decodeFromStream === 'function') {
        controls = await reader.decodeFromStream(this.stream, this.videoElement, (result) => {
          if (!isCurrent()) return;
          if (result?.getText) this.emitValue(result.getText(), result.getBarcodeFormat?.());
          else this.markNoDetection();
        });
      } else {
        controls = await reader.decodeFromVideoDevice(this.deviceId, this.videoElement, (result) => {
          if (!isCurrent()) return;
          if (result?.getText) this.emitValue(result.getText(), result.getBarcodeFormat?.());
          else this.markNoDetection();
        });
      }
      if (!isCurrent()) { controls?.stop?.(); throw new DOMException('Leitura encerrada.', 'AbortError'); }
      this.zxingControls = controls;
      return { started: true, engine: 'zxing' };
    } catch (error) {
      if (error?.name === 'AbortError') throw error;
      throw new Error('Leitura visual indisponível neste navegador. Use scanner físico ou digitação manual.');
    }
  }

  async stopReading() {
    this.readGeneration += 1;
    this.paused = true;
    if (this.animationFrame) cancelAnimationFrame(this.animationFrame);
    this.animationFrame = null;
    this.zxingControls?.stop?.();
    this.zxingControls = null;
    return { stopped: true };
  }

  scanNative = async () => {
    if (this.paused || !this.detector || !this.videoElement) return;
    const generation = this.readGeneration;
    try {
      const detections = await this.detector.detect(this.videoElement);
      if (this.paused || generation !== this.readGeneration) return;
      const result = detections[0];
      if (result?.rawValue) this.emitValue(result.rawValue, result.format);
      else this.markNoDetection();
    } catch {
      // Quadros sem leitura são esperados; a captura continua.
    }
    if (!this.paused && generation === this.readGeneration) this.animationFrame = requestAnimationFrame(this.scanNative);
  };

  emitValue(rawValue, format = '') {
    const value = String(rawValue || '').trim();
    if (value.length < 3) return;
    const now = Date.now();
    this.lastDetectedAt = now;
    if (value === this.lastValue) return;
    this.lastValue = value;
    this.lastReadAt = now;
    const normalizedFormat = String(format || '').toLowerCase();
    const reading = {
      rawValue: value,
      readerType: normalizedFormat.includes('qr') ? 'camera_qrcode' : 'camera_barcode',
      readerName: 'Câmera Mobile',
      mode: 'camera',
      detectedTagType: normalizedFormat.includes('qr') ? 'qrcode' : normalizedFormat.includes('data_matrix') ? 'datamatrix' : 'barcode',
      detectedTagFormat: normalizedFormat.includes('qr') ? 'qrcode' : normalizedFormat.includes('data_matrix') ? 'datamatrix' : normalizedFormat.includes('128') ? 'code128' : 'custom',
    };
    if (this.config.autoProcess) this.processReading(reading);
    else this.emitTag(reading);
  }

  markNoDetection() {
    if (!this.lastValue || Date.now() - this.lastDetectedAt < this.rearmAfterClearMs) return;
    this.lastValue = '';
    this.lastReadAt = 0;
  }

  async setTorch(enabled) {
    const track = this.stream?.getVideoTracks?.()[0];
    const capabilities = track?.getCapabilities?.() || {};
    if (!track || !capabilities.torch) return { supported: false, enabled: false };
    await track.applyConstraints({ advanced: [{ torch: !!enabled }] });
    return { supported: true, enabled: !!enabled };
  }

  async switchCamera(deviceId) {
    await this.disconnect();
    this.deviceId = deviceId;
    await this.connect();
    return this.startReading();
  }

  async getAvailableCameras() {
    if (!navigator.mediaDevices?.enumerateDevices) return [];
    const devices = await navigator.mediaDevices.enumerateDevices();
    return devices.filter((device) => device.kind === 'videoinput');
  }
}

export default CameraScannerAdapter;
