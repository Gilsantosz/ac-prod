import test from 'node:test';
import assert from 'node:assert/strict';
import { copyVerifiedBackup, MAX_DRIVE_BACKUP_BYTES } from '../../supabase/functions/_shared/driveRetention/verifiedBackup.mjs';
const bytes = new TextEncoder().encode('production backup fixture');
function ports(restored = bytes) {
  const actions = [];
  return { actions, bytes, upload: async () => { actions.push('upload'); return { id: 'drive-file' }; },
    readback: async () => { actions.push('readback'); return restored; },
    record: async () => { actions.push('record'); },
  };
}
test('persists the catalog only after successful byte verification', async () => {
  const p = ports(); assert.equal((await copyVerifiedBackup(p)).id, 'drive-file');
  assert.deepEqual(p.actions, ['upload', 'readback', 'record']);
});
test('a corrupt Drive copy never becomes a verified catalog entry', async () => {
  const p = ports(new TextEncoder().encode('corrupt backup fixture...'));
  await assert.rejects(() => copyVerifiedBackup(p), /DRIVE_READBACK_MISMATCH/);
  assert.deepEqual(p.actions, ['upload', 'readback']);
});
test('a failed catalog write is reported as a failure', async () => {
  const p = ports(); p.record = async () => { throw Error('CATALOG_UNAVAILABLE'); };
  await assert.rejects(() => copyVerifiedBackup(p), /CATALOG_UNAVAILABLE/);
});
test('oversized backups are rejected before any network mutation', async () => {
  const p = ports(); p.bytes = new Uint8Array(MAX_DRIVE_BACKUP_BYTES + 1);
  await assert.rejects(() => copyVerifiedBackup(p), /BACKUP_TOO_LARGE/); assert.deepEqual(p.actions, []);
});
