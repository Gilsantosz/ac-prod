import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
const mocks = vi.hoisted(() => ({ load: vi.fn() }));
vi.mock('@/lib/collectionService', () => ({ getPieceTraceability: mocks.load }));
import { useCollectionPieceTraceability } from '../useCollectionPieceTraceability';

describe('selected-piece traceability', () => {
  beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(0); mocks.load.mockReset(); });
  afterEach(() => vi.useRealTimers());
  const props = (id, sequence = 0, kind = 'automatic', scope = 'sector-a') => ({ piece: { id }, selectionIntent: { kind, sequence }, refreshSignal: 0, scope });
  it('never renders readings of the previous piece beneath the next piece header', async () => {
    mocks.load.mockResolvedValue({ readings: [{ id: 'reading-old' }] });
    const view = renderHook(useCollectionPieceTraceability, { initialProps: props('old') });
    await act(async () => { await Promise.resolve(); }); expect(view.result.current.events).toEqual([{ id: 'reading-old' }]);
    view.rerender(props('new', 1)); expect(view.result.current.events).toEqual([]); expect(mocks.load).toHaveBeenCalledTimes(1);
    mocks.load.mockResolvedValue({ readings: [{ id: 'reading-new' }] });
    await act(async () => { await vi.advanceTimersByTimeAsync(5000); });
    expect(view.result.current.events).toEqual([{ id: 'reading-new' }]); view.unmount();
  });
  it('ignores a late response for an obsolete ID and uses the latest pending ID', async () => {
    const resolutions = []; mocks.load.mockImplementation((target, options) => new Promise(resolve => resolutions.push({ target, options, resolve })));
    const view = renderHook(useCollectionPieceTraceability, { initialProps: props('first') });
    view.rerender(props('second', 1)); view.rerender(props('third', 2));
    expect(resolutions[0].options.signal.aborted).toBe(true);
    await act(async () => { resolutions[0].resolve({ readings: [{ id: 'obsolete' }] }); }); expect(view.result.current.events).toEqual([]);
    await act(async () => { await vi.advanceTimersByTimeAsync(5000); }); expect(resolutions[1].target).toBe('third');
    await act(async () => { resolutions[1].resolve({ readings: [{ id: 'third-reading' }] }); });
    expect(view.result.current.events).toEqual([{ id: 'third-reading' }]); view.unmount();
  });
  it('runs manual selection and explicit refresh immediately, without a duplicate history refresh query', async () => {
    mocks.load.mockResolvedValue({ readings: [] });
    const view = renderHook(useCollectionPieceTraceability, { initialProps: props('scan') });
    const chosen = props('chosen', 1, 'manual'); view.rerender(chosen); expect(mocks.load.mock.calls.map(c => c[0])).toEqual(['scan', 'chosen']);
    act(() => view.result.current.refresh({ refreshSignalWillChange: true }));
    view.rerender({ ...chosen, refreshSignal: 1 });
    expect(mocks.load).toHaveBeenCalledTimes(3);
    expect(mocks.load.mock.calls.map(call => call[1].automaticReadingsOnly)).toEqual([true, false, false]);
    view.unmount();
  });
  it('masks a prior context snapshot and aborts its outstanding request when scope changes', async () => {
    let resolve; mocks.load.mockImplementation(() => new Promise(done => { resolve = done; }));
    const view = renderHook(useCollectionPieceTraceability, { initialProps: props('same-id') });
    const oldSignal = mocks.load.mock.calls[0][1].signal, oldResolve = resolve;
    view.rerender(props('same-id', 1, 'automatic', 'sector-b')); expect(oldSignal.aborted).toBe(true);
    await act(async () => { oldResolve({ readings: [{ id: 'sector-a-reading' }] }); });
    expect(view.result.current.events).toEqual([]); expect(mocks.load).toHaveBeenCalledTimes(2); view.unmount();
  });
});
