import { beforeEach, describe, expect, it, vi } from 'vitest';
const mocks = vi.hoisted(() => ({ scope: null, calls: [], error: null, data: null, pending: null, signal: null }));
vi.mock('@/lib/sectorWorkspaceRuntime.mjs', () => ({ getWorkspaceContext: () => mocks.scope, workspaceError: () => Object.assign(new Error('O setor mudou.'), { code: 'SECTOR_CONTEXT_CHANGED' }) }));
vi.mock('@/lib/supabaseClient', () => ({ supabase: { rpc: (name, args) => {
  mocks.calls.push({ name, args });
  return { abortSignal: async signal => { mocks.signal = signal; if (mocks.pending) await mocks.pending; return { data: mocks.data, error: mocks.error }; } };
} } }));
import { listSavedPieceLabels, savePieceLabel, removeSavedPieceLabel, listSavedPieceLabelRecipients } from './savedPieceLabelsService';
const sectorId = '00000000-0000-4000-8000-000000000900';
const pieceId = '00000000-0000-4000-8000-000000001000';
const row = patch => ({ id: '00000000-0000-4000-8000-000000002000', piece_id: pieceId, saved_at: '2026-10-23T14:40:00Z', created_at: '2026-10-23T14:40:00Z',
  piece_name: 'Porta', traceability_code: '00001000', piece_uid: 'UID-001000', order_number: '000123', general_lot_code: '15944', customer_name: 'Cliente',
  lot_id: null, production_order_id: null, pcp_import_batch_id: null, status: 'completed', is_replacement: false, format: '105x90', is_owner: true, is_shared: false, owner: { id: '00000000-0000-4000-8000-000000000001', name: 'Owner' }, shared_by: null, shared_by_name: null, ...patch });
const payload = patch => ({ sector_id: sectorId, format: { width_mm: 105, height_mm: 90 }, rows: [row()], has_more: false, saved_count: 0, removed_count: 0, shared_count: 0, ...patch });
beforeEach(() => {
  mocks.scope = { id: sectorId, accountId: 'account-A', generation: 7 }; mocks.calls = []; mocks.error = null; mocks.data = payload(); mocks.pending = null; mocks.signal = null;
});
describe('persistent saved piece labels', () => {
  it('lists one bounded server page and stamps its current account/sector generation', async () => {
    const data = await listSavedPieceLabels({ sectorId, limit: 20, offset: 40 });
    expect(mocks.calls).toEqual([{ name: 'saved_piece_labels_v1', args: { p_action: 'list', p_piece_ids: [], p_limit: 20, p_offset: 40, p_recipient_ids: [] } }]);
    expect(data).toMatchObject({ sector_id: sectorId, sector_generation: 7, rows: [row()] });
  });
  it('saves only a piece reference and returns the confirmed stable row', async () => {
    mocks.data = payload({ saved_count: 1 });
    const data = await savePieceLabel({ pieceId, sectorId });
    expect(data.row).toEqual(row());
    expect(mocks.calls[0].args).toEqual({ p_action: 'save', p_piece_ids: [pieceId], p_limit: 1, p_offset: 0, p_recipient_ids: [] });
    expect(JSON.stringify(mocks.calls)).not.toMatch(/base64|pdf|image|printed/i);
  });
  it('lists only bounded recipient IDs/names and forwards explicit optional selection', async () => {
    const target = '00000000-0000-4000-8000-000000000002';
    mocks.data = payload({ rows: [{ id: target, name: 'Pessoa destinatária' }] });
    expect((await listSavedPieceLabelRecipients({ sectorId })).rows).toEqual([{ id: target, name: 'Pessoa destinatária' }]);
    expect(mocks.calls[0].args).toMatchObject({ p_action: 'recipients', p_recipient_ids: [] });
    mocks.data = payload({ saved_count: 1, shared_count: 1 });
    await savePieceLabel({ pieceId, sectorId, recipientIds: [target, target] });
    expect(mocks.calls.at(-1).args.p_recipient_ids).toEqual([target]);
  });
  it('validates shared provenance, directory privacy and recipient bounds', async () => {
    const target = '00000000-0000-4000-8000-000000000002';
    for (const bad of [[{ id: target, name: 'Pessoa', email: 'forbidden@example.invalid' }], [{ id: target, name: '' }], [{ id: target, name: 'Pessoa' }, { id: target, name: 'Pessoa' }]]) {
      mocks.data = payload({ rows: bad }); await expect(listSavedPieceLabelRecipients({ sectorId })).rejects.toThrow();
    }
    for (const patch of [{ is_owner: false, is_shared: true }, { is_owner: true, shared_by: { id: target, name: 'Pessoa' } }, { is_owner: true, is_shared: true }]) {
      mocks.data = payload({ rows: [row(patch)] }); await expect(listSavedPieceLabels({ sectorId })).rejects.toThrow();
    }
    await expect(savePieceLabel({ pieceId, sectorId, recipientIds: Array(21).fill(target) })).rejects.toThrow();
    await expect(savePieceLabel({ pieceId, sectorId, recipientIds: ['invalid'] })).rejects.toThrow();
    mocks.data = payload({ saved_count: 1, shared_count: 0 });
    await expect(savePieceLabel({ pieceId, sectorId, recipientIds: [target] })).rejects.toThrow();
  });
  it('removes by piece ID and accepts an idempotent already-removed result', async () => {
    for (const removed_count of [1, 0]) {
      mocks.data = payload({ rows: [], removed_count });
      expect((await removeSavedPieceLabel({ pieceId, sectorId })).removed_count).toBe(removed_count);
    }
    expect(mocks.calls[0].args.p_piece_ids).toEqual([pieceId]);
  });
  it('rejects replacements, stale scope and malformed queue/format/timestamps', async () => {
    for (const data of [payload({ rows: [row({ is_replacement: true })] }), payload({ sector_id: 'foreign' }), payload({ format: { width_mm: 90, height_mm: 105 } }),
      payload({ rows: [row({ saved_at: 'invalid' })] }), payload({ rows: [row(), row()] }), payload({ rows: [row({ id: 'bad' })] }), payload({ rows: [row({ piece_id: 'bad' })] }),
      payload({ rows: [row({ format: 'A4' })] }), payload({ has_more: 'yes' }), payload({ saved_count: 1 })]) {
      mocks.data = data;
      await expect(listSavedPieceLabels({ sectorId })).rejects.toThrow();
    }
  });
  it('requires confirmed saved row and count rather than treating response success as a saved label', async () => {
    for (const data of [payload({ rows: [], saved_count: 1 }), payload(), payload({ rows: [row({ piece_id: '00000000-0000-4000-8000-000000009999' })], saved_count: 1 })]) {
      mocks.data = data;
      await expect(savePieceLabel({ pieceId, sectorId })).rejects.toThrow();
    }
  });
  it('does not accept returned stale piece metadata from a removal', async () => {
    mocks.data = payload({ removed_count: 1 });
    await expect(removeSavedPieceLabel({ pieceId, sectorId })).rejects.toThrow();
  });
  it('validates inputs and active scope before making requests', async () => {
    for (const args of [{ sectorId, limit: 51 }, { sectorId, limit: 0 }, { sectorId, offset: 10001 }, { sectorId, offset: -1 }]) await expect(listSavedPieceLabels(args)).rejects.toThrow();
    await expect(savePieceLabel({ pieceId: 'invalid', sectorId })).rejects.toThrow();
    await expect(removeSavedPieceLabel({ pieceId: null, sectorId })).rejects.toThrow();
    expect(mocks.calls).toHaveLength(0);
  });
  it('never retries mutations or converts server permission failures into an empty success', async () => {
    mocks.error = Object.assign(new Error('denied'), { code: '42501' });
    await expect(savePieceLabel({ pieceId, sectorId })).rejects.toMatchObject({ code: '42501' });
    expect(mocks.calls).toHaveLength(1);
  });
  it('honors cancellation and rejects results after account/sector/generation changes', async () => {
    const controller = new AbortController(); controller.abort();
    await expect(listSavedPieceLabels({ sectorId }, controller.signal)).rejects.toMatchObject({ name: 'AbortError' });
    expect(mocks.calls).toHaveLength(0);
    for (const patch of [{ id: 'B' }, { accountId: 'account-B' }, { generation: 8 }]) {
      mocks.scope = { id: sectorId, accountId: 'account-A', generation: 7 }; let done;
      mocks.pending = new Promise(resolve => { done = resolve; });
      const request = listSavedPieceLabels({ sectorId }); mocks.scope = { ...mocks.scope, ...patch }; done();
      await expect(request).rejects.toMatchObject({ code: 'SECTOR_CONTEXT_CHANGED' });
    }
  });
});
