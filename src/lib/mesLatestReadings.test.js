import { describe, it } from 'vitest';
import assert from 'node:assert/strict';
import { fetchLatestMesReadings } from './mesLatestReadings.js';

function makeClient(rows = [], { serverPageSize = 500, failAtOffset = null } = {}) {
  const calls = [];
  let active = 0;
  let maxActive = 0;
  return {
    calls,
    get maxActive() { return maxActive; },
    from(table) {
      assert.equal(table, 'production_stage_readings');
      const query = { ids: [], ordering: [] };
      const builder = {
        select(columns) { query.columns = columns; return builder; },
        in(column, ids) {
          assert.equal(column, 'piece_id');
          query.ids = ids;
          return builder;
        },
        order(column, options) {
          query.ordering.push([column, options]);
          return builder;
        },
        async range(start, end) {
          calls.push({ ...query, start, end });
          active += 1;
          maxActive = Math.max(active, maxActive);
          await new Promise((resolve) => setTimeout(resolve, 1));
          active -= 1;
          if (start === failAtOffset) return { data: null, error: new Error('read failed') };
          const filtered = rows.filter((row) => query.ids.includes(row.piece_id)).sort((a, b) =>
            b.created_at.localeCompare(a.created_at) || b.id.localeCompare(a.id),
          );
          return { data: filtered.slice(start, Math.min(end + 1, start + serverPageSize)), error: null };
        },
      };
      return builder;
    },
  };
}

const reading = (piece, n) => ({
  id: String(n).padStart(8, '0'), piece_id: piece,
  operator: `operator-${n}`, machine_name: `machine-${n}`,
  created_at: new Date(Date.UTC(2026, 8, 27) + n * 1000).toISOString(),
});

describe('fetchLatestMesReadings', () => {
  it('does not query an empty input', async () => {
    const client = makeClient();
    assert.deepEqual(Object.keys(await fetchLatestMesReadings(client)), []);
    assert.equal(client.calls.length, 0);
  });

  it('bounds large ID lists, deduplicates IDs, and limits concurrency', async () => {
    const ids = Array.from({ length: 1210 }, (_, i) => `piece-${i}`);
    const client = makeClient(ids.map((id, i) => reading(id, i)));
    const result = await fetchLatestMesReadings(client, [...ids, ids[0], null]);
    assert.equal(Object.keys(result).length, ids.length);
    assert.equal(client.calls.length, 25);
    assert.ok(client.calls.every((call) => call.ids.length <= 50));
    assert.ok(client.maxActive <= 3);
    assert.deepEqual(client.calls[0].ordering, [
      ['created_at', { ascending: false }], ['id', { ascending: false }],
    ]);
  });

  it('finds older pieces beyond a full page without replacing their latest reading', async () => {
    const rows = Array.from({ length: 501 }, (_, i) => reading('first', i + 1));
    rows.push(reading('second', 0));
    const client = makeClient(rows);
    const result = await fetchLatestMesReadings(client, ['first', 'second']);
    assert.equal(result.first.id, '00000501');
    assert.equal(result.second.id, '00000000');
    assert.deepEqual(client.calls.map((call) => call.start), [0, 500]);
  });

  it('paginates using the actual server page size', async () => {
    const rows = Array.from({ length: 6 }, (_, i) => reading('first', i + 1));
    rows.push(reading('second', 0));
    const client = makeClient(rows, { serverPageSize: 2 });
    const result = await fetchLatestMesReadings(client, ['first', 'second']);
    assert.equal(result.first.id, '00000006');
    assert.equal(result.second.id, '00000000');
    assert.deepEqual(client.calls.map((call) => call.start), [0, 2, 4, 6]);
  });

  it('terminates when a piece has no reading', async () => {
    const client = makeClient([reading('first', 1)]);
    const result = await fetchLatestMesReadings(client, ['first', 'missing']);
    assert.equal(result.missing, undefined);
    assert.equal(client.calls.length, 2);
  });

  it('propagates page failures rather than returning partial diagnostic data', async () => {
    const client = makeClient([reading('first', 1)], { failAtOffset: 1 });
    await assert.rejects(fetchLatestMesReadings(client, ['first', 'missing']), /read failed/);
  });
});
