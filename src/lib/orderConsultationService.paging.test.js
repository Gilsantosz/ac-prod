import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getConsultationReadApi } from './consultationReadApi.mjs';
import { loadOrderConsultationSummary, loadOrderConsultationInitial, loadOrderConsultationPage,
  loadOrderConsultationMissingPage, assertOrderConsultationRevision } from './orderConsultationService';

const mocks = vi.hoisted(() => ({ rpc: vi.fn(), scope: null, reply: null, duringRead: null }));
vi.mock('@/lib/supabaseClient', () => ({ supabase: { rpc: mocks.rpc } }));
vi.mock('@/lib/sectorWorkspaceRuntime.mjs', () => ({ getWorkspaceContext: () => mocks.scope }));
const id = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const sectorId = id(900), target = { kind: 'general_lot', id: id(800), revision: 'revision-one' };
const loaders = { summary: loadOrderConsultationSummary, initial: loadOrderConsultationInitial,
  pieces: loadOrderConsultationPage, missing: loadOrderConsultationMissingPage, revision: assertOrderConsultationRevision };
const population = { records: 0, quantity: 0, original_quantity: 0, replacement_quantity: 0,
  review_records: 0, invalid_quantity_records: 0, categories: {} };
const page = () => ({ version: 2, found: true, sector_id: sectorId, revision: target.revision,
  rows: [], has_more: false, next_after: null, filtered_records: 0, filtered_quantity: 0 });
const summary = () => ({ ...page(), context: { kind: target.kind, id: target.id, record: { id: target.id, general_lot_code: 'SYNTH' },
  lots: [], orders: [], batches: [] }, summary_by_population: { original: population, replacement: population },
  missing_summary_by_population: null, official_import: null, initial_missing: false, initial_page: page() });

beforeEach(() => {
  mocks.scope = { id: sectorId, accountId: id(901), generation: 1 };
  mocks.duringRead = null; mocks.reply = { data: summary(), error: null };
  mocks.rpc.mockReset().mockImplementation(() => ({ abortSignal: async () => {
    mocks.duringRead?.(); return mocks.reply;
  } }));
  vi.stubEnv('VITE_CONSULTATION_CACHE_V3', undefined);
});
afterEach(() => vi.unstubAllEnvs());

describe.each(['paged-v2', 'cached-v3'])('%s service contract', api => {
  beforeEach(() => vi.stubEnv('VITE_CONSULTATION_CACHE_V3', api === 'cached-v3' ? 'true' : 'false'));
  it.each(Object.keys(loaders))('routes %s with the same target and revision DTO', async operation => {
    const signal = new AbortController().signal;
    const result = await loaders[operation](target, sectorId, signal);
    expect(result.revision).toBe(target.revision);
    expect(mocks.rpc).toHaveBeenCalledTimes(1);
    expect(mocks.rpc.mock.calls[0][0]).toBe(getConsultationReadApi(api)[operation]);
    expect(mocks.rpc.mock.calls[0][1]).toMatchObject(operation === 'missing' ? { p_batch_id: target.id, p_revision: target.revision }
      : { p_kind: target.kind, p_target_id: target.id });
  });
  it.each(['accountId', 'generation', 'id'])('rejects a %s change during the response', async field => {
    mocks.duringRead = () => { mocks.scope = { ...mocks.scope, [field]: field === 'generation' ? 2 : id(999) }; };
    await expect(loadOrderConsultationInitial(target, sectorId)).rejects.toThrow(/setor|conta/);
  });
  it.each(['40001', '42501', 'PGRST202'])('keeps %s visible without fallback or an extra request', async code => {
    mocks.reply = { data: null, error: { code, message: code === '40001' ? 'CONSULTATION_REVISION_CHANGED' : 'fixture' } };
    await expect(loadOrderConsultationInitial(target, sectorId)).rejects.toMatchObject({ code, ...(code === '40001' ? { revisionChanged: true } : {}) });
    expect(mocks.rpc).toHaveBeenCalledTimes(1);
  });
  it.each(['version', 'sector_id', 'revision'])('rejects a mismatched %s in a page', async field => {
    mocks.reply.data = { ...page(), [field]: field === 'version' ? 3 : 'other' };
    await expect(loadOrderConsultationPage(target, sectorId)).rejects.toThrow(/confirmou/);
  });
  it('keeps page limits, cursor validation and cancellation before the request', async () => {
    for (const pageSize of [0, 101, 1.5]) await expect(loadOrderConsultationPage({ ...target, pageSize }, sectorId)).rejects.toThrow(/inválida/);
    await expect(loadOrderConsultationMissingPage({ ...target, after: 'untrusted' }, sectorId)).rejects.toThrow(/inválida/);
    await expect(loadOrderConsultationPage(target, sectorId, AbortSignal.abort())).rejects.toMatchObject({ name: 'AbortError' });
    expect(mocks.rpc).not.toHaveBeenCalled();
  });
});

it.each([undefined, '', 'false', 'TRUE', '1'])('keeps the current production API for flag %s', async flag => {
  vi.stubEnv('VITE_CONSULTATION_CACHE_V3', flag);
  await loadOrderConsultationInitial(target, sectorId);
  expect(mocks.rpc.mock.calls[0][0]).toBe('get_order_consultation_initial_v2');
});
