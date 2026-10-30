import { afterEach, describe, expect, it, vi } from 'vitest';
vi.mock('./externalPackagingService', () => ({ applyExternalPackagingChunk: vi.fn(), loadExternalPackaging: vi.fn(), stopExternalPackaging: vi.fn() }));
vi.mock('./externalPackagingInvalidation.mjs', () => ({ invalidateExternalPackagingQueries: vi.fn() }));
import { createExternalPackagingSession, externalPackagingScope, assertExternalPackagingScope, getExternalPackagingSession } from './externalPackagingSession';
import { sectorRuntime } from './sectorWorkspaceRuntime.mjs';

let sequence = 0;
const deferred = () => { let resolve, reject; const promise = new Promise((done, fail) => { resolve = done; reject = fail; }); return { promise, resolve, reject }; };
const flush = async () => { for (let i = 0; i < 5; i += 1) await Promise.resolve(); };
const timeout = () => Object.assign(new Error('canceling statement due to statement timeout'), { code: '57014' });
function kit(overrides = {}) {
  sequence += 1;
  const job = { id: `import-${sequence}`, state: 'applying', processed: 0, total: 3 };
  const done = { ...job, state: 'completed', processed: 3 };
  const scope = { accountId: 'actor', sectorId: `sector-${sequence}`, generation: 1, actorKey: 'actor-v1' };
  const deps = {
    apply: vi.fn().mockResolvedValue(done), get: vi.fn().mockResolvedValue({ can_mutate: true, latest: job }),
    stop: vi.fn().mockResolvedValue({ ...job, state: 'stopped' }), assertScope: vi.fn(),
    refresh: vi.fn().mockResolvedValue(true), waitRetry: vi.fn().mockResolvedValue(), yieldControl: vi.fn().mockResolvedValue(),
    random: () => 0.5,
    ...overrides,
  };
  return { job, done, scope, ...deps, session: createExternalPackagingSession(deps), batchId: `batch-${sequence}`, client: { invalidateQueries: vi.fn() } };
}
afterEach(() => { sectorRuntime.reset(); });

describe('external packaging account/sector runner', () => {
  it('runs different batches concurrently without waiting on the other executor', async () => {
    const aPending = deferred(), bPending = deferred();
    const a = kit({ apply: vi.fn(() => aPending.promise) }), b = kit({ apply: vi.fn(() => bPending.promise) });
    const first = a.session.start(a.job, a.batchId, a.scope, a.client);
    const second = b.session.start(b.job, b.batchId, b.scope, b.client);
    await flush();
    expect(a.apply).toHaveBeenCalledOnce(); expect(b.apply).toHaveBeenCalledOnce();
    aPending.resolve(a.done); await first;
    expect(a.session.getSnapshot().status).toBe('completed');
    expect(b.session.getSnapshot().status).toBe('running');
    bPending.resolve(b.done); await second;
    expect(b.session.getSnapshot().status).toBe('completed');
  });

  it('continues confirmed blocks after the view unsubscribes during route navigation', async () => {
    const pending = deferred();
    const k = kit(); k.apply.mockImplementationOnce(() => pending.promise).mockResolvedValueOnce(k.done);
    const listener = vi.fn(), unsubscribe = k.session.subscribe(listener);
    const running = k.session.start(k.job, k.batchId, k.scope, k.client);
    await flush(); unsubscribe(); const count = listener.mock.calls.length;
    pending.resolve({ ...k.job, processed: 1 }); await running;
    expect(k.apply).toHaveBeenCalledTimes(2);
    expect(k.session.getSnapshot()).toMatchObject({ status: 'completed', job: k.done });
    expect(listener).toHaveBeenCalledTimes(count);
    expect(k.refresh).toHaveBeenCalledWith(k.client);
  });

  it('deduplicates repeated start calls and rejects a second owner of the same import', async () => {
    const pending = deferred(); const k = kit({ apply: vi.fn(() => pending.promise) });
    const running = k.session.start(k.job, k.batchId, k.scope, k.client);
    expect(k.session.start(k.job, k.batchId, k.scope, k.client)).toBe(running);
    expect(() => k.session.start({ ...k.job, id: 'a-different-import' }, k.batchId, k.scope, k.client)).toThrow(/Outra conciliação/);
    const other = kit();
    expect(() => other.session.start(k.job, k.batchId, k.scope, k.client)).toThrow(/já está sendo processado/);
    await flush(); expect(k.apply).toHaveBeenCalledOnce(); expect(other.apply).not.toHaveBeenCalled();
    pending.resolve(k.done); await running;
    other.apply.mockResolvedValue(k.done);
    await other.session.start(k.job, k.batchId, k.scope, k.client);
    expect(other.apply).toHaveBeenCalledOnce();
  });

  it('revalidates saved progress before explicitly resuming and never re-confirms a file', async () => {
    const k = kit();
    k.get.mockResolvedValue({ can_mutate: true, latest: { ...k.job, processed: 2 } });
    await k.session.resume(k.job, k.batchId, k.scope, k.client);
    expect(k.get).toHaveBeenCalledWith(k.batchId, k.scope.sectorId);
    expect(k.get.mock.invocationCallOrder[0]).toBeLessThan(k.apply.mock.invocationCallOrder[0]);
    expect(k.apply).toHaveBeenCalledWith(k.job.id, k.scope.sectorId);
    expect(k.session.getSnapshot().job).toEqual(k.done);
  });

  it('recognizes an already committed completion after a lost response without repeating the mutation', async () => {
    const k = kit(); k.apply.mockRejectedValue(new Error('Failed to fetch'));
    k.get.mockResolvedValue({ can_mutate: true, latest: k.done, active: k.done });
    await k.session.start(k.job, k.batchId, k.scope, k.client);
    expect(k.apply).toHaveBeenCalledOnce(); expect(k.get).toHaveBeenCalledOnce(); expect(k.waitRetry).not.toHaveBeenCalled();
    expect(k.session.getSnapshot()).toMatchObject({ status: 'completed', error: '', job: k.done });
  });

  it('uses bounded backoff and authoritative same-import reads for rolled back blocks', async () => {
    const k = kit();
    k.apply.mockRejectedValueOnce(timeout()).mockRejectedValueOnce(timeout()).mockRejectedValueOnce(timeout()).mockResolvedValueOnce(k.done);
    await k.session.start(k.job, k.batchId, k.scope, k.client);
    expect(k.apply).toHaveBeenCalledTimes(4); expect(k.get).toHaveBeenCalledTimes(3);
    expect(k.waitRetry.mock.calls.map(([ms]) => ms)).toEqual([500, 1000, 2000]);
    expect(k.apply.mock.calls.every(([id]) => id === k.job.id)).toBe(true);
    expect(k.session.getSnapshot().retrying).toBe(false);
  });

  it('stops retries after three recoveries instead of flooding the server', async () => {
    const k = kit(); k.apply.mockRejectedValue(timeout());
    await expect(k.session.start(k.job, k.batchId, k.scope, k.client)).rejects.toMatchObject({ code: '57014' });
    expect(k.apply).toHaveBeenCalledTimes(4); expect(k.get).toHaveBeenCalledTimes(4); expect(k.waitRetry).toHaveBeenCalledTimes(3);
    expect(k.session.getSnapshot()).toMatchObject({ status: 'error', retrying: false });
  });

  it('resets consecutive failures after confirmed progress across a long file', async () => {
    const k = kit();
    k.apply.mockRejectedValueOnce(timeout()).mockResolvedValueOnce({ ...k.job, processed: 1 })
      .mockRejectedValueOnce(timeout()).mockResolvedValueOnce({ ...k.job, processed: 2 })
      .mockRejectedValueOnce(timeout()).mockRejectedValueOnce(timeout()).mockResolvedValueOnce(k.done);
    k.get.mockResolvedValueOnce({ can_mutate: true, latest: k.job })
      .mockResolvedValueOnce({ can_mutate: true, latest: { ...k.job, processed: 1 } })
      .mockResolvedValue({ can_mutate: true, latest: { ...k.job, processed: 2 } });
    await k.session.start(k.job, k.batchId, k.scope, k.client);
    expect(k.waitRetry.mock.calls.map(([ms]) => ms)).toEqual([500, 500, 500, 1000]);
    expect(k.session.getSnapshot()).toMatchObject({ status: 'completed', retryAttempt: 0 });
  });

  it('uses an advanced receipt after a lost ACK without penalizing the next block', async () => {
    const k = kit();
    k.apply.mockRejectedValueOnce(timeout()).mockRejectedValueOnce(timeout()).mockResolvedValueOnce(k.done);
    k.get.mockResolvedValue({ can_mutate: true, latest: { ...k.job, processed: 1 } });
    await k.session.start(k.job, k.batchId, k.scope, k.client);
    expect(k.waitRetry.mock.calls.map(([ms]) => ms)).toEqual([500]);
    expect(k.session.getSnapshot().status).toBe('completed');
  });

  it('recognizes completion from the receipt even when the retry budget was exhausted', async () => {
    const k = kit({ maxTotalRetries: 0 });
    k.apply.mockRejectedValue(timeout()); k.get.mockResolvedValue({ can_mutate: true, latest: k.done });
    await expect(k.session.start(k.job, k.batchId, k.scope, k.client)).resolves.toEqual(k.done);
    expect(k.apply).toHaveBeenCalledOnce(); expect(k.waitRetry).not.toHaveBeenCalled();
  });

  it('never repeats an uncertain write when its checkpoint cannot be read', async () => {
    const k = kit(); k.apply.mockRejectedValue(timeout()); k.get.mockRejectedValue(new Error('Failed to fetch'));
    await expect(k.session.start(k.job, k.batchId, k.scope, k.client)).rejects.toThrow('Failed to fetch');
    expect(k.apply).toHaveBeenCalledOnce(); expect(k.waitRetry).not.toHaveBeenCalled();
  });

  it('bounds total retries even when successful blocks reset the consecutive budget', async () => {
    const k = kit({ maxTotalRetries: 1 });
    k.apply.mockRejectedValueOnce(timeout()).mockResolvedValueOnce({ ...k.job, processed: 1 }).mockRejectedValue(timeout());
    k.get.mockResolvedValueOnce({ can_mutate: true, latest: k.job })
      .mockResolvedValue({ can_mutate: true, latest: { ...k.job, processed: 1 } });
    await expect(k.session.start(k.job, k.batchId, k.scope, k.client)).rejects.toMatchObject({ code: '57014' });
    expect(k.apply).toHaveBeenCalledTimes(3); expect(k.waitRetry).toHaveBeenCalledOnce();
  });

  it('does not shorten Retry-After to fit the total wait budget', async () => {
    const k = kit({ maxRetryWaitMs: 1000 });
    k.apply.mockRejectedValue(Object.assign(timeout(), { retryAfter: '2' }));
    await expect(k.session.start(k.job, k.batchId, k.scope, k.client)).rejects.toMatchObject({ code: '57014' });
    expect(k.apply).toHaveBeenCalledOnce(); expect(k.get).toHaveBeenCalledOnce(); expect(k.waitRetry).not.toHaveBeenCalled();
  });

  it('accepts bounded derived-source checkpoints without falsely counting business effects', async () => {
    const k = kit();
    k.apply.mockResolvedValueOnce({ ...k.job, preparing_projection: true, projection_prepared: 250, projection_remaining: 250 })
      .mockResolvedValueOnce({ ...k.job, preparing_projection: true, projection_prepared: 500, projection_remaining: 0 })
      .mockResolvedValueOnce(k.done);
    await k.session.start(k.job, k.batchId, k.scope, k.client);
    expect(k.apply).toHaveBeenCalledTimes(3);
    expect(k.session.getSnapshot()).toMatchObject({ status: 'completed', job: k.done });
  });

  it('rejects a non-advancing source preparation flag and limits its total checkpoints', async () => {
    const k = kit({ maxPreparationCheckpoints: 1 });
    k.apply.mockResolvedValueOnce({ ...k.job, preparing_projection: true, projection_prepared: 250, projection_remaining: 250 })
      .mockResolvedValueOnce({ ...k.job, preparing_projection: true, projection_prepared: 500, projection_remaining: 0 });
    await expect(k.session.start(k.job, k.batchId, k.scope, k.client)).rejects.toThrow(/preparo da consulta excedeu/);
    expect(k.apply).toHaveBeenCalledTimes(2);
    const stale = kit(); stale.apply.mockResolvedValue({ ...stale.job, preparing_projection: true, projection_prepared: 0, projection_remaining: 20001 });
    await expect(stale.session.start(stale.job, stale.batchId, stale.scope, stale.client)).rejects.toThrow(/não avançou/);
    expect(stale.apply).toHaveBeenCalledOnce();
  });

  it.each([
    ['different import', previous => ({ ...previous, id: 'another-import', processed: 1 })],
    ['different total', previous => ({ ...previous, total: 4, processed: 1 })],
    ['no progress', previous => previous],
    ['regression', previous => ({ ...previous, processed: -1 })],
    ['incomplete completion', previous => ({ ...previous, state: 'completed', processed: 1 })],
  ])('rejects a block with %s without scheduling another one', async (_name, response) => {
    const k = kit(); k.apply.mockResolvedValue(response(k.job));
    await expect(k.session.start(k.job, k.batchId, k.scope, k.client)).rejects.toThrow();
    expect(k.apply).toHaveBeenCalledOnce(); expect(k.session.getSnapshot().status).toBe('error');
    expect(k.session.getSnapshot().job).toEqual(k.job);
  });

  it('pauses only after the current chunk receipt and preserves its progress', async () => {
    const pending = deferred(); const k = kit({ apply: vi.fn(() => pending.promise) });
    const running = k.session.start(k.job, k.batchId, k.scope, k.client); await flush();
    k.session.pause();
    expect(k.session.getSnapshot().status).toBe('running');
    pending.resolve({ ...k.job, processed: 1 }); await running;
    expect(k.apply).toHaveBeenCalledOnce();
    expect(k.session.getSnapshot()).toMatchObject({ status: 'paused', job: { processed: 1 }, retrying: false });
  });

  it('confirms interruption against saved progress and keeps applied blocks', async () => {
    const k = kit(); const saved = { ...k.job, processed: 1 }; const stopped = { ...saved, state: 'stopped' };
    k.get.mockResolvedValue({ can_mutate: true, latest: saved }); k.stop.mockResolvedValue(stopped);
    await expect(k.session.stop(k.job, k.batchId, k.scope, k.client)).resolves.toEqual(stopped);
    expect(k.stop).toHaveBeenCalledWith(k.job.id, k.scope.sectorId);
    expect(k.apply).not.toHaveBeenCalled(); expect(k.session.getSnapshot()).toMatchObject({ status: 'stopped', job: stopped });
  });

  it('does not stop a job that the server already completed', async () => {
    const k = kit(); k.get.mockResolvedValue({ can_mutate: true, latest: k.done });
    await expect(k.session.stop(k.job, k.batchId, k.scope, k.client)).resolves.toEqual(k.done);
    expect(k.stop).not.toHaveBeenCalled(); expect(k.session.getSnapshot().status).toBe('completed');
  });

  it('pauses on scope revocation and never schedules the next chunk or stale-scope refresh', async () => {
    let allowed = true; const pending = deferred();
    const k = kit({ assertScope: vi.fn(() => { if (!allowed) throw Object.assign(new Error('scope changed'), { code: 'EXTERNAL_PACKAGING_SCOPE_CHANGED' }); }), apply: vi.fn(() => pending.promise) });
    const running = k.session.start(k.job, k.batchId, k.scope, k.client); await flush(); allowed = false;
    pending.resolve({ ...k.job, processed: 1 });
    await expect(running).rejects.toMatchObject({ code: 'EXTERNAL_PACKAGING_SCOPE_CHANGED' });
    expect(k.apply).toHaveBeenCalledOnce(); expect(k.refresh).not.toHaveBeenCalled(); expect(k.session.getSnapshot().status).toBe('paused');
  });

  it('does not wait for analytics refresh and does not undo completion if refresh fails', async () => {
    const refresh = deferred(); const k = kit({ refresh: vi.fn(() => refresh.promise) });
    await expect(k.session.start(k.job, k.batchId, k.scope, k.client)).resolves.toEqual(k.done);
    expect(k.session.getSnapshot().status).toBe('completed');
    refresh.reject(new Error('Analytics unavailable')); await flush();
    expect(k.session.getSnapshot()).toMatchObject({ status: 'completed', job: k.done, error: '', refreshFailed: true });
  });

  it('rejects a resumed file that lost authorization or changed identity', async () => {
    const k = kit(); k.get.mockResolvedValue({ can_mutate: false, latest: k.job });
    await expect(k.session.resume(k.job, k.batchId, k.scope, k.client)).rejects.toThrow(/acesso ao lote mudou/);
    expect(k.apply).not.toHaveBeenCalled();
  });

  it('records a failed background refresh receipt without changing confirmed completion', async () => {
    const k = kit({ refresh: vi.fn().mockResolvedValue(false) });
    await k.session.start(k.job, k.batchId, k.scope, k.client);
    await flush();
    expect(k.session.getSnapshot()).toMatchObject({ status: 'completed', job: k.done, refreshFailed: true, error: '' });
  });

  it('rejects invalid initial progress before claiming or writing any import', () => {
    const k = kit();
    expect(() => k.session.start({ ...k.job, state: 'preview' }, k.batchId, k.scope, k.client)).toThrow();
    expect(() => k.session.start({ ...k.job, processed: 4 }, k.batchId, k.scope, k.client)).toThrow();
    expect(() => k.session.start({ ...k.job, state: 'completed', processed: 1 }, k.batchId, k.scope, k.client)).toThrow();
    expect(k.apply).not.toHaveBeenCalled();
  });
});

describe('external packaging session scope identity', () => {
  const sectorId = '10000000-0000-4000-8000-000000000001';
  it('requires the same active actor, permission snapshot and validated sector generation', () => {
    let user = { id: 'actor', active: true, role: 'manager', permission_version: 1, permissions: { csv: true } };
    sectorRuntime.enable(); const context = sectorRuntime.activate({ id: sectorId, accountId: user.id, active: true, cells: [] });
    const scope = externalPackagingScope(user, context, () => user);
    expect(() => assertExternalPackagingScope(scope)).not.toThrow();
    user = { ...user, permission_version: 2 };
    expect(() => assertExternalPackagingScope(scope)).toThrow(/permissões/);
    user = { ...user, permission_version: 1 };
    sectorRuntime.lock(); expect(() => assertExternalPackagingScope(scope)).toThrow();
  });

  it('shares an idle session only within the same actor, sector generation and batch without starting it', () => {
    const scope = { accountId: 'actor', sectorId, generation: 1, actorKey: 'permissions-v1' };
    const first = getExternalPackagingSession(scope, 'batch-one');
    expect(getExternalPackagingSession(scope, 'batch-one')).toBe(first);
    expect(getExternalPackagingSession(scope, 'batch-two')).not.toBe(first);
    expect(getExternalPackagingSession({ ...scope, generation: 2 }, 'batch-one')).not.toBe(first);
    expect(getExternalPackagingSession({ ...scope, actorKey: 'permissions-v2' }, 'batch-one')).not.toBe(first);
    expect(getExternalPackagingSession({ ...scope, accountId: 'other' }, 'batch-one')).not.toBe(first);
    expect(first.getSnapshot()).toMatchObject({ status: 'idle', job: null });
  });
});
