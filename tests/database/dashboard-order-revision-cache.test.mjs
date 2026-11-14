import { PGlite } from '@electric-sql/pglite';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import test from 'node:test';
const sql = name => readFileSync(new URL('../../supabase/migrations/'+name,import.meta.url),'utf8');
const cache=sql('20261114010000_dashboard_cache_collection_snapshot_indexes_v1.sql');
const paging=sql('20261030024837_leoflow_consultation_paging_v2.sql');
const fix=sql('20261114153749_dashboard_order_revision_cache_v1.sql');
const extract=(s,start,end)=>s.slice(s.indexOf(start),s.indexOf(end,s.indexOf(start)));
const id=n=>`00000000-0000-0000-0000-${String(n).padStart(12,'0')}`;
test('order-entry INSERT, UPDATE, DELETE invalidate all sibling batches without invalidating unrelated orders',async()=>{
 const db=new PGlite();
 try {
 await db.exec(`CREATE SCHEMA private; CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
 CREATE TABLE public.production_lots(id uuid primary key,production_order_id uuid,order_id uuid,pcp_import_batch_id uuid);
 CREATE TABLE public.production_entries(id uuid primary key,lot_id uuid,production_order_id uuid,pcp_import_batch_id uuid,produced numeric);
 CREATE TABLE private.consultation_resource_revisions_v2(kind text,target_id uuid,revision bigint default 1,transaction_id bigint default txid_current(),primary key(kind,target_id));
 CREATE TABLE private.function_definition_backups_v1(name text,migration text,definition text,primary key(name,migration));
 CREATE FUNCTION private.consultation_paging_enabled_v2() RETURNS boolean LANGUAGE sql AS $$ SELECT true $$;
 CREATE FUNCTION private.consultation_projection_generation_v2() RETURNS bigint LANGUAGE sql AS $$ SELECT 1::bigint $$;
 CREATE FUNCTION private.consultation_revision_value_v2(text,uuid) RETURNS bigint LANGUAGE sql STABLE AS $$ SELECT coalesce((SELECT revision FROM private.consultation_resource_revisions_v2 WHERE kind=$1 AND target_id=$2),0) $$;`);
 // Execute the repository's real revision bump, scope resolver and statement trigger.
 await db.exec(extract(paging,'CREATE FUNCTION private.bump_consultation_revision_v2','DO $triggers$'));
 for(const [op,ref] of [['INSERT','NEW TABLE AS consultation_new_rows'],['UPDATE','OLD TABLE AS consultation_old_rows NEW TABLE AS consultation_new_rows'],['DELETE','OLD TABLE AS consultation_old_rows']]) {
 await db.exec(`CREATE TRIGGER revision_${op} AFTER ${op} ON public.production_entries REFERENCING ${ref} FOR EACH STATEMENT EXECUTE FUNCTION private.track_consultation_revision_v2()`);
 }
 await db.exec(`INSERT INTO production_lots VALUES ('${id(1)}','${id(11)}',NULL,'${id(101)}'),('${id(2)}',NULL,'${id(11)}','${id(102)}'),('${id(3)}','${id(12)}',NULL,'${id(103)}')`);
 const token=async batches=>(await db.query('SELECT private.dashboard_external_completion_revision_v1($1::uuid[]) AS token',[batches])).rows[0].token;
 const tokens=()=>Promise.all([101,102,103].map(n=>token([id(n)])));
 const entry=()=>db.exec(`INSERT INTO production_entries VALUES ('${id(21)}',NULL,'${id(11)}',NULL,10)`);
 await db.exec(extract(cache,'CREATE OR REPLACE FUNCTION private.dashboard_external_completion_revision_v1','-- Tabelas lidas'));
 let before=await tokens(); await entry(); assert.deepEqual(await tokens(),before,'baseline reproduces stale tokens');
 await db.exec('DELETE FROM production_entries');
 await db.exec(fix);
 const changed=async(action,indices=[0,1])=>{const a=await tokens();await action();const b=await tokens(); for(let i=0;i<3;i++) indices.includes(i)?assert.notEqual(b[i],a[i]):assert.equal(b[i],a[i]);};
 await changed(entry);
 await changed(()=>db.exec('UPDATE production_entries SET produced=20'));
 await changed(()=>db.exec(`UPDATE production_entries SET lot_id='${id(1)}'`));
 await changed(()=>db.exec('UPDATE production_entries SET produced=30'));
 await changed(()=>db.exec(`UPDATE production_entries SET production_order_id='${id(12)}',lot_id=NULL`),[0,1,2]);
 await changed(()=>db.exec('DELETE FROM production_entries'),[2]);
 assert.equal(await token([id(101),id(102)]),await token([id(102),id(101)]),'batch order is deterministic');
 assert.equal(typeof await token(null),'string');assert.equal(typeof await token([]),'string');
 const privileges=await db.query(`SELECT has_function_privilege('anon','private.dashboard_external_completion_revision_v1(uuid[])','EXECUTE') AS allowed`);
 assert.equal(privileges.rows[0].allowed,false);
 const rollback=readFileSync(new URL('../../supabase/rollbacks/20261114153749_dashboard_order_revision_cache_v1.sql',import.meta.url),'utf8');
 await db.exec(rollback); before=await tokens(); await entry();assert.deepEqual(await tokens(),before,'rollback restores exact prior behavior');
 }finally{await db.close();}
});
