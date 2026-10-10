import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';
const migration=await readFile(new URL('../../supabase/migrations/20261010175445_report_scheduler_http_timeout.sql',import.meta.url),'utf8');
const rollback=await readFile(new URL('../../supabase/rollbacks/20261010175445_report_scheduler_http_timeout.sql',import.meta.url),'utf8');
test('cron timeout preserves its Vault expressions, schedule, body and unrelated jobs; rollback is reversible',async()=>{
 const db=new PGlite();
 try{
  await db.exec("CREATE SCHEMA cron;CREATE TABLE cron.job(jobid bigint PRIMARY KEY,jobname text UNIQUE,command text,schedule text);CREATE FUNCTION cron.alter_job(job_id bigint,command text) RETURNS void LANGUAGE sql AS $$UPDATE cron.job SET command=$2 WHERE jobid=$1$$;");
  const command="select net.http_post(url := (select decrypted_secret from vault.decrypted_secrets where name='SYNTH_URL'), headers := jsonb_build_object('x-cron-secret',(select decrypted_secret from vault.decrypted_secrets where name='SYNTH_SECRET')), body := '{}'::jsonb);";
  await db.query("INSERT INTO cron.job VALUES(3,'run-send-scheduled-reports',$1,'*/10 * * * *'),(4,'unrelated','unchanged','* * * * *')",[command]);
  await db.exec(migration);const row=(await db.query('SELECT * FROM cron.job WHERE jobid=3')).rows[0];
  assert.equal(row.schedule,'*/10 * * * *');assert.ok(row.command.includes('timeout_milliseconds := 30000'));
  assert.equal(row.command.replace(/,\s*timeout_milliseconds := 30000/,''),command);
  assert.equal((await db.query('SELECT command FROM cron.job WHERE jobid=4')).rows[0].command,'unchanged');
  await db.exec(migration);assert.equal((await db.query('SELECT command FROM cron.job WHERE jobid=3')).rows[0].command,row.command);
  await db.exec(rollback);assert.equal((await db.query('SELECT command FROM cron.job WHERE jobid=3')).rows[0].command,command);
  await db.query("UPDATE cron.job SET command='select 1' WHERE jobid=3");
  await assert.rejects(db.exec(migration),/REPORT_CRON_COMMAND_UNEXPECTED/);
  assert.equal((await db.query('SELECT command FROM cron.job WHERE jobid=3')).rows[0].command,'select 1');
 }finally{await db.close();}
});
