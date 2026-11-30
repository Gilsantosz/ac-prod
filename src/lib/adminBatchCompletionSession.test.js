import { describe, expect, it, vi } from 'vitest';
import { createAdminBatchCompletionSession } from './adminBatchCompletionSession';
const job = (processed = 0, state = 'applying') => ({ job_id: 'job', state, processed, total: 75, batch: { id: 'batch', ...(state === 'completed' ? { production_closed_at: '2026-10-21' } : {}) }, summary: {} });
const deferred = () => { let resolve, reject; const promise = new Promise((a, b) => { resolve = a; reject = b; }); return { promise, resolve, reject }; };
function setup(options = {}) {
  const apply = vi.fn(async current => job(current.processed + 25, current.processed === 50 ? 'completed' : 'applying'));
  const stop = vi.fn().mockResolvedValue(job(25, 'stopped')), refresh = vi.fn().mockResolvedValue(true), get = vi.fn().mockResolvedValue(job());
  const session = createAdminBatchCompletionSession({ apply, refresh, get, stop, assertScope: () => {}, yieldControl: async () => {}, ...options });
  return { session, apply, refresh, get, stop };
}
describe('executor administrativo em blocos', () => {
  it('começa somente por start explícito, continua sem assinantes e evita dois executores do mesmo job', async () => {
    const gate = deferred(), normal = setup();
    normal.apply.mockImplementationOnce(() => gate.promise);
    expect(normal.apply).not.toHaveBeenCalled();
    const unsubscribe = normal.session.subscribe(vi.fn());
    const running = normal.session.start(job(), {}, {}); unsubscribe();
    expect(normal.session.start(job(), {}, {})).toBe(running);
    gate.resolve(job(25)); await running;
    expect(normal.apply.mock.calls.map(([current]) => current.processed)).toEqual([0, 25, 50]);
    expect(normal.session.getSnapshot()).toMatchObject({ status: 'completed', job: { processed: 75 } });
    expect(normal.refresh).toHaveBeenCalledOnce();
  });
  it('acompanha o encerramento feito no servidor sem exigir avanço a cada consulta', async () => {
    const waitRetry = vi.fn().mockResolvedValue(), { session, apply } = setup({ waitRetry });
    apply.mockResolvedValueOnce({ ...job(10), background: true })
      .mockResolvedValueOnce({ ...job(10), background: true })
      .mockResolvedValueOnce({ ...job(75, 'completed'), background: true });
    await session.start(job(), {}, {});
    expect(apply).toHaveBeenCalledTimes(3);
    expect(waitRetry).toHaveBeenCalledTimes(2);
    expect(waitRetry).toHaveBeenCalledWith(2000);
    expect(session.getSnapshot()).toMatchObject({ status: 'completed', job: { processed: 75 } });
  });
  it('pausa após o bloco em curso e não envia outro', async () => {
    const gate = deferred(), { session, apply } = setup(); apply.mockImplementationOnce(() => gate.promise);
    const running = session.start(job(), {}, {}); await Promise.resolve(); session.pause(); gate.resolve(job(25)); await running;
    expect(apply).toHaveBeenCalledOnce(); expect(session.getSnapshot()).toMatchObject({ status: 'paused', job: { processed: 25 } });
  });
  it('mudança de setor interrompe novos blocos sem atribuir sucesso à resposta anterior', async () => {
    let current = true;
    const { session, apply, refresh } = setup({ assertScope: () => { if (!current) throw Object.assign(new Error('Setor mudou'), { code: 'ADMIN_BATCH_SCOPE_CHANGED' }); } });
    apply.mockImplementationOnce(async () => { current = false; return job(25); });
    await session.start(job(), {}, {});
    expect(apply).toHaveBeenCalledOnce(); expect(refresh).not.toHaveBeenCalled();
    expect(session.getSnapshot()).toMatchObject({ status: 'paused', job: { processed: 0 } });
  });
  it('resposta perdida exige get autorizado antes de retomar e usa o progresso durável', async () => {
    const { session, apply, get } = setup();
    apply.mockRejectedValueOnce(new Error('Resposta perdida'));
    await session.start(job(), {}, {});
    expect(session.getSnapshot()).toMatchObject({ status: 'error', job: { processed: 0 } });
    get.mockResolvedValue(job(25)); await session.resume(job(), {}, {});
    expect(get).toHaveBeenCalledOnce();
    expect(apply.mock.calls.map(([current]) => current.processed)).toEqual([0, 25, 50]);
    expect(session.getSnapshot().status).toBe('completed');
  });
  it.each(['57014', '55P03', 'PGRST003'])('consulta o progresso durável e retoma após cancelamento confirmado %s', async code => {
    const waitRetry = vi.fn().mockResolvedValue(), { session, apply, get } = setup({ waitRetry });
    apply.mockRejectedValueOnce(Object.assign(new Error('Servidor ocupado'), { code }));
    get.mockResolvedValue(job(25));
    await session.start(job(), {}, {});
    expect(get).toHaveBeenCalledOnce(); expect(waitRetry).toHaveBeenCalledWith(500);
    expect(apply.mock.calls.map(([current]) => current.processed)).toEqual([0, 25, 50]);
    expect(session.getSnapshot()).toMatchObject({ status: 'completed', retrying: false });
  });
  it('limita a recuperação a duas tentativas e mantém progresso sem loop infinito', async () => {
    const { session, apply, get } = setup({ waitRetry: async () => {} });
    apply.mockRejectedValue(Object.assign(new Error('Servidor ocupado'), { code: '57014' }));
    await session.start(job(), {}, {});
    expect(apply).toHaveBeenCalledTimes(3); expect(get).toHaveBeenCalledTimes(2);
    expect(session.getSnapshot()).toMatchObject({ status: 'error', retrying: false });
  });
  it('recupera recibo concluído sem repetir baixa e rejeita job substituído', async () => {
    const { session, apply, get, refresh } = setup({ waitRetry: async () => {} });
    apply.mockRejectedValueOnce(Object.assign(new Error('Tempo limite'), { code: '57014' })); get.mockResolvedValue(job(75, 'completed'));
    await session.start(job(), {}, {});
    expect(apply).toHaveBeenCalledOnce(); expect(refresh).toHaveBeenCalledOnce(); expect(session.getSnapshot().status).toBe('completed');
    const other = setup({ waitRetry: async () => {} });
    other.apply.mockRejectedValueOnce(Object.assign(new Error('Tempo limite'), { code: '57014' })); other.get.mockResolvedValue({ ...job(), job_id: 'another' });
    await other.session.start(job(), {}, {});
    expect(other.apply).toHaveBeenCalledOnce(); expect(other.session.getSnapshot().status).toBe('error');
  });
  it('respeita pausa e mudança de setor durante a espera de recuperação', async () => {
    const gate = deferred(), { session, apply, get } = setup({ waitRetry: () => gate.promise });
    apply.mockRejectedValueOnce(Object.assign(new Error('Tempo limite'), { code: '57014' }));
    const running = session.start(job(), {}, {}); await vi.waitFor(() => expect(session.getSnapshot().retrying).toBe(true));
    session.pause(); gate.resolve(); await running;
    expect(get).not.toHaveBeenCalled(); expect(session.getSnapshot().status).toBe('paused');
    let current = true;
    const other = setup({ waitRetry: async () => { current = false; }, assertScope: () => { if (!current) throw Object.assign(new Error('Mudou'), { code: 'ADMIN_BATCH_SCOPE_CHANGED' }); } });
    other.apply.mockRejectedValueOnce(Object.assign(new Error('Tempo limite'), { code: '57014' }));
    await other.session.start(job(), {}, {});
    expect(other.get).not.toHaveBeenCalled(); expect(other.apply).toHaveBeenCalledOnce(); expect(other.session.getSnapshot().status).toBe('paused');
  });
  it('não continua se outro job substituiu o salvo ou se o backend não confirmou avanço', async () => {
    const { session, apply, get } = setup(); get.mockResolvedValue({ ...job(), job_id: 'another' });
    await expect(session.resume(job(), {}, {})).rejects.toThrow(/mudou/); expect(apply).not.toHaveBeenCalled();
    apply.mockResolvedValue(job()); await session.start(job(), {}, {});
    expect(apply).toHaveBeenCalledOnce(); expect(session.getSnapshot()).toMatchObject({ status: 'error', error: expect.stringContaining('não confirmou avanço') });
  });
  it.each([{ state: 'preview' }, { total: 100 }])('não fica em loop nem anuncia conclusão com resposta divergente %j', async patch => {
    const { session, apply, refresh } = setup(); apply.mockResolvedValue({ ...job(25), ...patch });
    await session.start(job(), {}, {});
    expect(session.getSnapshot().status).toBe('error'); expect(apply).toHaveBeenCalledOnce(); expect(refresh).not.toHaveBeenCalled();
  });
  it('job stopped requer nova prévia e job concluído recuperado não recebe outro apply', async () => {
    const { session, apply, get, refresh } = setup(); get.mockResolvedValue(job(25, 'stopped'));
    await expect(session.resume(job(), {}, {})).rejects.toThrow(/Consulte e confirme/); expect(apply).not.toHaveBeenCalled();
    get.mockResolvedValue(job(75, 'completed')); await session.resume(job(), {}, {});
    expect(session.getSnapshot().status).toBe('completed'); expect(apply).not.toHaveBeenCalled(); expect(refresh).toHaveBeenCalledOnce();
  });
  it('interrompe apenas o job salvo confirmado, preservando seu progresso parcial', async () => {
    const { session, apply, get, stop } = setup(); get.mockResolvedValue(job(25));
    await session.stop(job(), {});
    expect(get).toHaveBeenCalledOnce(); expect(stop).toHaveBeenCalledOnce(); expect(apply).not.toHaveBeenCalled();
    expect(session.getSnapshot()).toMatchObject({ status: 'stopped', job: { processed: 25 } });
  });
  it('sem resposta do servidor (sair da página, tela bloqueada) passa a só acompanhar o progresso salvo', async () => {
    const waitWatch = vi.fn().mockResolvedValue(), { session, apply, get } = setup({ waitWatch });
    apply.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    get.mockRejectedValueOnce(new TypeError('Load failed'))
      .mockResolvedValueOnce(job(40)).mockResolvedValueOnce(job(75, 'completed'));
    const seen = []; session.subscribe(() => seen.push(session.getSnapshot().offline));
    await session.start(job(), {}, {});
    expect(apply).toHaveBeenCalledOnce(); expect(get).toHaveBeenCalledTimes(3);
    expect(seen).toContain(true);
    expect(session.getSnapshot()).toMatchObject({ status: 'completed', offline: false, error: '', job: { processed: 75 } });
  });
  it('acompanhar nunca grava: segue até o servidor concluir, respeita interrupção e job substituído', async () => {
    const waitWatch = vi.fn().mockResolvedValue(), { session, apply, get } = setup({ waitWatch });
    get.mockResolvedValueOnce(job(10)).mockResolvedValueOnce(job(30)).mockResolvedValueOnce(job(75, 'completed'));
    await session.watch(job(), {}, {});
    expect(apply).not.toHaveBeenCalled(); expect(waitWatch).toHaveBeenCalledWith(2000);
    expect(session.getSnapshot()).toMatchObject({ status: 'completed', job: { processed: 75 } });
    const stopped = setup({ waitWatch }); stopped.get.mockResolvedValue(job(30, 'stopped'));
    await stopped.session.watch(job(), {}, {});
    expect(stopped.session.getSnapshot()).toMatchObject({ status: 'stopped', job: { state: 'stopped' } });
    const other = setup({ waitWatch }); other.get.mockResolvedValue({ ...job(30), job_id: 'another' });
    await other.session.watch(job(), {}, {});
    expect(other.session.getSnapshot()).toMatchObject({ status: 'error', error: expect.stringContaining('mudou') });
    expect(other.apply).not.toHaveBeenCalled();
  });
  it('acompanhar para quando o usuário pausa ou interrompe', async () => {
    const gate = deferred(), { session, get } = setup({ waitWatch: () => gate.promise });
    get.mockResolvedValue(job(10));
    const running = session.watch(job(), {}, {});
    await vi.waitFor(() => expect(get).toHaveBeenCalledOnce());
    session.pause(); gate.resolve(); await running;
    expect(session.getSnapshot().status).toBe('paused'); expect(get).toHaveBeenCalledOnce();
  });
  it('não mantém a produção como ativa enquanto a atualização analítica confirmada está pendente', async () => {
    const gate = deferred(), { session } = setup({ refresh: () => gate.promise });
    const running = session.start(job(), {}, {});
    await vi.waitFor(() => expect(session.getSnapshot()).toMatchObject({ status: 'completed', refreshing: true }));
    gate.resolve(false); await running;
    expect(session.getSnapshot()).toMatchObject({ status: 'completed', refreshing: false, refreshFailed: true });
  });
  it('falha ao atualizar consultas preserva conclusão confirmada com aviso distinto', async () => {
    const { session } = setup({ refresh: async () => false });
    await session.start(job(), {}, {});
    expect(session.getSnapshot()).toMatchObject({ status: 'completed', refreshFailed: true });
  });
});
