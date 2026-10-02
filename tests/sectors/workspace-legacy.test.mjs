import { readFile } from 'node:fs/promises';
import assert from 'node:assert/strict';
const { PGlite } = await import(process.env.PGLITE_MODULE || '@electric-sql/pglite');
const db = new PGlite();
try {
 await db.exec(await readFile(new URL('./workspace-fixture.sql',import.meta.url),'utf8'));
 await db.exec(await readFile(new URL('../../supabase/migrations/20261001171651_sector_workspace_isolation_v1.sql',import.meta.url),'utf8'));
 await db.exec(await readFile(new URL('../../supabase/changes/sector_legacy_import_assignment.sql',import.meta.url),'utf8'));
 await db.exec(await readFile(new URL('../../supabase/migrations/20261002130410_sector_workspace_review_guards.sql',import.meta.url),'utf8'));
 const batch='80000000-0000-4000-8000-000000000001';const lsm='aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
 await db.exec(`INSERT INTO promob_import_batches(id,file_name) VALUES('${batch}','Unassigned.csv'); INSERT INTO production_lots(pcp_import_batch_id,lot_code) VALUES('${batch}','Unassigned-lot');`);
 await db.exec(`SELECT set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000001',false),set_config('request.jwt.claim.role','authenticated',false),set_config('request.headers','{"x-client-info":"acprod-workspace/1/${lsm}"}',false); SET ROLE authenticated;`);
 const row=(await db.query('SELECT public.list_unassigned_sector_imports_v1() AS v')).rows[0].v.find(r=>r.id===batch);
 assert.ok(row); assert.equal((await db.query("SELECT count(*)::int AS n FROM production_lots WHERE lot_code='Unassigned-lot'")).rows[0].n,0);
 await assert.rejects(()=>db.query('SELECT public.assign_legacy_import_sector_v1($1,$2,$3,$4)',[batch,lsm,row.revision,'wrong']));
 const assigned=(await db.query('SELECT public.assign_legacy_import_sector_v1($1,$2,$3,$4)',[batch,lsm,row.revision,row.code])).rows[0].assign_legacy_import_sector_v1;
 assert.equal(assigned.success,true);
 assert.equal((await db.query("SELECT count(*)::int AS n FROM production_lots WHERE lot_code='Unassigned-lot'")).rows[0].n,1);
 await assert.rejects(()=>db.query('SELECT public.assign_legacy_import_sector_v1($1,$2,$3,$4)',[batch,lsm,row.revision,row.code]));
 await db.exec(`RESET ROLE; SELECT set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000002',false); SET ROLE authenticated;`);
 await assert.rejects(()=>db.query('SELECT public.list_unassigned_sector_imports_v1()'));
 console.log('Legacy metadata classification: 7 checks passed; no productive facts modified.');
} catch(e) { console.error(e.message,e.where); process.exitCode=1; } finally { await db.close(); }
