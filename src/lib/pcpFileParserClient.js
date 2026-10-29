import { assertSafeImportFile } from './spreadsheetSecurity';
import { PCP_IMPORT_EXTENSIONS, parsePcpFileBuffer } from './pcpFileParser';

export const pcpParsingAborted = () => Object.assign(new Error('Leitura do arquivo PCP cancelada.'), { name: 'AbortError' });
export function assertPcpParsingActive(signal) {
  if (signal?.aborted) throw pcpParsingAborted();
}

function abortable(operation, signal) {
  assertPcpParsingActive(signal);
  if (!signal) return operation;
  return new Promise((resolve, reject) => {
    const abort = () => reject(pcpParsingAborted());
    signal.addEventListener('abort', abort, { once: true });
    operation.then(resolve, reject).finally(() => signal.removeEventListener('abort', abort));
  });
}

/** Give clicks and navigation a turn between bounded validation blocks. */
export function yieldPcpParsing(signal) {
  assertPcpParsingActive(signal);
  // Native continuations avoid chained timer delays between CSV blocks while
  // still letting input and navigation run. Other browsers keep the fallback.
  const turn = typeof globalThis.scheduler?.yield === 'function'
    ? globalThis.scheduler.yield() : new Promise(resolve => setTimeout(resolve, 0));
  return abortable(turn, signal);
}

const createParserWorker = () => typeof Worker === 'undefined' ? null
  : new Worker(new URL('./pcpFileParserWorker.js', import.meta.url), { type: 'module' });

export async function parsePcpImportFile(file, { signal, createWorker = createParserWorker } = {}) {
  const extension = assertSafeImportFile(file, PCP_IMPORT_EXTENSIONS);
  assertPcpParsingActive(signal);
  const buffer = await abortable(file.arrayBuffer(), signal);
  assertPcpParsingActive(signal);
  let worker;
  try { worker = createWorker(); } catch { worker = null; }
  if (!worker) {
    await yieldPcpParsing(signal);
    const rawRows = await parsePcpFileBuffer(buffer, extension);
    assertPcpParsingActive(signal);
    return { extension, rawRows };
  }

  try {
    const rawRows = await abortable(new Promise((resolve, reject) => {
      worker.onmessage = ({ data }) => data.error ? reject(new Error(data.error)) : resolve(data.rawRows);
      worker.onerror = () => reject(new Error('Não foi possível ler o arquivo PCP. Selecione o arquivo novamente.'));
      worker.postMessage({ buffer, extension }, [buffer]);
    }), signal);
    return { extension, rawRows };
  } finally {
    worker.terminate();
  }
}

