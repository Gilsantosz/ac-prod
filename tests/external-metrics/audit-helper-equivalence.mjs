import { readFile } from 'node:fs/promises';

// Compare the installed pure helper with the actual RPC142 guard, including its
// five-key JSON normalization. This is synthetic equivalence, not a timing test.
export async function testAuditHelperEquivalence(db, same, ok) {
  const baseline=await readFile(new URL('../../supabase/migrations/20261020172417_dashboard_covering_decisions.sql',import.meta.url),'utf8');
  await db.exec(`CREATE TEMP TABLE audit_helper_inputs(seq integer GENERATED ALWAYS AS IDENTITY,
    label text,source_piece uuid,prefix text[],before_state jsonb,after_state jsonb)`);
  try {
  const piece='a0000000-0000-4000-8000-000000000001',lot='b0000000-0000-4000-8000-000000000002',batch='c0000000-0000-4000-8000-000000000003';
  const other='d0000000-0000-4000-8000-000000000004';
  const base={id:piece,lot_id:lot,pcp_import_batch_id:batch,route_steps:['cut','packaging'],completed_steps:['cut']};
  const done={...base,completed_steps:['cut','packaging']};
  const normal='{cut,packaging}';
  const cases=[];
  const add=(label,before,after,prefix=normal,id=piece)=>cases.push({label,before:before===undefined?null:typeof before==='string'?before:JSON.stringify(before),after:after===undefined?null:typeof after==='string'?after:JSON.stringify(after),prefix,id});
  add('valid',base,done);
  for(const [label,value] of [['SQLNULL',undefined],['JSONnull','null'],['emptyObject',{}],['array',[]],['string','"scalar"'],['number','0.0'],['boolean','false']]) {
   add('before-'+label,value,done); add('after-'+label,base,value);
  }
  const fields=['id','lot_id','pcp_import_batch_id','route_steps','completed_steps'];
  for(const field of fields) {
   for(const [tag,value] of [['missing',undefined],['null',null],['wrong',field==='id'||field==='lot_id'||field==='pcp_import_batch_id'?other:{bad:true}]]) {
    const before={...base},after={...done};
    if(value===undefined){delete before[field];delete after[field];}else{before[field]=value;after[field]=value;}
    add('before-'+field+'-'+tag,before,done); add('after-'+field+'-'+tag,base,after);
   }
  }
  for(const [tag,steps] of [['empty',[]],['nullElement',[null]],['duplicates',['cut','cut','packaging']],['nested',[['cut'],{code:'cut'},true,false,1,null,'cut']]]) {
   add('before-completed-'+tag,{...base,completed_steps:steps},done);
   add('after-completed-'+tag,base,{...done,completed_steps:steps});
  }
  add('numeric-scale-before',JSON.stringify(base).replace('["cut"]','[0.0,1.00,1e2,-0.0]'),done);
  add('numeric-scale-after',base,JSON.stringify(done).replace('["cut","packaging"]','[0.0,1.00,1e2,-0.0]'));
  for(const [tag,prefix] of [['NULL',null],['empty','{}'],['lower0','[0:1]={cut,packaging}'],['lower2','[2:3]={cut,packaging}'],['twoDim','{{cut,packaging},{cut,packaging}}'],['nullFirst','{NULL,packaging}'],['nullLast','{cut,NULL}'],['partial','{cut}'],['tooLong','{cut,packaging,shipping}'],['case','{CUT,packaging}']])add('prefix-'+tag,base,done,prefix);
  add('source-piece-NULL',base,done,normal,null); add('source-piece-wrong',base,done,normal,other);
  add('uppercase-before-id',{...base,id:piece.toUpperCase()},done);
  add('different-parent-texts',{...base,lot_id:other,pcp_import_batch_id:other},done);
  add('parent-json-nonstring',{...base,lot_id:{nested:lot},pcp_import_batch_id:[batch]},done);
  add('route-json-null-elements',{...base,route_steps:[null,'packaging']},{...done,route_steps:[null,'packaging']},'{NULL,packaging}');
  add('route-json-numeric',{...base,route_steps:[1,'packaging']},{...done,route_steps:[1,'packaging']},'{1,packaging}');
  for(const c of cases)await db.query('INSERT INTO pg_temp.audit_helper_inputs(label,source_piece,prefix,before_state,after_state)VALUES($1,$2,$3::text[],$4::jsonb,$5::jsonb)',[c.label,c.id,c.prefix,c.before,c.after]);
  const oldWhere=baseline.split(' ), decision_pieces AS MATERIALIZED (')[1].split(' ), candidates AS MATERIALIZED (')[0].split('\n  WHERE ')[1].trim()
  .replaceAll('bound.snapshot','normalized.before_state').replaceAll('bound.after_state','normalized.after_state').replaceAll('bound.piece_id','input.source_piece').replaceAll('bound.lot_id','parents.live_lot').replaceAll('bound.batch_id','parents.live_batch').replaceAll('bound.route_prefix','input.prefix');
  const comparison=`WITH compared AS(
   SELECT input.seq,input.label,parents.live_lot,parents.live_batch,
   (${oldWhere}) original_guard,
   (projected.audit_valid AND projected.before_lot_text=parents.live_lot::text AND projected.after_lot_text=parents.live_lot::text
   AND projected.before_batch_text=parents.live_batch::text AND projected.after_batch_text=parents.live_batch::text) projected_guard,
   projected.*,
   input.before_state->>'lot_id' old_before_lot_text,input.after_state->>'lot_id' old_after_lot_text,
   input.before_state->>'pcp_import_batch_id' old_before_batch_text,input.after_state->>'pcp_import_batch_id' old_after_batch_text,
   ARRAY(SELECT jsonb_array_elements_text(CASE WHEN jsonb_typeof(input.before_state->'completed_steps')='array' THEN input.before_state->'completed_steps' ELSE '[]'::jsonb END)) old_before_steps,
   ARRAY(SELECT jsonb_array_elements_text(CASE WHEN jsonb_typeof(input.after_state->'completed_steps')='array' THEN input.after_state->'completed_steps' ELSE '[]'::jsonb END)) old_after_steps
   FROM pg_temp.audit_helper_inputs input
   CROSS JOIN LATERAL(SELECT
    jsonb_build_object('id',input.before_state->'id','lot_id',input.before_state->'lot_id',
     'pcp_import_batch_id',input.before_state->'pcp_import_batch_id','route_steps',input.before_state->'route_steps',
     'completed_steps',input.before_state->'completed_steps') before_state,
    jsonb_build_object('id',input.after_state->'id','lot_id',input.after_state->'lot_id',
     'pcp_import_batch_id',input.after_state->'pcp_import_batch_id','route_steps',input.after_state->'route_steps',
     'completed_steps',input.after_state->'completed_steps') after_state) normalized
   CROSS JOIN LATERAL private.external_completion_audit_projection_v1(input.source_piece,input.prefix,input.before_state,input.after_state) projected
   CROSS JOIN(SELECT lot.live_lot,batch.live_batch FROM(VALUES('${lot}'::uuid),('${other}'::uuid),(NULL::uuid))lot(live_lot)
   CROSS JOIN(VALUES('${batch}'::uuid),('${other}'::uuid),(NULL::uuid))batch(live_batch))parents)
   SELECT count(*)::int comparisons,
   count(*) FILTER(WHERE original_guard IS DISTINCT FROM projected_guard)::int guard_differences,
   count(*) FILTER(WHERE before_lot_text IS DISTINCT FROM old_before_lot_text OR after_lot_text IS DISTINCT FROM old_after_lot_text OR before_batch_text IS DISTINCT FROM old_before_batch_text OR after_batch_text IS DISTINCT FROM old_after_batch_text)::int text_differences,
   count(*) FILTER(WHERE before_steps IS DISTINCT FROM old_before_steps OR after_steps IS DISTINCT FROM old_after_steps)::int array_differences,
   count(*) FILTER(WHERE original_guard IS NULL)::int original_unknown,
   count(*) FILTER(WHERE original_guard IS TRUE)::int original_true,
   count(*) FILTER(WHERE original_guard IS FALSE)::int original_false
   FROM compared`;
  const result=(await db.query(comparison)).rows[0];
  same(result.comparisons,cases.length*9,'audit helper returns exactly one row for every input');
  same(result.guard_differences,0,'audit helper matches normalized142 guard including FALSE versus NULL');
  same(result.text_differences,0,'audit helper preserves all four parent texts independently');
  same(result.array_differences,0,'audit helper preserves ordered text arrays and SQLNULL elements');
  ok(result.original_unknown>0,'audit matrix exercises UNKNOWN');ok(result.original_true>0,'audit matrix exercises TRUE');ok(result.original_false>0,'audit matrix exercises FALSE');
  const observed=(await db.query(`SELECT input.label,projected.audit_valid,to_jsonb(projected.before_steps) before_steps FROM pg_temp.audit_helper_inputs input
   CROSS JOIN LATERAL(SELECT
    jsonb_build_object('id',input.before_state->'id','lot_id',input.before_state->'lot_id',
     'pcp_import_batch_id',input.before_state->'pcp_import_batch_id','route_steps',input.before_state->'route_steps',
     'completed_steps',input.before_state->'completed_steps') before_state,
    jsonb_build_object('id',input.after_state->'id','lot_id',input.after_state->'lot_id',
     'pcp_import_batch_id',input.after_state->'pcp_import_batch_id','route_steps',input.after_state->'route_steps',
     'completed_steps',input.after_state->'completed_steps') after_state) normalized
   CROSS JOIN LATERAL private.external_completion_audit_projection_v1(input.source_piece,input.prefix,input.before_state,input.after_state)projected`)).rows;
  const find=label=>observed.find(x=>x.label===label);
  same(find('valid').audit_valid,true);
  same(find('source-piece-NULL').audit_valid,null);
  same(find('prefix-lower0').audit_valid,false);
  same(find('prefix-lower2').audit_valid,false);
  same(find('prefix-twoDim').audit_valid,false);
  same(find('prefix-partial').audit_valid,true);
  same(find('route-json-null-elements').audit_valid,true);
  same(find('different-parent-texts').audit_valid,true,'The helper must not collapse live parent comparisons into a cached equality.');
  same(find('before-completed-nullElement').before_steps,[null]);
  same(find('before-completed-duplicates').before_steps,['cut','cut','packaging']);
  same(find('numeric-scale-before').before_steps,['0.0','1.00','100','0.0']);
  const meta=(await db.query(`SELECT p.provolatile,p.prosecdef,p.proisstrict,p.proparallel,p.prorows,p.proconfig,
   (SELECT count(*) FROM aclexplode(coalesce(p.proacl,acldefault('f',p.proowner)))acl WHERE acl.grantee<>p.proowner)::int nonowner_grants
   FROM pg_proc p WHERE p.oid='private.external_completion_audit_projection_v1(uuid,text[],jsonb,jsonb)'::regprocedure`)).rows[0];
  same(meta.provolatile,'i');same(meta.prosecdef,false);same(meta.proisstrict,false);same(meta.proparallel,'s');same(meta.prorows,1);same(meta.proconfig,['search_path=pg_catalog']);same(meta.nonowner_grants,0);
  same(find('before-completed_steps-missing').audit_valid,false,'missing completed_steps is normalized to JSONnull by RPC142');
  same(find('after-route_steps-missing').audit_valid,false,'missing after route still rejects the normalized142 guard');
  return {snapshot_prefix_variations:cases.length,...result};
  } finally {
    await db.exec('DROP TABLE IF EXISTS pg_temp.audit_helper_inputs');
  }
}
