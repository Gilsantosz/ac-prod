import { beforeEach, describe, expect, it, vi } from 'vitest';
const mock = vi.hoisted(() => ({ rpc: vi.fn(), snapshot: null, invalidate: vi.fn() }));
vi.mock('@/lib/supabaseClient', () => ({ supabase: { rpc: mock.rpc } }));
vi.mock('@/lib/sectorWorkspaceRuntime.mjs', () => ({ sectorRuntime: { snapshot: () => mock.snapshot } }));
vi.mock('@/lib/externalPackagingInvalidation.mjs', () => ({ invalidateExternalPackagingQueries: mock.invalidate }));
import { adminBatchCompletionScope, applyAdminBatchCompletionChunk, confirmAdminBatchCompletion, getAdminBatchCompletion, normalizeAdminBatchCompletion, previewAdminBatchCompletion, stopAdminBatchCompletion, refreshAfterAdminBatchCompletion } from './adminBatchCompletionService';
const batchId = '11111111-1111-4111-8111-111111111111', jobId = '22222222-2222-4222-8222-222222222222';
const job = (patch = {}) => ({ job_id: jobId, batch_id: batchId, created_by: '44444444-4444-4444-8444-444444444444', sector_id: '55555555-5555-4555-8555-555555555555', source_kind: 'admin_confirmation', state: 'preview', fingerprint: 'fingerprint', confirmation_text: 'ENCERRAR 15944', batch: { id: batchId }, processed: 0, total: 80, summary: { can_apply: true, can_resume: true, total_roots: 60, total_pieces: 80, pending_steps: 210, pending_replacements: 20, errors: [] }, ...patch });
let actor, context, scope;
beforeEach(() => {
  vi.clearAllMocks(); actor = { id: 'admin', role: 'admin', active: true, permission_version: 1 };
  context = { id: '55555555-5555-4555-8555-555555555555', generation: 1, accountId: actor.id };
  mock.snapshot = { enabled: true, frozen: false, context };
  scope = adminBatchCompletionScope(actor, context, () => actor);
  mock.rpc.mockResolvedValue({ data: job() }); mock.invalidate.mockResolvedValue(true);
});
describe('contrato de encerramento administrativo', () => {
  it('consulta a prévia e confirma exatamente o job/fingerprint/frase devolvidos pelo servidor', async () => {
    const preview = await previewAdminBatchCompletion(batchId, scope);
    expect(mock.rpc).toHaveBeenLastCalledWith('preview_admin_batch_completion_v1', { p_batch_id: batchId });
    mock.rpc.mockResolvedValue({ data: job({ state: 'applying' }) });
    await confirmAdminBatchCompletion(preview, ' Conferência física concluída ', 'ENCERRAR 15944', scope);
    expect(mock.rpc).toHaveBeenLastCalledWith('confirm_admin_batch_completion_v1', { p_job_id: jobId, p_fingerprint: 'fingerprint', p_reason: 'Conferência física concluída', p_confirmation: 'ENCERRAR 15944' });
  });
  it.each(['ENCERRAR 15945', 'encerrar 15944', ''])('não envia confirmação divergente %s', async confirmation => {
    await expect(confirmAdminBatchCompletion(job(), 'Conferência concluída', confirmation, scope)).rejects.toThrow(/confirmação/);
    expect(mock.rpc).not.toHaveBeenCalled();
  });
  it.each(['', 'curto', 'x'.repeat(2001)])('não envia motivo fora do contrato', async reason => {
    await expect(confirmAdminBatchCompletion(job(), reason, 'ENCERRAR 15944', scope)).rejects.toThrow();
    expect(mock.rpc).not.toHaveBeenCalled();
  });
  it('não aplica uma prévia bloqueada ou resposta sem identidade/finalização confirmada', async () => {
    await expect(confirmAdminBatchCompletion(job({ summary: { can_apply: false } }), 'Conferência concluída', 'ENCERRAR 15944', scope)).rejects.toThrow();
    for (const invalid of [job({ batch: { id: 'another' } }), job({ job_id: '' }), job({ processed: -1 }), job({ processed: 81 }), job({ state: 'completed', processed: 80 }), job({ state: 'unknown' })]) expect(() => normalizeAdminBatchCompletion(invalid, batchId)).toThrow(/não confirmou/);
    expect(mock.rpc).not.toHaveBeenCalled();
  });
  it.each(['manager', 'operator'])('nega perfil %s antes do RPC', async role => {
    actor = { ...actor, role };
    await expect(previewAdminBatchCompletion(batchId, scope)).rejects.toMatchObject({ code: 'ADMIN_BATCH_SCOPE_CHANGED' });
    expect(mock.rpc).not.toHaveBeenCalled();
  });
  it.each(['actor', 'generation', 'freeze', 'permissions'])('nega mudança de %s durante a requisição', async change => {
    mock.rpc.mockImplementation(async () => {
      if (change === 'actor') actor = { ...actor, id: 'other' };
      if (change === 'generation') mock.snapshot.context = { ...context, generation: 2 };
      if (change === 'freeze') mock.snapshot.frozen = true;
      if (change === 'permissions') actor = { ...actor, permission_version: 2 };
      return { data: job() };
    });
    await expect(previewAdminBatchCompletion(batchId, scope)).rejects.toMatchObject({ code: 'ADMIN_BATCH_SCOPE_CHANGED' });
  });
  it('propaga erro e consulta progresso salvo sem iniciar aplicação', async () => {
    mock.rpc.mockResolvedValueOnce({ error: { code: '57014', message: 'Tempo excedido' } });
    await expect(applyAdminBatchCompletionChunk(job({ state: 'applying' }), scope)).rejects.toMatchObject({ code: '57014', message: 'Tempo excedido' });
    mock.rpc.mockResolvedValueOnce({ data: { latest_job: null } });
    expect(await getAdminBatchCompletion(batchId, scope)).toBeNull();
    expect(mock.rpc).toHaveBeenLastCalledWith('get_admin_batch_completion_v1', { p_batch_id: batchId });
  });
  it('permite que outro ADM atual retome por autorização explícita sem assumir automaticamente o job', async () => {
    const previousAdminJob = job({ state: 'applying' });
    expect(previousAdminJob.created_by).not.toBe(actor.id);
    mock.rpc.mockResolvedValue({ data: { latest_job: previousAdminJob } });
    const saved = await getAdminBatchCompletion(batchId, scope);
    expect(mock.rpc).toHaveBeenCalledTimes(1);
    mock.rpc.mockResolvedValue({ data: { ...previousAdminJob, processed: 25 } });
    await applyAdminBatchCompletionChunk(saved, scope);
    expect(mock.rpc).toHaveBeenLastCalledWith('apply_admin_batch_completion_chunk_v1', { p_job_id: jobId });
  });
  it('rejeita resultado de outro setor, origem CSV e can_resume falso antes de enviar bloco', async () => {
    for (const invalid of [job({ state: 'applying', sector_id: '66666666-6666-4666-8666-666666666666' }), job({ state: 'applying', source_kind: 'official_missing_csv' }), job({ state: 'applying', summary: { errors: [], can_resume: false } })]) {
      await expect(applyAdminBatchCompletionChunk(invalid, scope)).rejects.toThrow();
    }
    expect(mock.rpc).not.toHaveBeenCalled();
  });
  it('interrompe somente por RPC explícito e valida o recibo do mesmo job', async () => {
    const applying = job({ state: 'applying' });
    mock.rpc.mockResolvedValue({ data: job({ state: 'stopped', processed: 25 }) });
    const stopped = await stopAdminBatchCompletion(applying, scope);
    expect(stopped.processed).toBe(25);
    expect(mock.rpc).toHaveBeenLastCalledWith('stop_admin_batch_completion_v1', { p_job_id: jobId });
  });
  it('aceita conclusão natural somente como leitura e nunca a transforma em job administrativo', async () => {
    const natural = { state: 'already_completed', closed: true, job_id: null, created_by: null, source_kind: 'natural_completion', sector_id: context.id,
      batch: { id: batchId, production_archived: true, production_closed_at: null }, summary: { can_apply: false, can_resume: false, errors: [] }, processed: 0, total: 0 };
    mock.rpc.mockResolvedValue({ data: natural });
    expect(await previewAdminBatchCompletion(batchId, scope)).toEqual(natural);
    mock.rpc.mockClear();
    await expect(confirmAdminBatchCompletion(natural, 'Conferência física', '', scope)).rejects.toThrow();
    await expect(applyAdminBatchCompletionChunk(natural, scope)).rejects.toThrow();
    expect(mock.rpc).not.toHaveBeenCalled();
    expect(() => normalizeAdminBatchCompletion({ ...natural, summary: { ...natural.summary, can_apply: true } }, batchId)).toThrow(/não confirmou/);
  });
  it('invalida consultas relevantes sem fazer gravações diretas nem anunciar refresh completo em falha', async () => {
    const client = { invalidateQueries: vi.fn().mockResolvedValue() };
    expect(await refreshAfterAdminBatchCompletion(client)).toBe(true);
    const predicate = client.invalidateQueries.mock.calls[0][0].predicate;
    for (const root of ['pcp-v3', 'production-orders', 'replacement-piece-detail', 'traceability-piece-search']) expect(predicate({ queryKey: [root] })).toBe(true);
    for (const root of ['unrelated', 'lot-tracking-dashboard', 'replacement-orders', 'general-lot-tracking']) expect(predicate({ queryKey: [root] })).toBe(false);
    client.invalidateQueries.mockRejectedValue(new Error('offline'));
    expect(await refreshAfterAdminBatchCompletion(client)).toBe(false);
    expect(mock.rpc).not.toHaveBeenCalled();
  });
});
