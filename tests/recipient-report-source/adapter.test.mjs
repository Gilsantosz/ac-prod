import test from 'node:test';
import assert from 'node:assert/strict';
import { recipientReportSourceClient } from '../../supabase/functions/_shared/recipientReportSourceClient.mjs';

test('adapter sends immutable actor/recipient scope and bounded page through RPC only', async () => {
 const calls = [];
 const client = recipientReportSourceClient({ rpc: async (...args) => { calls.push(args); return { data: { rows: [{ id: 'allowed' }], count: null }, error: null }; } },
  { actor: 'actor', sector: 'sector', selection: { contactId: 'contact' }, cells: ['Furação '] });
 const response = await client.from('production_entries').select('id,date').gte('date', '2026-11-12').lte('date', '2026-11-12').order('created_at').order('id').range(1000,1999);
 assert.equal(response.data[0].id, 'allowed');
 assert.deepEqual(calls[0], ['report_recipient_source_rows_v1', { p_actor: 'actor', p_sector: 'sector', p_profile: null, p_contact: 'contact', p_cells: ['Furação '], p_source: 'production_entries', p_query: { from: '2026-11-12', to: '2026-11-12', offset: 1000, limit: 1000 } }]);
 assert.throws(() => client.from('profiles'), /REPORT_SOURCE_QUERY_INVALID/);
 assert.throws(() => client.from('production_entries').range(0,1000), /REPORT_SOURCE_QUERY_INVALID/);
 assert.throws(() => client.from('production_lots').in('current_cell', ['Outra']), /REPORT_SOURCE_QUERY_INVALID/);
});
test('lot facts preserve selected IDs, real counts and approved status guard', async () => {
 let args;
 const client = recipientReportSourceClient({ rpc: async (_, payload) => { args = payload; return { data: { rows: [], count: 123 }, error: null }; } },
  { actor: 'actor', sector: 'sector', selection: { profileId: 'profile' }, cells: ['Corte'] });
 const response = await client.from('collection_stage_facts').select('reading_id', { count: 'exact' }).in('lot_id',['lot']).in('cell_name',['Corte']).eq('status','approved').order('reading_id').range(0,199);
 assert.equal(response.count,123); assert.deepEqual(args.p_query.lotIds,['lot']);
 assert.equal(args.p_profile,'profile'); assert.equal(args.p_contact,null);
 assert.throws(() => client.from('collection_stage_facts').eq('status','rejected'), /REPORT_SOURCE_QUERY_INVALID/);
});
