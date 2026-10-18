import { describe, expect, it, vi } from 'vitest';
import { createPcpImportSession } from './pcpImportSession';
vi.mock('./pcpImportLock', () => ({ withPcpImportLock: async (_, operation) => operation() }));
function storage() {
  const saved = {};
  return { saved, load: vi.fn(async () => saved.payload ? { ...saved.payload, checkpoint: saved.checkpoint } : null),
    savePayload: vi.fn(async (_, value) => { saved.payload = structuredClone(value); }),
    saveCheckpoint: vi.fn(async (_, value) => { saved.checkpoint = structuredClone(value); }), clear: vi.fn(async () => {}) };
}
const item = () => ({ id: 'file', file: { name: 'source.csv' }, preview: { validRows: [{ row_number: 1 }], import_batch_id: 'batch' } });
describe('sessão de importação independente da rota', () => {
  it('continua sem assinante e a remontagem acompanha a mesma execução única', async () => {
    const persistence = storage(); let finish;
    const execute = vi.fn(async ({ items, onCheckpoint }) => { await new Promise(resolve => { finish = resolve; }); items[0].preview.processed_rows = 1; items[0].preview.committed = true; await onCheckpoint({ processed: 1, total: 1 }); });
    const session = createPcpImportSession('actor/sector', { persistence, execute });
    session.set('files', [{ name: 'source.csv' }]); session.set('fileItems', [item()]);
    const firstView = vi.fn(); const unmount = session.subscribe(firstView); const running = session.start({});
    await vi.waitFor(() => expect(execute).toHaveBeenCalledOnce()); unmount();
    expect(session.start({})).toBe(running); finish(); await running;
    const secondView = vi.fn(); const unsubscribe = session.subscribe(secondView);
    expect(session.getSnapshot()).toMatchObject({ importing: false, status: 'completed', importProgress: { processed: 1, total: 1 } });
    expect(execute).toHaveBeenCalledOnce(); expect(persistence.savePayload).toHaveBeenCalledOnce(); unsubscribe();
  });
  it('restaura checkpoint após recarregar sem iniciar gravações automaticamente', async () => {
    const persistence = storage(); persistence.saved.payload = { version: 1, jobId: 'job-a', files: [{ name: 'source.csv' }], images: [], fileItems: [item()] };
    persistence.saved.checkpoint = { version: 1, jobId: 'job-a', status: 'running', importProgress: { processed: 50, total: 120 }, items: [{ id: 'file', preview: { import_batch_id: 'same-batch', processed_rows: 50 } }] };
    const execute = vi.fn(async () => {}); const restored = createPcpImportSession('actor/sector', { persistence, execute }); await restored.hydrate();
    expect(restored.getSnapshot()).toMatchObject({ importing: false, status: 'paused', restored: true });
    expect(restored.getSnapshot().fileItems[0].preview).toMatchObject({ import_batch_id: 'same-batch', processed_rows: 50 });
    expect(execute).not.toHaveBeenCalled();
  });
  it('indisponibilidade do checkpoint bloqueia envio antes da primeira escrita no servidor', async () => {
    const persistence = storage(); persistence.savePayload.mockRejectedValue(new Error('Sem espaço local'));
    const execute = vi.fn(); const session = createPcpImportSession('actor/sector', { persistence, execute }); session.set('fileItems', [item()]);
    await session.start({}); expect(execute).not.toHaveBeenCalled(); expect(session.getSnapshot()).toMatchObject({ status: 'failed', importing: false, error: 'Sem espaço local' });
  });
  it('uma segunda aba sem lock não altera o payload ou checkpoint do job ativo', async () => {
    const persistence = storage(); const execute = vi.fn();
    const session = createPcpImportSession('actor/sector', { persistence, execute, runExclusive: async () => { throw new Error('Outra aba está importando'); } });
    session.set('fileItems', [item()]); await session.start({});
    expect(execute).not.toHaveBeenCalled(); expect(persistence.savePayload).not.toHaveBeenCalled(); expect(persistence.saveCheckpoint).not.toHaveBeenCalled();
  });
  it('não mistura checkpoint antigo com novo arquivo de mesmo nome após queda entre transações', async () => {
    const persistence = storage(); const source = item(); source.preview.import_batch_id = null;
    persistence.saved.payload = { version: 1, jobId: 'new-job', files: [source.file], images: [], fileItems: [source] };
    persistence.saved.checkpoint = { version: 1, jobId: 'old-job', status: 'failed', items: [{ id: 'file', preview: { import_batch_id: 'OLD-BATCH', raw_xml_storage_path: 'old-path', processed_rows: 150 } }] };
    const session = createPcpImportSession('actor/sector', { persistence, execute: vi.fn() }); await session.hydrate();
    expect(session.getSnapshot().fileItems[0].preview.import_batch_id).toBeNull();
    expect(session.getSnapshot().fileItems[0].preview.raw_xml_storage_path).toBeUndefined();
    expect(session.getSnapshot().fileItems[0].preview.processed_rows).toBeUndefined();
  });
  it('retoma imagens de CSV já concluído sem reenviar as peças', async () => {
    const persistence = storage(); const source = item(); source.preview.committed = true;
    persistence.saved.payload = { version: 1, jobId: 'job-a', files: [source.file], images: [{ name: 'drawing.bmp' }], fileItems: [source] };
    persistence.saved.checkpoint = { version: 1, jobId: 'job-a', status: 'running', items: [] };
    const execute = vi.fn(async ({ items, onCheckpoint }) => { expect(items[0].preview.committed).toBe(true); items[0].preview.image_upload_complete = true; await onCheckpoint(); });
    const session = createPcpImportSession('actor/sector', { persistence, execute }); await session.hydrate(); await session.start({});
    expect(execute).toHaveBeenCalledOnce(); expect(session.getSnapshot().status).toBe('completed');
  });
  it('aba stale não sobrescreve nem limpa um job mais recente mesmo obtendo o lock', async () => {
    const persistence = storage(); const original = item();
    persistence.saved.payload = { version: 1, jobId: 'job-a', files: [original.file], images: [], fileItems: [original] };
    persistence.saved.checkpoint = { version: 1, jobId: 'job-a', revision: 1, status: 'paused', items: [] };
    const execute = vi.fn(); const session = createPcpImportSession('actor/sector', { persistence, execute }); await session.hydrate();
    persistence.saved.payload = { ...persistence.saved.payload, jobId: 'job-b' };
    persistence.saved.checkpoint = { version: 1, jobId: 'job-b', revision: 5, status: 'paused', items: [] };
    await session.start({});
    expect(execute).not.toHaveBeenCalled(); expect(persistence.savePayload).not.toHaveBeenCalled();
    expect(session.getSnapshot().knownJobId).toBe('job-b');
    persistence.saved.checkpoint = { ...persistence.saved.checkpoint, revision: 6 };
    await expect(session.clear()).rejects.toMatchObject({ code: 'PCP_IMPORT_JOB_CHANGED' });
    expect(persistence.clear).not.toHaveBeenCalled(); expect(persistence.saved.payload.jobId).toBe('job-b');
  });
  it('remoção por outra aba limpa identidade stale e permite selecionar outro arquivo', async () => {
    const persistence = storage(); persistence.saved.payload = { version: 1, jobId: 'old', files: [{ name: 'source.csv' }], images: [], fileItems: [item()] };
    const execute = vi.fn(async () => {}); const session = createPcpImportSession('actor/sector', { persistence, execute }); await session.hydrate();
    delete persistence.saved.payload; delete persistence.saved.checkpoint;
    await session.start({}); expect(execute).not.toHaveBeenCalled();
    expect(session.getSnapshot()).toMatchObject({ knownJobId: null, checkpointRevision: 0, files: [] });
    session.set('files', [{ name: 'new.csv' }]); session.set('fileItems', [item()]);
    await session.start({}); expect(execute).toHaveBeenCalledOnce();
  });
});
