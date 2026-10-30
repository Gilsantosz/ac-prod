import { readFile,writeFile } from 'node:fs/promises';
import { join,resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { pathToFileURL } from 'node:url';
import { CAPACITY_PROJECT_REF,assertCapacityFixtureTarget } from './leoflow-capacity-auth-fixture.mjs';

const q=value=>"'"+String(value).replaceAll("'","''")+"'";

/** Add explicit fixture routing/access and independent expected outcomes AFTER
 * the canonical PCP engine has imported the actual bytes/rows. No completions,
 * readings, operator production, hours or replacement effects are synthesized. */
export async function registerBatchFixture({directory,receiptFile,contextFile,scenario='baseline',output}){
  const dir=resolve(directory),app=JSON.parse(await readFile(join(dir,'app-manifest.json'),'utf8'));
  assertCapacityFixtureTarget(app.project_ref);
  const receipt=JSON.parse(await readFile(receiptFile,'utf8')),data=JSON.parse(await readFile(contextFile,'utf8'));
  if(receipt.project_ref!==CAPACITY_PROJECT_REF||receipt.success!==true||!receipt.batch_id||receipt.original_sha256!==data.originalSha256)throw new Error('A matching successful canonical PCP receipt is required.');
  const actor=app.actors.find(actor=>actor.alias===receipt.actor_alias&&actor.kind==='pcp'),sector=app.sectors.find(sector=>sector.id===actor?.sectorId);
  if(!actor||!sector||receipt.sector_id!==actor.sectorId)throw new Error('Canonical batch actor/sector mismatch.');
  if(!['baseline','few_missing','all_missing','zero_missing','equivalent_quantity'].includes(scenario))throw new Error('Unsupported final canonical expectation scenario.');
  const expected=scenario==='baseline'?{declared_missing_quantity:data.volume,open_replacements:0}:data.csv[scenario].expected;
  const uids=data.rowsParts.flatMap(part=>part.rows.map(row=>row.physicalBarcode));
  const missing=scenario==='few_missing'?uids.slice(-expected.declared_missing_quantity):scenario==='all_missing'?uids:[];
  const expectedHash=scenario==='baseline'?null:data.csv[scenario].sha256;
  const actorJson=q(JSON.stringify(sector.cells)),batch=q(receipt.batch_id),sectorId=q(sector.id),run=q(app.run_tag);
  // all_missing uses the already-verified canonical source rows as its full
  // expected UID population; few_missing uses the independent source selection.
  const missingSql=scenario==='all_missing'?`(SELECT coalesce(jsonb_agg(barcode_normalized ORDER BY row_number),'[]'::jsonb) FROM public.pcp_import_rows WHERE batch_id=${batch}::uuid)`:`${q(JSON.stringify(missing))}::jsonb`;
  const sql=`BEGIN;
DO $guard$ BEGIN IF NOT EXISTS(SELECT 1 FROM private.leoflow_capacity_fixture_registry_v1 WHERE run_tag=${run} AND project_ref=${q(CAPACITY_PROJECT_REF)} AND guard_nonce=${q(app.guard_nonce)}::uuid) THEN RAISE EXCEPTION 'CAPACITY_FIXTURE_GUARD_MISMATCH';END IF;
IF NOT EXISTS(SELECT 1 FROM public.promob_import_batches WHERE id=${batch}::uuid AND imported_by=${q(actor.id)}::uuid AND status='processed' AND total_parts=${data.volume} AND file_size=${data.originalBytes}) OR (SELECT count(*) FROM public.pcp_import_rows WHERE batch_id=${batch}::uuid)<>${data.volume} OR (SELECT count(*) FROM public.production_pieces WHERE pcp_import_batch_id=${batch}::uuid)<>${data.volume} THEN RAISE EXCEPTION 'CAPACITY_CANONICAL_SEED_INCOMPLETE';END IF;END $guard$;
SELECT set_config('request.jwt.claim.sub',${q(actor.id)},true),set_config('request.jwt.claim.role','authenticated',true),set_config('request.jwt.claims',jsonb_build_object('sub',${q(actor.id)},'role','authenticated')::text,true),set_config('request.headers',jsonb_build_object('x-client-info','acprod-workspace/1/'||${sectorId})::text,true);
DO $guard$ BEGIN IF EXISTS(SELECT 1 FROM public.production_routes r JOIN public.production_lots l ON l.id=r.lot_id WHERE l.pcp_import_batch_id=${batch}::uuid AND r.cell_name NOT IN(SELECT value->>'name' FROM jsonb_array_elements(${actorJson}::jsonb))) THEN RAISE EXCEPTION 'CAPACITY_EXISTING_ROUTE_PRESERVED';END IF;END $guard$;
INSERT INTO public.production_routes(lot_id,step_order,step_name,cell_name,required,status)
SELECT l.id,(c->>'step')::integer,c->>'stage',c->>'name',true,'pending' FROM public.production_lots l CROSS JOIN jsonb_array_elements(${actorJson}::jsonb) c
WHERE l.pcp_import_batch_id=${batch}::uuid AND NOT EXISTS(SELECT 1 FROM public.production_routes r WHERE r.lot_id=l.id AND r.step_order=(c->>'step')::integer);
UPDATE public.production_lots SET current_cell=${q(sector.cells[0].name)} WHERE pcp_import_batch_id=${batch}::uuid AND current_cell IS NULL;
INSERT INTO private.leoflow_capacity_expected_batches_v1(run_tag,batch_id,sector_id,scenario,volume,expected_missing,expected_replacements,expected_missing_uids,group_uids,expected_file_hash)
VALUES(${run},${batch}::uuid,${sectorId}::uuid,${q(scenario)},${data.volume},${expected.declared_missing_quantity},${expected.open_replacements},${missingSql},${q(JSON.stringify(scenario==='equivalent_quantity'?uids.slice(0,10):[]))}::jsonb,${expectedHash?q(expectedHash):'NULL'})
ON CONFLICT(run_tag,batch_id) DO UPDATE SET scenario=excluded.scenario,expected_missing=excluded.expected_missing,expected_replacements=excluded.expected_replacements,expected_missing_uids=excluded.expected_missing_uids,group_uids=excluded.group_uids,expected_file_hash=excluded.expected_file_hash;
COMMIT;
SELECT ${batch}::uuid AS batch_id,(SELECT count(*) FROM public.production_pieces WHERE pcp_import_batch_id=${batch}::uuid) AS original_pieces,(SELECT count(*) FROM public.production_routes r JOIN public.production_lots l ON l.id=r.lot_id WHERE l.pcp_import_batch_id=${batch}::uuid) AS planned_route_steps;
`;
  await writeFile(output,sql,{mode:0o600,flag:'wx'});
  return {project_ref:CAPACITY_PROJECT_REF,batch_id:receipt.batch_id,sector_id:sector.id,scenario,volume:data.volume,prepared_only:true,sql_file:resolve(output)};
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){try{const{values}=parseArgs({options:{directory:{type:'string'},receipt:{type:'string'},'context-file':{type:'string'},scenario:{type:'string',default:'baseline'},output:{type:'string'}}});console.log(JSON.stringify(await registerBatchFixture({directory:values.directory,receiptFile:values.receipt,contextFile:values['context-file'],scenario:values.scenario,output:values.output})));}catch(error){console.error(error.message);process.exitCode=1;}}
