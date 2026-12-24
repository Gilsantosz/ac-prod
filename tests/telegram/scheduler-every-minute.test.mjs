import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';
const migration=await readFile(new URL('../../supabase/migrations/20261224040000_report_scheduler_every_minute_v1.sql',import.meta.url),'utf8');
const rollback=await readFile(new URL('../../supabase/rollbacks/20261224040000_report_scheduler_every_minute_v1.sql',import.meta.url),'utf8');
const setup="CREATE SCHEMA cron;CREATE TABLE cron.job(jobid bigint PRIMARY KEY,jobname text UNIQUE,command text,schedule text);"
 +"CREATE FUNCTION cron.alter_job(job_id bigint,schedule text DEFAULT NULL,command text DEFAULT NULL) RETURNS void LANGUAGE sql AS $$UPDATE cron.job SET schedule=coalesce($2,schedule),command=coalesce($3,command) WHERE jobid=$1$$;";
const command="select net.http_post(url := (select decrypted_secret from vault.decrypted_secrets where name='SYNTH_URL'), headers := jsonb_build_object('x-cron-secret',(select decrypted_secret from vault.decrypted_secrets where name='SYNTH_SECRET')), body := '{}'::jsonb, timeout_milliseconds := 30000);";
const job=async(db,id)=>(await db.query('SELECT schedule,command FROM cron.job WHERE jobid=$1',[id])).rows[0];

test('o disparador de Telegram e e-mail passa a rodar a cada minuto sem mudar o comando; a reversão volta aos 10 minutos',async()=>{
 const db=new PGlite();
 try{
  await db.exec(setup);
  await db.query("INSERT INTO cron.job VALUES(3,'run-send-scheduled-reports',$1,'*/10 * * * *'),(4,'run-whatsapp-report-schedules','whatsapp','* * * * *'),(5,'unrelated','unchanged','17 6 * * *')",[command]);
  await db.exec(migration);
  assert.deepEqual(await job(db,3),{schedule:'* * * * *',command});
  assert.deepEqual(await job(db,4),{schedule:'* * * * *',command:'whatsapp'});
  assert.deepEqual(await job(db,5),{schedule:'17 6 * * *',command:'unchanged'});
  await db.exec(migration);
  assert.deepEqual(await job(db,3),{schedule:'* * * * *',command});
  await db.exec(rollback);
  assert.deepEqual(await job(db,3),{schedule:'*/10 * * * *',command});
  await db.exec(rollback);
  assert.deepEqual(await job(db,3),{schedule:'*/10 * * * *',command});
  assert.deepEqual(await job(db,5),{schedule:'17 6 * * *',command:'unchanged'});
 }finally{await db.close();}
});

test('não mexe em um disparador com frequência inesperada nem cria um que não existe',async()=>{
 const db=new PGlite();
 try{
  await db.exec(setup);
  await db.exec(migration);
  assert.equal((await db.query('SELECT count(*)::int n FROM cron.job')).rows[0].n,0);
  await db.query("INSERT INTO cron.job VALUES(3,'run-send-scheduled-reports',$1,'*/5 * * * *')",[command]);
  await assert.rejects(db.exec(migration),/REPORT_CRON_SCHEDULE_UNEXPECTED/);
  assert.deepEqual(await job(db,3),{schedule:'*/5 * * * *',command});
 }finally{await db.close();}
});
