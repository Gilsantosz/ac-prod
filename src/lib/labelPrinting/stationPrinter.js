import { labelZpl, parseZebraHostStatus, ZEBRA_DOTS_PER_MM } from './zpl.js';

/** Impressora escolhida neste computador e neste navegador (não vai para o banco). */
export const STATION_PRINTER_KEY = 'leoflow.labelPrinter.v1';
export const DIRECT_PRINT_FAILURE_REASON = 'Falha no envio à impressora';

/** Zebra Browser Print: programa da Zebra, confere a impressora antes de registrar. */
export const BROWSER_PRINT_METHOD = 'browser-print';
/** Chrome aberto com --kiosk-printing: imprime sem diálogo na impressora padrão do Windows. */
export const CHROME_PRINT_METHOD = 'chrome';
export const CHROME_DEFAULT_PRINTER_NAME = 'Zebra padrão do Windows';

const listeners = new Set();
// Navegador sem armazenamento (janela privada bloqueada): a escolha vale até fechar a aba.
let memoryChoice;

const cleanName = value => String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, 60);

function normalize(saved) {
  const common = {
    feedOrientation: saved?.feedOrientation === 'tall' ? 'tall' : 'wide',
    offsetXmm: clampOffset(saved?.offsetXmm),
    offsetYmm: clampOffset(saved?.offsetYmm),
    savedAt: saved?.savedAt || null,
  };
  if (saved?.method === CHROME_PRINT_METHOD) {
    return { method: CHROME_PRINT_METHOD, name: cleanName(saved.name) || CHROME_DEFAULT_PRINTER_NAME, ...common };
  }
  // Escolhas salvas antes da 2ª opção não têm "method": são do Browser Print.
  if (!saved?.device?.uid || !saved.device.name) return null;
  return { method: BROWSER_PRINT_METHOD, device: saved.device, ...common };
}

export const isChromePrinting = choice => choice?.method === CHROME_PRINT_METHOD;

/** Nome curto para botões e avisos. */
export const stationPrinterName = choice => (isChromePrinting(choice) ? choice.name : choice?.device?.name) || 'a impressora';

export function loadStationPrinter(storage = globalThis.localStorage) {
  try {
    const raw = storage?.getItem(STATION_PRINTER_KEY);
    if (raw) return normalize(JSON.parse(raw));
  } catch { /* armazenamento indisponível ou valor inválido */ }
  return memoryChoice === undefined ? null : memoryChoice;
}

export function saveStationPrinter(choice, storage = globalThis.localStorage) {
  const value = normalize({ ...choice, savedAt: new Date().toISOString() });
  if (!value) throw new Error('Escolha uma impressora da lista ou a impressão automática do Chrome.');
  try { storage?.setItem(STATION_PRINTER_KEY, JSON.stringify(value)); memoryChoice = undefined; }
  catch { memoryChoice = value; }
  notify();
  return value;
}

export function forgetStationPrinter(storage = globalThis.localStorage) {
  try { storage?.removeItem(STATION_PRINTER_KEY); } catch { /* sem armazenamento */ }
  memoryChoice = undefined;
  notify();
}

function notify() { for (const listener of listeners) listener(); }

/** Para useSyncExternalStore: muda quando esta aba ou outra aba altera a escolha. */
export function subscribeStationPrinter(listener) {
  listeners.add(listener);
  const onStorage = event => { if (event.key === null || event.key === STATION_PRINTER_KEY) listener(); };
  globalThis.addEventListener?.('storage', onStorage);
  return () => { listeners.delete(listener); globalThis.removeEventListener?.('storage', onStorage); };
}

let snapshotKey;
let snapshotValue = null;
export function getStationPrinterSnapshot() {
  const current = loadStationPrinter();
  const key = current ? JSON.stringify(current) : '';
  if (key !== snapshotKey) { snapshotKey = key; snapshotValue = current; }
  return snapshotValue;
}

const clampOffset = value => Math.max(0, Math.min(5, Number(value) || 0));

export function stationPrinterConnection(device) {
  return /usb/i.test(device?.connection) ? 'USB'
    : /network|rede|tcp/i.test(device?.connection) ? 'rede'
      : 'driver do Windows';
}

/** Nome gravado no histórico de impressão. */
export function stationPrinterLabel(choice) {
  if (isChromePrinting(choice)) return `${choice.name} · impressão automática do Chrome`;
  return `${choice.device.name} · ${stationPrinterConnection(choice.device)} · impressão direta`;
}

export const feedLabel = feedOrientation => feedOrientation === 'tall' ? '90 × 105 mm' : '105 × 90 mm';

export class PrinterNotReadyError extends Error {
  constructor(problems) {
    super(problems.join(' '));
    this.name = 'PrinterNotReadyError';
    this.problems = problems;
  }
}

/** Uma ZPL por etiqueta, todas num só envio. */
export function labelsToZpl(bitmaps, choice) {
  return bitmaps.map(bitmap => labelZpl(bitmap, {
    offsetXDots: (choice?.offsetXmm || 0) * ZEBRA_DOTS_PER_MM,
    offsetYDots: (choice?.offsetYmm || 0) * ZEBRA_DOTS_PER_MM,
  })).join('');
}

/**
 * Ordem da impressão direta: conferir a impressora, registrar (autoriza e grava
 * o histórico) e só então enviar. Se a impressora não estiver pronta, nada é
 * registrado nem gasto.
 */
export async function printDirect({ client, choice, zpl, register, onStep = () => {} }) {
  onStep('check');
  const status = parseZebraHostStatus(await client.hostStatus(choice.device));
  if (!status.ready) throw new PrinterNotReadyError(status.problems);
  onStep('register');
  const registered = await register(stationPrinterLabel(choice));
  onStep('send');
  try {
    await client.write(choice.device, zpl);
  } catch (error) {
    error.registeredBeforeFailure = true;
    throw error;
  }
  onStep('done');
  return { registered, bytes: zpl.length };
}
