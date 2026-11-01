import { readFile,writeFile } from 'node:fs/promises';
import { join,resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { pathToFileURL } from 'node:url';
import { assertCapacityFixtureTarget,CAPACITY_PROJECT_REF } from './leoflow-capacity-auth-fixture.mjs';

const q=value=>"'"+String(value).replaceAll("'","''")+"'";
const save=(file,value)=>writeFile(file,value,{mode:0o600,flag:'wx'});

export async function extendReaderFixture({directory,extraDirectory}){
  const dir=resolve(directory),extra=resolve(extraDirectory);if(!dir.startsWith('/private/tmp/')||!extra.startsWith('/private/tmp/'))throw new Error('Private fixture directories are required.');
  const app=JSON.parse(await readFile(join(dir,'app-manifest.json'),'utf8')),auth=JSON.parse(await readFile(join(dir,'auth-manifest.json'),'utf8')),more=JSON.parse(await readFile(join(extra,'auth-manifest.json'),'utf8'));
  assertCapacityFixtureTarget(app.project_ref);assertCapacityFixtureTarget(more.project_ref);
  if(app.actors.length!==109||more.users.length!==100||!more.users.every(user=>/^reader-(1[0-9]{2}|200)$/.test(user.alias)))throw new Error('Only the explicit reader101-200 extension is supported.');
  const extraActors=more.users.map(user=>{const index=Number(user.alias.slice(7)),sector=app.sectors[index<=150?0:1];return{id:user.id,alias:user.alias,kind:'reader',sectorId:sector.id,sectorIds:[sector.id]};});
  const actors=[...app.actors,...extraActors];
  if(new Set(actors.map(actor=>actor.id)).size!==209||new Set(actors.map(actor=>actor.alias)).size!==209)throw new Error('Extended fixture identities are not independent.');
  const accounts={...JSON.parse(await readFile(join(dir,'accounts.private.json'),'utf8')),...JSON.parse(await readFile(join(extra,'accounts.private.json'),'utf8'))};
  const expanded={...app,actors};
  const sql=`BEGIN;
DO $guard$ BEGIN IF NOT EXISTS(SELECT 1 FROM private.leoflow_capacity_fixture_registry_v1 WHERE run_tag=${q(auth.run_tag)} AND project_ref=${q(CAPACITY_PROJECT_REF)} AND guard_nonce=${q(auth.guard_nonce)}::uuid) OR NOT EXISTS(SELECT 1 FROM private.leoflow_capacity_fixture_registry_v1 WHERE run_tag=${q(more.run_tag)} AND project_ref=${q(CAPACITY_PROJECT_REF)} AND guard_nonce=${q(more.guard_nonce)}::uuid) THEN RAISE EXCEPTION 'CAPACITY_EXTENSION_GUARD_MISMATCH';END IF;END $guard$;
DO $guard$ BEGIN IF (SELECT count(*) FROM auth.users WHERE id IN(SELECT (value->>'id')::uuid FROM jsonb_array_elements(${q(JSON.stringify(extraActors))}::jsonb)) AND raw_app_meta_data->>'leoflow_capacity_fixture'=${q(more.run_tag)})<>100 THEN RAISE EXCEPTION 'CAPACITY_EXTRA_AUTH_IDENTITIES_MISSING';END IF;END $guard$;
INSERT INTO public.sector_profiles(sector_id,profile_id) SELECT (a->>'sectorId')::uuid,(a->>'id')::uuid FROM jsonb_array_elements(${q(JSON.stringify(extraActors))}::jsonb) a ON CONFLICT DO NOTHING;
UPDATE public.profiles p SET permissions=jsonb_build_object('view_order_consultation',true),managed_cells=ARRAY(SELECT c.name FROM public.cells c JOIN public.sector_cells sc ON sc.cell_id=c.id WHERE sc.sector_id=(a->>'sectorId')::uuid),access_scope=jsonb_build_object('cells',ARRAY(SELECT c.name FROM public.cells c JOIN public.sector_cells sc ON sc.cell_id=c.id WHERE sc.sector_id=(a->>'sectorId')::uuid)),permission_version=permission_version+1
FROM jsonb_array_elements(${q(JSON.stringify(extraActors))}::jsonb) a WHERE p.id=(a->>'id')::uuid AND p.role='operator';
UPDATE private.leoflow_capacity_app_scopes_v1 SET payload=jsonb_set(payload,'{actors}',${q(JSON.stringify(actors))}::jsonb) WHERE run_tag=${q(app.run_tag)} AND project_ref=${q(CAPACITY_PROJECT_REF)};
COMMIT;
SELECT jsonb_array_length(payload->'actors') AS independent_actors FROM private.leoflow_capacity_app_scopes_v1 WHERE run_tag=${q(app.run_tag)};
`;
  await save(join(dir,'app-manifest-209.json'),JSON.stringify(expanded,null,2)+'\n');
  await save(join(dir,'accounts-209.private.json'),JSON.stringify(accounts,null,2)+'\n');
  await save(join(dir,'extend-readers.sql'),sql);
  return {project_ref:CAPACITY_PROJECT_REF,existing_actors_preserved:109,extra_readers:100,total_actors:209,prepared_only:true};
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){try{const{values}=parseArgs({options:{directory:{type:'string'},'extra-directory':{type:'string'}}});console.log(JSON.stringify(await extendReaderFixture({directory:values.directory,extraDirectory:values['extra-directory']})));}catch(error){console.error(error.message);process.exitCode=1;}}
