import { afterEach, describe, expect, it, vi } from 'vitest';
import { parsePcpImportFile, yieldPcpParsing } from './pcpFileParserClient';
import { parsePcpFileBuffer } from './pcpFileParser';
import { MAX_IMPORT_FILE_BYTES } from './spreadsheetSecurity';

const file = (text = 'PCP;000123', name = 'pcp.csv') => ({
  name, size: text.length, arrayBuffer: vi.fn(async () => new TextEncoder().encode(text).buffer),
});
const deferred = () => { let resolve; const promise = new Promise(done => { resolve = done; }); return { promise, resolve }; };
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); vi.useRealTimers(); });

describe('PCP parser worker lifecycle', () => {
  it('creates a module worker lazily, transfers the buffer and terminates it after completion', async () => {
    const worker = { postMessage: vi.fn(), terminate: vi.fn() };
    const Worker = vi.fn(function () { return worker; });
    vi.stubGlobal('Worker', Worker);
    const result = parsePcpImportFile(file());
    await vi.waitFor(() => expect(worker.postMessage).toHaveBeenCalledTimes(1));
    expect(Worker).toHaveBeenCalledWith(expect.any(URL), { type: 'module' });
    const [payload, transfer] = worker.postMessage.mock.calls[0];
    expect(payload.extension).toBe('csv');
    expect(transfer).toEqual([payload.buffer]);
    const rawRows = await parsePcpFileBuffer(payload.buffer, payload.extension);
    worker.onmessage({ data: { rawRows } });
    await expect(result).resolves.toEqual({ extension: 'csv', rawRows: [['PCP', '000123']] });
    expect(worker.terminate).toHaveBeenCalledTimes(1);
  });

  it('cancels a running worker immediately and ignores its late result', async () => {
    const worker = { postMessage: vi.fn(), terminate: vi.fn() };
    const controller = new AbortController();
    const result = parsePcpImportFile(file(), { signal: controller.signal, createWorker: () => worker });
    const rejection = expect(result).rejects.toMatchObject({ name: 'AbortError' });
    await vi.waitFor(() => expect(worker.postMessage).toHaveBeenCalled());
    controller.abort();
    await rejection;
    expect(worker.terminate).toHaveBeenCalledTimes(1);
    worker.onmessage({ data: { rawRows: [['late']] } });
  });

  it('cancels while the asynchronous file read is pending without creating a worker later', async () => {
    const read = deferred();
    const source = file(); source.arrayBuffer = () => read.promise;
    const createWorker = vi.fn();
    const controller = new AbortController();
    const result = parsePcpImportFile(source, { signal: controller.signal, createWorker });
    const rejection = expect(result).rejects.toMatchObject({ name: 'AbortError' });
    controller.abort(); await rejection;
    read.resolve(new ArrayBuffer(0)); await Promise.resolve();
    expect(createWorker).not.toHaveBeenCalled();
  });

  it('uses the same guarded parser when workers are unavailable', async () => {
    const source = file('PCP;"REGUA; ESPECIAL";000123');
    const expected = await parsePcpFileBuffer(await source.arrayBuffer(), 'csv');
    await expect(parsePcpImportFile(source, { createWorker: () => null })).resolves.toEqual({ extension: 'csv', rawRows: expected });
    await expect(parsePcpImportFile(file(Array(257).fill('x').join(';')), { createWorker: () => null })).rejects.toThrow(/256 colunas/);
  });

  it('uses the guarded compatibility path if module worker construction is unsupported', async () => {
    await expect(parsePcpImportFile(file(), { createWorker: () => { throw new Error('unsupported'); } }))
      .resolves.toEqual({ extension: 'csv', rawRows: [['PCP', '000123']] });
  });

  it.each(['error', 'onerror'])('surfaces worker %s and always terminates the worker', async kind => {
    const worker = { postMessage: vi.fn(), terminate: vi.fn() };
    const result = parsePcpImportFile(file(), { createWorker: () => worker });
    const rejection = expect(result).rejects.toThrow(kind === 'error' ? /50.000 linhas/ : /Não foi possível ler/);
    await vi.waitFor(() => expect(worker.postMessage).toHaveBeenCalled());
    if (kind === 'error') worker.onmessage({ data: { error: 'A planilha excede o limite de 50.000 linhas.' } });
    else worker.onerror(new Error('failed module'));
    await rejection;
    expect(worker.terminate).toHaveBeenCalledTimes(1);
  });

  it('rejects unsafe extensions and oversized metadata before reading or creating a worker', async () => {
    const createWorker = vi.fn();
    const source = file('x', 'unsafe.exe');
    await expect(parsePcpImportFile(source, { createWorker })).rejects.toThrow(/não permitido/);
    source.name = 'pcp.csv'; source.size = MAX_IMPORT_FILE_BYTES + 1;
    await expect(parsePcpImportFile(source, { createWorker })).rejects.toThrow(/20 MB/);
    expect(source.arrayBuffer).not.toHaveBeenCalled();
    expect(createWorker).not.toHaveBeenCalled();
  });

  it('cooperative validation yields are abortable', async () => {
    const controller = new AbortController();
    const result = yieldPcpParsing(controller.signal);
    const rejection = expect(result).rejects.toMatchObject({ name: 'AbortError' });
    controller.abort(); await rejection;
  });

  it('keeps native CSV scheduling bound to its receiver and cancelable', async () => {
    const turn = deferred(), controller = new AbortController();
    const scheduler = { yield: vi.fn(function () { expect(this).toBe(scheduler); return turn.promise; }) };
    vi.stubGlobal('scheduler', scheduler);
    const timer = vi.spyOn(globalThis, 'setTimeout');
    const pending = yieldPcpParsing(controller.signal);
    const rejection = expect(pending).rejects.toMatchObject({ name: 'AbortError' });
    expect(scheduler.yield).toHaveBeenCalledTimes(1); expect(timer).not.toHaveBeenCalled();
    controller.abort(); await rejection; turn.resolve();
  });

  it('falls back to an asynchronous timer when native scheduling is unavailable', async () => {
    vi.stubGlobal('scheduler', {}); vi.useFakeTimers();
    let finished = false;
    const pending = yieldPcpParsing().then(() => { finished = true; });
    await Promise.resolve(); expect(finished).toBe(false);
    await vi.runAllTimersAsync(); await pending; expect(finished).toBe(true);
  });

  it('does not schedule any work after validation was canceled', () => {
    const controller = new AbortController(); controller.abort();
    const yieldTask = vi.fn(); vi.stubGlobal('scheduler', { yield: yieldTask });
    expect(() => yieldPcpParsing(controller.signal)).toThrow(/cancelada/);
    expect(yieldTask).not.toHaveBeenCalled();
  });
});

