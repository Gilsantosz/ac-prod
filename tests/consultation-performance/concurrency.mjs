// Real PostgreSQL sessions; exclusively disposable localhost data. The current
// import/deletion functions are captured verbatim. Auth, ownership enrollment
// and cover generation use explicit test boundaries, not production credentials.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readdir, writeFile } from 'node:fs/promises';
import { setup, read, migrationNames, actor, owner, family, id, rpc, value, SECTOR } from '../admin-batch-completion/setup.mjs';
import { installPerformance } from '../admin-batch-completion/performance-install.mjs';

if (process.env.LEOFLOW_DISPOSABLE_POSTGRES !== '1' || !process.env.LEOFLOW_POSTGRES_DRIVER) throw new Error('Requires disposable localhost PostgreSQL and an explicit pg driver path');
const { Client } = createRequire(process.env.LEOFLOW_POSTGRES_DRIVER)('pg');
const config = { host: '127.0.0.1', port: 54737, user: 'postgres', database: 'leoflow_concurrency_disposable' };
const clients = [];
async function connection() {
  const client = new Client(config); await client.connect(); clients.push(client);
  return { query: (sql, args) => client.query(sql, args), exec: sql => client.query(sql.replace(/CREATE ROLE (authenticated|anon|service_role)([^;]*);/gi, 'DO $role$ BEGIN CREATE ROLE $1$2; EXCEPTION WHEN duplicate_object THEN NULL; END $role$;')) };
}
const quote = name => '"'+name.replaceAll('"','""')+'"';
const results = [];
const timed = async (name, task) => { const started = performance.now(); try { const result = await task(); results.push({ name, ms: Math.round(performance.now()-started), success: true }); return result; } catch(error) { results.push({name,success:false,error:error.message,code:error.code});throw error; } };
try {
  const db = await connection(); await setup(db);
  for (const name of migrationNames) await db.exec(await read(`supabase/migrations/${name}`));
  // Add only schema columns/dependencies from the existing captured deletion
  // fixture. Keep the richer admin-completion schema for overlapping tables.
  const dependency = await read('tests/import-deletion/fixtures/dependency-schema.sql');
  await db.exec('CREATE SCHEMA compat;CREATE SCHEMA IF NOT EXISTS storage');
  const tables = [...dependency.matchAll(/CREATE TABLE "(public|private|storage)"\."([^"]+)"\([\s\S]*?\);/g)];
  for (const [,schema,table] of tables) {
    const statement = tables.find(m => m[1]===schema&&m[2]===table)[0];
    // Use an isolated namespace to let PostgreSQL parse the captured column types.
    await db.exec(statement.replace(`"${schema}"."${table}"`,`compat.${quote(table)}`).replace(/REFERENCES[\s\S]*?(?=,\n|\n\);)/g,''));
    const exists = await value(db, 'SELECT to_regclass($1)', [`${schema}.${table}`]);
    if (!exists) await db.exec(`CREATE TABLE ${quote(schema)}.${quote(table)}(LIKE compat.${quote(table)} INCLUDING ALL)`);
    const columns = (await db.query(`SELECT a.attname,format_type(a.atttypid,a.atttypmod) type,pg_get_expr(d.adbin,d.adrelid) default_value FROM pg_attribute a LEFT JOIN pg_attrdef d ON d.adrelid=a.attrelid AND d.adnum=a.attnum WHERE a.attrelid=$1::regclass AND a.attnum>0 AND NOT a.attisdropped`,[`compat.${table}`])).rows;
    for (const col of columns) await db.exec(`ALTER TABLE ${quote(schema)}.${quote(table)} ADD COLUMN IF NOT EXISTS ${quote(col.attname)} ${col.type}${col.default_value?' DEFAULT '+col.default_value:''}`);
  }
  const consultationSource = await read('src/lib/orderConsultationService.js');
  for(const [table,key] of [['production_pieces','PIECE'],['production_lots','LOT'],['production_orders','ORDER'],['promob_import_batches','BATCH']]) {
    const columns=consultationSource.match(new RegExp(`const ${key}='([^']+)';`))[1].split(',pcp_item:')[0].split(',');
    for(const col of columns) {
      const type=col==='id'||col.endsWith('_id')?'uuid':col.startsWith('is_')||col.startsWith('requires_')||['manual_joinery','production_archived'].includes(col)?'boolean':['route_steps','completed_steps'].includes(col)?'text[]':['length','width','height','thickness','quantity','sequence_number','total_in_lot'].includes(col)?'numeric':col.endsWith('_at')?'timestamptz':'text';
      await db.exec(`ALTER TABLE public.${table} ADD COLUMN IF NOT EXISTS ${quote(col)} ${type}`);
    }
  }
  // Ownership is text in the current production schema. Adapt the captured test
  // boundary, not the functions being tested, to the present catalog contract.
  const ownershipHelpers = (await db.query("SELECT pg_get_functiondef(oid) definition FROM pg_proc WHERE pronamespace='private'::regnamespace AND proname IN('ws_matches','ws_matches_in_sector','ws_infer_sector','ws_guard_write')")).rows;
  await db.exec('ALTER TABLE private.ws_ownership ALTER COLUMN resource_id TYPE text USING resource_id::text');
  for (const { definition } of ownershipHelpers) await db.exec(definition.replace(/\((p_row|row_data)->>'id'\)::uuid/g,"($1->>'id')").replace(/coalesce\(p_row->>'original_piece_id',p_row->>'piece_id'\)::uuid/g,"coalesce(p_row->>'original_piece_id',p_row->>'piece_id')").replace(/\(p_row->>'(pcp_import_batch_id|lot_id)'\)::uuid/g,"(p_row->>'$1')"));
  await db.exec(`CREATE FUNCTION private.test_enroll() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$BEGIN INSERT INTO private.ws_ownership(relation_name,resource_id,sector_id) VALUES(TG_TABLE_NAME,NEW.id::text,private.ws_requested_sector()) ON CONFLICT DO NOTHING;RETURN NEW;END$$;
    CREATE FUNCTION public.create_customer_covers_for_batch(uuid) RETURNS void LANGUAGE sql AS $$SELECT$$;`);
  for (const table of ['production_orders','production_lots','production_pieces','production_lot_items','promob_import_batches','pcp_import_rows']) {
    const columns = (await db.query('SELECT attname FROM pg_attribute WHERE attrelid=$1::regclass AND attnum>0 AND NOT attisdropped ORDER BY attnum',[`public.${table}`])).rows.map(x=>x.attname);
    const existing = await value(db, 'SELECT to_regclass($1)', [`sector_workspace.${table}`]);
    const oldColumns = existing ? (await db.query('SELECT attname FROM pg_attribute WHERE attrelid=$1::regclass AND attnum>0 AND NOT attisdropped ORDER BY attnum',[`sector_workspace.${table}`])).rows.map(x=>x.attname) : [];
    const projection = [...oldColumns,...columns.filter(c=>!oldColumns.includes(c))].map(c=>'r.'+quote(c)).join(',');
    await db.exec(`CREATE OR REPLACE VIEW sector_workspace.${table} WITH(security_invoker=true) AS SELECT ${projection} FROM public.${table} r WHERE private.ws_matches_in_sector(private.ws_requested_sector(),'${table}',to_jsonb(r));GRANT SELECT ON sector_workspace.${table},public.${table} TO authenticated`);
    await db.exec(`CREATE TRIGGER test_enroll AFTER INSERT ON public.${table} FOR EACH ROW EXECUTE FUNCTION private.test_enroll()`);
  }
  await db.exec(await read('tests/import-deletion/fixtures/delete-promob-production.sql'));
  // The preceding fixture establishes the table/function baseline expected by
  // the real guarded atomic-deletion migration and receipt installation.
  await db.exec('REVOKE ALL ON FUNCTION public.delete_promob_import_batch(uuid) FROM PUBLIC;GRANT EXECUTE ON FUNCTION public.delete_promob_import_batch(uuid) TO authenticated,service_role');
  await db.exec(await read('supabase/migrations/20261018062119_pcp_import_deletion_indexed_atomic.sql'));
  await db.exec(await read('tests/pcp-machining/fixtures/route-before.sql'));
  const machiningName=(await readdir(new URL('../../supabase/migrations/',import.meta.url))).find(n=>n.endsWith('_pcp_machining_columns_pq.sql'));
  const machiningSource=await read(`supabase/migrations/${machiningName}`);
  await db.exec(machiningSource.slice(machiningSource.indexOf('CREATE OR REPLACE FUNCTION private.pcp_machining_payload_v1'),machiningSource.indexOf('CREATE TABLE')));
  await db.exec(await read('tests/consultation-performance/fixtures/commit-current.sql'));
  await db.exec(await read('tests/consultation-performance/fixtures/delete-current.sql'));
  assert.equal(await value(db,"SELECT md5(prosrc) FROM pg_proc WHERE oid='public.commit_pcp_import(uuid,text,text,text,text,text,integer,jsonb,boolean)'::regprocedure"),'dba947837c73c736be4baeb4f5738640');
  assert.equal(await value(db,"SELECT md5(prosrc) FROM pg_proc WHERE oid='public.delete_promob_import_batch(uuid)'::regprocedure"),'0659d14679edd5db978c5be2adab97ea');
  await db.exec('CREATE UNIQUE INDEX test_order_code ON public.production_orders(order_code);CREATE UNIQUE INDEX test_piece_uid ON public.production_pieces(piece_uid);CREATE UNIQUE INDEX IF NOT EXISTS test_pcp_row ON public.pcp_import_rows(batch_id,row_number)');
  await installPerformance(db);
  await db.exec(await read('supabase/migrations/20261027210503_completion_replacement_lookup_index.sql'));
  await db.exec(`CREATE OR REPLACE FUNCTION public.can_view_order_consultation() RETURNS boolean LANGUAGE sql STABLE AS $$SELECT auth.uid() IS NOT NULL AND private.sector_can_read(private.ws_requested_sector())$$;`);
  await actor(db); await owner(db);
  await db.exec(`UPDATE public.profiles SET permissions=permissions||'{"manage_pcp":true,"view_pcp":true}'::jsonb WHERE role='admin'`);
  const queried = await family(db, 610, 2716), removed = await family(db, 620, 1500), imported = await family(db, 630, 0), completed = await family(db, 640, 200);
  await db.query("UPDATE promob_import_batches SET status='pending' WHERE id=$1",[imported.batch]);
  await db.exec('ANALYZE');
  const sessions = await Promise.all(Array.from({length:5},connection));
  for(const client of sessions) { await actor(client); await client.exec("SET statement_timeout='8s'"); }
  const p = await rpc(sessions[4],'preview_admin_batch_completion_v1',[completed.batch]);
  await rpc(sessions[4],'confirm_admin_batch_completion_v1',[p.job_id,p.fingerprint,'Teste sintético simultâneo de encerramento.',p.confirmation_text]);
  let release; const gate = new Promise(resolve=>{release=resolve;});
  const run = (name,fn) => (async()=>{await gate;return timed(name,fn);})();
  const tasks = [
    run('consulta_2716',async()=>{const d=await rpc(sessions[0],'get_general_lot_consultation_v1',[queried.batch]);assert.equal(d.piece_count,2716);}),
    run('detalhes_2716',async()=>{const rows=(await sessions[1].query('SELECT id,status,route_steps,completed_steps FROM public.production_pieces WHERE lot_id=$1',[queried.lot])).rows;assert.equal(rows.length,2716);}),
    run('exclusao_1500',async()=>{const d=await rpc(sessions[2],'delete_promob_import_batch',[removed.batch]);assert.equal(d.mode,'hard_deleted');assert.equal(d.deleted_pieces,1500);}),
    run('importacao_200',async()=>{for(let offset=0;offset<200;offset+=50){const rows=Array.from({length:50},(_,j)=>({row_number:offset+j+1,generalLotCode:'TEST-630',clientLotCode:'CONCURRENT-IMPORT',orderCode:'CONCURRENT-IMPORT',customer:'SYNTHETIC',pieceCode:`ITEM-${offset+j}`,pieceName:'Lateral sintética',barcode:`CONCURRENT-${offset+j}`,physicalBarcode:`CONCURRENT-${offset+j}`,route:'CORTAR-BORDEAR',quantity:1,sourceFormat:'csv'}));const r=await rpc(sessions[3],'commit_pcp_import',[imported.batch,'CONCURRENT-IMPORT','CONCURRENT-IMPORT','SYNTHETIC','SYNTHETIC','pcp_promob_semicolon_v2',2,JSON.stringify(rows),offset===150]);assert.equal(r.success,true);}}),
    run('baixa_200',async()=>{let current=p;for(let i=0;i<30&&current.state!=='completed';i++)current=await rpc(sessions[4],'apply_admin_batch_completion_chunk_v1',[p.job_id]);assert.equal(current.state,'completed');assert.equal(current.processed,200);}),
  ];
  release(); const outcomes=await Promise.allSettled(tasks);
  if(outcomes.some(x=>x.status==='rejected')) {console.error(JSON.stringify(results));throw outcomes.find(x=>x.status==='rejected').reason;}
  await owner(db);
  assert.equal(await value(db,'SELECT count(*)::int FROM production_pieces WHERE pcp_import_batch_id=$1',[imported.batch]),200);
  assert.equal(await value(db,'SELECT count(*)::int FROM production_pieces WHERE pcp_import_batch_id=$1',[queried.batch]),2716);
  assert.equal(await value(db,'SELECT count(*)::int FROM production_pieces WHERE pcp_import_batch_id=$1',[removed.batch]),0);
  assert.equal(await value(db,'SELECT count(*)::int FROM production_stage_readings'),0);
  // A writer on one batch must not lock ordinary MVCC reads of that batch.
  // The second writer must actually wait for the first; no mock promises.
  const blocker=await connection(), waiter=await connection(), reader=await connection();
  for(const client of [blocker,waiter,reader]) await actor(client);
  await blocker.exec('BEGIN');
  await blocker.query('SELECT id FROM public.promob_import_batches WHERE id=$1 FOR UPDATE',[queried.batch]);
  const waiterPid=await value(waiter,'SELECT pg_backend_pid()');
  const deleting=timed('exclusao_com_bloqueio_do_mesmo_lote',()=>rpc(waiter,'delete_promob_import_batch',[queried.batch]));
  let blocked=false;
  for(let n=0;n<100;n++) {
    blocked=await value(db,"SELECT wait_event_type='Lock' FROM pg_stat_activity WHERE pid=$1",[waiterPid]);
    if(blocked)break;
    await new Promise(resolve=>setTimeout(resolve,10));
  }
  assert.equal(blocked,true,'second mutation coordinates on the batch row lock');
  await timed('consulta_durante_exclusao_aguardando_lock',async()=>{
    const payload=await rpc(reader,'get_general_lot_consultation_v1',[queried.batch]);assert.equal(payload.piece_count,2716);
  });
  await blocker.exec('ROLLBACK');
  assert.equal((await deleting).mode,'hard_deleted');
  assert.equal(await value(db,'SELECT count(*)::int FROM production_pieces WHERE pcp_import_batch_id=$1',[imported.batch]),200,'unrelated imported batch survives the coordinated deletion');
  const report={status:'PASS',engine:await value(db,'SELECT version()'),sessions:5,synthetic:true,productionWrites:false,results,limitation:'Disposable localhost; actual functions and injected Auth/ownership boundaries; covers, gateway, Storage and sustained production capacity are not measured.'};
  if(process.env.LEOFLOW_CONCURRENCY_OUTPUT) await writeFile(process.env.LEOFLOW_CONCURRENCY_OUTPUT,JSON.stringify(report,null,2)+'\n');
  console.log(JSON.stringify(report,null,2));
} catch(error) {console.error({message:error.message,code:error.code,where:error.where,detail:error.detail});process.exitCode=1;} finally {await Promise.allSettled(clients.map(c=>c.end()));}
