import {readFile} from 'node:fs/promises';
import assert from 'node:assert/strict';
// Test-only engine. CI installs a pinned version outside the application dependencies.
const engine = process.env.PGLITE_MODULE || '/mnt/data/sector-work/db-engine/node_modules/@electric-sql/pglite/dist/index.js';
const {PGlite}=await import(engine);
const db=new PGlite();
await db.exec(await readFile(new URL('./workspace-fixture.sql',import.meta.url),'utf8'));
try { await db.exec(await readFile(new URL('../../supabase/changes/sector_workspace_isolation.sql',import.meta.url),'utf8')); }
catch(e) { console.error('MIGRATION FAILED',e.message,e.where,e.detail,e.position); await db.close(); process.exit(1); }
let checks=0;
const read=async(q)=> (await db.query(q)).rows;
const eq=async(q,expected)=>{assert.deepEqual(await read(q),expected);checks++;};
const scope=async(id,uid='00000000-0000-0000-0000-000000000001')=>{
 await db.exec(`RESET ROLE; SELECT set_config('request.jwt.claim.sub','${uid}',false),set_config('request.jwt.claim.role','authenticated',false),set_config('request.headers','{"x-client-info":"acprod-workspace/1/${id}"}',false); SET ROLE authenticated;`);
};
const denied=async(fn)=>{let ok=false;try{await fn();}catch(e){ok=e.code==='42501';}assert.ok(ok,'expected scoped denial');checks++;};
try {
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
 await db.exec("RESET ROLE; UPDATE public.profiles SET active=false WHERE id='00000000-0000-0000-0000-000000000002'; SET ROLE authenticated;");
 await denied(()=>db.query('SELECT fixture_aggregate()'));
 await db.exec("RESET ROLE; SELECT set_config('request.headers','{}',false),set_config('request.jwt.claim.sub','',false),set_config('request.jwt.claim.role','',false);");
 await eq('SELECT count(*)::int AS n,sum(quantity)::int AS total FROM public.production_stage_readings',[{n:2,total:48}]);
 console.log(JSON.stringify({status:'passed',checks,production_fixture_preserved:true}));
} finally { await db.close(); }
