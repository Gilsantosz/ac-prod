import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  forgetStationPrinter, getStationPrinterSnapshot, isChromePrinting, labelsToZpl, loadStationPrinter, printDirect, PrinterNotReadyError,
  saveStationPrinter, STATION_PRINTER_KEY, stationPrinterLabel, stationPrinterName, subscribeStationPrinter,
} from './stationPrinter.js';
import { directPrintErrorMessage, isReprintReasonError } from './directPrint.js';
import { BrowserPrintUnavailableError } from './browserPrintClient.js';

const device = { name: 'ZD230', uid: 'usb-1', connection: 'usb' };
const memoryStorage = () => { const data = new Map(); return { getItem: k => data.get(k) ?? null, setItem: (k, v) => data.set(k, String(v)), removeItem: k => data.delete(k), data }; };
const ready = ['030,0,0,0720,000,0,0,0,000,0,0,0', '001,0,0,0,0,2,6,0,00000000,1,000', '1234,0'].map(p => `\u0002${p}\u0003`).join('');
const noPaper = ready.replace('030,0,0', '030,1,0');

afterEach(() => { forgetStationPrinter(); vi.restoreAllMocks(); });

describe('impressora padrão da estação', () => {
  it('salva só neste navegador, limita o ajuste fino e ignora valores inválidos', () => {
    const storage = memoryStorage();
    expect(loadStationPrinter(storage)).toBeNull();
    saveStationPrinter({ device, feedOrientation: 'tall', offsetXmm: 9, offsetYmm: -2 }, storage);
    expect(loadStationPrinter(storage)).toMatchObject({ device, feedOrientation: 'tall', offsetXmm: 5, offsetYmm: 0 });
    storage.setItem(STATION_PRINTER_KEY, '{quebrado');
    expect(loadStationPrinter(storage)).toBeNull();
    storage.setItem(STATION_PRINTER_KEY, JSON.stringify({ device: { name: 'sem uid' } }));
    expect(loadStationPrinter(storage)).toBeNull();
  });

  it('sem armazenamento, a escolha vale enquanto a aba estiver aberta', () => {
    const storage = { getItem: () => { throw new Error('bloqueado'); }, setItem: () => { throw new Error('bloqueado'); }, removeItem: () => {} };
    saveStationPrinter({ device }, storage);
    expect(loadStationPrinter(storage)).toMatchObject({ device, feedOrientation: 'wide' });
    forgetStationPrinter(storage);
    expect(loadStationPrinter(storage)).toBeNull();
  });

  it('avisa as telas abertas quando a impressora muda, com o mesmo objeto enquanto nada muda', () => {
    const listener = vi.fn();
    const stop = subscribeStationPrinter(listener);
    saveStationPrinter({ device });
    expect(listener).toHaveBeenCalledTimes(1);
    expect(getStationPrinterSnapshot()).toBe(getStationPrinterSnapshot());
    expect(getStationPrinterSnapshot().device.name).toBe('ZD230');
    forgetStationPrinter();
    expect(getStationPrinterSnapshot()).toBeNull();
    stop();
    saveStationPrinter({ device });
    expect(listener).toHaveBeenCalledTimes(2);
  });

  it('grava no histórico o nome real da impressora e a ligação', () => {
    expect(stationPrinterLabel({ device })).toBe('ZD230 · USB · impressão direta');
    expect(stationPrinterLabel({ device: { name: 'ZD220', connection: 'network' } })).toBe('ZD220 · rede · impressão direta');
    expect(stationPrinterLabel({ device: { name: 'GC420t', connection: 'driver' } })).toBe('GC420t · driver do Windows · impressão direta');
  });

  it('impressão automática do Chrome: guarda o nome para o histórico, sem impressora da lista', () => {
    const storage = memoryStorage();
    saveStationPrinter({ method: 'chrome', name: '  Zebra   ZD230 da reposição ', feedOrientation: 'tall', offsetXmm: 1 }, storage);
    const named = loadStationPrinter(storage);
    expect(named).toMatchObject({ method: 'chrome', name: 'Zebra ZD230 da reposição', feedOrientation: 'tall', offsetXmm: 1, offsetYmm: 0 });
    expect(named.device).toBeUndefined();
    expect(stationPrinterLabel(named)).toBe('Zebra ZD230 da reposição · impressão automática do Chrome');
    saveStationPrinter({ method: 'chrome', name: '' }, storage);
    const unnamed = loadStationPrinter(storage);
    expect(stationPrinterName(unnamed)).toBe('Zebra padrão do Windows');
    expect(stationPrinterLabel(unnamed)).toBe('Zebra padrão do Windows · impressão automática do Chrome');
  });

  it('escolha salva antes da 2ª opção continua sendo do Browser Print', () => {
    const storage = memoryStorage();
    storage.setItem(STATION_PRINTER_KEY, JSON.stringify({ device, feedOrientation: 'wide', offsetXmm: 0, offsetYmm: 0 }));
    const saved = loadStationPrinter(storage);
    expect(saved).toMatchObject({ method: 'browser-print', device });
    expect(isChromePrinting(saved)).toBe(false);
    expect(stationPrinterName(saved)).toBe('ZD230');
  });

  it('junta várias etiquetas num só envio, com o ajuste fino em pontos', () => {
    const bitmap = { width: 840, height: 720, bits: new Uint8Array(840 * 720) };
    const zpl = labelsToZpl([bitmap, bitmap], { offsetXmm: 1, offsetYmm: .5 });
    expect(zpl.match(/\^XA/g)).toHaveLength(2);
    expect(zpl).toContain('^LH8,4');
  });
});

describe('ordem da impressão direta', () => {
  it('confere a impressora, registra e só então envia', async () => {
    const order = [];
    const client = { hostStatus: vi.fn(async () => { order.push('check'); return ready; }), write: vi.fn(async () => { order.push('send'); }) };
    const register = vi.fn(async name => { order.push(`register:${name}`); return 'ok'; });
    await expect(printDirect({ client, choice: { device }, zpl: '^XA^XZ', register })).resolves.toEqual({ registered: 'ok', bytes: 6 });
    expect(order).toEqual(['check', 'register:ZD230 · USB · impressão direta', 'send']);
    expect(client.write).toHaveBeenCalledWith(device, '^XA^XZ');
  });

  it('impressora sem etiqueta: não registra nem envia', async () => {
    const client = { hostStatus: async () => noPaper, write: vi.fn() };
    const register = vi.fn();
    const error = await printDirect({ client, choice: { device }, zpl: '^XA^XZ', register }).catch(e => e);
    expect(error).toBeInstanceOf(PrinterNotReadyError);
    expect(directPrintErrorMessage(error)).toBe('Sem etiqueta: coloque o rolo e feche a tampa. Nada foi registrado nem impresso.');
    expect(register).not.toHaveBeenCalled();
    expect(client.write).not.toHaveBeenCalled();
  });

  it('falha no envio depois do registro orienta a reimpressão com o motivo certo', async () => {
    const client = { hostStatus: async () => ready, write: async () => { throw new BrowserPrintUnavailableError('O Browser Print não confirmou o envio a tempo.'); } };
    const error = await printDirect({ client, choice: { device }, zpl: '^XA^XZ', register: async () => null }).catch(e => e);
    expect(error.registeredBeforeFailure).toBe(true);
    expect(directPrintErrorMessage(error)).toMatch(/já foi registrada.*“Falha no envio à impressora”/);
  });

  it('reconhece a recusa do servidor por falta de motivo na 2ª via', () => {
    expect(isReprintReasonError(new Error('Toda reimpressao (2a via em diante) exige motivo obrigatorio.'))).toBe(true);
    expect(isReprintReasonError(new Error('Sem autorização'))).toBe(false);
  });
});
