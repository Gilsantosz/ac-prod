import test from 'node:test';
import assert from 'node:assert/strict';
import { statements, transactionalBody } from '../../scripts/capacity-test/build-prerequisite-upgrade.mjs';

test('transaction wrappers are removed while quoted function transactions are preserved', () => {
  const body = transactionalBody("-- migration\nBEGIN;\nCREATE FUNCTION f() RETURNS text LANGUAGE sql AS $fn$SELECT 'COMMIT; BEGIN;';$fn$;\nCOMMIT;");
  assert.equal(statements(body).length, 1);
  assert.match(body, /SELECT 'COMMIT; BEGIN;'/);
});
test('semicolon splitting respects strings, quoted identifiers and nested comments', () => {
  assert.equal(statements(`SELECT ';', "semi;colon", 'can''t;split'; /* outer; /* inner; */ end; */ SELECT 2;`).length, 2);
  assert.equal(statements("SELECT E'escaped\\\';still string'; SELECT 2;").length, 2);
});
test('an unsafe extra transaction cannot escape the rollback preflight', () => {
  assert.throws(() => transactionalBody('BEGIN; CREATE TABLE t(id integer); COMMIT AND CHAIN;'), /transaction-control/);
  assert.throws(() => transactionalBody('TRUNCATE public.production_pieces;'), /destructive/);
  assert.throws(() => transactionalBody('DROP SCHEMA public CASCADE;'), /destructive/);
});
test('external scheduler calls require their own review', () => {
  assert.throws(() => transactionalBody("SELECT cron.schedule('outbound','* * * * *','SELECT 1');"), /External scheduler/);
});
test('unterminated quoted bodies cannot produce a partially transactional bundle', () => {
  assert.throws(() => statements('DO $f$ BEGIN SELECT 1;'), /Unterminated/);
});
