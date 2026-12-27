import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {createFixture,extractFunction,id,load} from './fixture.mjs';
import {seedBatchMetrics} from './batch-seed.mjs';
import {validateDashboardBatchManifest} from '../../src/lib/dashboardExternalCompletionPartitions.mjs';

// Prova da migração 20261119160000: o cálculo por lote do Painel passa a ler por
// chave (LATERAL) e a mapear leituras e lançamentos manuais uma vez, sem mudar
// nenhum byte do JSON. Cada cenário roda o corpo anterior e o novo na mesma
// transação, com o mesmo ator, setor e período, e exige resultado idêntico.
const legacy=JSON.parse(await readFile(new URL('./contract.json',import.meta.url),'utf8'));
const contract=JSON.parse(await readFile(new URL('./batch-contract.json',import.meta.url),'utf8'));
const release=JSON.parse(await readFile(new URL('../import-read-snapshot/release-contract.json',import.meta.url),'utf8'));
const migrationName='20261119160000_dashboard_batch_keyed_reads_v1.sql';
const optimized=await load('migrations/'+migrationName),rollback=await load('rollbacks/'+migrationName);
const signature='private.dashboard_external_completion_batch_v2(p_from date, p_to date, p_batch_id uuid)';
const md5=text=>createHash('md5').update(text).digest('hex');
const body=fn=>fn.slice(fn.indexOf('AS $function$')+'AS $function$'.length,fn.lastIndexOf('$function$'));
const baseline=extractFunction(await load('migrations/'+contract.migration),signature);
const candidate=extractFunction(optimized,signature);
let checks=0;
const same=(actual,expected,note)=>{assert.deepEqual(actual,expected,note);checks++;};

// 1. Corpos conferidos: o anterior é o vigente em produção; o novo é o selado.
same(md5(body(baseline)),'73a99e862fe0209c43d51a2604fa944a','baseline do repositório é o corpo vigente');
same(md5(body(candidate)),'93872c03705ed81898a5bf3fd26f8ae3','corpo novo selado na migração');
same(md5(body(extractFunction(rollback,signature))),'73a99e862fe0209c43d51a2604fa944a','rollback restaura o corpo anterior');
same(extractFunction(rollback,signature).slice(0,candidate.indexOf('AS $function$')),candidate.slice(0,candidate.indexOf('AS $function$')),'rollback mantém assinatura e configuração');
for(const pattern of [
 /md5\(fn\.prosrc\) IS DISTINCT FROM '73a99e862fe0209c43d51a2604fa944a'/,
 /marker IS DISTINCT FROM '2eac6ecd2dab67f7696b3e0e2329ab7d'/,
 new RegExp(`marker->>'marker_body_md5' IS DISTINCT FROM '${release.markerBody}'`),
 new RegExp(`''release_version'',''${release.releaseVersion}'',''migration_version'',''${release.migrationVersion}''`),
 /enable_nestloop=off'\]::text\[\]/,
])assert.match(optimized,pattern),checks++;

// 2. Equivalência funcional em dados sintéticos com leituras, eventos de lote e
// lançamentos manuais (caminhos que hoje quase não aparecem em produção).
const ranges=[{from:'2026-10-01',to:'2026-10-30'},{from:'2026-10-18',to:'2026-10-18'},{from:'2026-10-19',to:'2026-10-30'},{from:'2026-09-01',to:'2026-12-31'}];
const scenarios=[
 ['base',[]],
 ['leitura aprovada em uma peça',["INSERT INTO public.production_stage_readings SELECT piece,'approved','Corte' FROM batch_seed LIMIT 1"]],
 ['leituras aprovadas em todas as peças',["INSERT INTO public.production_stage_readings SELECT piece,'approved',step FROM batch_seed CROSS JOIN unnest(ARRAY['Corte','Bordo']) step"]],
 ['leituras rejeitadas não contam',["INSERT INTO public.production_stage_readings SELECT piece,'rejected','Corte' FROM batch_seed"]],
 ['evento manual de lote',["INSERT INTO public.lot_step_events SELECT DISTINCT lot,'finish',1,'cut' FROM batch_seed"]],
 ['lançamento manual por lote',["INSERT INTO public.production_entries(lot_id,approval_status,is_manual,entry_mode,produced,step_code) SELECT DISTINCT lot,'valid',true,'manual',1,'cut' FROM batch_seed"]],
 ['lançamento manual por pedido',["INSERT INTO public.production_entries(production_order_id,approval_status,entry_mode,produced,process_step) SELECT DISTINCT ordered,'approved','aggregate',3,'Bordo' FROM batch_seed"]],
 ['lançamento manual só do lote PCP',["INSERT INTO public.production_entries(pcp_import_batch_id,approval_status,source,realized_quantity,cell) SELECT DISTINCT batch,NULL,'manual',2,'Corte' FROM batch_seed"]],
 ['lançamento estornado não conta',["INSERT INTO public.production_entries(lot_id,approval_status,is_manual,produced,step_code) SELECT DISTINCT lot,'reversed',true,5,'cut' FROM batch_seed"]],
 ['tudo junto',[
  "INSERT INTO public.production_stage_readings SELECT piece,'approved','Bordo' FROM batch_seed WHERE g%2=0",
  "INSERT INTO public.lot_step_events SELECT DISTINCT lot,'finish',1,'packaging' FROM batch_seed",
  "INSERT INTO public.production_entries(production_order_id,approval_status,is_manual,produced,step_code) SELECT DISTINCT ordered,'valid',true,1,'edge' FROM batch_seed",
 ]],
 ['peça sem dono atribuído usa a linhagem',["DELETE FROM private.ws_ownership WHERE relation_name='production_pieces' AND resource_id=(SELECT min(piece::text) FROM batch_seed)"]],
 ['projeção ausente usa a decisão original',["DELETE FROM private.external_completion_decision_projections WHERE decision_id=(SELECT min(id) FROM private.external_packaging_decisions)"]],
 ['medida de Bordo e desenho alterados',["UPDATE public.production_lot_items SET edge_meters=2","UPDATE public.pcp_piece_images SET diagram_analysis=diagram_analysis||'{\"sides\":[\"top\",\"bottom\",\"left\",\"right\"]}'::jsonb"]],
];
async function run(seedOptions){
 const db=await createFixture(legacy);
 const own=()=>db.exec('RESET ROLE');
 const value=async(sql,args=[])=>(await db.query(sql,args)).rows[0]?.value;
 try{
  await db.exec(await load('migrations/'+legacy.migration));
  const context=await seedBatchMetrics(db,seedOptions);
  await db.exec(await load('migrations/'+contract.migration));
  const install=async fn=>{await own();await db.exec(fn);await db.exec("ALTER FUNCTION private.dashboard_external_completion_batch_v2(date,date,uuid) SET statement_timeout='45s'; ALTER FUNCTION private.dashboard_external_completion_batch_v2(date,date,uuid) SET enable_nestloop=off");};
  const actor=async uid=>{await own();await db.query("SELECT set_config('request.jwt.claim.sub',$1,false),set_config('request.jwt.claim.role','authenticated',false),set_config('test.sector',$2,false)",[uid,context.sector]);await db.exec('SET ROLE authenticated');};
  const read=async()=>{
   const result={};
   for(const uid of [context.actor,context.otherActor])for(const range of ranges){
    await actor(uid);
    const manifest=validateDashboardBatchManifest(await value('SELECT public.get_dashboard_external_completion_manifest_v2($1::date,$2::date) value',[range.from,range.to]),range);
    for(const batch of [...manifest.batches,{id:id(99)}])result[`${uid}/${range.from}/${range.to}/${batch.id}`]=await value('SELECT public.get_dashboard_external_completion_batch_v2($1::date,$2::date,$3::uuid) value',[range.from,range.to,batch.id]);
   }
   await own();return result;
  };
  const outputs={};
  for(const [name,statements] of scenarios){
   await own();await db.exec('BEGIN');
   try{
    for(const statement of statements)await db.exec(statement);
    await install(baseline);const before=await read();
    await install(candidate);const after=await read();
    same(after,before,`${name}: JSON idêntico`);
    outputs[name]=after;
   }finally{await own();await db.exec('ROLLBACK');}
  }
  // Os cenários de sobreposição precisam mudar o resultado; senão não testariam nada.
  for(const name of ['leituras aprovadas em todas as peças','evento manual de lote','lançamento manual por lote','lançamento manual por pedido','lançamento manual só do lote PCP','tudo junto']){
   assert.notDeepEqual(outputs[name],outputs.base,`${name} altera a soma aditiva`);checks++;
  }
  same(outputs['leituras rejeitadas não contam'],outputs.base,'leitura rejeitada não exclui operação');
  same(outputs['lançamento estornado não conta'],outputs.base,'lançamento estornado não exclui operação');
 }finally{await db.close();}
}
await run({});
await run({pieces:12,perLot:4,steps:5});
console.log(JSON.stringify({suite:'dashboard-batch-keyed-reads',checks,status:'PASS',synthetic:true,remote_calls:0}));
