import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
const { rpc, context, isolated } = vi.hoisted(() => ({ rpc: vi.fn(), context: { current: { id: 'sector-lsm', generation: 1 } }, isolated: { create: null } }));
vi.mock('@/lib/supabaseClient', () => ({ supabase: { rpc }, createIsolatedAuthClient: () => isolated.create() }));
vi.mock('@/lib/sectorWorkspaceRuntime.mjs', () => ({ getWorkspaceContext: () => context.current }));
import {
  authorizeExternalPackagingCustomerDivergence, loadExternalPackagingCustomerDivergences,
  loadExternalPackagingResolution, resolveExternalPackaging, applyExternalPackagingChunk, confirmExternalPackaging, downloadExternalPackagingFile, EXTERNAL_PACKAGING_MAX_BYTES,
  externalPackagingMapping, loadExternalPackaging, previewExternalPackaging, readExternalPackagingFile,
  stopExternalPackaging,
} from './externalPackagingService';

const csv = 'Lote (Número)\tPedido (Número)\tCódigo de barras\tQuantidade\tItem\r\n15924\t00146377\t000000000000750647100000002\t1,0000\tBASE.TESTE';
const file = text => {
  const bytes = new TextEncoder().encode(text);
  return { name: 'faltantes.csv', size: bytes.length, arrayBuffer: async () => bytes.buffer };
};
const answer = (data, error = null) => {
  const promise = Promise.resolve({ data, error });
  promise.abortSignal = vi.fn(() => promise);
  return promise;
};
beforeEach(() => { vi.clearAllMocks(); context.current = { id: 'sector-lsm', generation: 1 }; });
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); vi.useRealTimers(); });

describe('conciliação de embalagem por CSV', () => {
  it('preserves exact original bytes and sends mapping only, never client completion decisions', async () => {
    const selected = file(csv);
    const { mapping } = await readExternalPackagingFile(selected);
    rpc.mockReturnValueOnce(answer({ id: 'import-1', state: 'preview' }));
    const result = await previewExternalPackaging({ batchId: 'batch-1', file: selected, mapping }, 'sector-lsm');
    expect(result).toMatchObject({ state: 'preview' });
    expect(rpc).toHaveBeenCalledTimes(1);
    const [name, payload] = rpc.mock.calls[0];
    expect(name).toBe('preview_external_packaging_v1');
    expect(new TextDecoder().decode(Uint8Array.from(atob(payload.p_file_base64), c => c.charCodeAt(0)))).toBe(csv);
    expect(payload).toMatchObject({ p_batch_id: 'batch-1', p_file_name: 'faltantes.csv', p_mapping: { identifier: 2, lot: 0, order: 1, quantity: 3, machining: 4 } });
    expect(Object.keys(payload).sort()).toEqual(['p_batch_id', 'p_file_name', 'p_file_base64', 'p_mapping'].sort());
  });
  it('reuses the file read and validation when the selected CSV is confirmed', async () => {
    const selected = file(csv); const read = vi.spyOn(selected, 'arrayBuffer');
    const { mapping } = await readExternalPackagingFile(selected);
    rpc.mockReturnValueOnce(answer({ id: 'cached-file', state: 'preview' }));
    await previewExternalPackaging({ batchId: 'batch-1', file: selected, mapping }, 'sector-lsm');
    expect(read).toHaveBeenCalledOnce();
  });
  it('keeps absent optional mappings explicit and requires lot, order and quantity', async () => {
    expect(externalPackagingMapping({ identifier: 1, lot: 2, order: 3, quantity: 4, stage: 8 })).toMatchObject({ machining: -1, stage: -1 });
    const { mapping } = await readExternalPackagingFile(file(csv));
    await expect(previewExternalPackaging({ batchId: 'batch-1', file: file(csv), mapping: { ...mapping, quantity: -1 } }, 'sector-lsm')).rejects.toThrow('Selecione as colunas');
    expect(rpc).not.toHaveBeenCalled();
  });
  it('uploads the missing list without barcodes using Item and the real description/customer columns, retaining exact bytes', async () => {
    const original = 'Lote (Número)\tPedido (Número)\tCliente - Razão social (Cliente)\tItem\tItem - Descrição (Item)\tQuantidade\r\n15921\t00146389\tCLIENTE SINTÉTICO\tTRA01.000538836\tCONTRA FRENTE GAVETA\t1,0000';
    const selected = file(original);
    const { mapping } = await readExternalPackagingFile(selected);
    rpc.mockReturnValueOnce(answer({ id: 'import-2', state: 'preview' }));
    await previewExternalPackaging({ batchId: 'batch-15921', file: selected, mapping }, 'sector-lsm');
    const [name, payload] = rpc.mock.calls[0];
    expect(name).toBe('preview_external_packaging_v1');
    expect(payload.p_mapping).toEqual({ identifier: -1, lot: 0, order: 1, customer: 2, machining: 3, description: 4, quantity: 5 });
    expect(new TextDecoder().decode(Uint8Array.from(atob(payload.p_file_base64), c => c.charCodeAt(0)))).toBe(original);
    expect(payload).not.toHaveProperty('rows');
    expect(payload).not.toHaveProperty('decisions');
  });
  it('requires a complete identity alternative when barcode and Item are absent', async () => {
    for (const original of ['Lote;Pedido;Quantidade\n15921;146389;1', 'Lote;Pedido;Item;Quantidade\n15921;146389;;1']) {
      const selected = file(original);
      const { mapping } = await readExternalPackagingFile(selected);
      await expect(previewExternalPackaging({ batchId: 'batch-1', file: selected, mapping }, 'sector-lsm')).rejects.toThrow(/código de barras.*Item/);
    }
    expect(rpc).not.toHaveBeenCalled();
  });
  it('uploads description/customer identity without barcode or Item and leaves specification matching to the server', async () => {
    const original = 'Lote;Pedido;Descrição;Cliente;Quantidade\n15921;146389;PEÇA SINTÉTICA;CLIENTE SINTÉTICO;3,0000';
    const selected = file(original);
    const { mapping } = await readExternalPackagingFile(selected);
    rpc.mockReturnValueOnce(answer({ id: 'import-spec', state: 'preview' }));
    await previewExternalPackaging({ batchId: 'batch-spec', file: selected, mapping }, 'sector-lsm');
    const payload = rpc.mock.calls[0][1];
    expect(payload.p_mapping).toEqual({ identifier: -1, machining: -1, lot: 0, order: 1, description: 2, customer: 3, quantity: 4 });
    expect(new TextDecoder().decode(Uint8Array.from(atob(payload.p_file_base64), c => c.charCodeAt(0)))).toBe(original);
    expect(payload).not.toHaveProperty('decisions');
  });
  it.each(['Lote;Pedido;Descrição;Quantidade\n15921;146389;PEÇA;3', 'Lote;Pedido;Descrição;Cliente;Quantidade\n15921;146389;;CLIENTE;3', 'Lote;Pedido;Descrição;Cliente;Quantidade\n15921;146389;PEÇA;;3'])('blocks incomplete description/customer identity before any RPC: %s', async original => {
    const selected = file(original); const { mapping } = await readExternalPackagingFile(selected);
    await expect(previewExternalPackaging({ batchId: 'batch-spec', file: selected, mapping }, 'sector-lsm')).rejects.toThrow(/descrição.*cliente/);
    expect(rpc).not.toHaveBeenCalled();
  });
  it('blocks malformed, mixed-lot and repeated identifiers before any server mutation', async () => {
    for (const text of [
      csv + '\r\n15924\t009999\t000000000000750647100000002\t1,0000\tOUTRO',
      csv + '\r\n15925\t009999\t000000000000750647100000003\t1,0000\tOUTRO',
      csv.replace('1,0000', '0,0000'),
    ]) {
      const selected = file(text);
      const { mapping } = await readExternalPackagingFile(selected);
      await expect(previewExternalPackaging({ batchId: 'batch-1', file: selected, mapping }, 'sector-lsm')).rejects.toThrow('Corrija');
    }
    expect(rpc).not.toHaveBeenCalled();
  });
  it('uploads grouped missing quantities unchanged for server equivalence matching without expanding decisions', async () => {
    const original = 'Lote;Pedido;Item;Quantidade;Descrição;Cliente\n15921;146389;TRA01.000538836;3,0000;PEÇA SINTÉTICA;CLIENTE SINTÉTICO';
    const selected = file(original);
    const { mapping } = await readExternalPackagingFile(selected);
    rpc.mockReturnValueOnce(answer({ id: 'import-group', state: 'preview', source_row_count: 1, declared_missing_quantity: 3, missing_count: 3, completion_count: 7, group_match_count: 1 }));
    const preview = await previewExternalPackaging({ batchId: 'batch-group', file: selected, mapping }, 'sector-lsm');
    expect(preview).toMatchObject({ source_row_count: 1, declared_missing_quantity: 3, missing_count: 3, completion_count: 7, group_match_count: 1 });
    const payload = rpc.mock.calls[0][1];
    expect(new TextDecoder().decode(Uint8Array.from(atob(payload.p_file_base64), c => c.charCodeAt(0)))).toBe(original);
    expect(payload).not.toHaveProperty('rows');
    expect(payload).not.toHaveProperty('decisions');
  });
  it.each(['0', '-1', '1,2', '1e2', '20001'])('refuses invalid or excessive missing quantity %s before any RPC', async quantity => {
    const selected = file(`Lote;Pedido;Item;Quantidade\n15921;146389;TRA01.000538836;${quantity}`);
    const { mapping } = await readExternalPackagingFile(selected);
    await expect(previewExternalPackaging({ batchId: 'batch-group', file: selected, mapping }, 'sector-lsm')).rejects.toThrow('Corrija');
    expect(rpc).not.toHaveBeenCalled();
  });
  it('enforces the 2 MB upload limit and reads a header-only official list as zero missing pieces', async () => {
    await expect(readExternalPackagingFile({ size: EXTERNAL_PACKAGING_MAX_BYTES + 1 })).rejects.toThrow('2 MB');
    await expect(readExternalPackagingFile(file('Código de barras;Lote;Pedido;Quantidade'))).resolves.toMatchObject({ parsed: { rows: [] } });
  });
  it('fails closed before and after reads when the active sector or session generation changes', async () => {
    await expect(loadExternalPackaging('batch-1', 'sector-cs')).rejects.toThrow('O setor mudou');
    expect(rpc).not.toHaveBeenCalled();
    rpc.mockImplementationOnce(() => { context.current = { id: 'sector-lsm', generation: 2 }; return answer({ active: null }); });
    await expect(loadExternalPackaging('batch-1', 'sector-lsm')).rejects.toThrow('O setor mudou');
  });
  it('preserves server matching provenance and distinct CSV and canonical codes without reinterpreting them', async () => {
    const row = { source_identifier: '000000000000750647100000002', traceability_code: '10001234', source_machining: 'BASE.TESTE', source_description: 'BASE TESTE NA ORIGEM', source_customer: 'CLIENTE SINTÉTICO', match_method: 'order_item' };
    rpc.mockReturnValueOnce(answer({ active: { exact_match_count: 90, compound_match_count: 12 }, rows: [row] }));
    const result = await loadExternalPackaging('batch-1', 'sector-lsm');
    expect(result.active).toEqual({ exact_match_count: 90, compound_match_count: 12 });
    expect(result.rows).toEqual([row]);
  });
  it('does not upload bytes if the sector changes while the file is being read', async () => {
    const selected = file(csv);
    selected.arrayBuffer = async () => { context.current = { id: 'sector-cs', generation: 1 }; return new TextEncoder().encode(csv).buffer; };
    await expect(previewExternalPackaging({ batchId: 'batch-1', file: selected, mapping: {} }, 'sector-lsm')).rejects.toThrow('O setor mudou');
    expect(rpc).not.toHaveBeenCalled();
  });
  it('uses exact RPC confirmation/chunk payloads and never automatically retries a failed mutation', async () => {
    rpc.mockReturnValueOnce(answer({ id: 'import-1', state: 'applying' })).mockReturnValueOnce(answer(null, { message: 'Conflito detectado. Atualize a prévia.' }));
    await confirmExternalPackaging('import-1', '15924', 'sector-lsm');
    await expect(applyExternalPackagingChunk('import-1', 'sector-lsm')).rejects.toThrow('Conflito detectado');
    expect(rpc.mock.calls).toEqual([
      ['confirm_external_packaging_v1', { p_import_id: 'import-1', p_confirmation: '15924' }],
      ['apply_external_packaging_chunk_v1', { p_import_id: 'import-1' }],
    ]);
  });
  it('propagates abort and invalid server responses instead of inventing a successful result', async () => {
    const controller = new AbortController(); controller.abort();
    await expect(loadExternalPackaging('batch-1', 'sector-lsm', controller.signal)).rejects.toMatchObject({ name: 'AbortError' });
    rpc.mockReturnValueOnce(answer(null));
    await expect(loadExternalPackaging('batch-1', 'sector-lsm')).rejects.toThrow('servidor não confirmou');
    await expect(loadExternalPackaging('batch-1', 'sector-lsm', undefined, -100)).rejects.toThrow('Página');
  });
  it('stops remaining chunks using only the import identifier and preserves the returned partial counts', async () => {
    rpc.mockReturnValueOnce(answer({ id: 'import-1', state: 'stopped', processed: 25, total: 100 }));
    await expect(stopExternalPackaging('import-1', 'sector-lsm')).resolves.toMatchObject({ state: 'stopped', processed: 25, total: 100 });
    expect(rpc).toHaveBeenCalledOnce();
    expect(rpc).toHaveBeenCalledWith('stop_external_packaging_v1', { p_import_id: 'import-1' });
  });
  it('downloads retained original bytes only after the authorized file RPC confirms them', async () => {
    vi.useFakeTimers();
    const createObjectURL = vi.fn(() => 'blob:original-file');
    const revokeObjectURL = vi.fn();
    vi.stubGlobal('URL', { createObjectURL, revokeObjectURL });
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    rpc.mockReturnValueOnce(answer({ file_name: 'faltantes.csv', file_base64: btoa(csv) }));
    await downloadExternalPackagingFile('import-1', 'sector-lsm');
    expect(rpc).toHaveBeenCalledWith('get_external_packaging_file_v1', { p_import_id: 'import-1' });
    expect(createObjectURL).toHaveBeenCalledOnce(); expect(click).toHaveBeenCalledOnce();
    expect(document.querySelector('a')).toBeNull();
    vi.runAllTimers(); expect(revokeObjectURL).toHaveBeenCalledWith('blob:original-file');
  });
  it('loads only the chosen source-row resolution and submits a scoped explicit decision', async () => {
    rpc.mockReturnValueOnce(answer({source_row:18,candidates:[]}));
    await loadExternalPackagingResolution('preview-1',18,'sector-lsm');
    expect(rpc).toHaveBeenLastCalledWith('get_external_packaging_resolution_v1',{p_import_id:'preview-1',p_source_row:18});
    rpc.mockReturnValueOnce(answer({id:'preview-2',state:'preview'}));
    await resolveExternalPackaging({importId:'preview-1',sourceRow:18,mode:'outside_pcp',rootPieceIds:[],reason:'  Item fora do PCP de corte  '},'sector-lsm');
    expect(rpc).toHaveBeenLastCalledWith('resolve_external_packaging_v1',{p_import_id:'preview-1',p_source_row:18,p_mode:'outside_pcp',p_root_piece_ids:[],p_reason:'Item fora do PCP de corte'});
  });

});

describe('divergência de cliente autorizada por supervisor ou administrador', () => {
  const isolatedClient = ({ signIn = { data: { session: { access_token: 'supervisor-token' } }, error: null }, result = { data: { authorized_count: 2 }, error: null } } = {}) => {
    const client = {
      auth: { signInWithPassword: vi.fn(async () => signIn), signOut: vi.fn(async () => ({ error: null })) },
      rpc: vi.fn(async () => result),
    };
    isolated.create = vi.fn(() => client);
    return client;
  };
  const authorization = { importId: 'import-1', sourceRows: [12, 13], reason: 'Cliente corrigido no Promob', email: ' supervisor@empresa.test ', password: 'segredo' };

  it('lists the divergences of the operator preview', async () => {
    rpc.mockReturnValueOnce(answer({ import_id: 'import-1', rows: [{ source_row: 12 }] }));
    const result = await loadExternalPackagingCustomerDivergences('import-1', 'sector-lsm');
    expect(rpc).toHaveBeenCalledWith('get_external_packaging_customer_divergences_v1', { p_import_id: 'import-1' });
    expect(result.rows).toEqual([{ source_row: 12 }]);
  });

  it('signs the supervisor in on an isolated client, authorizes with that token and revokes the isolated session', async () => {
    const client = isolatedClient();
    const result = await authorizeExternalPackagingCustomerDivergence(authorization, 'sector-lsm');
    expect(result).toEqual({ authorized_count: 2 });
    expect(client.auth.signInWithPassword).toHaveBeenCalledWith({ email: 'supervisor@empresa.test', password: 'segredo' });
    expect(client.rpc).toHaveBeenCalledWith('authorize_external_packaging_customer_divergence_v1', { p_import_id: 'import-1', p_source_rows: [12, 13], p_reason: 'Cliente corrigido no Promob' });
    expect(client.auth.signOut).toHaveBeenCalledWith({ scope: 'local' });
    expect(rpc).not.toHaveBeenCalled();
    expect(JSON.stringify(client.rpc.mock.calls)).not.toContain('segredo');
  });

  it('refuses a wrong password without calling the database', async () => {
    const client = isolatedClient({ signIn: { data: { session: null }, error: { message: 'Invalid login credentials' } } });
    await expect(authorizeExternalPackagingCustomerDivergence(authorization, 'sector-lsm')).rejects.toThrow('E-mail ou senha do supervisor/administrador incorretos.');
    expect(client.rpc).not.toHaveBeenCalled();
    expect(rpc).not.toHaveBeenCalled();
  });

  it('reports the server refusal and still ends the isolated session', async () => {
    const client = isolatedClient({ result: { data: null, error: { message: 'Somente um supervisor ou administrador ativo pode autorizar divergência de cliente.', code: '42501' } } });
    await expect(authorizeExternalPackagingCustomerDivergence(authorization, 'sector-lsm')).rejects.toMatchObject({ message: expect.stringContaining('supervisor ou administrador'), code: '42501' });
    expect(client.auth.signOut).toHaveBeenCalledWith({ scope: 'local' });
  });

  it('requires credentials, rows and a justification before signing in', async () => {
    const client = isolatedClient();
    await expect(authorizeExternalPackagingCustomerDivergence({ ...authorization, password: '' }, 'sector-lsm')).rejects.toThrow('Informe o e-mail e a senha');
    await expect(authorizeExternalPackagingCustomerDivergence({ ...authorization, sourceRows: [] }, 'sector-lsm')).rejects.toThrow('Selecione as linhas');
    await expect(authorizeExternalPackagingCustomerDivergence({ ...authorization, reason: 'curta' }, 'sector-lsm')).rejects.toThrow('10 caracteres');
    expect(client.auth.signInWithPassword).not.toHaveBeenCalled();
  });
});
