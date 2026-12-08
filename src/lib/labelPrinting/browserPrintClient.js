/**
 * Cliente mínimo do Zebra Browser Print (programa gratuito da Zebra que roda no
 * computador da estação). Só fala com o próprio computador (127.0.0.1); nada
 * sai para a internet. Corpo em text/plain para não exigir preflight.
 */
export const BROWSER_PRINT_ENDPOINTS = Object.freeze(['http://127.0.0.1:9100/', 'https://127.0.0.1:9101/']);

export class BrowserPrintUnavailableError extends Error {
  constructor(message = 'O programa Zebra Browser Print não respondeu neste computador.') {
    super(message);
    this.name = 'BrowserPrintUnavailableError';
  }
}

async function request(fetchImpl, url, { method = 'GET', body, timeoutMs }) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetchImpl(url, {
      method,
      body,
      headers: body === undefined ? undefined : { 'Content-Type': 'text/plain;charset=UTF-8' },
      signal: controller.signal,
      cache: 'no-store',
    });
    if (!response.ok) {
      const detail = (await response.text().catch(() => '')).trim().slice(0, 160);
      const error = new Error(detail ? `O Browser Print recusou o pedido: ${detail}` : `O Browser Print recusou o pedido (${response.status}).`);
      error.answered = true;
      throw error;
    }
    return await response.text();
  } finally {
    clearTimeout(timer);
  }
}

const toDevice = device => device && typeof device === 'object' && device.uid ? {
  name: String(device.name || ''),
  uid: String(device.uid),
  connection: String(device.connection || ''),
  deviceType: String(device.deviceType || 'printer'),
  version: device.version ?? 0,
  provider: String(device.provider || ''),
  manufacturer: String(device.manufacturer || ''),
} : null;

export function createBrowserPrintClient({ fetchImpl = globalThis.fetch?.bind(globalThis), endpoints = BROWSER_PRINT_ENDPOINTS, detectTimeoutMs = 1500, sendTimeoutMs = 10000 } = {}) {
  let base = null;

  async function call(path, options) {
    const candidates = base ? [base] : endpoints;
    let lastError = null;
    for (const candidate of candidates) {
      try {
        const text = await request(fetchImpl, candidate + path, { timeoutMs: detectTimeoutMs, ...options });
        base = candidate;
        return text;
      } catch (error) {
        // Respondeu (erro HTTP) ou estourou o tempo: o pedido pode ter chegado.
        // Não repete em outra porta para não imprimir duas vezes.
        if (error.answered) { base = candidate; throw error; }
        if (error.name === 'AbortError' && options?.method === 'POST') { base = null; throw new BrowserPrintUnavailableError('O Browser Print não confirmou o envio a tempo. Confira se a etiqueta saiu antes de imprimir de novo.'); }
        lastError = error;
      }
    }
    base = null;
    throw new BrowserPrintUnavailableError(lastError?.name === 'AbortError'
      ? 'O programa Zebra Browser Print não respondeu a tempo neste computador.'
      : undefined);
  }

  return {
    /** Impressoras que o Browser Print enxerga (USB, rede e drivers instalados). */
    async listPrinters() {
      const text = await call('available');
      let parsed;
      try { parsed = JSON.parse(text || '{}'); } catch { throw new Error('Resposta inesperada do Browser Print.'); }
      return (Array.isArray(parsed.printer) ? parsed.printer : []).map(toDevice).filter(Boolean);
    },
    async defaultPrinter() {
      const text = await call('default?type=printer');
      if (!text?.trim()) return null;
      try { return toDevice(JSON.parse(text)); } catch { return null; }
    },
    async write(device, data) {
      await call('write', { method: 'POST', body: JSON.stringify({ device, data }), timeoutMs: sendTimeoutMs });
    },
    async read(device) {
      return call('read', { method: 'POST', body: JSON.stringify({ device }) });
    },
    /** Envia ~HS e junta a resposta (pode chegar em partes). */
    async hostStatus(device, { attempts = 6, waitMs = 250, wait = ms => new Promise(resolve => setTimeout(resolve, ms)) } = {}) {
      await this.write(device, '~HS');
      let text = '';
      for (let i = 0; i < attempts; i += 1) {
        await wait(waitMs);
        text += await this.read(device);
        if ((text.match(/\u0003/g) || []).length >= 3) break;
      }
      return text;
    },
  };
}
