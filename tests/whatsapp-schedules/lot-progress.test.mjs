import test from 'node:test';
import assert from 'node:assert/strict';
import { fetchLotProgressMessage } from '../../supabase/functions/_shared/productionReports/lotProgressMessage.mjs';
import { options, fixture, emptyFixture } from './cometa-fixture.mjs';

function client(data = fixture(), error = null) {
  const calls = [];
  return { calls, async rpc(name, args) { calls.push({ name, args }); return { data, error }; },
    from() { throw new Error('No raw tables or batch-wide tracking query is allowed'); } };
}

test('COMETA calls only the dedicated actor/recipient RPC and preserves canonical cells', async () => {
  const db = client();
  const result = await fetchLotProgressMessage(db, { ...options, cells: ['Corte', 'Bordo', 'Corte'] });
  assert.equal(result.reportType, 'lot_progress'); assert.equal(result.hasProduction, true);
  assert.deepEqual(db.calls, [{ name: 'report_recipient_lot_progress_v1', args: {
    p_actor: 'actor-a', p_sector: 'sector-a', p_profile: null, p_contact: 'contact-a', p_cells: ['Bordo', 'Corte'],
  } }]);
  const profile = client();
  await fetchLotProgressMessage(profile, { ...options, selection: { ...options.selection, contactId: null, profileId: 'profile-a' } });
  assert.equal(profile.calls[0].args.p_profile, 'profile-a'); assert.equal(profile.calls[0].args.p_contact, null);
  const canonical = fixture(); canonical.scope_cells = ['Corte', 'Furação '];
  const canonicalDb = client(canonical);
  await fetchLotProgressMessage(canonicalDb, { ...options, cells: ['Furação ', 'Corte'] });
  assert.deepEqual(canonicalDb.calls[0].args.p_cells, ['Corte', 'Furação ']);
});

test('preview and send produce identical text despite different execution clocks and input order', async () => {
  const data = fixture();
  const before = structuredClone(data);
  const first = await fetchLotProgressMessage(client(data), options);
  const reversed = { ...data, source_updated_at: '2099-12-01T03:00:00Z', lots: [...data.lots].reverse(), orders: [...data.orders].reverse(), scope_cells: [...data.scope_cells].reverse() };
  const later = await fetchLotProgressMessage(client(reversed), { ...options, reference: '2099-12-01T00:00:00Z' });
  assert.equal(first.text, later.text); assert.deepEqual(data, before);
  assert.doesNotMatch(first.text, /16\/11\/2026|11:30:48|2099|Atualização dos registros/);
  const noTimestamp = await fetchLotProgressMessage(client({ ...data, source_updated_at: null }), options);
  assert.equal(first.text, noTimestamp.text);
});

test('empty source has an honest explanation and never invents an active lot or percentage', async () => {
  const data = emptyFixture(); data.excluded_pending_batches = 2;
  const result = await fetchLotProgressMessage(client(data), options);
  assert.equal(result.hasProduction, false);
  assert.match(result.text, /Nenhum lote com peças físicas contabilizáveis/);
  assert.match(result.text, /2 lotes com base de peças ainda pendente ficaram fora dos totais/);
  assert.match(result.text, /Atendimento geral · sem peças planejadas/);
  assert.doesNotMatch(result.text, /Atendimento geral · \d|Simulação|Carga 0/);
});

test('invalid scope or recipient stops before data access; full-sector denial never falls back', async () => {
  const db = client();
  for (const cells of [[], null, [''], [null]]) await assert.rejects(fetchLotProgressMessage(db, { ...options, cells }), /REPORT_RECIPIENT_CELL_DENIED/);
  for (const selection of [{}, { profileId: 'a', contactId: 'b' }, { profileId: 3, contactId: 'b' }])
    await assert.rejects(fetchLotProgressMessage(db, { ...options, selection }), /REPORT_RECIPIENT_DENIED/);
  assert.equal(db.calls.length, 0);
  for (const message of ['REPORT_LOT_FULL_SCOPE_REQUIRED', 'REPORT_ACCESS_DENIED', 'WORKSPACE_ACCESS_DENIED']) {
    const denied = client(null, { message });
    await assert.rejects(fetchLotProgressMessage(denied, options), new RegExp(message));
    assert.equal(denied.calls.length, 1);
  }
});

test('null, failed or malformed snapshots cannot become a partial COMETA message', async () => {
  await assert.rejects(fetchLotProgressMessage(client(null), options), /REPORT_QUERY_INCOMPLETE/);
  await assert.rejects(fetchLotProgressMessage(client(null, { message: 'private database detail' }), options), /REPORT_QUERY_INCOMPLETE/);
  await assert.rejects(fetchLotProgressMessage({ rpc: async () => { throw new Error('private connection detail'); } }, options), /REPORT_QUERY_INCOMPLETE/);
  const other = fixture(); other.sector_id = 'sector-b';
  await assert.rejects(fetchLotProgressMessage(client(other), options), /REPORT_CELL_DENIED/);
  const partial = fixture(); partial.scope_cells = ['Corte'];
  await assert.rejects(fetchLotProgressMessage(client(partial), options), /REPORT_CELL_DENIED/);
  const omittedOrder = fixture(); omittedOrder.orders.pop();
  await assert.rejects(fetchLotProgressMessage(client(omittedOrder), options), /REPORT_SOURCE_CHANGED/);
});
