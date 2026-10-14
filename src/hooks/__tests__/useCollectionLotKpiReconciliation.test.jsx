import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useCollectionLotKpiReconciliation } from '@/hooks/useCollectionLotKpiReconciliation';

const startedAt = new Date('2026-10-14T23:00:00Z').getTime();

function fixture(initial = {}) {
  let currentLot = 'LOT-A';
  const reads = [];
  const queries = [['CUT', 'M1'], ['CUT', 'M2'], ['BORDO', 'M1']].map(([cell, machine]) => ({
    queryKey: ['collection-kpis', cell, machine, 'SHIFT', null, null, null],
    queryHash: `${cell}:${machine}`,
    state: { fetchStatus: 'idle' },
  }));
  const queryClient = {
    getQueryCache: () => ({ getAll: () => queries }),
    invalidateQueries: vi.fn(async (filter, options) => {
      for (const query of queries.filter(filter.predicate)) {
        reads.push({ at: Date.now() - startedAt, key: query.queryKey, lot: currentLot, cancelRefetch: options.cancelRefetch });
      }
    }),
  };
  const initialProps = { cellName: 'CUT', machineId: 'M1', stale: true, lot: 'LOT-A', ...initial };
  const hook = renderHook((props) => {
    currentLot = props.lot;
    useCollectionLotKpiReconciliation({ queryClient, cellName: props.cellName, machineId: props.machineId, stale: props.stale });
  }, { initialProps });
  return { ...hook, queryClient, reads, props: initialProps };
}

async function advance(milliseconds) {
  await act(async () => { await vi.advanceTimersByTimeAsync(milliseconds); });
}

describe('fixed lot KPI reconciliation window', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(startedAt);
  });
  afterEach(() => {
    cleanup();
    vi.clearAllTimers();
    vi.useRealTimers();
  });

  it('reconciles at 3.75/8.75/35.75 seconds during 40 seconds of alternating lots at 1 Hz', async () => {
    const run = fixture();
    for (let tick = 1; tick < 40; tick += 1) {
      await advance(1000);
      run.rerender({ ...run.props, lot: tick % 2 ? 'LOT-B' : 'LOT-A' });
    }
    expect(run.reads.map((read) => read.at)).toEqual([3750, 8750, 35750]);
    expect(run.reads.map((read) => read.lot)).toEqual(['LOT-B', 'LOT-A', 'LOT-B']);
    expect(run.reads.every((read) => read.cancelRefetch === false)).toBe(true);
    await advance(40_000);
    expect(run.reads).toHaveLength(3);
  });

  it('does not read before the fixed 3 second deadline and real 750 ms invalidation window', async () => {
    const run = fixture();
    await advance(3749);
    expect(run.reads).toEqual([]);
    await advance(1);
    expect(run.reads.map((read) => read.at)).toEqual([3750]);
  });

  it.each([
    ['cell', { cellName: 'BORDO' }, ['BORDO', 'M1']],
    ['machine', { machineId: 'M2' }, ['CUT', 'M2']],
  ])('cleans the old %s scope and starts one window in the new scope', async (_name, nextScope, expectedScope) => {
    const run = fixture();
    await advance(1000);
    run.rerender({ ...run.props, ...nextScope, lot: 'LOT-B' });
    await advance(3749);
    expect(run.reads).toEqual([]);
    await advance(1);
    expect(run.reads).toHaveLength(1);
    expect(run.reads[0].key.slice(1, 3)).toEqual(expectedScope);
    expect(run.reads[0].at).toBe(4750);
    await advance(40_000);
    expect(run.reads).toHaveLength(3);
    expect(run.reads.every((read) => JSON.stringify(read.key.slice(1, 3)) === JSON.stringify(expectedScope))).toBe(true);
  });

  it('discards an old-scope invalidation already queued inside the shared window', async () => {
    const run = fixture();
    await advance(3500);
    run.rerender({ ...run.props, machineId: 'M2' });
    await advance(250);
    expect(run.reads).toEqual([]);
    await advance(3500);
    expect(run.reads).toHaveLength(1);
    expect(run.reads[0].key.slice(1, 3)).toEqual(['CUT', 'M2']);
    expect(run.reads[0].at).toBe(7250);
  });

  it('clears pending deadlines when the snapshot is reconciled, and a new stale transition starts a new window', async () => {
    const run = fixture();
    await advance(1000);
    run.rerender({ ...run.props, stale: false });
    await advance(40_000);
    expect(run.reads).toEqual([]);
    run.rerender({ ...run.props, stale: true, lot: 'LOT-B' });
    await advance(3750);
    expect(run.reads.map((read) => read.at)).toEqual([44750]);
    expect(run.reads[0].lot).toBe('LOT-B');
  });

  it('does not refetch after stale resolves inside the shared 750 ms window', async () => {
    const run = fixture();
    await advance(3000);
    run.rerender({ ...run.props, stale: false });
    await advance(40_000);
    expect(run.reads).toEqual([]);
  });

  it.each([1000, 3000])('cleans timers and queued invalidation when unmounted at %i ms', async (elapsed) => {
    const run = fixture();
    await advance(elapsed);
    run.unmount();
    await advance(40_000);
    expect(run.reads).toEqual([]);
  });
});
