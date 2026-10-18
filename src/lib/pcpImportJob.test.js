import { beforeEach, describe, expect, it, vi } from 'vitest';
import { runPcpImportJob } from './pcpImportJob';
const mocks = vi.hoisted(() => ({ rpc: vi.fn(), existing: null, lookup: [], finish: vi.fn(), upload: vi.fn(), images: vi.fn(), current: null }));
vi.mock('./supabaseClient', () => ({ supabase: {
  auth: { getUser: async () => ({ data: { user: { id: 'actor' } } }) }, rpc: mocks.rpc,
  from: () => ({ select() { return this; }, eq() { return this; }, maybeSingle: async () => ({ data: mocks.existing }), limit: async () => ({ data: mocks.lookup }) }),
  storage: { from: () => ({ upload: mocks.upload }) },
} }));
vi.mock('./sectorWorkspaceRuntime.mjs', () => ({ sectorRuntime: { snapshot: () => mocks.current, beginLocalWrite: () => ({ finish: mocks.finish }) } }));
vi.mock('./pcpImageService', () => ({ savePcpImages: mocks.images }));
const scope = { accountId: 'actor', sectorId: 'sector', generation: 1 };
const fixture = (count = 120) => ({ id: 'source.csv', file: { name: 'source.csv', size: 123 }, preview: {
  import_batch_id: 'batch', raw_xml_storage_path: 'original/source.csv', general_lot_code: '15921',
  order_code: '146390', lot_code: '15921', customer: 'Cliente', project_name: 'Projeto',
  validRows: Array.from({ length: count }, (_, i) => ({ row_number: i + 1, barcode: String(i).padStart(8, '0') })),
} });
const run = (item, extra = {}) => runPcpImportJob({ items: [item], images: [], scope, onCheckpoint: async () => {}, shouldPause: () => false, ...extra });
beforeEach(() => {
  mocks.current = { enabled: true, context: { id: 'sector', generation: 1, accountId: 'actor' } };
  mocks.existing = { id: 'batch', status: 'parsed', total_parts: 0, raw_xml_storage_path: 'original/source.csv' };
  mocks.lookup = []; mocks.finish.mockClear(); mocks.upload.mockReset().mockResolvedValue({ error: null }); mocks.images.mockReset();
  mocks.rpc.mockReset().mockImplementation(async (name, args) => ({ data: name === 'create_pcp_import_batch' ? { id: 'batch' }
    : { success: true, batch_id: args.p_batch_id, finalized: args.p_finalize, rows_imported: args.p_rows.at(-1).row_number } }));
});

describe('execução sequencial e retomada da importação PCP', () => {
  it('confirma blocos 50/50/20 e finaliza somente o último', async () => {
    const item = fixture(); await run(item);
    expect(mocks.rpc.mock.calls.map(([, args]) => [args.p_batch_id, args.p_rows.length, args.p_finalize])).toEqual([
      ['batch', 50, false], ['batch', 50, false], ['batch', 20, true],
    ]);
    expect(item.preview.processed_rows).toBe(120); expect(item.preview.committed).toBe(true); expect(mocks.finish).toHaveBeenCalledOnce();
  });
  it('falha preserva checkpoint e retoma no mesmo lote sem enviar novamente blocos confirmados', async () => {
    const item = fixture(); const normal = mocks.rpc.getMockImplementation();
    mocks.rpc.mockImplementationOnce(normal).mockResolvedValueOnce({ error: { message: 'rede indisponível' } });
    await expect(run(item)).rejects.toMatchObject({ message: 'rede indisponível' });
    expect(item.preview.processed_rows).toBe(50); expect(item.preview.committed).not.toBe(true);
    mocks.rpc.mockClear(); await run(item);
    expect(mocks.rpc.mock.calls.map(([, args]) => args.p_rows[0].row_number)).toEqual([51, 101]);
    expect(mocks.rpc.mock.calls.every(([name, args]) => name === 'commit_pcp_import' && args.p_batch_id === 'batch')).toBe(true);
  });
  it('pausa aguarda confirmação da escrita corrente e não dispara o próximo bloco', async () => {
    const item = fixture(); let paused = false;
    await expect(run(item, { shouldPause: () => paused, onCheckpoint: async () => { if (item.preview.processed_rows === 50) paused = true; } })).rejects.toMatchObject({ code: 'PCP_IMPORT_PAUSED' });
    expect(mocks.rpc).toHaveBeenCalledOnce(); expect(item.preview.processed_rows).toBe(50); expect(mocks.finish).toHaveBeenCalledOnce();
  });
  it('troca de sessão ou setor bloqueia novas escritas mesmo se o runtime foi desativado', async () => {
    const item = fixture();
    await expect(run(item, { onCheckpoint: async () => { if (item.preview.processed_rows === 50) mocks.current = { enabled: false, context: null }; } })).rejects.toMatchObject({ code: 'SECTOR_CONTEXT_CHANGED' });
    expect(mocks.rpc).toHaveBeenCalledOnce(); expect(item.preview.processed_rows).toBe(50);
  });
  it('reconcilia criação com resposta perdida pelo original em vez de criar lote duplicado', async () => {
    const item = fixture(3); item.preview.import_batch_id = null; item.preview.batch_creation_uncertain = true;
    mocks.lookup = [{ ...mocks.existing, id: 'batch' }]; await run(item);
    expect(mocks.rpc.mock.calls.every(([name]) => name === 'commit_pcp_import')).toBe(true);
    expect(item.preview.import_batch_id).toBe('batch');
  });
  it('não recria lote conhecido excluído nem criação ainda sem confirmação', async () => {
    const item = fixture(); mocks.existing = null;
    await expect(run(item)).rejects.toThrow(/não será recriada/); expect(mocks.rpc).not.toHaveBeenCalled();
    item.preview.import_batch_id = null; item.preview.batch_creation_uncertain = true;
    await expect(run(item)).rejects.toThrow(/nenhum lote duplicado/); expect(mocks.rpc).not.toHaveBeenCalled();
  });
  it('uma resposta de outro lote não aprova progresso ou finalização', async () => {
    const item = fixture(); mocks.rpc.mockResolvedValue({ data: { success: true, batch_id: 'other', finalized: false, rows_imported: 50 } });
    await expect(run(item)).rejects.toThrow(/não confirmou o bloco/); expect(item.preview.processed_rows || 0).toBe(0); expect(item.preview.committed).not.toBe(true);
  });
  it('um último bloco confirmado antes da queda não é finalizado outra vez', async () => {
    const item = fixture(); item.preview.processed_rows = 100; mocks.existing = { ...mocks.existing, status: 'processed', total_parts: 120 };
    await run(item); expect(mocks.rpc).not.toHaveBeenCalled(); expect(item.preview.committed).toBe(true); expect(item.preview.processed_rows).toBe(120);
  });
  it('falha de imagem preserva a importação produtiva confirmada', async () => {
    const item = fixture(3); mocks.images.mockRejectedValue(new Error('Imagem indisponível'));
    await run(item, { images: [{ name: 'desenho.bmp' }] });
    expect(item.preview.committed).toBe(true); expect(item.preview.image_upload_result.failures[0].message).toBe('Imagem indisponível');
  });
  it('resposta perdida reapresenta somente o bloco incerto com as mesmas identidades', async () => {
    const item = fixture(); const confirmedRows = new Set(); let loseFirstResponse = true;
    mocks.rpc.mockImplementation(async (_, args) => {
      args.p_rows.forEach(row => confirmedRows.add(row.barcode));
      if (loseFirstResponse) { loseFirstResponse = false; return { error: { message: 'Resposta perdida' } }; }
      return { data: { success: true, batch_id: args.p_batch_id, finalized: args.p_finalize, rows_imported: confirmedRows.size } };
    });
    await expect(run(item)).rejects.toThrow('Resposta perdida'); expect(item.preview.processed_rows || 0).toBe(0);
    await run(item);
    expect(confirmedRows.size).toBe(120);
    expect(mocks.rpc.mock.calls.map(([, args]) => args.p_rows[0].row_number)).toEqual([1, 1, 51, 101]);
    expect(mocks.rpc.mock.calls.every(([, args]) => args.p_batch_id === 'batch')).toBe(true);
  });
  it('retomada de imagens com CSV concluído não chama commit e invalida histórico confirmado', async () => {
    const item = fixture(3); item.preview.committed = true;
    mocks.existing = { ...mocks.existing, status: 'processed', total_parts: 3 };
    mocks.images.mockResolvedValue({ saved: 1, unchanged: 0, failures: [] }); const notify = vi.fn();
    await run(item, { images: [{ name: 'desenho.bmp' }], onImagesSaved: notify });
    expect(mocks.rpc).not.toHaveBeenCalled(); expect(item.preview.image_upload_complete).toBe(true); expect(notify).toHaveBeenCalledWith('batch');
  });
});
