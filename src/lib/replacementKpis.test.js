import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { sectorRuntime } from './sectorWorkspaceRuntime.mjs';
const mocks = vi.hoisted(() => ({ rpc: vi.fn(), from: vi.fn() }));
vi.mock('@/lib/supabaseClient', () => ({ supabase: mocks }));
vi.mock('@/lib/operatorSessionService', () => ({ getDeviceId: () => 'synthetic-device' }));
import { getReplacementKpis } from './replacementService';

const summary = () => ({ version: 1, complete: true, as_of: '2026-10-20T15:00:00Z', total: 2630,
  requested: 2250, underReview: 0, approved: 0, released: 0, inProduction: 0,
  completed: 380, cancelled: 0, active: 2250, closed: 380, delayed: 100,
  completedHours: 760, avgHours: 2 });
beforeEach(() => { sectorRuntime.reset(); mocks.rpc.mockReset().mockResolvedValue({ data: summary() }); mocks.from.mockClear(); });
afterEach(() => sectorRuntime.reset());

it('reads exact aggregates including old completed records through one authorized RPC', async () => {
  await expect(getReplacementKpis()).resolves.toEqual(summary());
  expect(mocks.rpc).toHaveBeenCalledExactlyOnceWith('get_replacement_kpis_v1');
  expect(mocks.from).not.toHaveBeenCalled();
});

it.each([
  { complete: false }, { total: 1000 }, { closed: 0 }, { active: 1000 }, { completed: -1 },
  { requested: 2250.5 }, { delayed: 3000 }, { completedHours: Infinity }, { as_of: 'invalid' }, { avgHours: null },
])('does not show partial, missing or inconsistent aggregates as zero (%j)', async change => {
  mocks.rpc.mockResolvedValue({ data: { ...summary(), ...change } });
  await expect(getReplacementKpis()).rejects.toThrow(/confirmar os totais/);
});

it('keeps transport errors explicit instead of falling back to a capped row list', async () => {
  mocks.rpc.mockResolvedValue({ error: new Error('timeout') });
  await expect(getReplacementKpis()).rejects.toThrow('timeout');
  expect(mocks.from).not.toHaveBeenCalled();
});

it('cancels an obsolete request and refuses a response from a changed workspace', async () => {
  const signal = new AbortController().signal;
  const abortSignal = vi.fn().mockResolvedValue({ data: summary() });
  mocks.rpc.mockReturnValue({ abortSignal });
  await getReplacementKpis({ signal });
  expect(abortSignal).toHaveBeenCalledWith(signal);
  sectorRuntime.enable(); sectorRuntime.activate({ id: '00000000-0000-4000-8000-000000000100', active: true, cells: [], accountId: 'actor' });
  mocks.rpc.mockImplementation(async () => {
    sectorRuntime.activate({ id: '00000000-0000-4000-8000-000000000200', active: true, cells: [], accountId: 'actor' });
    return { data: summary() };
  });
  await expect(getReplacementKpis()).rejects.toThrow(/setor mudou/);
});
