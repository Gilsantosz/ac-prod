import { StrictMode } from 'react';
import { act, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { isCancelledError } from '@tanstack/react-query';
import { createSectorRuntime } from '@/lib/sectorWorkspaceRuntime.mjs';
import { captureDashboardReadGuard, createDashboardRequestScheduler, dashboardActorKey, refreshDashboardSources, useDashboardQuerySchedule } from './useDashboardQuerySchedule';

const pending = () => { let resolve; const promise = new Promise(done => { resolve = done; }); return { promise, resolve }; };
const flush = async () => { for (let index = 0; index < 5; index++) await Promise.resolve(); };
afterEach(() => vi.useRealTimers());

describe('fila de leituras do painel', () => {
  it('prioriza a base inicial e mantém FIFO sem starvation por invalidações contínuas', async () => {
    const schedule = createDashboardRequestScheduler(), gate = pending(), starts = [];
    const first = schedule.run('external', async () => { starts.push('external'); });
    const main = schedule.run('production', async () => { starts.push('production'); await gate.promise; });
    const goals = schedule.run('goals', async () => { starts.push('goals'); });
    await flush();
    // Duas pistas: produção (presa) e metas; a auditoria ocupa a pista que metas liberou.
    expect(starts).toEqual(['production', 'goals', 'external']);
    const later = Array.from({ length: 10 }, () => schedule.run('production', async () => { starts.push('live'); }));
    gate.resolve();
    await Promise.all([first, main, goals, ...later]);
    expect(starts.slice(0, 3)).toEqual(['production', 'goals', 'external']);
    schedule.stop();
  });

  it('retém a faixa até a leitura abortada resolver e descarta respostas e tarefas de escopo antigo', async () => {
    const schedule = createDashboardRequestScheduler({ lanes: 1 }), gate = pending();
    let scope = 'one';
    const assertCurrent = () => { if (scope !== 'one') throw new Error('old scope'); };
    const first = schedule.run('production', () => gate.promise, assertCurrent);
    const firstResult = first.catch(error => error.message);
    const skipped = vi.fn();
    const queued = schedule.run('external', skipped, assertCurrent).catch(error => error.message);
    await flush();
    scope = 'two';
    const current = vi.fn().mockResolvedValue('current');
    const next = schedule.run('production', current);
    await flush();
    expect(current).not.toHaveBeenCalled();
    gate.resolve('old data');
    expect(await firstResult).toBe('old scope');
    expect(await queued).toBe('old scope');
    expect(await next).toBe('current');
    expect(skipped).not.toHaveBeenCalled();
  });

  it('limita o ciclo de 60 segundos e a atualização manual a duas leituras, sem repetir a mesma fonte', async () => {
    vi.useFakeTimers();
    const schedule = createDashboardRequestScheduler(), inFlight = new Map(), starts = [], live = new Set();
    let active = 0, maximum = 0, duplicated = false;
    const read = source => {
      if (inFlight.has(source)) return inFlight.get(source);
      const job = schedule.run(source, async () => {
        starts.push([source, Date.now()]); maximum = Math.max(maximum, ++active);
        if (live.has(source)) duplicated = true; live.add(source);
        await new Promise(resolve => setTimeout(resolve, 3000));
        live.delete(source); active--; return source;
      }).finally(() => inFlight.delete(source));
      inFlight.set(source, job); return job;
    };
    const sources = ['production', 'goals', 'external', 'history', 'quality', 'lots'];
    const initial = Promise.all(sources.map(read));
    await vi.advanceTimersByTimeAsync(18000); await initial;
    const timer = setInterval(() => sources.forEach(source => { void read(source); }), 60000);
    await vi.advanceTimersByTimeAsync(60000);
    const manual = refreshDashboardSources(sources.map(source => options => {
      expect(options).toEqual({ cancelRefetch: false }); return read(source);
    }), () => {});
    await vi.advanceTimersByTimeAsync(36000); await manual;
    clearInterval(timer);
    expect(maximum).toBe(2);
    expect(duplicated).toBe(false);
    expect(starts.filter(([source]) => source === 'production')).toHaveLength(2);
    expect(starts.filter(([source]) => source === 'external').length).toBeGreaterThanOrEqual(2);
    schedule.stop();
  });

  it('usa duas pistas para fontes diferentes e espera a mesma fonte terminar', async () => {
    const schedule = createDashboardRequestScheduler(), production = pending(), external = pending(), metas = pending(), starts = [];
    const first = schedule.run('production', async () => { starts.push('production:1'); await production.promise; });
    const second = schedule.run('production', async () => { starts.push('production:2'); });
    const csv = schedule.run('external', async () => { starts.push('external'); await external.promise; });
    const goals = schedule.run('goals', async () => { starts.push('goals'); await metas.promise; });
    await flush();
    expect(starts).toEqual(['production:1', 'goals']);
    metas.resolve(); await goals; await flush();
    expect(starts).toEqual(['production:1', 'goals', 'external']);
    external.resolve(); await csv; await flush();
    expect(starts).not.toContain('production:2');
    production.resolve(); await Promise.all([first, second]);
    expect(starts).toEqual(['production:1', 'goals', 'external', 'production:2']);
    schedule.stop();
  });

  it('continua depois de erro real e para a atualização manual antes da próxima etapa se o alvo mudar', async () => {
    const schedule = createDashboardRequestScheduler();
    await expect(schedule.run('production', async () => { throw new Error('offline'); })).rejects.toThrow('offline');
    expect(await schedule.run('external', async () => 5)).toBe(5);
    let current = true;
    const late = vi.fn();
    await expect(refreshDashboardSources([async () => { current = false; }, late], () => {
      if (!current) throw new Error('scope changed');
    })).rejects.toThrow('scope changed');
    expect(late).not.toHaveBeenCalled();
    schedule.stop();
  });

  it.each(['years', 'lots', 'external', 'history'])('preserva a leitura compartilhada %s se a própria queryKey continua igual', async source => {
    const actor = { id: 'one', role: 'admin' }, getActor = () => actor, gate = pending();
    const { result, rerender } = renderHook(({ fingerprint }) => useDashboardQuerySchedule({ fingerprint, actorKey: dashboardActorKey(actor), getActor, sectorId: 'any', targets: { external: 'same-range', history: 'same-history-range' } }), { initialProps: { fingerprint: 'day' } });
    const reading = result.current.run(source, undefined, () => gate.promise);
    await flush();
    rerender({ fingerprint: 'month' }); gate.resolve('2026');
    await expect(reading).resolves.toBe('2026');
  });

  it('descarta a faixa CSV anterior antes de iniciar outra usando o novo recorte', async () => {
    const actor = { id: 'one', role: 'admin' }, getActor = () => actor, gate = pending();
    const { result, rerender } = renderHook(({ range }) => useDashboardQuerySchedule({ fingerprint: range, actorKey: dashboardActorKey(actor), getActor, sectorId: 'any', targets: { external: range } }), { initialProps: { range: 'day' } });
    const previous = result.current.run('external', undefined, () => gate.promise).catch(error => error);
    const staleRead = vi.fn();
    const stale = result.current.run('external', undefined, staleRead).catch(error => error);
    await flush();
    rerender({ range: 'month' });
    const nextRead = vi.fn().mockResolvedValue('new month');
    const next = result.current.run('external', undefined, nextRead);
    await flush(); expect(nextRead).not.toHaveBeenCalled();
    gate.resolve('old day');
    expect(isCancelledError(await previous)).toBe(true);
    expect(isCancelledError(await stale)).toBe(true);
    await expect(next).resolves.toBe('new month');
    expect(staleRead).not.toHaveBeenCalled();
  });

  it('encerra a cadeia manual ao desmontar a página antes de chamar o próximo refetch', async () => {
    const actor = { id: 'one', role: 'admin' }, gate = pending(), next = vi.fn();
    const { result, unmount } = renderHook(() => useDashboardQuerySchedule({ fingerprint: 'day', actorKey: dashboardActorKey(actor), getActor: () => actor, sectorId: 'any' }));
    const chain = refreshDashboardSources([() => gate.promise, next], result.current.guard()).catch(error => error);
    unmount(); gate.resolve();
    expect(isCancelledError(await chain)).toBe(true);
    expect(next).not.toHaveBeenCalled();
  });

  it('não reutiliza a fila encerrada durante a reprodução de efeitos no StrictMode', async () => {
    const actor = { id: 'one', role: 'admin' }, read = vi.fn().mockResolvedValue('ready');
    const { result, unmount } = renderHook(() => useDashboardQuerySchedule({ fingerprint: 'one', actorKey: dashboardActorKey(actor), getActor: () => actor, sectorId: 'any' }), { wrapper: StrictMode });
    await act(async () => { expect(await result.current.run('production', undefined, read)).toBe('ready'); });
    unmount();
    await expect(result.current.run('external', undefined, read)).rejects.toSatisfy(isCancelledError);
    expect(read).toHaveBeenCalledTimes(1);
  });
});

describe('identidade capturada antes de aguardar a fila', () => {
  it.each(['actor', 'permission', 'fingerprint', 'freeze', 'sector', 'signal'])('rejeita mudança de %s antes e depois da leitura', change => {
    const runtime = createSectorRuntime(), signal = new AbortController();
    let actor = { id: 'operator', role: 'operator', permissions: ['read'] }, fingerprint = 'day-one';
    const sector = { id: '11111111-1111-4111-8111-111111111111', accountId: actor.id, active: true, cells: [] };
    runtime.enable(); runtime.activate(sector);
    const guard = captureDashboardReadGuard({ fingerprint, getFingerprint: () => fingerprint, actorKey: dashboardActorKey(actor), getActor: () => actor, sectorId: sector.id, signal: signal.signal, runtime });
    expect(guard).not.toThrow();
    if (change === 'actor') actor = { ...actor, id: 'other' };
    if (change === 'permission') actor = { ...actor, permissions: [] };
    if (change === 'fingerprint') fingerprint = 'month-two';
    if (change === 'freeze') runtime.freeze();
    if (change === 'sector') runtime.activate({ ...sector, id: '22222222-2222-4222-8222-222222222222' });
    if (change === 'signal') signal.abort();
    try { guard(); throw new Error('accepted stale read'); } catch (error) { expect(isCancelledError(error)).toBe(true); }
  });
});
