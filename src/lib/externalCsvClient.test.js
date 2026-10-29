import { afterEach, describe, expect, it, vi } from 'vitest';
import { createExternalCsvProcessor } from './externalCsvClient';
import { prepareExternalCsv, externalCsvValidation } from './externalCsvProcessing.mjs';

const csv = 'Lote;Pedido;Código de barras;Quantidade\r\n15955;00146702;000000001;1';
const file = (text = csv) => ({ arrayBuffer: vi.fn(async () => new TextEncoder().encode(text).buffer) });
const processors = [];
const make = options => { const processor = createExternalCsvProcessor(options); processors.push(processor); return processor; };
afterEach(() => { processors.splice(0).forEach(processor => processor.dispose()); vi.useRealTimers(); });
function mockWorkerFactory() {
  const workers = [], messages = [];
  const factory = () => {
    const worker = { terminate: vi.fn(), postMessage: vi.fn(input => {
      messages.push(input);
      queueMicrotask(() => worker.onmessage?.({ data: { id: input.id, result: input.kind === 'parse'
        ? prepareExternalCsv(input.buffer) : externalCsvValidation(input.parsed, input.mapping) } }));
    }) };
    workers.push(worker); return worker;
  };
  return { factory, workers, messages };
}
describe('CSV file processing outside render', () => {
  it('reads immutable File bytes once and reuses both parse and initial validation for confirmation', async () => {
    const mock = mockWorkerFactory(), processor = make({ createWorker: mock.factory }), selected = file();
    const [a, b] = await Promise.all([processor.read(selected), processor.read(selected)]);
    expect(a).toBe(b); expect(selected.arrayBuffer).toHaveBeenCalledOnce();
    expect(mock.messages.map(item => item.kind)).toEqual(['parse']);
    expect(await processor.map(a.parsed, { ...a.mapping })).toEqual(a.validation);
    expect(mock.messages).toHaveLength(1);
    expect(new TextDecoder().decode(Uint8Array.from(atob(a.base64), value => value.charCodeAt(0)))).toBe(csv);
    expect(a.validation).toMatchObject({ rowCount: 1, invalidCount: 0, quantity: 1 });
    expect(a.parsed.rows[0]).toEqual(['15955', '00146702', '000000001', '1']);
  });
  it('reuses one worker for two independent files and schedules only one CPU task at a time', async () => {
    const mock = mockWorkerFactory(), processor = make({ createWorker: mock.factory });
    const [a, b] = await Promise.all([processor.read(file()), processor.read(file(csv.replace('15955', '15956')))]);
    expect(a.validation.lots).toEqual(['15955']); expect(b.validation.lots).toEqual(['15956']);
    expect(mock.workers).toHaveLength(1); expect(mock.messages).toHaveLength(2);
  });
  it('validates custom mappings in the same worker and deduplicates equal pending mappings', async () => {
    const mock = mockWorkerFactory(), processor = make({ createWorker: mock.factory }), parsed = await processor.read(file());
    const custom = { ...parsed.mapping, order: -1 };
    const a = processor.map(parsed.parsed, custom), b = processor.map(parsed.parsed, { ...custom });
    expect(a).toBe(b); await a;
    expect(mock.messages.map(item => item.kind)).toEqual(['parse', 'map']);
  });
  it('yields before parsing when workers are unavailable and preserves the same validation contract', async () => {
    const yieldControl = vi.fn(async () => {}), processor = make({ createWorker: () => null, yieldControl });
    const parsed = await processor.read(file(csv + '\r\n15956;009;000000001;1'));
    expect(yieldControl).toHaveBeenCalledOnce();
    expect(parsed.validation.invalidCount).toBe(2);
    expect(parsed.validation.invalidRows.every(row => row.errors.some(error => /único lote/.test(error)))).toBe(true);
  });
  it('rejects actual byte overflow before starting a worker even if browser metadata was forged', async () => {
    const createWorker = vi.fn(), processor = make({ createWorker });
    await expect(processor.read({ arrayBuffer: async () => new ArrayBuffer(2 * 1024 * 1024 + 1) })).rejects.toThrow('2 MB');
    expect(createWorker).not.toHaveBeenCalled();
  });
  it('evicts a failed File read so a new selection can retry its original immutable bytes', async () => {
    const processor = make({ createWorker: () => null, yieldControl: async () => {} }), selected = file();
    selected.arrayBuffer.mockRejectedValueOnce(new Error('Arquivo indisponível'));
    await expect(processor.read(selected)).rejects.toThrow('Arquivo indisponível');
    expect((await processor.read(selected)).validation.rowCount).toBe(1);
    expect(selected.arrayBuffer).toHaveBeenCalledTimes(2);
  });
  it('bounds a stalled worker, terminates it and allows an explicit new read', async () => {
    vi.useFakeTimers();
    const worker = { postMessage: vi.fn(), terminate: vi.fn() }, processor = make({ createWorker: () => worker, timeoutMs: 20 });
    const selected = file(), first = processor.read(selected), failed = expect(first).rejects.toThrow('limite');
    await vi.advanceTimersByTimeAsync(21); await failed;
    expect(worker.terminate).toHaveBeenCalledOnce(); expect(selected.arrayBuffer).toHaveBeenCalledOnce();
  });
});
