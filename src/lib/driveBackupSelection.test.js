import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { PGlite } from '@electric-sql/pglite';
import { createClient } from '@supabase/supabase-js';
import { buildBackupSyncQuery } from '../../supabase/functions/sync-google-drive-archive/backupSelection.mjs';

const database = new PGlite();
const allowed = new Set(['id', 'status', 'generated_at', 'order_id', 'external_storage_provider', 'external_file_id', 'external_sync_status']);
const calls = [];

// Run the actual supabase-js URL against isolated PostgreSQL data. This small
// adapter supports only the flat filters used here; PostgreSQL handles NULL,
// ordering and LIMIT, rather than approximating those semantics with JS.
const client = createClient('https://backup-fixture.invalid', 'fixture-anon-key', {
  auth: { persistSession: false, autoRefreshToken: false },
  global: { fetch: async input => {
    const url = new URL(typeof input === 'string' ? input : input.url);
    calls.push(url);
    const params = [];
    const condition = (name, raw) => {
      if (!allowed.has(name)) throw new Error('Unexpected fixture column');
      const match = /^(eq|neq|is)\.(.*)$/.exec(raw);
      if (!match) throw new Error('Unexpected fixture operator');
      const [, operation, value] = match;
      if (operation === 'is' && value === 'null') return `${name} IS NULL`;
      if (operation === 'is') throw new Error('Unexpected fixture IS value');
      params.push(value === '""' ? '' : value);
      return `${name} ${operation === 'eq' ? '=' : '<>'} $${params.length}`;
    };
    const clauses = [];
    for (const [name, value] of url.searchParams) {
      if (allowed.has(name)) clauses.push(condition(name, value));
      if (name === 'or') clauses.push(`(${value.slice(1, -1).split(',').map(part => {
        const at = part.indexOf('.');
        return condition(part.slice(0, at), part.slice(at + 1));
      }).join(' OR ')})`);
    }
    const order = (url.searchParams.get('order') || '').split(',').map(part => {
      const [name, direction] = part.split('.');
      if (!allowed.has(name) || !['asc', 'desc'].includes(direction)) throw new Error('Unexpected fixture ordering');
      return `${name} ${direction}`;
    }).join(',');
    const limit = Number(url.searchParams.get('limit'));
    if (!Number.isInteger(limit) || limit < 1) throw new Error('Unexpected fixture limit');
    const { rows } = await database.query(`SELECT * FROM backup_files WHERE ${clauses.join(' AND ')} ORDER BY ${order} LIMIT ${limit}`, params);
    return new Response(JSON.stringify(rows), { headers: { 'content-type': 'application/json' } });
  } },
});

const file = (id, overrides = {}) => ({ id, status: 'available', generated_at: '2026-11-02T12:00:00Z', order_id: 'order-a', external_storage_provider: 'google_drive', external_file_id: `drive-${id}`, external_sync_status: 'synced', ...overrides });
async function seed(rows) {
  const keys = [...allowed];
  const values = rows.flatMap(row => keys.map(key => row[key] ?? null));
  const tuples = rows.map((_, row) => `(${keys.map((_, column) => `$${row * keys.length + column + 1}`).join(',')})`);
  await database.query(`INSERT INTO backup_files (${keys.join(',')}) VALUES ${tuples.join(',')}`, values);
}

beforeAll(async () => {
  await database.exec('CREATE TABLE backup_files (id text PRIMARY KEY, status text, generated_at timestamptz, order_id text, external_storage_provider text, external_file_id text, external_sync_status text)');
}, 20000);
beforeEach(async () => { calls.length = 0; await database.exec('TRUNCATE backup_files'); });
afterAll(async () => { await database.close(); });

describe('seleção dos backups pendentes no Drive', () => {
  it('alcança pendentes antigos mesmo com os 50 arquivos mais recentes já concluídos', async () => {
    await seed([
      ...Array.from({ length: 50 }, (_, index) => file(`done-${index}`)),
      file('pending-old', { generated_at: '2026-10-01T12:00:00Z', external_sync_status: 'pending' }),
      file('failed-old', { generated_at: '2026-10-01T12:00:00Z', external_sync_status: 'error' }),
    ]);
    const result = await buildBackupSyncQuery(client, { limit: 50 });
    expect(result.error).toBeNull();
    expect(result.data.map(row => row.id)).toEqual(['pending-old', 'failed-old']);
    expect(calls[0].searchParams.get('limit')).toBe('50');
  });

  it('avança para outro lote após confirmar a primeira seleção', async () => {
    await seed(['pending-a', 'pending-b', 'pending-c'].map(id => file(id, { external_sync_status: 'pending' })));
    const first = await buildBackupSyncQuery(client, { limit: 2 });
    expect(first.error).toBeNull();
    await database.query('UPDATE backup_files SET external_sync_status = $1 WHERE id = ANY($2)', ['synced', first.data.map(row => row.id)]);
    const second = await buildBackupSyncQuery(client, { limit: 2 });
    expect(second.error).toBeNull();
    expect(second.data.map(row => row.id)).toEqual(['pending-a']);
    expect(second.data.some(row => first.data.some(previous => previous.id === row.id))).toBe(false);
  });

  it('mantém registros incompletos e falhas, mas não busca arquivos locais expirados ou arquivados', async () => {
    const pending = [
      file('provider-null', { external_storage_provider: null }),
      file('provider-other', { external_storage_provider: 'other' }),
      file('id-null', { external_file_id: null }),
      file('id-empty', { external_file_id: '' }),
      file('status-null', { external_sync_status: null }),
      file('status-error', { external_sync_status: 'error' }),
    ];
    await seed([...pending, file('complete'), file('expired', { status: 'expired', external_sync_status: 'error' }), file('archived', { status: 'archived', external_sync_status: 'pending' })]);
    const result = await buildBackupSyncQuery(client, { limit: 50 });
    expect(result.error).toBeNull();
    expect(result.data.map(row => row.id).sort()).toEqual(pending.map(row => row.id).sort());
  });

  it('preserva o pedido explícito por ID e o filtro de ordem de produção', async () => {
    await seed([file('complete'), file('pending-a', { external_sync_status: 'pending' }), file('pending-b', { external_sync_status: 'pending', order_id: 'order-b' })]);
    const explicit = await buildBackupSyncQuery(client, { limit: 50, backupFileId: 'complete' });
    expect(explicit.error).toBeNull();
    expect(explicit.data.map(row => row.id)).toEqual(['complete']);
    expect(calls[0].searchParams.has('or')).toBe(false);
    const byOrder = await buildBackupSyncQuery(client, { limit: 50, orderId: 'order-b' });
    expect(byOrder.error).toBeNull();
    expect(byOrder.data.map(row => row.id)).toEqual(['pending-b']);
  });
});
