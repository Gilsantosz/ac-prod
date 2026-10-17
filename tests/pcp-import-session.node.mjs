import test from 'node:test';
import assert from 'node:assert/strict';
import { createPcpImportSession, getPcpImportSession, invalidatePcpImportSessions, PCP_IMPORT_CANCELLED } from '../src/lib/pcpImportSession.mjs';

test('unsubscribe/remount preserves files, progress and the active run', () => {
  const job = createPcpImportSession('a', 'LSM');
  const file = { name: 'lote.csv' }; job.set('files', [file]);
  let calls = 0; const unsubscribe = job.subscribe(() => calls++);
  const run = job.begin(); unsubscribe();
  job.set('importProgress', { processed: 50, total: 100 });
  assert.equal(calls, 1); assert.equal(job.getSnapshot().files[0], file);
  assert.equal(job.getSnapshot().importing, true); assert.equal(job.getSnapshot().cancelRequested, false);
  const remount = job.subscribe(() => calls++); run.check(); run.finish('completed');
  assert.equal(calls, 2); assert.equal(job.getSnapshot().importProgress.processed, 50); remount();
});
test('one session per account and sector, with a stable snapshot', () => {
  const a = getPcpImportSession('one', 'LSM');
  assert.equal(a, getPcpImportSession('one', 'LSM'));
  assert.equal(a.getSnapshot(), a.getSnapshot());
  assert.notEqual(a, getPcpImportSession('one', 'CS'));
  assert.notEqual(a, getPcpImportSession('two', 'LSM'));
  assert.notEqual(getPcpImportSession(null, 'LSM'), getPcpImportSession(null, 'LSM'));
});
test('functional setters and synchronous duplicate-start guard', () => {
  const job = createPcpImportSession('a', 'LSM'); job.set('activeFileIndex', n => n + 1);
  assert.equal(job.getSnapshot().activeFileIndex, 1);
  const run = job.begin(); assert.equal(job.begin(), null); assert.equal(job.clear(), false);
  run.finish('completed'); run.finish('error');
  assert.equal(job.getSnapshot().outcome, 'completed'); assert.equal(job.clear(), true);
});
test('manual cancellation retains confirmed work and waits for a checkpoint', () => {
  const job = createPcpImportSession('a', 'LSM');
  const run = job.begin(); job.set('importProgress', { processed: 50, total: 100 });
  job.requestCancel(); assert.equal(job.getSnapshot().importing, true);
  assert.throws(() => run.check(), error => error.code === PCP_IMPORT_CANCELLED);
  run.assertContext(); run.finish('cancelled');
  assert.equal(job.getSnapshot().importProgress.processed, 50); assert.equal(job.getSnapshot().outcome, 'cancelled');
});
test('context changes stop the next write without being labelled user cancellation', () => {
  let generation = 1;
  const job = createPcpImportSession('a', 'LSM');
  const run = job.begin(() => { if (generation !== 1) throw new Error('sector changed'); });
  generation++;
  assert.throws(() => run.check(), /sector changed/);
  assert.equal(job.getSnapshot().cancelRequested, false); run.finish('paused');
});
test('logout invalidates old jobs; another user cannot recover their files', () => {
  const job = getPcpImportSession('former', 'LSM'); job.set('files', ['private.csv']);
  const run = job.begin(); invalidatePcpImportSessions('new');
  assert.throws(() => run.check(), error => error.code === 'PCP_IMPORT_SESSION_CHANGED');
  assert.deepEqual(getPcpImportSession('new', 'LSM').getSnapshot().files, []);
  run.finish('paused');
});
test('same-account token refresh does not interrupt import', () => {
  const job = getPcpImportSession('same', 'LSM'); const run = job.begin();
  invalidatePcpImportSessions('same'); run.check(); run.finish('completed');
});
test('only active runs can be cancelled; reading/uploading blocks a new start', () => {
  const job = createPcpImportSession('a', 'LSM'); assert.equal(job.requestCancel(), false);
  job.set('loading', true); assert.equal(job.begin(), null); job.set('loading', false);
  job.set('imageBusy', true); assert.equal(job.begin(), null);
});
