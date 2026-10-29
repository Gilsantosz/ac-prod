import { beforeEach, describe, expect, it, vi } from 'vitest';
import { runPcpImageUploadJob } from './pcpImageUploadSession';
const mocks = vi.hoisted(() => ({ save: vi.fn(), runtime: null }));
vi.mock('./pcpImportSession', () => ({ createPcpImportSession: vi.fn() }));
vi.mock('./pcpImageService', () => ({ savePcpImages: mocks.save }));
vi.mock('./sectorWorkspaceRuntime.mjs', () => ({ sectorRuntime: { snapshot: () => mocks.runtime } }));
const scope = { accountId: 'actor', sectorId: 'sector', generation: 1 };
const item = () => ({ file: { name: 'lote.csv' }, preview: { import_batch_id: 'batch', validRows: [{ row_number: 1 }] } });
function options(extra = {}) { return { items: [item()], images: [{ name: 'piece.png' }], scope, onProgress: vi.fn(), onCheckpoint: vi.fn().mockResolvedValue(), shouldPause: () => false, ...extra }; }
beforeEach(() => { vi.clearAllMocks(); mocks.runtime = { enabled: true, context: { id: scope.sectorId, generation: 1, accountId: scope.accountId } }; mocks.save.mockResolvedValue({ saved: 1, unchanged: 0, failures: [] }); });
describe('Sessão de imagens com progresso por fase', () => {
  it('encaminha uploads confirmados e análise sem copiar os arquivos ou alterar o CSV', async () => {
    const args = options();
    mocks.save.mockImplementationOnce(async (_batch, _rows, _images, progress, { assertCurrent }) => {
      assertCurrent(); progress({ phase: 'upload', uploaded: 1, analyzed: 0, completed: 0, total: 1 });
      progress({ phase: 'analysis', uploaded: 1, analyzed: 1, completed: 1, total: 1 });
      return { saved: 1, unchanged: 0, failures: [] };
    });
    await runPcpImageUploadJob(args);
    expect(mocks.save.mock.calls[0][1]).toBe(args.items[0].preview.validRows); expect(mocks.save.mock.calls[0][2]).toBe(args.images);
    expect(args.onProgress.mock.calls.map(([progress]) => progress)).toMatchObject([
      { phase: 'images', imagePhase: 'upload', imagesUploaded: 1, imagesAnalyzed: 0, imagesProcessed: 0, imagesTotal: 1 },
      { phase: 'images', imagePhase: 'analysis', imagesUploaded: 1, imagesAnalyzed: 1, imagesProcessed: 1, imagesTotal: 1 },
    ]);
    expect(args.items[0].preview.image_upload_complete).toBe(true); expect(args.onCheckpoint).toHaveBeenCalledTimes(2);
  });
  it('não invalida imagens confirmadas quando a notificação da rota falha', async () => {
    const args = options({ onImagesSaved: vi.fn(() => { throw new Error('View disposed.'); }) });
    await expect(runPcpImageUploadJob(args)).resolves.toBeUndefined();
    expect(args.items[0].preview.image_upload_complete).toBe(true); expect(args.onImagesSaved).toHaveBeenCalledWith('batch');
  });
  it('mantém imagens com falhas disponíveis para uma retomada posterior', async () => {
    mocks.save.mockResolvedValue({ saved: 0, unchanged: 0, failures: [{ name: 'piece.png', message: 'Conexão interrompida.' }] });
    const args = options(); await runPcpImageUploadJob(args);
    expect(args.items[0].preview.image_upload_complete).toBe(false); expect(args.onCheckpoint).toHaveBeenCalledTimes(2);
  });
  it.each(['pause', 'account', 'generation'])('não inicia envio quando há mudança de %s', async boundary => {
    const args = options();
    if (boundary === 'pause') args.shouldPause = () => true;
    else mocks.runtime.context = { ...mocks.runtime.context, ...(boundary === 'account' ? { accountId: 'other' } : { generation: 2 }) };
    await expect(runPcpImageUploadJob(args)).rejects.toMatchObject({ code: boundary === 'pause' ? 'PCP_IMPORT_PAUSED' : 'SECTOR_CONTEXT_CHANGED' });
    expect(mocks.save).not.toHaveBeenCalled(); expect(args.onCheckpoint).not.toHaveBeenCalled();
  });
});
