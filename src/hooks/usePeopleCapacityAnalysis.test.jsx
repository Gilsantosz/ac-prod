import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CAPACITY_ANALYSIS_TIMEOUT_MS, usePeopleCapacityAnalysis } from './usePeopleCapacityAnalysis';

const workers = [];
class TestWorker {
  constructor(url, options) { this.url = url; this.options = options; this.terminate = vi.fn(); workers.push(this); }
  postMessage(message) { this.message = message; }
  reply(result) { this.onmessage?.({ data: { id: this.message.id, result } }); }
}
const props = () => ({ data: { sector_id: 'LSM' }, scope: { id: 'LSM', generation: 1, accountId: 'one' }, user: { id: 'one', permission_version: 1 }, filters: { from: '2026-10-01', to: '2026-10-31', cells: [], shifts: [] }, advanced: true });
beforeEach(() => { workers.length = 0; vi.stubGlobal('Worker', TestWorker); });
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

describe('isolated capacity calculation lifecycle', () => {
  it('keeps the interface pending while calculation runs in a module worker and releases it on completion', () => {
    const input = props(); const { result } = renderHook(() => usePeopleCapacityAnalysis(input));
    expect(result.current.isLoading).toBe(true);
    expect(workers[0].options).toEqual({ type: 'module' });
    expect(workers[0].message.input.data).toMatchObject(input.data);
    act(() => workers[0].reply({ capacity: { rows: [{ id: 'ready' }] } }));
    expect(result.current.data.capacity.rows[0].id).toBe('ready');
    expect(result.current.isLoading).toBe(false);
    expect(workers[0].terminate).toHaveBeenCalled();
  });
  it('cancels on filter/sector changes and never displays a late result from another scope', () => {
    const input = props(); const { result, rerender } = renderHook(p => usePeopleCapacityAnalysis(p), { initialProps: input });
    const old = workers[0], late = old.onmessage;
    rerender({ ...input, scope: { ...input.scope, id: 'CS', generation: 2 } });
    expect(old.terminate).toHaveBeenCalled();
    act(() => late({ data: { id: old.message.id, result: { secret: 'old' } } }));
    expect(result.current.data).toBeUndefined();
    act(() => workers[1].reply({ scope: 'CS' }));
    expect(result.current.data).toEqual({ scope: 'CS' });
    rerender({ ...input, user: { id: 'two', permission_version: 2 } });
    expect(result.current.data).toBeUndefined();
  });
  it('terminates a stuck calculation at its deadline and supports explicit retry', () => {
    vi.useFakeTimers(); const input = props(); const { result } = renderHook(() => usePeopleCapacityAnalysis(input));
    // Stable inputs are required: real query snapshots are memoized by the hook.
    act(() => vi.advanceTimersByTime(CAPACITY_ANALYSIS_TIMEOUT_MS));
    expect(result.current.error).toMatch(/demorou/);
    expect(workers[0].terminate).toHaveBeenCalled();
    act(() => result.current.retry());
    expect(workers.length).toBeGreaterThan(1);
  });
  it('does not create a worker before data is available and cancels on unmount', () => {
    const input = props(); const { rerender, unmount } = renderHook(p => usePeopleCapacityAnalysis(p), { initialProps: { ...input, data: undefined } });
    expect(workers).toHaveLength(0);
    rerender(input); expect(workers).toHaveLength(1);
    unmount(); expect(workers[0].terminate).toHaveBeenCalled();
  });
  it('keeps completed analysis on ordinary UI rerenders and ignores unrelated saved scenario payloads', () => {
    const input = props();
    input.data = { ...input.data, schedules: [], employees: [], scenarios: [{ results: { rows: ['large saved report'] } }], employment_documents: ['private unused source'] };
    const { result, rerender } = renderHook(p => usePeopleCapacityAnalysis(p), { initialProps: input });
    expect(workers[0].message.input.data).not.toHaveProperty('scenarios');
    expect(workers[0].message.input.data).not.toHaveProperty('employment_documents');
    act(() => workers[0].reply({ capacity: { rows: [{ id: 'ready' }] } }));
    rerender({ ...input, filters: { ...input.filters, cells: [], shifts: [] }, data: { ...input.data, scenarios: [{ results: { rows: ['new unrelated report'] } }] } });
    expect(workers).toHaveLength(1);
    expect(result.current.data.capacity.rows[0].id).toBe('ready');
    expect(result.current.isLoading).toBe(false);
  });
  it('invalidates after a relevant schedule change and rejects the previous worker response', () => {
    const input = props(); input.data = { ...input.data, schedules: [] };
    const { result, rerender } = renderHook(p => usePeopleCapacityAnalysis(p), { initialProps: input });
    const first = workers[0], late = first.onmessage;
    rerender({ ...input, data: { ...input.data, schedules: [{ id: 'new' }] } });
    expect(workers).toHaveLength(2);
    expect(first.terminate).toHaveBeenCalled();
    act(() => late({ data: { id: first.message.id, result: { hidden: 'stale schedule' } } }));
    expect(result.current.data).toBeUndefined();
    act(() => workers[1].reply({ capacity: { rows: [{ id: 'updated' }] } }));
    expect(result.current.data.capacity.rows[0].id).toBe('updated');
  });
});
