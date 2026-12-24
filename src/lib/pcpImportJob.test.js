import { beforeEach, describe, expect, it, vi } from 'vitest';
import { runPcpImportJob } from './pcpImportJob';

const mocks = vi.hoisted(() => ({
  getUser: vi.fn(), rpc: vi.fn(), readBatch: vi.fn(), lookupBatch: vi.fn(),
  upload: vi.fn(), images: vi.fn(), snapshot: vi.fn(), begin: vi.fn(), finish: vi.fn(),
}));
vi.mock('./supabaseClient', () => ({ supabase: {
  auth: { getUser: mocks.getUser }, rpc: mocks.rpc,
  storage: { from: () => ({ upload: mocks.upload }) },
  from: (table) => {
    const filters = {};
    const query = {
      select() { return query; },
      eq(field, value) { filters[field] = value; return query; },
      limit: (limit) => mocks.lookupBatch({ table, filters, limit }),
      maybeSingle: () => mocks.readBatch({ table, filters }),
    };
    return query;
  },
} }));
vi.mock('./sectorWorkspaceRuntime.mjs', () => ({ sectorRuntime: { snapshot: mocks.snapshot, beginLocalWrite: mocks.begin } }));
vi.mock('./pcpImageService', () => ({ savePcpImages: mocks.images }));

const scope = { accountId: 'account-a', sectorId: 'sector-a', generation: 1 };
const deferred = () => {
  let resolve;
  const promise = new Promise((done) => { resolve = done; });
  return { promise, resolve };
};
function item(count = 120, resume = false) {
  return { id: 'file-a', file: new File(['original'], '15955.csv', { type: 'text/csv' }), preview: {
    validRows: Array.from({ length: count }, (_, i) => ({ id: `row-${i}`, piece_id: `piece-${i}`, line_number: i + 1 })),
    order_code: '149567', lot_code: '15955', general_lot_code: '15955', total_lines: count, valid_lines: count,
    processed_rows: resume ? 50 : 0,
    ...(resume ? { import_batch_id: 'batch-a', raw_xml_storage_path: 'a/original.csv' } : {}),
  } };
}
const acknowledgement = (args) => ({ data: { success: true, batch_id: args.p_batch_id, finalized: args.p_finalize,
  rows_imported: args.p_rows.at(-1).line_number }, error: null });
const defaultRpc = async (name, args) => name === 'create_pcp_import_batch' ? { data: { id: 'batch-a' }, error: null } : acknowledgement(args);
const job = (target, options = {}) => runPcpImportJob({ items: [target], images: [], scope, onCheckpoint: vi.fn().mockResolvedValue(), shouldPause: () => false, ...options });
const commits = () => mocks.rpc.mock.calls.filter(([name]) => name === 'commit_pcp_import').map(([, args]) => args);
const flushMicrotasks = async () => { for (let i = 0; i < 8; i++) await Promise.resolve(); };
function multipleItems(labels) {
  const targets = labels.map(label => {
    const target = item(20, true);
    target.id = `file-${label}`;
    target.file = new File(['original'], `${label}.csv`, { type: 'text/csv' });
    Object.assign(target.preview, { processed_rows: 0, import_batch_id: `batch-${label}`, raw_xml_storage_path: `${label}/original.csv` });
    target.preview.validRows.forEach((row, index) => { row.id = `${label}-row-${index}`; row.piece_id = `${label}-piece-${index}`; });
    return target;
  });
  mocks.readBatch.mockImplementation(async ({ filters }) => ({ data: { id: filters.id, status: 'pending', total_parts: 20,
    raw_xml_storage_path: `${filters.id.replace('batch-', '')}/original.csv` }, error: null }));
  return targets;
}

beforeEach(() => {
  mocks.getUser.mockResolvedValue({ data: { user: { id: scope.accountId } }, error: null });
  mocks.rpc.mockImplementation(defaultRpc);
  mocks.readBatch.mockResolvedValue({ data: { id: 'batch-a', status: 'pending', total_parts: 120, raw_xml_storage_path: 'a/original.csv' }, error: null });
  mocks.lookupBatch.mockResolvedValue({ data: [{ id: 'batch-a' }], error: null });
  mocks.upload.mockResolvedValue({ error: null });
  mocks.images.mockResolvedValue({ saved: 1, unchanged: 0, failures: [] });
  mocks.snapshot.mockReturnValue({ enabled: true, context: { id: scope.sectorId, generation: scope.generation, accountId: scope.accountId } });
  mocks.begin.mockReturnValue({ finish: mocks.finish });
});

describe('Runner recuperável de importação PCP', () => {
  it('retoma apenas a carga quando o plano já foi confirmado e a gravação da carga falhou', async () => {
    const target = item(1);
    target.preview.loadRows = [{ order: '149567', lot: '15955', load: '004' }];
    const load = vi.fn()
      .mockResolvedValueOnce({ error: new Error('Falha temporária no vínculo') })
      .mockResolvedValueOnce({ data: 1, error: null });
    mocks.rpc.mockImplementation(async (name, args) => name === 'apply_pcp_load_workbook_v1'
      ? load(args) : defaultRpc(name, args));

    await expect(job(target)).rejects.toThrow('Falha temporária no vínculo');
    expect(target.preview.committed).toBe(true);
    expect(target.preview.load_upload_complete).toBeUndefined();
    expect(commits()).toHaveLength(1);
    mocks.readBatch.mockResolvedValueOnce({ data: { id: 'batch-a', status: 'completed', total_parts: 1,
      raw_xml_storage_path: target.preview.raw_xml_storage_path }, error: null });
    await job(target);
    expect(commits()).toHaveLength(1);
    expect(load).toHaveBeenLastCalledWith({
      p_batch_id: 'batch-a', p_lot: '15955', p_rows: [{ order: '149567', load: '004' }],
    });
    expect(target.preview.load_upload_complete).toBe(true);
  });

  it('confirma blocos sequenciais de 50 e aguarda o checkpoint durável antes de enviar o próximo', async () => {
    const target = item();
    const checkpointReached = deferred();
    const checkpointWritten = deferred();
    const timeline = [];
    let active = 0, peak = 0;
    mocks.rpc.mockImplementation(async (name, args) => {
      if (name === 'create_pcp_import_batch') return defaultRpc(name, args);
      active++; peak = Math.max(peak, active);
      timeline.push(`rpc:${args.p_rows[0].line_number}`);
      await Promise.resolve();
      active--;
      return acknowledgement(args);
    });
    const onCheckpoint = vi.fn(async (progress) => {
      expect(active).toBe(0);
      timeline.push(`checkpoint:${progress.processed}`);
      if (progress.processed === 50) { checkpointReached.resolve(); await checkpointWritten.promise; }
    });

    const pending = job(target, { onCheckpoint });
    await checkpointReached.promise;
    expect(commits()).toHaveLength(1);
    expect(target.preview.processed_rows).toBe(50);
    checkpointWritten.resolve();
    await pending;

    expect(peak).toBe(1);
    expect(commits().map(args => [args.p_rows[0].line_number, args.p_rows.length, args.p_finalize])).toEqual([[1, 50, false], [51, 50, false], [101, 20, true]]);
    expect(timeline.indexOf('checkpoint:50')).toBeLessThan(timeline.indexOf('rpc:51'));
    expect(timeline.indexOf('checkpoint:100')).toBeLessThan(timeline.indexOf('rpc:101'));
    expect(mocks.upload).toHaveBeenCalledOnce();
    expect(mocks.rpc.mock.calls.filter(([name]) => name === 'create_pcp_import_batch')).toHaveLength(1);
    expect(target.preview).toMatchObject({ import_batch_id: 'batch-a', committed: true, processed_rows: 120, import_error: null });
    expect(onCheckpoint.mock.calls.at(-1)[0]).toMatchObject({ processed: 120, total: 120 });
    expect(mocks.finish).toHaveBeenCalledOnce();
  });

  it('avisa a Capacidade só depois de confirmar o lote e liberar a escrita, e nunca falha por causa dela', async () => {
    const onLotsReady = vi.fn(() => { expect(mocks.finish).toHaveBeenCalled(); throw new Error('Capacidade fora do ar'); });
    await expect(job(item(20), { onLotsReady })).resolves.toBeUndefined();
    await flushMicrotasks();
    expect(onLotsReady).toHaveBeenCalledWith(['batch-a']);
    mocks.rpc.mockImplementation(async (name, args) => (name === 'commit_pcp_import' ? { data: null, error: { code: '23514', message: 'recusado' } } : defaultRpc(name, args)));
    const refused = vi.fn();
    await expect(job(item(20), { onLotsReady: refused })).rejects.toBeTruthy();
    await flushMicrotasks();
    expect(refused).not.toHaveBeenCalled();
  });

  it('retoma somente do último offset confirmado usando o mesmo lote e as mesmas identidades de linha', async () => {
    const target = item(120, true);

    await job(target);

    expect(mocks.readBatch).toHaveBeenCalledWith({ table: 'promob_import_batches', filters: { id: 'batch-a' } });
    expect(mocks.upload).not.toHaveBeenCalled();
    expect(mocks.rpc.mock.calls.every(([name]) => name === 'commit_pcp_import')).toBe(true);
    expect(commits().map(args => [args.p_batch_id, args.p_rows[0].id, args.p_rows.length, args.p_finalize])).toEqual([
      ['batch-a', 'row-50', 50, false], ['batch-a', 'row-100', 20, true],
    ]);
    expect(commits()[0].p_rows[0]).toBe(target.preview.validRows[50]);
    expect(target.preview.committed).toBe(true);
  });

  it('reenvia um bloco sem resposta confirmada sem avançar offset nem gerar outro lote', async () => {
    const target = item(120, true);
    let fail = true;
    mocks.rpc.mockImplementation(async (name, args) => {
      if (name === 'commit_pcp_import' && fail) { fail = false; return { error: new Error('Resposta perdida.') }; }
      return defaultRpc(name, args);
    });
    const onCheckpoint = vi.fn().mockResolvedValue();

    await expect(job(target, { onCheckpoint })).rejects.toThrow('Resposta perdida.');
    expect(target.preview).toMatchObject({ processed_rows: 50, import_batch_id: 'batch-a', import_error: 'Resposta perdida.' });
    expect(target.preview.committed).not.toBe(true);
    expect(onCheckpoint.mock.calls.at(-1)[0].processed).toBe(50);

    await job(target);

    expect(commits().map(args => [args.p_rows[0].id, args.p_finalize])).toEqual([['row-50', false], ['row-50', false], ['row-100', true]]);
    expect(commits()[0].p_rows[0]).toBe(commits()[1].p_rows[0]);
    expect(commits().every(args => args.p_batch_id === 'batch-a')).toBe(true);
    expect(mocks.upload).not.toHaveBeenCalled();
    expect(mocks.finish).toHaveBeenCalledTimes(2);
  });

  it.each([
    ['ausente', null, 'excluída'],
    ['cancelado', { id: 'batch-a', status: 'cancelled' }, 'cancelada'],
    ['arquivo divergente', { id: 'batch-a', status: 'pending', raw_xml_storage_path: 'outro.csv' }, 'diverge'],
    ['total divergente', { id: 'batch-a', status: 'completed', total_parts: 119, raw_xml_storage_path: 'a/original.csv' }, 'total'],
  ])('não recria lote %s na retomada', async (_label, batch, message) => {
    mocks.readBatch.mockResolvedValue({ data: batch, error: null });
    const target = item(120, true);

    await expect(job(target)).rejects.toThrow(message);

    expect(mocks.rpc).not.toHaveBeenCalled();
    expect(mocks.upload).not.toHaveBeenCalled();
    expect(target.preview.processed_rows).toBe(50);
    expect(mocks.finish).toHaveBeenCalledOnce();
  });

  it.each([
    ['success', { success: false }],
    ['batch', { batch_id: 'outro-batch' }],
    ['finalize', { finalized: true }],
    ['offset', { rows_imported: 49 }],
  ])('preserva o offset quando a confirmação de %s é inválida', async (_label, invalid) => {
    const target = item(120, true);
    target.preview.processed_rows = 0;
    mocks.rpc.mockImplementation(async (_name, args) => ({ data: { ...acknowledgement(args).data, ...invalid }, error: null }));

    await expect(job(target)).rejects.toThrow('servidor não confirmou');

    expect(commits()).toHaveLength(1);
    expect(commits()[0].p_finalize).toBe(false);
    expect(target.preview.processed_rows).toBe(0);
    expect(target.preview.committed).not.toBe(true);
    expect(mocks.finish).toHaveBeenCalledOnce();
  });

  it('recupera criação com resposta incerta pelo arquivo e autor sem criar outro lote', async () => {
    const target = item(20);
    Object.assign(target.preview, { raw_xml_storage_path: 'a/original.csv', batch_creation_uncertain: true });

    await job(target);

    expect(mocks.lookupBatch).toHaveBeenCalledExactlyOnceWith({ table: 'promob_import_batches', filters: { raw_xml_storage_path: 'a/original.csv', imported_by: scope.accountId }, limit: 2 });
    expect(mocks.upload).not.toHaveBeenCalled();
    expect(mocks.rpc.mock.calls.every(([name]) => name === 'commit_pcp_import')).toBe(true);
    expect(target.preview).toMatchObject({ import_batch_id: 'batch-a', batch_creation_uncertain: false, committed: true });
  });

  it('libera a criação rejeitada definitivamente sem marcar lote inexistente como incerto', async () => {
    const target = item(20);
    mocks.rpc.mockResolvedValueOnce({ data: null, error: { code: '42501', message: 'Sem permissão.' }, status: 403 });
    await expect(job(target)).rejects.toMatchObject({ code: '42501' });
    expect(target.preview.batch_creation_uncertain).toBe(false);
    expect(target.preview.import_batch_id).toBeUndefined();
    mocks.rpc.mockImplementation(defaultRpc);
    await job(target);
    expect(mocks.lookupBatch).not.toHaveBeenCalled();
    expect(target.preview.committed).toBe(true);
  });

  it('mantém criação com resposta perdida como incerta e consulta o recibo antes de reenviar', async () => {
    const target = item(20);
    mocks.rpc.mockResolvedValueOnce({ data: null, error: { message: 'Resposta perdida.' }, status: 503 });
    await expect(job(target)).rejects.toThrow('Resposta perdida.');
    expect(target.preview.batch_creation_uncertain).toBe(true);
    mocks.readBatch.mockResolvedValue({ data: { id: 'batch-a', status: 'pending', total_parts: 20, raw_xml_storage_path: target.preview.raw_xml_storage_path }, error: null });
    mocks.rpc.mockImplementation(defaultRpc);
    await job(target);
    expect(mocks.lookupBatch).toHaveBeenCalledOnce();
    expect(mocks.rpc.mock.calls.filter(([name]) => name === 'create_pcp_import_batch')).toHaveLength(1);
  });

  it('repete no mesmo clique após o banco cancelar a criação por tempo limite', async () => {
    const target = item(20);
    const onProgress = vi.fn();
    mocks.rpc.mockResolvedValueOnce({ data: null, error: { code: '57014', message: 'canceling statement due to statement timeout' }, status: 500 });
    await job(target, { onProgress });
    const creates = mocks.rpc.mock.calls.filter(([name]) => name === 'create_pcp_import_batch');
    expect(creates).toHaveLength(2);
    expect(creates[0][1]).toEqual(creates[1][1]);
    expect(mocks.upload).toHaveBeenCalledOnce();
    expect(mocks.lookupBatch).not.toHaveBeenCalled();
    expect(onProgress).toHaveBeenCalledWith(expect.objectContaining({ phase: 'retrying' }));
    expect(target.preview).toMatchObject({ committed: true, batch_creation_uncertain: false });
  });

  it('retoma um original já salvo quando a versão anterior marcou o tempo limite como incerto', async () => {
    const target = item(20);
    Object.assign(target.preview, { raw_xml_storage_path: 'a/original.csv', batch_creation_uncertain: true,
      import_error: 'canceling statement due to statement timeout' });
    mocks.lookupBatch.mockResolvedValue({ data: [], error: null });
    await job(target);
    expect(mocks.lookupBatch).toHaveBeenCalledOnce();
    expect(mocks.upload).not.toHaveBeenCalled();
    expect(target.preview).toMatchObject({ committed: true, batch_creation_uncertain: false });
  });

  it('não adivinha o lote quando a criação incerta tem mais de uma correspondência', async () => {
    const target = item(20);
    Object.assign(target.preview, { raw_xml_storage_path: 'a/original.csv', batch_creation_uncertain: true });
    mocks.lookupBatch.mockResolvedValue({ data: [{ id: 'batch-a' }, { id: 'batch-b' }], error: null });

    await expect(job(target)).rejects.toThrow('nenhum lote duplicado');

    expect(mocks.rpc).not.toHaveBeenCalled();
    expect(mocks.upload).not.toHaveBeenCalled();
    expect(mocks.finish).toHaveBeenCalledOnce();
  });

  it('pausa depois de confirmar e persistir o bloco em andamento', async () => {
    const target = item(120, true);
    target.preview.processed_rows = 0;
    let pause = false;
    const onCheckpoint = vi.fn(async progress => { if (progress.processed === 50) pause = true; });

    await expect(job(target, { onCheckpoint, shouldPause: () => pause })).rejects.toMatchObject({ code: 'PCP_IMPORT_PAUSED' });

    expect(commits()).toHaveLength(1);
    expect(target.preview.processed_rows).toBe(50);
    expect(target.preview.committed).not.toBe(true);
    expect(onCheckpoint.mock.calls.at(-1)[0].processed).toBe(50);
    expect(mocks.finish).toHaveBeenCalledOnce();
  });

  it('interrompe próximos blocos quando conta ou setor muda e conserva o bloco confirmado', async () => {
    const target = item(120, true);
    target.preview.processed_rows = 0;
    const onCheckpoint = vi.fn(async progress => {
      if (progress.processed === 50) mocks.snapshot.mockReturnValue({ enabled: true, context: { id: scope.sectorId, generation: 2, accountId: scope.accountId } });
    });

    await expect(job(target, { onCheckpoint })).rejects.toMatchObject({ code: 'SECTOR_CONTEXT_CHANGED' });

    expect(commits()).toHaveLength(1);
    expect(target.preview.processed_rows).toBe(50);
    expect(mocks.images).not.toHaveBeenCalled();
    expect(mocks.finish).toHaveBeenCalledOnce();
  });

  it('valida a mesma conta antes de consultar ou alterar lotes', async () => {
    mocks.getUser.mockResolvedValue({ data: { user: { id: 'account-b' } }, error: null });

    await expect(job(item())).rejects.toThrow('mesma conta');

    expect(mocks.readBatch).not.toHaveBeenCalled();
    expect(mocks.rpc).not.toHaveBeenCalled();
    expect(mocks.upload).not.toHaveBeenCalled();
    expect(mocks.finish).toHaveBeenCalledOnce();
  });

  it('reconhece produção concluída no servidor e retoma somente imagens', async () => {
    const target = item(120, true);
    const images = [new File(['image'], 'piece.png')];
    mocks.readBatch.mockResolvedValue({ data: { id: 'batch-a', status: 'completed', total_parts: 120, raw_xml_storage_path: 'a/original.csv' }, error: null });
    const onImagesSaved = vi.fn();

    await job(target, { images, onImagesSaved });

    expect(mocks.rpc).not.toHaveBeenCalled();
    expect(mocks.upload).not.toHaveBeenCalled();
    expect(mocks.images).toHaveBeenCalledWith('batch-a', target.preview.validRows, images, expect.any(Function), expect.objectContaining({ assertCurrent: expect.any(Function) }));
    expect(onImagesSaved).toHaveBeenCalledExactlyOnceWith('batch-a');
    expect(target.preview).toMatchObject({ committed: true, processed_rows: 120, image_upload_complete: true });
    expect(mocks.finish).toHaveBeenCalledOnce();
  });

  it('preserva produção confirmada após falha de imagem e repete somente imagens na retomada', async () => {
    const target = item(20, true);
    target.preview.processed_rows = 0;
    const images = [new File(['image'], 'piece.png')];
    mocks.images.mockRejectedValueOnce(new Error('Storage temporariamente indisponível.'));
    const onImagesSaved = vi.fn();

    await job(target, { images, onImagesSaved });

    expect(target.preview).toMatchObject({ committed: true, processed_rows: 20, image_upload_complete: false,
      image_upload_result: { failures: [{ message: 'Storage temporariamente indisponível.' }] } });
    const pieceCalls = commits().length;
    expect(onImagesSaved).not.toHaveBeenCalled();
    mocks.readBatch.mockResolvedValue({ data: { id: 'batch-a', status: 'completed', total_parts: 20, raw_xml_storage_path: 'a/original.csv' }, error: null });

    await job(target, { images, onImagesSaved });

    expect(commits()).toHaveLength(pieceCalls);
    expect(mocks.images).toHaveBeenCalledTimes(2);
    expect(target.preview.image_upload_complete).toBe(true);
    expect(onImagesSaved).toHaveBeenCalledExactlyOnceWith('batch-a');
    expect(mocks.finish).toHaveBeenCalledTimes(2);
  });

  it('sobrepõe CSV e imagens após o checkpoint confirmado e limita a fila a dois lotes de imagens', async () => {
    const targets = multipleItems(['a', 'b', 'c']);
    const imageGates = Object.fromEntries(['a', 'b', 'c'].map(label => [label, { started: deferred(), release: deferred() }]));
    const checkpointA = deferred(), acknowledgeA = deferred(), committedB = deferred(), committedC = deferred();
    const timeline = [], imageProgress = new Map();
    let activeCommits = 0, commitPeak = 0, activeImages = 0, imagePeak = 0, heldA = false;
    mocks.rpc.mockImplementation(async (name, args) => {
      activeCommits++; commitPeak = Math.max(commitPeak, activeCommits);
      timeline.push(`csv:${args.p_batch_id}`);
      await Promise.resolve();
      activeCommits--;
      return defaultRpc(name, args);
    });
    mocks.images.mockImplementation(async (batchId, _rows, _images, onProgress) => {
      const label = batchId.replace('batch-', '');
      activeImages++; imagePeak = Math.max(imagePeak, activeImages);
      timeline.push(`image:start:${label}`);
      imageProgress.set(batchId, onProgress);
      imageGates[label].started.resolve();
      await imageGates[label].release.promise;
      activeImages--;
      timeline.push(`image:end:${label}`);
      return { saved: 1, unchanged: 0, failures: [] };
    });
    const onCheckpoint = vi.fn(async progress => {
      if (progress.currentFileIndex === 1 && progress.processed === 20 && !heldA) {
        heldA = true; checkpointA.resolve(); await acknowledgeA.promise; timeline.push('ack:a');
      }
      if (progress.currentFileIndex === 2 && progress.processed === 20) committedB.resolve();
      if (progress.currentFileIndex === 3 && progress.processed === 20) committedC.resolve();
    });
    const onProgress = vi.fn();

    const pending = job(targets[0], { items: targets, images: [new File(['image'], 'piece.png')], onCheckpoint, onProgress });
    await checkpointA.promise;
    expect(commits().map(args => args.p_batch_id)).toEqual(['batch-a']);
    expect(mocks.images).not.toHaveBeenCalled();
    acknowledgeA.resolve();
    await imageGates.a.started.promise;
    await committedB.promise;
    await flushMicrotasks();

    expect(commits().map(args => args.p_batch_id)).toEqual(['batch-a', 'batch-b']);
    expect(mocks.images).toHaveBeenCalledTimes(1);
    expect(mocks.finish).not.toHaveBeenCalled();
    imageProgress.get('batch-a')({ phase: 'upload', completed: 1, total: 3, uploaded: 1, analyzed: 3 });
    expect(onProgress).toHaveBeenLastCalledWith(expect.objectContaining({ backgroundImages: true, currentFileIndex: 2,
      imagesCurrentFileIndex: 1, imagePhase: 'upload', imagesProcessed: 1, imagesTotal: 3, imagesUploaded: 1, imagesAnalyzed: 3 }));

    imageGates.a.release.resolve();
    await imageGates.b.started.promise;
    await committedC.promise;
    expect(commits().map(args => args.p_batch_id)).toEqual(['batch-a', 'batch-b', 'batch-c']);
    expect(mocks.images).toHaveBeenCalledTimes(2);
    expect(mocks.finish).not.toHaveBeenCalled();
    imageGates.b.release.resolve();
    await imageGates.c.started.promise;
    expect(mocks.finish).not.toHaveBeenCalled();
    imageGates.c.release.resolve();
    await pending;

    expect(commitPeak).toBe(1);
    expect(imagePeak).toBe(1);
    expect(timeline.indexOf('ack:a')).toBeLessThan(timeline.indexOf('image:start:a'));
    expect(timeline.indexOf('ack:a')).toBeLessThan(timeline.indexOf('csv:batch-b'));
    expect(timeline.indexOf('csv:batch-b')).toBeLessThan(timeline.indexOf('image:end:a'));
    expect(timeline.indexOf('image:end:a')).toBeLessThan(timeline.indexOf('csv:batch-c'));
    expect(targets.every(target => target.preview.committed && target.preview.image_upload_complete)).toBe(true);
    expect(mocks.finish).toHaveBeenCalledOnce();
  });

  it('aguarda imagens em andamento após falha de CSV e preserva a falha de CSV como causa principal', async () => {
    const targets = multipleItems(['a', 'b']);
    const imageStarted = deferred(), releaseImage = deferred(), failedCheckpoint = deferred();
    mocks.images.mockImplementation(async () => {
      imageStarted.resolve();
      await releaseImage.promise;
      throw Object.assign(new Error('O setor mudou durante a imagem.'), { code: 'SECTOR_CONTEXT_CHANGED' });
    });
    mocks.rpc.mockImplementation(async (name, args) => args.p_batch_id === 'batch-b'
      ? { error: new Error('CSV B falhou.') } : defaultRpc(name, args));
    const onCheckpoint = vi.fn(async () => { if (targets[1].preview.import_error) failedCheckpoint.resolve(); });
    let settled = false;
    const result = job(targets[0], { items: targets, images: [new File(['image'], 'piece.png')], onCheckpoint })
      .then(() => { settled = true; return null; }, error => { settled = true; return error; });

    await imageStarted.promise;
    await failedCheckpoint.promise;
    await flushMicrotasks();
    expect(settled).toBe(false);
    expect(mocks.finish).not.toHaveBeenCalled();
    expect(targets[0].preview.committed).toBe(true);
    expect(targets[1].preview.committed).not.toBe(true);
    releaseImage.resolve();

    expect((await result).message).toBe('CSV B falhou.');
    expect(targets[0].preview.image_upload_result.failures[0].message).toBe('O setor mudou durante a imagem.');
    expect(mocks.finish).toHaveBeenCalledOnce();
  });

  it.each(['pause', 'scope'])('aguarda o upload em andamento e propaga %s antes de liberar a proteção de escrita', async (interruption) => {
    const targets = multipleItems(['a', 'b']);
    const imageStarted = deferred(), releaseImage = deferred(), secondCommit = deferred(), releaseCommit = deferred(), lastCheckpoint = deferred();
    let pause = false, settled = false;
    mocks.images.mockImplementation(async (_batch, _rows, _images, _onProgress, { assertCurrent }) => {
      imageStarted.resolve();
      await releaseImage.promise;
      assertCurrent();
      return { saved: 1, unchanged: 0, failures: [] };
    });
    mocks.rpc.mockImplementation(async (name, args) => {
      if (args.p_batch_id === 'batch-b') { secondCommit.resolve(); await releaseCommit.promise; }
      return defaultRpc(name, args);
    });
    const onCheckpoint = vi.fn(async progress => {
      if (progress.currentFileIndex === 2 && progress.processed === 20) lastCheckpoint.resolve();
    });
    const result = job(targets[0], { items: targets, images: [new File(['image'], 'piece.png')], onCheckpoint, shouldPause: () => pause })
      .then(() => { settled = true; return null; }, error => { settled = true; return error; });
    await imageStarted.promise;
    await secondCommit.promise;
    if (interruption === 'pause') pause = true;
    else mocks.snapshot.mockReturnValue({ enabled: true, context: { id: scope.sectorId, generation: 2, accountId: scope.accountId } });
    releaseCommit.resolve();
    await lastCheckpoint.promise;
    await flushMicrotasks();

    expect(settled).toBe(false);
    expect(mocks.finish).not.toHaveBeenCalled();
    expect(targets.every(target => target.preview.committed)).toBe(true);
    releaseImage.resolve();

    expect(await result).toMatchObject({ code: interruption === 'pause' ? 'PCP_IMPORT_PAUSED' : 'SECTOR_CONTEXT_CHANGED' });
    expect(mocks.images).toHaveBeenCalledTimes(1);
    expect(targets[0].preview.image_upload_complete).toBe(false);
    expect(targets[0].preview.image_upload_result.failures).toHaveLength(1);
    expect(mocks.finish).toHaveBeenCalledOnce();
  });

  it.each(['sync', 'async'])('não invalida imagens confirmadas quando a notificação de UI falha de forma %s', async (mode) => {
    const target = item(20, true);
    target.preview.processed_rows = 0;
    const warning = vi.spyOn(console, 'warn').mockImplementation(() => {});
    let rejectNotification;
    const notification = mode === 'async' ? new Promise((_resolve, reject) => { rejectNotification = reject; }) : null;
    const onImagesSaved = vi.fn(() => { if (mode === 'sync') throw new Error('A rota foi descartada.'); return notification; });

    await job(target, { images: [new File(['image'], 'piece.png')], onImagesSaved });

    expect(onImagesSaved).toHaveBeenCalledExactlyOnceWith('batch-a');
    expect(target.preview).toMatchObject({ committed: true, image_upload_complete: true });
    expect(mocks.finish).toHaveBeenCalledOnce();
    if (rejectNotification) rejectNotification(new Error('A atualização assíncrona falhou.'));
    await flushMicrotasks();
    expect(warning).toHaveBeenCalledOnce();
    expect(target.preview.image_upload_complete).toBe(true);
  });
});

