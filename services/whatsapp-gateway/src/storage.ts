import type { HostStoreCallbacks } from '@oxidezap/baileyrs/host';
import { atomicCallbacks, type AtomicRowView } from '@oxidezap/baileyrs/lib/Utils/atomic-store.js';

/** One instance belongs to one account. Protocol data never enters an API response. */
export function createProtocolStore(storage: DurableObjectStorage): HostStoreCallbacks {
  const sql = storage.sql;
  sql.exec(`CREATE TABLE IF NOT EXISTS protocol (
    namespace TEXT NOT NULL, key TEXT NOT NULL, value BLOB NOT NULL,
    PRIMARY KEY (namespace, key)
  ) WITHOUT ROWID`);
  const get = (namespace: string, key: string): Uint8Array | undefined => {
    const row = sql.exec<{ value: ArrayBuffer }>('SELECT value FROM protocol WHERE namespace=? AND key=?', namespace, key).toArray()[0];
    return row ? new Uint8Array(row.value) : undefined;
  };
  const set = (namespace: string, key: string, value: Uint8Array) => {
    sql.exec('INSERT INTO protocol VALUES(?,?,?) ON CONFLICT(namespace,key) DO UPDATE SET value=excluded.value', namespace, key, Uint8Array.from(value).buffer);
  };
  const remove = (namespace: string, key: string) => sql.exec('DELETE FROM protocol WHERE namespace=? AND key=?', namespace, key).rowsWritten > 0;
  const split = (key: string): [string, string] => JSON.parse(key);
  const view: AtomicRowView = {
    get: key => get(...split(key)),
    has: key => get(...split(key)) !== undefined,
    set: (key, value) => set(...split(key), value),
    delete: key => remove(...split(key)),
  };
  const atomic = atomicCallbacks(async change => {
    storage.transactionSync(() => change(view));
    await storage.sync();
  });
  return {
    ...atomic,
    capabilities: { batch: true, enumerate: true, prefixDelete: true },
    async get(namespace, key) { return get(namespace, key) ?? null; },
    async set(namespace, key, value) { set(namespace, key, value); await storage.sync(); },
    async delete(namespace, key) { remove(namespace, key); await storage.sync(); },
    async getMany(namespace, keys) {
      return keys.flatMap(key => { const value = get(namespace, key); return value ? [[key, value] as [string, Uint8Array]] : []; });
    },
    async setMany(namespace, entries) {
      storage.transactionSync(() => { for (const [key, value] of entries) set(namespace, key, value); });
      await storage.sync();
    },
    async deleteMany(namespace, keys) {
      storage.transactionSync(() => { for (const key of keys) remove(namespace, key); });
      await storage.sync();
    },
    async listKeys(namespace, prefix = '') {
      return sql.exec<{ key: string }>('SELECT key FROM protocol WHERE namespace=? AND substr(key,1,length(?))=? ORDER BY key', namespace, prefix, prefix).toArray().map(row => row.key);
    },
    async listEntries(namespace, prefix = '') {
      return sql.exec<{ key: string; value: ArrayBuffer }>('SELECT key,value FROM protocol WHERE namespace=? AND substr(key,1,length(?))=? ORDER BY key', namespace, prefix, prefix).toArray().map(row => [row.key, new Uint8Array(row.value)]);
    },
    async deletePrefix(namespace, prefix) {
      const count = sql.exec('DELETE FROM protocol WHERE namespace=? AND substr(key,1,length(?))=?', namespace, prefix, prefix).rowsWritten;
      await storage.sync();
      return count;
    },
    async flush() { await storage.sync(); },
  };
}
