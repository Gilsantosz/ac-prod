import { env } from 'cloudflare:workers';
import { runInDurableObject, evictDurableObject } from 'cloudflare:test';
import { describe, it, expect, vi } from 'vitest';
import { createProtocolStore } from '../src/storage';
vi.mock('../src/connection', () => ({ openConnection: async () => { throw new Error('Network disabled in storage tests'); } }));

const encoder = new TextEncoder();
const decoder = new TextDecoder();
const object = () => env.WHATSAPP.getByName(crypto.randomUUID());

describe('persistent WhatsApp keys in SQLite', () => {
  it('preserves arbitrary bytes, namespace boundaries and literal prefix characters across eviction', async () => {
    const stub = object();
    await runInDurableObject(stub, async (_instance, state) => {
      const store = createProtocolStore(state.storage);
      await store.set('session:a', 'x%_z', new Uint8Array([0, 255, 193, 128]));
      await store.set('session', 'a:x%_z', new Uint8Array([7]));
      expect(await store.listKeys!('session:a', 'x%_')).toEqual(['x%_z']);
      expect(await store.listKeys!('session', 'x')).toEqual([]);
    });
    await evictDurableObject(stub);
    await runInDurableObject(stub, async (_instance, state) => {
      const store = createProtocolStore(state.storage);
      expect(await store.get('session:a', 'x%_z')).toEqual(new Uint8Array([0, 255, 193, 128]));
      expect(await store.get('session', 'a:x%_z')).toEqual(new Uint8Array([7]));
    });
  });

  it('rolls back a patch, its index and its version together if any write fails', async () => {
    await runInDurableObject(object(), async (_instance, state) => {
      const store = createProtocolStore(state.storage);
      await store.commitPatch('regular', encoder.encode('old'), [], [['keep', encoder.encode('value')]], true);
      state.storage.sql.exec("CREATE TRIGGER reject_key BEFORE INSERT ON protocol WHEN NEW.key='reject' BEGIN SELECT RAISE(ABORT,'forced test failure'); END");
      await expect(store.commitPatch('regular', encoder.encode('new'), ['keep'], [['reject', encoder.encode('bad')]], true)).rejects.toThrow();
      expect(decoder.decode((await store.get('sync_version', 'regular'))!)).toBe('old');
      expect(decoder.decode((await store.get('mutation_mac', 'keep'))!)).toBe('value');
      expect(decoder.decode((await store.get('meta', 'mutation_mac_keys'))!)).toBe('["keep"]');
    });
  });

  it('max-merges concurrent token timestamps without rounding signed 64-bit integers', async () => {
    await runInDurableObject(object(), async (_instance, state) => {
      const store = createProtocolStore(state.storage);
      await Promise.all([
        store.touchTcTokenSenderTimestamp('test', '9223372036854775806'),
        store.storeReceivedTcToken('test', new Uint8Array([1, 255]), '9223372036854775805'),
        store.touchTcTokenSenderTimestamp('test', '12'),
      ]);
      const result = decoder.decode((await store.get('tc_token', 'test'))!);
      expect(result).toBe('{"token":[1,255],"token_timestamp":9223372036854775805,"sender_timestamp":9223372036854775806}');
    });
  });

});
