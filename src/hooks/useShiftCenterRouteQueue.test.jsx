import { StrictMode } from 'react';
import { act, renderHook } from '@testing-library/react';
import { isCancelledError } from '@tanstack/react-query';
import { describe, expect, it, vi } from 'vitest';
import { createShiftCenterRouteQueue, useShiftCenterRouteQueue } from './useShiftCenterRouteQueue';

const pending = () => { let resolve; const promise = new Promise(done => { resolve = done; }); return { promise, resolve }; };
const flush = async () => { for (let index = 0; index < 8; index++) await Promise.resolve(); };

describe('fila de roteiros da Central do Turno', () => {
  it('mantém duas leituras, prioriza o lote selecionado e continua os demais após erro', async () => {
    let selected = '', active = 0, maximum = 0;
    const gates = new Map(), starts = [];
    const queue = createShiftCenterRouteQueue({ selectedLot: () => selected });
    const jobs = ['one', 'two', 'three', 'four', 'five'].map(id => queue.run(id, undefined, async () => {
      starts.push(id); maximum = Math.max(maximum, ++active);
      const gate = pending(); gates.set(id, gate);
      try { await gate.promise; if (id === 'two') throw new Error('offline'); return id; }
      finally { active--; }
    }).catch(error => error.message));
    await flush(); expect(starts).toEqual(['one', 'two']);
    selected = 'five'; gates.get('one').resolve();
    await flush(); expect(starts).toEqual(['one', 'two', 'five']);
    gates.get('two').resolve();
    await flush(); expect(starts).toEqual(['one', 'two', 'five', 'three']);
    gates.get('five').resolve();
    await flush(); expect(starts).toEqual(['one', 'two', 'five', 'three', 'four']);
    gates.get('three').resolve(); gates.get('four').resolve();
    expect(await Promise.all(jobs)).toEqual(['one', 'offline', 'three', 'four', 'five']);
    expect(maximum).toBe(2);
    queue.stop();
  });

  it('descarta pendentes abortados e mantém a faixa do transporte abortado até encerrar', async () => {
    const queue = createShiftCenterRouteQueue({ limit: 1 }), gate = pending();
    const runningSignal = new AbortController(), queuedSignal = new AbortController();
    let transportSignal;
    const running = queue.run('one', runningSignal.signal, signal => { transportSignal = signal; return gate.promise; }).catch(error => error);
    const skipped = vi.fn(), last = vi.fn().mockResolvedValue('three');
    const aborted = queue.run('two', queuedSignal.signal, skipped).catch(error => error);
    const next = queue.run('three', undefined, last);
    await flush();
    runningSignal.abort(); queuedSignal.abort();
    expect(isCancelledError(await running)).toBe(true);
    expect(isCancelledError(await aborted)).toBe(true);
    expect(transportSignal.aborted).toBe(true);
    await flush(); expect(last).not.toHaveBeenCalled();
    gate.resolve('stale');
    expect(await next).toBe('three');
    expect(skipped).not.toHaveBeenCalled();
    queue.stop();
  });

  it('revalida o escopo antes de começar e depois de terminar, sem retornar dados antigos', async () => {
    const queue = createShiftCenterRouteQueue({ limit: 1 }), gate = pending();
    let scope = 'one';
    const guard = () => { if (scope !== 'one') throw new Error('scope changed'); };
    const reading = queue.run('one', undefined, () => gate.promise, guard).catch(error => error.message);
    const skipped = vi.fn();
    const queued = queue.run('two', undefined, skipped, guard).catch(error => error.message);
    await flush(); scope = 'two'; gate.resolve('stale');
    expect(await reading).toBe('scope changed');
    expect(await queued).toBe('scope changed');
    expect(skipped).not.toHaveBeenCalled();
    queue.stop();
  });

  it('encerra ativos e pendentes sem iniciar nenhuma nova leitura', async () => {
    const queue = createShiftCenterRouteQueue(), gate = pending(), signals = [];
    const read = vi.fn(signal => { signals.push(signal); return gate.promise; });
    const jobs = ['one', 'two', 'three'].map(id => queue.run(id, undefined, read).catch(error => error));
    await flush(); queue.stop();
    expect((await Promise.all(jobs)).every(isCancelledError)).toBe(true);
    expect(signals.every(signal => signal.aborted)).toBe(true);
    gate.resolve('ignored'); await flush();
    expect(read).toHaveBeenCalledTimes(2);
    await expect(queue.run('four', undefined, read)).rejects.toSatisfy(isCancelledError);
  });

  it('cancela o setor anterior e aceita apenas leituras da nova identidade', async () => {
    const gate = pending(); let signal;
    const { result, rerender, unmount } = renderHook(({ scopeKey }) => useShiftCenterRouteQueue({ scopeKey }), { initialProps: { scopeKey: 'actor:sector-one:1' } });
    const previousRun = result.current;
    const old = previousRun('one', undefined, nextSignal => { signal = nextSignal; return gate.promise; }).catch(error => error);
    await flush();
    rerender({ scopeKey: 'actor:sector-two:2' });
    expect(isCancelledError(await old)).toBe(true);
    expect(signal.aborted).toBe(true);
    const stale = vi.fn();
    await expect(previousRun('late', undefined, stale)).rejects.toSatisfy(isCancelledError);
    expect(stale).not.toHaveBeenCalled();
    await act(async () => { expect(await result.current('new', undefined, async () => 'current')).toBe('current'); });
    gate.resolve('old'); await flush(); unmount();
  });

  it('recria a fila no StrictMode e rejeita chamadas após desmontar', async () => {
    const read = vi.fn().mockResolvedValue('ready');
    const { result, unmount } = renderHook(() => useShiftCenterRouteQueue({ scopeKey: 'one' }), { wrapper: StrictMode });
    await act(async () => { expect(await result.current('one', undefined, read)).toBe('ready'); });
    unmount();
    await expect(result.current('two', undefined, read)).rejects.toSatisfy(isCancelledError);
    expect(read).toHaveBeenCalledTimes(1);
  });
});
