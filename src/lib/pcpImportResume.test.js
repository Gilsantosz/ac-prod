import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { loadPcpImportForResume } from './pcpImportResume';

const scope = { accountId: 'actor', sectorId: 'sector', generation: 7 };
const source = { id: 'batch-15924', file_name: '15924.csv', status: 'parsed', raw_xml_storage_path: 'archive/15924.csv', retention_until: '2030-10-18' };
let batch, client, downloaded, select, aborted;
beforeEach(() => {
  batch = { ...source }; aborted = vi.fn();
  select = vi.fn(() => ({ eq: vi.fn(() => ({ maybeSingle: vi.fn(() => ({ abortSignal: signal => { aborted(signal); return Promise.resolve({ data: batch }); } })) })) }));
  downloaded = vi.fn(async () => ({ data: new Blob(['original;CSV'], { type: 'text/csv' }) }));
  client = { from: vi.fn(() => ({ select })), storage: { from: vi.fn(() => ({ download: downloaded })) }, rpc: vi.fn() };
});
afterEach(() => vi.useRealTimers());

describe('retomada do original de uma importação parcial anterior à fila local', () => {
  it('carrega o original do mesmo batch e prepara revisão sem criar ou confirmar outro lote', async () => {
    const guard = vi.fn();
    const result = await loadPcpImportForResume(client, source.id, scope, guard);
    expect(result.file.name).toBe('15924.csv');
    expect(result.file.size).toBe(12);
    expect(result.import).toEqual({ batchId: source.id, rawXmlStoragePath: source.raw_xml_storage_path, retentionUntil: source.retention_until, ...scope });
    expect(downloaded).toHaveBeenCalledWith(source.raw_xml_storage_path, {}, { signal: expect.any(AbortSignal) });
    expect(aborted).toHaveBeenCalledWith(expect.any(AbortSignal));
    expect(client.rpc).not.toHaveBeenCalled();
    expect(guard).toHaveBeenCalledTimes(3);
  });

  it.each(['processed', 'cancelled', 'completed'])('não prepara replay de lote em estado %s', async status => {
    batch.status = status;
    await expect(loadPcpImportForResume(client, source.id, scope)).rejects.toThrow(/concluído, cancelado/);
    expect(downloaded).not.toHaveBeenCalled();
  });

  it('não usa arquivo de outra identidade nem tenta reconstruir original ausente', async () => {
    batch.id = 'different-batch';
    await expect(loadPcpImportForResume(client, source.id, scope)).rejects.toThrow(/deixou de estar acessível/);
    batch = { ...source, raw_xml_storage_path: null };
    await expect(loadPcpImportForResume(client, source.id, scope)).rejects.toThrow(/Nenhum novo lote/);
    expect(downloaded).not.toHaveBeenCalled();
  });

  it('descarta resposta tardia quando a conta ou setor muda durante o download', async () => {
    let valid = true;
    downloaded.mockImplementation(async () => { valid = false; return { data: new Blob(['CSV']) }; });
    await expect(loadPcpImportForResume(client, source.id, scope, () => { if (!valid) throw new Error('Setor mudou'); })).rejects.toThrow('Setor mudou');
    expect(client.rpc).not.toHaveBeenCalled();
  });

  it('propaga falha do original sem iniciar importação ou apagar o batch', async () => {
    downloaded.mockResolvedValue({ error: new Error('Arquivo indisponível') });
    await expect(loadPcpImportForResume(client, source.id, scope)).rejects.toThrow('Arquivo indisponível');
    expect(client.rpc).not.toHaveBeenCalled();
  });

  it('cancela o transporte de consulta e download após20s sem retry', async () => {
    vi.useFakeTimers();
    downloaded.mockImplementation((path, options, { signal }) => new Promise(resolve => signal.addEventListener('abort', () => resolve({ error: new Error('timeout') }), { once: true })));
    const work = loadPcpImportForResume(client, source.id, scope);
    const assertion = expect(work).rejects.toThrow('timeout');
    await vi.advanceTimersByTimeAsync(20_001);
    await assertion;
    expect(downloaded).toHaveBeenCalledTimes(1);
  });
});
