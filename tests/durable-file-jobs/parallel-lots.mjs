// Regressão local da migração 20261113140000: lê a definição real da tabela de
// configuração e da função privada na migração do executor e prova que a nova
// migração só eleva os slots, preserva as classes habilitadas, é idempotente e
// que o rollback volta ao limite anterior.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';

const read = path => readFile(new URL(`../../${path}`, import.meta.url), 'utf8');
const source = await read('supabase/migrations/20261030024759_durable_file_jobs_v1.sql');
const slice = (from, to) => {
 const start = source.indexOf(from), end = source.indexOf(to, start);
 assert.ok(start >= 0 && end > start, `trecho não localizado: ${from}`);
 return source.slice(start, end);
};
const settingsTable = slice('CREATE TABLE private.file_job_settings_v1', 'CREATE TABLE private.file_jobs_v1');
const configure = slice('CREATE FUNCTION private.configure_file_job_executor_v1', 'REVOKE ALL ON FUNCTION private.configure_file_job_executor_v1');
const migration = await read('supabase/migrations/20261113140000_file_jobs_parallel_lots_v1.sql');
const rollback = await read('supabase/rollbacks/20261113140000_file_jobs_parallel_lots_v1.sql');

const db = new PGlite();
let checks = 0;
const settings = async () => (await db.query('SELECT external_enabled e,pcp_enabled p,consumer_enabled c,max_global g,max_per_class k FROM private.file_job_settings_v1')).rows[0];
const same = (actual, expected, label) => { assert.deepEqual(actual, expected, label); checks += 1; };

await db.exec(`CREATE SCHEMA private;${settingsTable}${configure}`);
// Estado de produção antes da mudança (sem pg_cron no PGlite, o consumidor fica
// desligado; o ramo com cron é provado pelo bloco $proof$ no banco real).
await db.exec("UPDATE private.file_job_settings_v1 SET external_enabled=true,pcp_enabled=true,max_global=2,max_per_class=1");
await db.exec(migration);
same(await settings(), { e: true, p: true, c: false, g: 3, k: 2 }, 'eleva para três globais e dois por classe');
await db.exec(migration);
same(await settings(), { e: true, p: true, c: false, g: 3, k: 2 }, 'reaplicar não altera nada');

await db.exec('UPDATE private.file_job_settings_v1 SET external_enabled=false,max_global=4,max_per_class=1');
await db.exec(migration);
same(await settings(), { e: false, p: true, c: false, g: 4, k: 2 }, 'nunca reduz um limite maior nem reabilita uma classe desligada');

await db.exec('UPDATE private.file_job_settings_v1 SET max_global=6,max_per_class=3');
await db.exec(migration);
same(await settings(), { e: false, p: true, c: false, g: 6, k: 3 }, 'configuração já mais ampla é preservada');

await db.exec(rollback);
same(await settings(), { e: false, p: true, c: false, g: 2, k: 1 }, 'rollback volta a dois globais e um por classe');

await db.exec('DELETE FROM private.file_job_settings_v1');
await assert.rejects(db.exec(migration), /FILE_JOB_SETTINGS_MISSING/); checks += 1;

// A regra de slots do executor continua a mesma da migração original: o laço
// por classe percorre 0..max_per_class-1 e o global 0..max_global-1.
assert.match(source, /FOR slot IN 0\.\.settings\.max_per_class-1 LOOP/); checks += 1;
assert.match(source, /FOR slot IN 0\.\.settings\.max_global-1 LOOP/); checks += 1;
console.log(JSON.stringify({ status: 'PASS', checks, engine: 'PGlite PostgreSQL', synthetic: true }));
await db.close();
