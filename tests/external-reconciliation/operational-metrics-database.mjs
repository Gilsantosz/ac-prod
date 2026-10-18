import { readFile } from 'node:fs/promises';
import assert from 'node:assert/strict';
import { PGlite } from '@electric-sql/pglite';

// Local embedded PostgreSQL only. The actual captured metric/validator source
// and migration execute against a deliberately small authenticated sector fixture.
const db = new PGlite();
const root = new URL('../../', import.meta.url);
const read = path => readFile(new URL(path, root), 'utf8');
const id = n => `00000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
let checks = 0;
const check = async (label, fn) => { await fn(); checks++; console.log(`PASS ${label}`); };
const value = async (sql, params = []) => Object.values((await db.query(sql,params)).rows[0])[0];
const scope = async (sector = 1, user = 50) => {
  await db.exec('RESET ROLE');
  await db.query("SELECT set_config('test.sector',$1,false),set_config('request.jwt.claim.sub',$2,false),set_config('request.jwt.claim.role','authenticated',false)",[id(sector),user ? id(user) : '']);
  await db.exec('SET ROLE authenticated');
};
const metric = (stage = 'sorrento') => value('SELECT public.get_collection_route_stage_metrics($1,$2,$3)',[id(10),id(20),stage]);
const validate = (piece, stage = 'sorrento') => value('SELECT public.validar_fluxo_da_peca($1,$2)',[id(piece),stage]);
const metadata = async () => (await db.query(`SELECT p.oid::regprocedure::text signature,p.prosecdef,p.proowner,p.proacl,p.proconfig
 FROM pg_proc p WHERE p.oid IN ('public.get_collection_route_stage_metrics(uuid,uuid,text)'::regprocedure,
 'public.validar_fluxo_da_peca(uuid,text)'::regprocedure) ORDER BY 1`)).rows;
const expectDenied = async fn => {
  try { await fn(); assert.fail('Expected permission denial'); }
  catch (error) { assert.match(error.message,/permission denied/); }
};
try {
  await db.exec(`
    CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role BYPASSRLS;
    CREATE SCHEMA auth; CREATE SCHEMA private; CREATE SCHEMA extensions; CREATE SCHEMA sector_workspace;
    CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
    CREATE FUNCTION auth.role() RETURNS text LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('request.jwt.claim.role',true),'') $$;
    CREATE TABLE public.profiles(id uuid PRIMARY KEY, active boolean);
    INSERT INTO public.profiles VALUES('${id(50)}',true),('${id(51)}',false);
    CREATE FUNCTION private.ws_requested_sector() RETURNS uuid LANGUAGE sql STABLE AS $$SELECT nullif(current_setting('test.sector',true),'')::uuid$$;
    CREATE FUNCTION private.ws_matches_in_sector(selected uuid,relation_name text,row_data jsonb) RETURNS boolean LANGUAGE sql STABLE AS $$SELECT selected IS NOT NULL AND selected=(row_data->>'sector_id')::uuid$$;
    CREATE FUNCTION private.sector_can_read(selected uuid) RETURNS boolean LANGUAGE sql STABLE AS $$SELECT selected IN ('${id(1)}','${id(2)}')$$;
    CREATE FUNCTION public.can_view_order_consultation() RETURNS boolean LANGUAGE sql STABLE AS $$SELECT current_setting('test.consultation',true) IS DISTINCT FROM 'false'$$;
    CREATE FUNCTION public.has_permission(permission text) RETURNS boolean LANGUAGE sql STABLE AS $$SELECT permission='view_traceability' AND current_setting('test.traceability',true)='true'$$;
    CREATE TABLE public.production_pieces(
      id uuid PRIMARY KEY,sector_id uuid,lot_id uuid,production_order_id uuid,status text DEFAULT 'in_progress',
      replacement_status text DEFAULT 'none',rework_status text DEFAULT 'none',route_steps text[],completed_steps text[],
      original_piece_id uuid,is_replacement boolean DEFAULT false,is_active boolean DEFAULT true,pcp_import_batch_id uuid);
    CREATE TABLE public.production_lots(id uuid PRIMARY KEY,sector_id uuid,pcp_import_batch_id uuid,status text);
    CREATE TABLE public.production_orders(id uuid PRIMARY KEY,sector_id uuid,status text);
    CREATE TABLE public.production_routes(id uuid PRIMARY KEY,sector_id uuid,lot_id uuid,step_code text,step_order integer,required boolean);
    CREATE TABLE public.production_stage_readings(id uuid PRIMARY KEY,sector_id uuid,piece_id uuid,status text,step_name text);
    CREATE TABLE public.production_stage_policies(stage_code text,traceable_collection_required boolean);
    CREATE TABLE public.production_entries(id uuid PRIMARY KEY,produced integer);
    CREATE TABLE private.external_packaging_evidence(import_id uuid,piece_id uuid,step_code text,proven boolean,created_at timestamptz DEFAULT now(),
      PRIMARY KEY(import_id,piece_id,step_code));
    CREATE TABLE private.external_packaging_imports(id uuid PRIMARY KEY,batch_id uuid,sector_id uuid,file_name text,file_hash text,file_bytes bytea);
    CREATE TABLE private.external_packaging_decisions(id bigint PRIMARY KEY,import_id uuid,piece_id uuid,source_row integer,identifier text,source_machining text,match_method text,
      action text,route_prefix text[],processed boolean,processed_at timestamptz,result text,replacement_order_id uuid,before_state jsonb,apply_before_state jsonb,
      source_quantity integer,source_unit integer,match_context jsonb DEFAULT '{}'::jsonb);
    ALTER TABLE private.external_packaging_evidence ENABLE ROW LEVEL SECURITY;
    REVOKE ALL ON private.external_packaging_evidence FROM PUBLIC,anon,authenticated,service_role;
    CREATE FUNCTION public.normalize_route_step_code(input text) RETURNS text LANGUAGE sql IMMUTABLE AS $$SELECT nullif(lower(btrim(input)),'')$$;
    CREATE FUNCTION public.get_lot_route_stage_progress(uuid) RETURNS jsonb LANGUAGE sql STABLE AS $$SELECT coalesce(nullif(current_setting('test.route_progress',true),''),'{}')::jsonb$$;
  `);
  for (const table of ['production_pieces','production_lots','production_orders','production_routes','production_stage_readings']) {
    await db.exec(`ALTER TABLE public.${table} ENABLE ROW LEVEL SECURITY;
      CREATE POLICY selected_sector ON public.${table} FOR SELECT TO authenticated USING(
        auth.uid() IS NOT NULL AND sector_id=nullif(current_setting('test.sector',true),'')::uuid);
      CREATE VIEW sector_workspace.${table} WITH(security_barrier=true,security_invoker=true) AS
        SELECT * FROM public.${table} WHERE auth.uid() IS NOT NULL
          AND sector_id=nullif(current_setting('test.sector',true),'')::uuid;`);
  }
  await db.exec(`
    CREATE FUNCTION public.current_profile_readable_lot_ids() RETURNS SETOF uuid LANGUAGE sql STABLE AS $$
      SELECT id FROM sector_workspace.production_lots WHERE current_setting('test.readable_lot',true) IS DISTINCT FROM 'false'
    $$;
    CREATE FUNCTION public.collection_stage_members_for_scope(p_batch_id uuid,p_lot_id uuid,p_step_code text)
    RETURNS TABLE(id uuid,logical_piece_id uuid,status text,rework_status text,replacement_status text,is_replacement boolean)
    LANGUAGE sql STABLE AS $$
      SELECT p.id,coalesce(p.original_piece_id,p.id),p.status,p.rework_status,p.replacement_status,p.is_replacement
      FROM sector_workspace.production_pieces p JOIN sector_workspace.production_lots l ON l.id=p.lot_id
      WHERE coalesce(p.is_active,true) AND p.status NOT IN('cancelled','shipped')
        AND (p_batch_id IS NULL OR l.pcp_import_batch_id=p_batch_id)
        AND (p_lot_id IS NULL OR p.lot_id=p_lot_id) AND p_step_code=ANY(p.route_steps)
    $$;
    GRANT USAGE ON SCHEMA auth,private,sector_workspace TO authenticated,anon,service_role;
    GRANT SELECT ON ALL TABLES IN SCHEMA public,sector_workspace TO authenticated,service_role;
  `);
  await db.exec(await read('tests/external-reconciliation/fixtures/get_collection_route_stage_metrics.sql'));
  await db.exec(await read('tests/external-reconciliation/fixtures/validar_fluxo_da_peca.sql'));
  await db.exec(`REVOKE ALL ON FUNCTION public.get_collection_route_stage_metrics(uuid,uuid,text),
    public.validar_fluxo_da_peca(uuid,text) FROM PUBLIC;
    GRANT EXECUTE ON FUNCTION public.get_collection_route_stage_metrics(uuid,uuid,text),
    public.validar_fluxo_da_peca(uuid,text) TO authenticated,service_role;`);
  const beforeMetadata = await metadata();
  await db.query("INSERT INTO public.production_lots VALUES($1,$2,$3,'in_progress'),($4,$5,$6,'in_progress')",[id(20),id(1),id(10),id(21),id(2),id(11)]);
  await db.query("INSERT INTO public.production_orders VALUES($1,$2,'in_production'),($3,$4,'in_production')",[id(30),id(1),id(31),id(2)]);
  for (const [n,completed] of [[100,[]],[101,['sorrento']],[102,[]],[103,['cut']],[104,[]]]) {
    await db.query("INSERT INTO public.production_pieces(id,sector_id,lot_id,production_order_id,route_steps,completed_steps,original_piece_id,is_replacement) VALUES($1,$2,$3,$4,$5,$6,$7,$8)",
      [id(n),id(1),id(20),id(30),['cut','sorrento','packaging'],completed,n===104 ? id(101) : null,n===104]);
  }
  await db.query("INSERT INTO public.production_pieces(id,sector_id,lot_id,production_order_id,route_steps,completed_steps) VALUES($1,$2,$3,$4,$5,$6)",[id(200),id(2),id(21),id(31),['sorrento','packaging'],['sorrento']]);
  await db.query("INSERT INTO private.external_packaging_evidence(import_id,piece_id,step_code,proven) VALUES($1,$2,'sorrento',false),($1,$2,'packaging',true),($1,$3,'cut',false),($1,$4,'sorrento',false)",[id(70),id(101),id(103),id(200)]);
  await db.query("INSERT INTO public.production_stage_readings VALUES($1,$2,$3,'approved','sorrento')",[id(80),id(1),id(102)]);
  await db.exec(`UPDATE public.production_pieces SET pcp_import_batch_id=CASE WHEN sector_id='${id(1)}' THEN '${id(10)}'::uuid ELSE '${id(11)}'::uuid END;
    INSERT INTO private.external_packaging_imports VALUES('${id(70)}','${id(10)}','${id(1)}','faltantes-antigo.csv','sha256-preservado',decode('707269766174652d6279746573','hex')),
      ('${id(71)}','${id(11)}','${id(2)}','outro-setor.csv','hash-outro-setor',decode('707269766174652d6279746573','hex'));
    INSERT INTO private.external_packaging_decisions(id,import_id,piece_id,source_row,action,route_prefix,processed,processed_at,result,replacement_order_id) VALUES
      (1,'${id(70)}','${id(101)}',NULL,'complete',ARRAY['cut','sorrento','packaging'],true,'2026-10-17T20:00:00Z','externally_completed',NULL),
      (2,'${id(70)}','${id(103)}',3,'missing',ARRAY['cut','sorrento','packaging'],true,'2026-10-17T20:00:01Z','replacement_existing','${id(90)}'),
      (3,'${id(70)}','${id(100)}',4,'missing',ARRAY['cut','sorrento','packaging'],false,NULL,NULL,NULL),
      (4,'${id(71)}','${id(200)}',NULL,'complete',ARRAY['sorrento','packaging'],true,'2026-10-17T20:00:00Z','externally_completed',NULL);
  `);
  await db.exec(await read('supabase/migrations/20261017202313_external_packaging_operational_metrics.sql'));
  const originalHistoryHash=await value("SELECT md5(pg_get_functiondef('private.external_packaging_history_v1(uuid,uuid)'::regprocedure))");
  const originalValidatorHash=await value("SELECT md5(pg_get_functiondef('public.validar_fluxo_da_peca(uuid,text)'::regprocedure))");
  await db.exec(await read('supabase/migrations/20261018044057_external_packaging_group_history.sql'));
  const patchedDefinitions=(await db.query("SELECT p.oid::regprocedure::text signature,md5(pg_get_functiondef(p.oid)) definition_md5 FROM pg_proc p WHERE p.oid IN ('public.get_collection_route_stage_metrics(uuid,uuid,text)'::regprocedure,'public.validar_fluxo_da_peca(uuid,text)'::regprocedure) ORDER BY 1")).rows;
  console.log(JSON.stringify({patchedDefinitions}));

  await check('migration preserves invoker/definer, ownership, ACL and configured search paths', async () => {
    assert.deepEqual(await metadata(),beforeMetadata);
  });
  await check('special stage includes canonical external completion and real scans exactly once per logical piece', async () => {
    await scope();
    const result=await metric();
    assert.equal(result.expected,4); assert.equal(result.approved,2); assert.equal(result.pending,2);
  });
  await check('external duplicates identify source without creating readings or production entries', async () => {
    const result=await validate(101);
    assert.equal(result.success,true); assert.equal(result.status,'duplicated');
    assert.match(result.message,/conciliação externa/);
    assert.equal(await value('SELECT count(*) FROM public.production_stage_readings'),1);
    assert.equal(await value('SELECT count(*) FROM public.production_entries'),0);
  });
  await check('other-stage evidence does not claim a target stage and real duplicates keep original message', async () => {
    const next=await validate(103); assert.equal(next.status,'approved'); assert.doesNotMatch(next.message,/conciliação externa/);
    await db.exec('RESET ROLE');
    await db.query("UPDATE public.production_pieces SET completed_steps=ARRAY['sorrento']::text[] WHERE id=$1",[id(102)]);
    await scope();
    const real=await validate(102); assert.equal(real.status,'duplicated'); assert.match(real.message,/processada e aprovada/);
  });
  await check('blocked lot, closed order, cancelled piece and pending rework remain blocking', async () => {
    for (const [table,column,n,state] of [['production_lots','status',20,'blocked'],['production_orders','status',30,'closed'],
      ['production_pieces','status',101,'cancelled'],['production_pieces','status',101,'rework_pending']]) {
      await db.exec('RESET ROLE'); await db.query(`UPDATE public.${table} SET ${column}=$1 WHERE id=$2`,[state,id(n)]);
      await scope(); const result=await validate(101); assert.equal(result.success,false); assert.notEqual(result.status,'duplicated');
      await db.exec('RESET ROLE'); await db.query(`UPDATE public.${table} SET ${column}=$1 WHERE id=$2`,[table==='production_orders' ? 'in_production' : 'in_progress',id(n)]);
    }
    await scope();
  });
  await check('main canonical stage projection retains original contract', async () => {
    await db.query("SELECT set_config('test.route_progress',$1,false)",[JSON.stringify({lot_stages:{[id(20)]:[{stage_code:'cut',required_pieces:4,effective_completed_pieces:3,remaining_pieces:1}]}})]);
    const result=await metric('cut'); assert.equal(result.expected,4); assert.equal(result.approved,3); assert.equal(result.pending,1);
  });
  await check('private evidence is not readable or writable by the caller', async () => {
    await expectDenied(()=>db.query('SELECT * FROM private.external_packaging_evidence'));
    await expectDenied(()=>db.query('DELETE FROM private.external_packaging_evidence'));
  });
  await check('boolean provenance and flow validation do not reveal another sector or absent identity', async () => {
    assert.equal(await value('SELECT private.has_external_packaging_evidence_v1($1,$2)',[id(200),'sorrento']),false);
    assert.equal((await validate(200)).success,false);
    await scope(2); assert.equal(await value('SELECT private.has_external_packaging_evidence_v1($1,$2)',[id(200),'sorrento']),true);
    assert.equal(await value('SELECT private.has_external_packaging_evidence_v1($1,$2)',[id(101),'sorrento']),false);
    await scope(1,null); assert.equal(await value('SELECT private.has_external_packaging_evidence_v1($1,$2)',[id(101),'sorrento']),false);
    await scope();
  });
  await check('anonymous role cannot call the private boolean helper', async () => {
    await db.exec('RESET ROLE;SET ROLE anon');
    await expectDenied(()=>db.query('SELECT private.has_external_packaging_evidence_v1($1,$2)',[id(101),'sorrento']));
    await expectDenied(()=>db.query('SELECT public.get_external_packaging_history_v1($1,NULL)',[id(101)]));
    await expectDenied(()=>db.query('SELECT private.external_packaging_history_v1($1,NULL)',[id(101)]));
    await scope();
  });
  await check('inactive profile and absent selected sector cannot inspect provenance', async () => {
    await scope(1,51);
    assert.equal(await value('SELECT private.has_external_packaging_evidence_v1($1,$2)',[id(101),'sorrento']),false);
    await scope();
    await db.query("SELECT set_config('test.sector','',false)");
    assert.equal(await value('SELECT private.has_external_packaging_evidence_v1($1,$2)',[id(101),'sorrento']),false);
    await scope();
  });
  await check('lot history contains processed external conclusions and replacement evidence without file bytes or fake scans', async () => {
    const events=await value('SELECT public.get_external_packaging_history_v1(NULL,$1)',[id(20)]);
    assert.equal(events.length,2);
    assert.deepEqual(events.map(event=>event.metadata.action),['complete','missing']);
    assert.equal(events[0].event_label,'Conclusão por conciliação externa');
    assert.deepEqual(events[0].metadata.inferred_stages,['cut','sorrento']);
    assert.equal(events[0].metadata.proven_stage,'packaging');
    assert.equal(events[0].metadata.source_row,null);
    assert.equal(events[1].metadata.proven_stage,null);
    assert.deepEqual(events[1].metadata.inferred_stages,[]);
    assert.equal(events[1].metadata.source_row,3);
    assert.match(events[1].notes,/reposição já existente mantida/);
    assert.ok(events.every(event=>event.event_type==='external_reconciliation' && event.quantity===0));
    assert.ok(!JSON.stringify(events).includes('file_bytes'));
    assert.equal(await value('SELECT count(*) FROM public.production_stage_readings'),1);
  });
  await check('piece history returns only its own external decision; cross-sector or unreadable lot fails explicitly', async () => {
    assert.equal((await value('SELECT public.get_external_packaging_history_v1($1,NULL)',[id(101)])).length,1);
    await assert.rejects(()=>value('SELECT public.get_external_packaging_history_v1($1,NULL)',[id(200)]),/Peça não disponível/);
    await db.query("SELECT set_config('test.readable_lot','false',false)");
    await assert.rejects(()=>value('SELECT public.get_external_packaging_history_v1(NULL,$1)',[id(20)]),/Lote não disponível/);
    await db.query("SELECT set_config('test.readable_lot','true',false)");
  });
  await check('history preserves prior stage facts and never claims an existing completion as a new external operation', async () => {
    await db.exec('RESET ROLE');
    await db.query("UPDATE private.external_packaging_decisions SET before_state=$1 WHERE id=1",[JSON.stringify({completed_steps:['cut']})]);
    await scope();
    let [event]=await value('SELECT public.get_external_packaging_history_v1($1,NULL)',[id(101)]);
    assert.deepEqual(event.metadata.inferred_stages,['sorrento']);
    assert.deepEqual(event.metadata.preserved_stages,['cut']);
    await db.exec('RESET ROLE');
    await db.query("UPDATE private.external_packaging_decisions SET apply_before_state=$1 WHERE id=1",[JSON.stringify({completed_steps:['cut','sorrento']})]);
    await scope();
    [event]=await value('SELECT public.get_external_packaging_history_v1($1,NULL)',[id(101)]);
    assert.deepEqual(event.metadata.inferred_stages,[]);
    assert.deepEqual(event.metadata.preserved_stages,['cut','sorrento']);
    await db.exec('RESET ROLE');
    await db.query("UPDATE private.external_packaging_decisions SET result='already_completed' WHERE id=1");
    await scope();
    [event]=await value('SELECT public.get_external_packaging_history_v1($1,NULL)',[id(101)]);
    assert.equal(event.event_label,'Conferência por conciliação externa');
    assert.equal(event.metadata.proven_stage,null);
    assert.deepEqual(event.metadata.inferred_stages,[]);
    assert.match(event.notes,/conclusão existente preservada/);
  });
  await check('history requires one target, active identity, selected sector and a permitted consultation or traceability page', async () => {
    await assert.rejects(()=>value('SELECT public.get_external_packaging_history_v1()'),/Informe uma peça/);
    await assert.rejects(()=>value('SELECT public.get_external_packaging_history_v1($1,$2)',[id(101),id(20)]),/Informe uma peça/);
    await db.query("SELECT set_config('test.consultation','false',false),set_config('test.traceability','false',false)");
    await assert.rejects(()=>value('SELECT public.get_external_packaging_history_v1($1,NULL)',[id(101)]),/Sem permissão/);
    await db.query("SELECT set_config('test.traceability','true',false)");
    assert.equal((await value('SELECT public.get_external_packaging_history_v1($1,NULL)',[id(101)])).length,1);
    await scope(1,51);
    await assert.rejects(()=>value('SELECT public.get_external_packaging_history_v1($1,NULL)',[id(101)]),/Sem permissão/);
    await scope();
    await db.query("SELECT set_config('test.consultation','true',false),set_config('test.sector','',false)");
    await assert.rejects(()=>value('SELECT public.get_external_packaging_history_v1($1,NULL)',[id(101)]),/Sem permissão/);
    await scope();
  });
  await check('quantity-group conclusions retain aggregate context but do not claim unit or packaging proof', async () => {
    await db.exec('RESET ROLE');
    for (const n of [300,301,302]) {
      await db.query("INSERT INTO public.production_pieces(id,sector_id,lot_id,production_order_id,route_steps,completed_steps,pcp_import_batch_id) VALUES($1,$2,$3,$4,$5,$6,$7)",
        [id(n),id(1),id(20),id(30),['cut','sorrento','packaging'],n===301 ? [] : ['cut','sorrento','packaging'],id(10)]);
    }
    const group={aggregate_packaging_proven:true,unit_identity_proven:false,group_key:'full-spec-sha256',group_population:10,group_missing_requested:3,allocation_order:'root_piece_id',source_quantity:3,source_unit:1,specification:{material:'MDF',route_steps:['cut','sorrento','packaging']}};
    for (const [decision,piece,action,method] of [[5,300,'complete','order_item_group'],[6,301,'missing','order_spec_group'],[7,302,'complete','order_item_group']]) {
      await db.query("INSERT INTO private.external_packaging_decisions(id,import_id,piece_id,source_row,action,route_prefix,processed,processed_at,result,match_method,source_quantity,source_unit,match_context,apply_before_state) VALUES($1,$2,$3,8,$4,$5,true,now(),$6,$7,3,1,$8,$9)",
        [decision,id(70),id(piece),action,['cut','sorrento','packaging'],action==='complete'?'externally_completed':'replacement_requested',method,JSON.stringify(group),JSON.stringify({completed_steps:piece===302?['cut','sorrento']:[]})]);
      if(action==='complete') for(const step of ['cut','sorrento','packaging']) await db.query("INSERT INTO private.external_packaging_evidence(import_id,piece_id,step_code,proven) VALUES($1,$2,$3,false)",[id(70),id(piece),step]);
    }
    await db.query("INSERT INTO public.production_stage_readings VALUES($1,$2,$3,'approved','sorrento')",[id(81),id(1),id(302)]);
    await scope();
    const [event]=await value('SELECT public.get_external_packaging_history_v1($1,NULL)',[id(300)]);
    assert.equal(event.event_label,'Conclusão por quantidade equivalente');
    assert.match(event.notes,/identidade unitária não comprovada/);
    assert.doesNotMatch(event.notes,/embalagem confirmada pela lista/);
    assert.equal(event.quantity,0);
    assert.equal(event.metadata.proven_stage,null);
    assert.deepEqual(event.metadata.inferred_stages,['cut','sorrento','packaging']);
    assert.equal(event.metadata.unit_identity_proven,false);
    assert.equal(event.metadata.aggregate_packaging_proven,true);
    assert.equal(event.metadata.group_population,10);
    assert.equal(event.metadata.group_missing_requested,3);
    assert.equal(event.metadata.source_quantity,3);
    assert.equal(event.metadata.source_unit,1);
    assert.deepEqual(event.metadata.match_context,group);
    const [missingEvent]=await value('SELECT public.get_external_packaging_history_v1($1,NULL)',[id(301)]);
    assert.equal(missingEvent.event_label,'Reposição por quantidade equivalente');
    assert.equal(missingEvent.metadata.proven_stage,null);
    assert.deepEqual(missingEvent.metadata.inferred_stages,[]);
    assert.match(missingEvent.notes,/quantidade faltante alocada ao grupo/i);
    assert.equal(await value('SELECT count(*) FROM public.production_entries'),0);
  });
  await check('later group duplicate requests explain logical identity while real approved readings retain priority', async () => {
    const duplicate=await validate(300);
    assert.equal(duplicate.status,'duplicated');
    assert.equal(duplicate.message,'Conciliação por quantidade; identidade unitária não comprovada. Revise a associação antes de registrar nova coleta.');
    const real=await validate(302);
    assert.equal(real.status,'duplicated');
    assert.match(real.message,/processada e aprovada/);
    assert.doesNotMatch(real.message,/quantidade|conciliação/);
    assert.equal(await value('SELECT count(*) FROM public.production_stage_readings'),2);
  });
  await check('group history preserves prior real stages and does not count an existing completion as a new conclusion', async () => {
    const [event]=await value('SELECT public.get_external_packaging_history_v1($1,NULL)',[id(302)]);
    assert.deepEqual(event.metadata.preserved_stages,['cut','sorrento']);
    assert.deepEqual(event.metadata.inferred_stages,['packaging']);
    await db.exec('RESET ROLE');
    await db.query("UPDATE private.external_packaging_decisions SET result='already_completed' WHERE id=7");
    await scope();
    const [existing]=await value('SELECT public.get_external_packaging_history_v1($1,NULL)',[id(302)]);
    assert.equal(existing.event_label,'Conferência por quantidade equivalente');
    assert.deepEqual(existing.metadata.inferred_stages,[]);
    assert.equal(existing.metadata.proven_stage,null);
    assert.match(existing.notes,/Conclusão existente preservada/);
  });
  await check('group helper retains active-profile, selected-sector and anonymous ACL boundaries', async () => {
    assert.equal(await value('SELECT private.has_external_packaging_group_evidence_v1($1,$2)',[id(300),'sorrento']),true);
    await scope(2);
    assert.equal(await value('SELECT private.has_external_packaging_group_evidence_v1($1,$2)',[id(300),'sorrento']),false);
    assert.equal((await validate(300)).success,false);
    await assert.rejects(()=>value('SELECT public.get_external_packaging_history_v1($1,NULL)',[id(300)]),/Peça não disponível/);
    await scope(1,51);
    assert.equal(await value('SELECT private.has_external_packaging_group_evidence_v1($1,$2)',[id(300),'sorrento']),false);
    await scope(1,null);
    assert.equal(await value('SELECT private.has_external_packaging_group_evidence_v1($1,$2)',[id(300),'sorrento']),false);
    await db.exec('RESET ROLE;SET ROLE anon');
    await expectDenied(()=>value('SELECT private.has_external_packaging_group_evidence_v1($1,$2)',[id(300),'sorrento']));
    await scope();
  });
  await check('group migration refuses source drift and reports exact guarded rollback hashes', async () => {
    await db.exec('RESET ROLE');
    const groupMigration=await read('supabase/migrations/20261018044057_external_packaging_group_history.sql');
    await assert.rejects(()=>db.exec(groupMigration),/SOURCE_DRIFT/);
    await db.exec('ROLLBACK');
    console.log(JSON.stringify({groupDefinitions:(await db.query("SELECT p.oid::regprocedure::text signature,md5(pg_get_functiondef(p.oid)) definition_md5 FROM pg_proc p WHERE p.oid IN ('private.external_packaging_history_v1(uuid,uuid)'::regprocedure,'public.validar_fluxo_da_peca(uuid,text)'::regprocedure) ORDER BY 1")).rows}));
  });
  await check('group rollback restores exact pre-group functions and keeps every decision and evidence row', async () => {
    const evidenceCount=await value('SELECT count(*) FROM private.external_packaging_evidence');
    const decisionCount=await value('SELECT count(*) FROM private.external_packaging_decisions');
    await db.exec(await read('supabase/rollbacks/20261018044057_external_packaging_group_history.sql'));
    assert.equal(await value("SELECT md5(pg_get_functiondef('private.external_packaging_history_v1(uuid,uuid)'::regprocedure))"),originalHistoryHash);
    assert.equal(await value("SELECT md5(pg_get_functiondef('public.validar_fluxo_da_peca(uuid,text)'::regprocedure))"),originalValidatorHash);
    assert.equal(await value('SELECT count(*) FROM private.external_packaging_evidence'),evidenceCount);
    assert.equal(await value('SELECT count(*) FROM private.external_packaging_decisions'),decisionCount);
    await scope();
    await expectDenied(()=>value('SELECT private.has_external_packaging_group_evidence_v1($1,$2)',[id(300),'sorrento']));
  });
  await check('reapplying migration with changed source fails closed', async () => {
    await db.exec('RESET ROLE');
    const migration=await read('supabase/migrations/20261017202313_external_packaging_operational_metrics.sql');
    await assert.rejects(()=>db.exec(migration),/SOURCE_DRIFT/);
  });
  await check('rollback restores captured source and revokes helper without removing evidence', async () => {
    await db.exec('RESET ROLE');
    const evidenceCount=await value('SELECT count(*) FROM private.external_packaging_evidence');
    await db.exec(await read('tests/external-reconciliation/operational-metrics-rollback.sql'));
    assert.equal(await value("SELECT md5(pg_get_functiondef('public.validar_fluxo_da_peca(uuid,text)'::regprocedure))"),'5a218547f0b40506e5309c7acb068c8a');
    assert.equal(await value("SELECT md5(pg_get_functiondef('public.get_collection_route_stage_metrics(uuid,uuid,text)'::regprocedure))"),'f2ca6c1ee892b7dd2fa8b1f4fbb11f60');
    assert.equal(await value('SELECT count(*) FROM private.external_packaging_evidence'),evidenceCount);
  });
  console.log(JSON.stringify({checks,businessRowsWrittenRemotely:0}));
} finally { await db.close(); }
