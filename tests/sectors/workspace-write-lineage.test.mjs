import {readFile} from 'node:fs/promises';
import assert from 'node:assert/strict';
// Test-only engine. CI installs a pinned version outside the application dependencies.
const engine = process.env.PGLITE_MODULE || '/tmp/sector-test-engine/node_modules/@electric-sql/pglite/dist/index.js';
const {PGlite}=await import(engine);
const db=new PGlite();
let checks=0; let lineageBaseline; let lineageMetadata; let lookupBaseline;
await db.exec(await readFile(new URL('./workspace-fixture.sql',import.meta.url),'utf8'));
await db.exec(await readFile(new URL('../../supabase/migrations/20261001135844_sector_profile_grants_editor_v1.sql',import.meta.url),'utf8'));
try {
 await db.exec(await readFile(new URL('../../supabase/migrations/20261001171651_sector_workspace_isolation_v1.sql',import.meta.url),'utf8'));
 await db.exec(await readFile(new URL('../../supabase/migrations/20261001173446_sector_legacy_import_assignment_v1.sql',import.meta.url),'utf8'));
 // Reproduce the installed headerless boundary before upgrading, then restore identity.
 await db.exec("SELECT set_config('request.jwt.claim.sub','00000000-0000-0000-000000000002',false),set_config('request.jwt.claim.role','authenticated',false),set_config('request.headers','{}',false); SET ROLE authenticated");
 assert.equal((await db.query('SELECT fixture_aggregate()::int AS n')).rows[0].n,48); checks++;
 assert.equal((await db.query('SELECT fixture_scan_total()::int AS n')).rows[0].n,4); checks++;
 await db.exec("RESET ROLE; SELECT set_config('request.jwt.claim.sub','',false),set_config('request.jwt.claim.role','',false),set_config('request.headers','{}',false)");
 // Existing explicit classifications and timestamps must remain byte-for-byte intact.
 await db.exec("UPDATE private.ws_ownership SET source='request' WHERE relation_name='production_lots'");
 const ownership = (await db.query('SELECT * FROM private.ws_ownership ORDER BY relation_name,resource_id')).rows;
 const snapshots = (await db.query('SELECT * FROM private.ws_rollback_functions ORDER BY signature')).rows;
 const scans = (await db.query('SELECT * FROM public.shipment_scans ORDER BY id')).rows;
 const metadata = (await db.query("SELECT proname,proowner,proacl,proconfig,prosecdef FROM pg_proc WHERE proname IN('ws_matches_in_sector','ws_guard_write') ORDER BY proname")).rows;
 const recalculation = (await db.query("SELECT md5(pg_get_functiondef('public.recalculate_replacement_lot_v2(uuid)'::regprocedure)) AS hash")).rows;
 await db.exec(await readFile(new URL('../../supabase/migrations/20261002130410_sector_workspace_review_guards.sql',import.meta.url),'utf8'));
 assert.deepEqual((await db.query("SELECT * FROM private.ws_ownership WHERE relation_name<>'shipment_scans' ORDER BY relation_name,resource_id")).rows,ownership); checks++;
 for (const row of snapshots) assert.deepEqual((await db.query('SELECT * FROM private.ws_rollback_functions WHERE signature=$1',[row.signature])).rows,[row]); checks++;
 assert.deepEqual((await db.query('SELECT * FROM public.shipment_scans ORDER BY id')).rows,scans); checks++;
 assert.deepEqual((await db.query("SELECT proname,proowner,proacl,proconfig,prosecdef FROM pg_proc WHERE proname IN('ws_matches_in_sector','ws_guard_write') ORDER BY proname")).rows,metadata); checks++;
 assert.deepEqual((await db.query("SELECT md5(pg_get_functiondef('public.recalculate_replacement_lot_v2(uuid)'::regprocedure)) AS hash")).rows,recalculation); checks++;
 await db.exec(await readFile(new URL('../../supabase/migrations/20261012013020_workspace_read_scope_performance.sql',import.meta.url),'utf8'));
 const latencyMigration=await readFile(new URL('../../supabase/migrations/20261013163500_collection_receipts_point_resolution.sql',import.meta.url),'utf8');
 await db.exec(latencyMigration.match(/\$definition2\$([\s\S]*?)\$definition2\$/)[1]);
 lineageBaseline=(await db.query("SELECT pg_get_functiondef('private.ws_guard_write()'::regprocedure) AS body")).rows[0].body;
 lineageMetadata=(await db.query("SELECT proowner,proacl,proconfig,prosecdef FROM pg_proc WHERE oid='private.ws_guard_write()'::regprocedure")).rows;
 await db.exec(await readFile(new URL('../../supabase/migrations/20261014163846_workspace_write_lineage_reuse.sql',import.meta.url),'utf8'));
 assert.deepEqual((await db.query("SELECT proowner,proacl,proconfig,prosecdef FROM pg_proc WHERE oid='private.ws_guard_write()'::regprocedure")).rows,lineageMetadata);checks++;
 // Reapplication must retain the captured baseline and current function.
 await db.exec(await readFile(new URL('../../supabase/migrations/20261014163846_workspace_write_lineage_reuse.sql',import.meta.url),'utf8'));checks++;
 lookupBaseline=(await db.query("SELECT pg_get_functiondef('private.ws_guard_write()'::regprocedure) AS body")).rows[0].body;
 assert.equal((await db.query("SELECT md5(pg_get_functiondef('private.ws_guard_write()'::regprocedure)) AS hash")).rows[0].hash,'3f91ca77e046ea05569049783a390cd2');checks++;
 const lookupMigration=await readFile(new URL('../../supabase/migrations/20261017025128_workspace_write_lookup_collation.sql',import.meta.url),'utf8');
 await db.exec(lookupMigration);await db.exec(lookupMigration);
 assert.deepEqual((await db.query("SELECT proowner,proacl,proconfig,prosecdef FROM pg_proc WHERE oid='private.ws_guard_write()'::regprocedure")).rows,lineageMetadata);checks++;
 assert.equal((await db.query("SELECT md5(pg_get_functiondef('private.ws_guard_write()'::regprocedure)) AS hash")).rows[0].hash,'d6aa69421e6923596647bf7c29e407cf');checks++;




}
catch(e) { console.error('MIGRATION FAILED',e.message,e.where,e.detail,e.position); await db.close(); process.exit(1); }
const read=async(q)=> (await db.query(q)).rows;
const eq=async(q,expected)=>{assert.deepEqual(await read(q),expected);checks++;};
const scope=async(id,uid='00000000-0000-0000-0000-000000000001')=>{
 await db.exec(`RESET ROLE; SELECT set_config('request.jwt.claim.sub','${uid}',false),set_config('request.jwt.claim.role','authenticated',false),set_config('request.headers','{"x-client-info":"acprod-workspace/1/${id}"}',false); SET ROLE authenticated;`);
};
const denied=async(fn)=>{let ok=false;try{await fn();}catch(e){ok=e.code==='42501';}assert.ok(ok,'expected scoped denial');checks++;};
try {
 await db.exec(await readFile(new URL('../../supabase/changes/replacement_recalculation_acl.sql',import.meta.url),'utf8'));
 await eq('SELECT count(*)::int AS n FROM public.production_stage_readings',[{n:2}]);
 await scope('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa');
 await eq('SELECT order_number FROM public.production_orders ORDER BY order_number',[{order_number:'LSM-1'}]);
 await eq('SELECT piece_code FROM public.production_pieces',[{piece_code:'00000001'}]);
 await eq('SELECT count(*)::int AS n FROM public.v_customer_cover_summary',[{n:0}]);
 await eq("SELECT private.sector_can_read_cell('Corte CS') AS allowed",[{allowed:false}]);
 await denied(()=>db.exec("INSERT INTO production_lots(order_id,lot_code,current_cell) VALUES('20000000-0000-0000-0000-000000000003','UNASSIGNED','Corte LSM')"));
 await denied(()=>db.exec("UPDATE production_stage_readings SET cell_name='Corte CS' WHERE cell_name='Corte LSM'"));
 await eq("SELECT count(*)::int AS n FROM information_schema.role_routine_grants WHERE grantee='anon' AND routine_name LIKE 'ws_%'",[{n:0}]);
 await eq('SELECT fixture_aggregate()::int AS n',[{n:11}]);
 await eq('SELECT fixture_view_total()::int AS n',[{n:11}]);
 await eq('SELECT lot_code FROM fixture_lots()',[{lot_code:'LSM-LOT'}]);
 await eq('SELECT file_name FROM backup_files',[{file_name:'LSM.json'}]);
 await denied(()=>db.exec("INSERT INTO production_stage_readings(lot_id,cell_name,quantity) VALUES('30000000-0000-0000-0000-000000000002','Corte LSM',999)"));
 await db.exec("SELECT fixture_new_order('NEW-LSM')");
 await eq("SELECT count(*)::int AS n FROM production_orders WHERE order_number='NEW-LSM'",[{n:1}]);
 await db.exec("SELECT fixture_new_hierarchy('NEW-LSM-HIERARCHY')");
 await eq("SELECT count(*)::int AS n FROM production_lots WHERE lot_code='NEW-LSM-HIERARCHY'",[{n:1}]);
 await scope('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb');
 await eq('SELECT order_number FROM public.production_orders',[{order_number:'CS-1'}]);
 await eq('SELECT fixture_aggregate()::int AS n',[{n:37}]);
 await eq('SELECT fixture_view_total()::int AS n',[{n:37}]);
 await scope('cccccccc-cccc-cccc-cccc-cccccccccccc');
 await eq('SELECT count(*)::int AS n FROM public.production_orders',[{n:0}]);
 await eq('SELECT fixture_aggregate()::int AS n',[{n:0}]);
 await eq('SELECT count(*)::int AS n FROM public.v_customer_cover_summary',[{n:0}]);
 await db.exec("RESET ROLE; SELECT set_config('request.headers','{\"x-client-info\":\"acprod-workspace/1/not-a-uuid\"}',false); SET ROLE authenticated;");
 await denied(()=>db.query('SELECT fixture_aggregate()'));
 await scope('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb','00000000-0000-0000-0000-000000000002');
 await denied(()=>db.query('SELECT * FROM public.production_orders'));
 await denied(()=>db.query('SELECT fixture_aggregate()'));
 await scope('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa','00000000-0000-0000-0000-000000000002');
 await eq('SELECT fixture_aggregate()::int AS n',[{n:11}]);
 await eq('SELECT scan_code FROM shipment_scans',[{scan_code:'LSM-SCAN'}]);
 await eq('SELECT fixture_scan_total()::int AS n',[{n:1}]);
 await denied(()=>db.query("SELECT set_profile_sector_access_v1('00000000-0000-0000-0000-000000000004',ARRAY['aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa']::uuid[],'revision')"));
 await eq('SELECT reason FROM workday_calendar ORDER BY reason',[{reason:'Feriado compartilhado'},{reason:'Parada LSM'}]);
 await db.exec("UPDATE workday_calendar SET reason=reason WHERE cell IS NULL");checks++;
 await denied(()=>db.query("SELECT recalculate_replacement_lot_v2('30000000-0000-0000-0000-000000000001')"));
 await eq("SELECT (fixture_station_completion('30000000-0000-0000-0000-000000000001')->>'success')::boolean AS success",[{success:true}]);
 // Removing or forging selection cannot expand the user's real grants.
 for(const marker of ['{}','{"x-client-info":"unrelated-client"}']) {
   await db.exec(`SELECT set_config('request.headers','${marker}',false)`);
   await eq('SELECT order_number FROM production_orders',[{order_number:'LSM-1'},{order_number:'NEW-LSM'},{order_number:'NEW-LSM-HIERARCHY'}]);
   await eq('SELECT fixture_aggregate()::int AS n',[{n:11}]);
   await eq('SELECT scan_code FROM shipment_scans',[{scan_code:'LSM-SCAN'}]);
 await eq('SELECT fixture_scan_total()::int AS n',[{n:1}]);
   await db.exec("UPDATE operators SET name=name WHERE id='60000000-0000-0000-0000-000000000001'");checks++;
   await denied(()=>db.exec("SELECT fixture_mutate_lot('30000000-0000-0000-0000-000000000002')"));
   await denied(()=>db.exec("INSERT INTO shipment_scans(shipment_id,scan_code) VALUES('50000000-0000-0000-0000-000000000002','FORBIDDEN')"));
   await denied(()=>db.exec("INSERT INTO shipment_scans(shipment_id,piece_id,scan_code) VALUES('50000000-0000-0000-0000-000000000003','40000000-0000-0000-0000-000000000001','UNASSIGNED')"));
 }
 await db.exec("SELECT set_config('request.headers','{\"x-client-info\":\"acprod-workspace/1/not-a-uuid\"}',false)");
 await denied(()=>db.query('SELECT fixture_aggregate()'));
 await db.exec("SELECT set_config('request.headers','{}',false)");
 await db.exec("SELECT set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000004',false)");
 await denied(()=>db.exec("UPDATE production_lots SET current_cell='Corte CS' WHERE id='30000000-0000-0000-0000-000000000001'"));
 await db.exec("SELECT set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000002',false)");
 await db.exec("RESET ROLE; UPDATE public.profiles SET active=false WHERE id='00000000-0000-0000-0000-000000000002'; SET ROLE authenticated;");
 await eq('SELECT fixture_aggregate()::int AS n',[{n:0}]);
 await denied(()=>db.exec("SELECT fixture_mutate_lot('30000000-0000-0000-0000-000000000001')"));
 await db.exec("RESET ROLE; SELECT set_config('request.jwt.claim.sub','',false),set_config('request.jwt.claim.role','service_role',false),set_config('request.headers','{}',false); SET ROLE service_role;");
 await eq('SELECT fixture_aggregate()::int AS n',[{n:48}]);
 await db.exec("UPDATE production_lots SET lot_code=lot_code WHERE id='30000000-0000-0000-0000-000000000002'"); checks++;
 await db.exec("RESET ROLE; SELECT set_config('request.headers','{}',false),set_config('request.jwt.claim.sub','',false),set_config('request.jwt.claim.role','',false);");
 await eq('SELECT count(*)::int AS n,sum(quantity)::int AS total FROM public.production_stage_readings',[{n:2,total:48}]);
 await scope('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa');
 await db.exec("SELECT set_config('request.headers','{}',false)");
 const profile='00000000-0000-0000-0000-000000000004';
 const access=async()=> (await db.query('SELECT get_profile_sector_access_v1($1) AS data',[profile])).rows[0].data;
 const before=await access();
 const updated=(await db.query('SELECT set_profile_sector_access_v1($1,$2::uuid[],$3) AS data',[profile,['aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'],before.revision])).rows[0].data;
 assert.deepEqual(updated.sector_ids,['aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa']);checks++;
 await assert.rejects(db.query('SELECT set_profile_sector_access_v1($1,$2::uuid[],$3)',[profile,before.sector_ids,before.revision]),e=>e.code==='40001');checks++;
 await db.exec("SELECT set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000004',false)");
 await denied(()=>db.query("SELECT get_active_sector_context_v1('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb')"));
 await db.exec("RESET ROLE; SELECT set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000001',false); SET ROLE authenticated");
 await db.query('SELECT set_profile_sector_access_v1($1,$2::uuid[],$3)',[profile,before.sector_ids,(await access()).revision]);checks++;
 await db.exec("RESET ROLE; SELECT set_config('request.headers','{}',false),set_config('request.jwt.claim.sub','',false),set_config('request.jwt.claim.role','',false)");

 await db.exec(await readFile(new URL('../../supabase/rollbacks/20261017025128_workspace_write_lookup_collation.sql',import.meta.url),'utf8'));
 assert.equal((await db.query("SELECT pg_get_functiondef('private.ws_guard_write()'::regprocedure) AS body")).rows[0].body,lookupBaseline);checks++;
 await db.exec(await readFile(new URL('../../supabase/changes/rollback_workspace_write_lineage_reuse.sql',import.meta.url),'utf8'));
 assert.equal((await db.query("SELECT pg_get_functiondef('private.ws_guard_write()'::regprocedure) AS body")).rows[0].body,lineageBaseline);checks++;
 assert.deepEqual((await db.query("SELECT proowner,proacl,proconfig,prosecdef FROM pg_proc WHERE oid='private.ws_guard_write()'::regprocedure")).rows,lineageMetadata);checks++;
 const originals=(await db.query('SELECT signature,definition FROM private.ws_rollback_functions ORDER BY signature')).rows;
 await db.exec(await readFile(new URL('../../supabase/changes/rollback_sector_workspace_isolation.sql',import.meta.url),'utf8'));
 for(const original of originals) {
   const actual=(await db.query('SELECT pg_get_functiondef($1::regprocedure) AS definition',[original.signature])).rows[0].definition;
   assert.equal(actual,original.definition);checks++;
 }
 await eq('SELECT count(*)::int AS n,sum(quantity)::int AS total FROM public.production_stage_readings',[{n:2,total:48}]);
 await eq("SELECT has_function_privilege('authenticated','public.recalculate_replacement_lot_v2(uuid)','EXECUTE') AS allowed",[{allowed:false}]);
 console.log(JSON.stringify({status:'passed',checks,production_fixture_preserved:true,installed_upgrade_path:true,lineage_resolution_reused:true,exact_lineage_rollback:true,original_headerless_bypass_reproduced:true,ownership_and_rollback_snapshots_preserved:true}));
} finally { await db.close(); }
