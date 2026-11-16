import test from 'node:test';
import assert from 'node:assert/strict';
import { processWhatsAppOccurrence } from '../../supabase/functions/_shared/whatsappScheduleRunner.mjs';

function fixture() {
 const child = { id: 'child', parent_id: 'parent', actor_id: 'actor', sector_id: 'sector', schedule_id: 'schedule', scheduled_for: '2026-11-16T02:00:00Z',
  config: { reportType: 'production_goals', shifts: ['1º Turno'], dateMode: 'previous_day' },
  target: { kind: 'contact', id: 'contact', name: 'Equipe', phone: '+5511999999999', cells: ['Corte'] }, status: 'preparing' };
 const calls = [];
 const rpc = async (action, id, payload) => {
  calls.push({ action, id, payload });
  if (action === 'children') return { context: { id: 'sector' }, children: [structuredClone(child)] };
  if (action === 'freeze') Object.assign(child, { draft: payload.draft, snapshot_hash: 'hash', status: 'queued' });
  if (action === 'result') child.status = payload.status;
  return structuredClone(child);
 };
 return { child, calls, rpc, parent: { id: 'parent' }, render: async () => ({ text: 'Produção e metas', hasProduction: true, previewSummary: { rows: [] } }) };
}
test('response loss retries immutable ID via status; never regenerates or resends a sent occurrence', async () => {
 const f = fixture(); let rendered = 0, accepted = false; const sent = [];
 const gateway = async payload => {
  sent.push(payload);
  if (payload.action === 'status') return accepted ? { success: true, state: 'sent' } : { success: false, error: 'REPORT_NOT_FOUND' };
  accepted = true; throw new Error('REPORT_GATEWAY_UNAVAILABLE');
 };
 const render = async (...args) => { rendered++; return f.render(...args); };
 await processWhatsAppOccurrence(f.parent, { ...f, render, gateway });
 assert.equal(f.child.status, 'queued');
 assert.equal(f.child.draft.selection.date, '2026-11-14');
 await processWhatsAppOccurrence(f.parent, { ...f, render, gateway });
 assert.equal(f.child.status, 'sent');
 assert.equal(rendered, 1);
 assert.equal(sent.filter(x => x.action === 'enqueue').length, 1);
 assert.equal(sent[1].runId, 'child');
 assert.equal(sent[1].snapshotHash, 'hash');
});
test('revoked authorization before enqueue blocks without calling transport', async () => {
 const f = fixture(); let sends = 0;
 const rpc = async (...args) => { if (args[0] === 'authorize') throw new Error('REPORT_RECIPIENT_CELL_DENIED'); return f.rpc(...args); };
 await processWhatsAppOccurrence(f.parent, { ...f, rpc, gateway: async payload => {
  if (payload.action === 'enqueue') sends++;
  return { success: false, error: 'REPORT_NOT_FOUND' };
 } });
 assert.equal(sends, 0); assert.equal(f.child.status, 'blocked');
});
test('empty data skips the occurrence without transport; future schedule is untouched', async () => {
 const f = fixture();
 await processWhatsAppOccurrence(f.parent, { ...f, render: async () => ({ hasProduction: false }), gateway: async () => assert.fail('must not send') });
 assert.equal(f.child.status, 'skipped');
 assert.equal(f.calls.find(x => x.action === 'result').payload.error, 'REPORT_NO_PRODUCTION');
 assert.ok(f.calls.some(x => x.action === 'release'));
});
test('empty alerts and lot progress have their own reason, not a production assertion', async () => {
 for (const [type, error] of [['production_alerts', 'REPORT_NO_ALERTS'], ['lot_progress', 'REPORT_NO_LOT_PROGRESS']]) {
  const f = fixture(); f.child.config.reportType = type;
  await processWhatsAppOccurrence(f.parent, { ...f, render: async () => ({ hasProduction: false }), gateway: async () => assert.fail('must not send') });
  assert.equal(f.calls.find(x => x.action === 'result').payload.error, error);
 }
});
test('unknown never causes another enqueue; queued does not mean sent', async () => {
 const f = fixture();
 await processWhatsAppOccurrence(f.parent, { ...f, gateway: async payload => payload.action === 'status' ? { error: 'REPORT_NOT_FOUND' } : { success: true, state: 'queued' } });
 assert.equal(f.child.status, 'queued');
 await processWhatsAppOccurrence(f.parent, { ...f, gateway: async () => ({ success: true, state: 'unknown' }) });
 assert.equal(f.child.status, 'unknown');
 await processWhatsAppOccurrence(f.parent, { ...f, gateway: async () => assert.fail('no retry of unknown') });
});
test('expired acceptance still reconciles sent; expired missing job never enqueues', async () => {
 const f = fixture();
 await processWhatsAppOccurrence(f.parent, { ...f, gateway: async payload => payload.action === 'status' ? { error: 'REPORT_NOT_FOUND' } : { success: true, state: 'queued' } });
 f.child.expires_at = '2026-01-01T00:00Z';
 await processWhatsAppOccurrence(f.parent, { ...f, gateway: async payload => { assert.equal(payload.action, 'status'); return { success: true, state: 'sent' }; } });
 assert.equal(f.child.status, 'sent');
 f.child.status = 'queued';
 await processWhatsAppOccurrence(f.parent, { ...f, gateway: async payload => { assert.equal(payload.action, 'status'); return { error: 'REPORT_NOT_FOUND' }; } });
 assert.equal(f.child.status, 'expired');
});

test('daily goal selection is frozen explicitly and legacy accepted drafts are not rewritten', async () => {
 for (const includeGoals of [undefined, false, true]) {
  const f = fixture(); f.child.config.reportType = 'daily_production';
  if (includeGoals !== undefined) f.child.config.includeGoals = includeGoals;
  let payload;
  await processWhatsAppOccurrence(f.parent, { ...f, render: async () => ({ ...(await f.render()), includeGoals: includeGoals === true }), gateway: async body => {
   if (body.action === 'status') return { error: 'REPORT_NOT_FOUND' };
   payload = body; return { success: true, state: 'queued' };
  } });
  assert.equal(f.child.draft.selection.includeGoals, includeGoals === true);
  assert.equal(payload.selection.includeGoals, includeGoals === true);
 }
 const f = fixture(); f.child.config.reportType = 'daily_production';
 f.child.draft = { id: 'child', text: 'Legacy immutable text', selection: { reportType: 'daily_production' } };
 f.child.snapshot_hash = 'legacy-hash'; f.child.status = 'queued';
 const before = structuredClone(f.child.draft);
 await processWhatsAppOccurrence(f.parent, { ...f, render: async () => assert.fail('legacy must not render again'), gateway: async body => {
  if (body.action === 'status') return { error: 'REPORT_NOT_FOUND' };
  assert.deepEqual(body.selection, before.selection); assert.equal(body.snapshotHash, 'legacy-hash');
  return { success: true, state: 'queued' };
 } });
 assert.deepEqual(f.child.draft, before); assert.ok(!f.calls.some(call => call.action === 'freeze'));
});

test('scheduled daily goals fail closed if a stale renderer does not honor the requested option', async () => {
 const f = fixture(); f.child.config.reportType = 'daily_production'; f.child.config.includeGoals = true;
 await processWhatsAppOccurrence(f.parent, { ...f, gateway: async () => assert.fail('unverified rendered option must not enqueue') });
 assert.equal(f.child.status, 'blocked');
 assert.equal(f.calls.find(call => call.action === 'result').payload.error, 'REPORT_SNAPSHOT_INVALID');
 assert.ok(!f.calls.some(call => call.action === 'freeze'));
});
