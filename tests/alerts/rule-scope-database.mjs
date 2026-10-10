import { readFile } from 'node:fs/promises';
import assert from 'node:assert/strict';
import { PGlite } from '@electric-sql/pglite';
const db = new PGlite();
const migration = await readFile(new URL('../../supabase/migrations/20261010201936_legacy_productivity_alert_rule_scope.sql', import.meta.url), 'utf8');
const rollback = await readFile(new URL('../../supabase/rollbacks/20261010201936_legacy_productivity_alert_rule_scope.sql', import.meta.url), 'utf8');
const uid = n => `00000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
let checks = 0;
const check = (actual,expected) => { assert.deepEqual(actual,expected); checks++; };
const owners = async () => (await db.query('select resource_id,sector_id,source from private.ws_ownership order by resource_id')).rows;
try {
  await db.exec(`CREATE SCHEMA private;
    CREATE TABLE public.sectors(id uuid primary key,name text,active boolean,created_at timestamptz);
    CREATE TABLE public.automation_rules(id uuid primary key,name text,trigger_type text,condition text,action_type text,threshold numeric,active boolean,created_at timestamptz);
    CREATE TABLE private.ws_ownership(relation_name text,resource_id text,sector_id uuid,source text CHECK(source IN ('lineage','request','linked')),primary key(relation_name,resource_id));
    CREATE TABLE public.system_audit_logs(action text,entity text,entity_id text,metadata jsonb,success boolean);`);
  for (const [id,name] of [[100,'LSM'],[200,'CS']]) await db.query("insert into public.sectors values($1,$2,true,'2026-09-28')",[uid(id),name]);
  await db.query("insert into public.automation_rules values($1,'Aviso de Queda de Produtividade','efficiency_drop','drop','alert',10,true,'2026-06-01')",[uid(1)]);
  await db.query("insert into public.automation_rules values($1,'Outra regra','produced','lt','alert',20,true,'2026-06-01')",[uid(2)]);
  await db.query("insert into private.ws_ownership values('automation_rules',$1,$2,'linked')",[uid(2),uid(200)]);
  await db.exec(migration);
  const enrolled = await owners();
  check(enrolled[0],{resource_id:uid(1),sector_id:uid(100),source:'linked'});
  check(enrolled[1],{resource_id:uid(2),sector_id:uid(200),source:'linked'});
  const auditCount = async () => (await db.query('select count(*) as n from public.system_audit_logs')).rows[0].n;
  check(await auditCount(),1);
  await db.exec(migration); check(await owners(),enrolled); check(await auditCount(),1);
  await db.exec(rollback); check((await owners()).map(r=>r.resource_id),[uid(2)]); check(await auditCount(),1);
  await db.query("insert into private.ws_ownership values('automation_rules',$1,$2,'linked')",[uid(1),uid(200)]);
  await assert.rejects(()=>db.exec(migration),/ALERT_LEGACY_RULE_SECTOR_CONFLICT/); checks++; await db.exec('ROLLBACK');
  check((await owners())[0].sector_id,uid(200));
  await db.query("insert into public.automation_rules select $1,name,trigger_type,condition,action_type,threshold,active,created_at from public.automation_rules where id=$2",[uid(3),uid(1)]);
  await assert.rejects(()=>db.exec(migration),/ALERT_LEGACY_RULE_AMBIGUOUS/); checks++; await db.exec('ROLLBACK');
  console.log(JSON.stringify({passed:true,checks,only_legacy_rule_enrolled:true,other_sector_preserved:true,idempotent:true,conflict_denied:true}));
} catch(error) { console.error(JSON.stringify({passed:false,message:error.message})); process.exitCode=1; }
finally { await db.close(); }
