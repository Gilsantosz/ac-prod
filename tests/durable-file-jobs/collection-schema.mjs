import { read } from '../admin-batch-completion/setup.mjs';

// Real current validators/read functions with synthetic Auth/enrollment metadata.
// The intentionally stale ws_candidate seal reproduces the exact live baseline
// mismatch. Fixture-only views supply the existing ownership boundary; no
// production collection facts or credentials are loaded.
export async function installCollectionContracts(db) {
 const baseline=JSON.parse(await read('tests/durable-file-jobs/fixtures/collection-contract-baseline.json'));
 const functions=JSON.parse(await read('tests/durable-file-jobs/fixtures/collection-functions.json'));
 const dependencies=JSON.parse(await read('tests/durable-file-jobs/fixtures/collection-actor-dependencies.json'));
 const worker=JSON.parse(await read('tests/durable-file-jobs/fixtures/worker-principal-dependencies.json'));
 // Production ownership IDs are text. Older fixture helpers compare UUIDs;
 // these fixture-only equality operators preserve that seam while installing
 // the exact real view and real actor guard, rather than mocking either.
 await db.exec(`CREATE FUNCTION private.fixture_uuid_text_equal(uuid,text) RETURNS boolean LANGUAGE sql IMMUTABLE STRICT AS $$SELECT $1::text=$2$$;
  CREATE FUNCTION private.fixture_text_uuid_equal(text,uuid) RETURNS boolean LANGUAGE sql IMMUTABLE STRICT AS $$SELECT $1=$2::text$$;
  CREATE OPERATOR pg_catalog.=(LEFTARG=uuid,RIGHTARG=text,PROCEDURE=private.fixture_uuid_text_equal);
  CREATE OPERATOR pg_catalog.=(LEFTARG=text,RIGHTARG=uuid,PROCEDURE=private.fixture_text_uuid_equal);
  ALTER TABLE private.ws_ownership ALTER COLUMN resource_id TYPE text USING resource_id::text;`);
 for(const item of worker.functions)await db.exec(item.definition);
 await db.exec(`CREATE TABLE public.sector_cells(sector_id uuid,cell_id uuid);
  CREATE TABLE public.production_routes(id uuid DEFAULT gen_random_uuid(),lot_id uuid,cell_name text);
  CREATE TABLE public.production_collection_events(id uuid DEFAULT gen_random_uuid(),lot_id uuid,piece_id uuid,cell_name text);
  CREATE FUNCTION private.sector_access_is_enforced() RETURNS boolean LANGUAGE sql STABLE AS $$SELECT true$$;
  CREATE VIEW private.ws_authorized_ownership_v2 WITH(security_barrier=true,security_invoker=false) AS ${worker.view.definition};
  CREATE VIEW private.ws_authorized_unowned_v2 WITH(security_barrier=true) AS SELECT NULL::text relation_name,NULL::uuid resource_id WHERE false;
  GRANT SELECT ON private.ws_authorized_ownership_v2,private.ws_authorized_unowned_v2 TO authenticated;
  CREATE TABLE private.collection_piece_status_scope_contract_v1(singleton boolean PRIMARY KEY,contract jsonb,envelope jsonb);
  CREATE TABLE private.collection_piece_details_contract_v1(singleton boolean PRIMARY KEY,contract jsonb,envelope jsonb);
  ALTER TABLE private.collection_piece_status_scope_contract_v1 ENABLE ROW LEVEL SECURITY;
  ALTER TABLE private.collection_piece_details_contract_v1 ENABLE ROW LEVEL SECURITY;
  REVOKE ALL ON private.collection_piece_status_scope_contract_v1,private.collection_piece_details_contract_v1 FROM PUBLIC,anon,authenticated,service_role;`);
 const order=['private.sector_is_admin()','private.sector_legacy_current_profile_has_global_cell_access()',
  'private.current_profile_authorized_cells()','current_profile_has_global_cell_access()','current_profile_readable_order_ids()'];
 for(const identity of order)await db.exec(dependencies.find(item=>item.identity===identity).definition);
 for(const item of functions)await db.exec(item.definition);
 for(const item of baseline.validators)await db.exec(item.definition);
 for(const signature of ['private.collection_piece_status_contract_valid_v1()','private.collection_piece_details_contract_valid_v1()',
  'private.get_collection_piece_statuses_point_v1(uuid[])','private.get_collection_piece_details_point_v1(uuid)',
  'public.get_collection_piece_statuses_v1(uuid[])','public.get_collection_piece_details_v1(uuid)']) {
  await db.exec(`REVOKE ALL ON FUNCTION ${signature} FROM PUBLIC,anon,authenticated,service_role;GRANT EXECUTE ON FUNCTION ${signature} TO authenticated`);
 }
 const captureFn=async(signature,detail=false)=>(await db.query(`SELECT jsonb_build_object('signature',$1::text,'body_md5',md5(pg_get_functiondef(p.oid)),
  'owner',pg_get_userbyid(p.proowner),'acl',p.proacl,'config',p.proconfig,'definer',p.prosecdef,'volatility',p.provolatile)
  ${detail?`||jsonb_build_object('strict',p.proisstrict,'returns_set',p.proretset,'return_type',pg_get_function_result(p.oid))`:''} value
  FROM pg_proc p WHERE p.oid=to_regprocedure($1)`,[signature])).rows[0]?.value;
 const capturedFunctions=[];
 for(const item of baseline.status.contract.functions) {
  const actual=await captureFn(item.signature);if(actual)capturedFunctions.push(actual);
 }
 const views=[];
 for(const item of baseline.status.contract.views) {
  const actual=(await db.query("SELECT jsonb_build_object('name',$1::text,'body_md5',md5(pg_get_viewdef(c.oid,true)),'owner',pg_get_userbyid(c.relowner),'acl',c.relacl,'options',c.reloptions) value FROM pg_class c WHERE c.oid=to_regclass($1)",[item.name])).rows[0]?.value;
  if(actual)views.push(actual);
 }
 const table=(await db.query("SELECT jsonb_build_object('name','public.production_pieces','owner',pg_get_userbyid(c.relowner),'acl',c.relacl,'rls',c.relrowsecurity,'forced',c.relforcerowsecurity) value FROM pg_class c WHERE c.oid='public.production_pieces'::regclass")).rows[0].value;
 const policies=(await db.query("SELECT jsonb_agg(jsonb_build_object('name',policyname,'roles',roles,'command',cmd,'permissive',permissive,'qual',qual,'with_check',with_check) ORDER BY policyname) value FROM pg_policies WHERE schemaname='public' AND tablename='production_pieces' AND cmd IN('SELECT','ALL')")).rows[0].value;
 // The real validator aggregates under the database's collation. Node/ICU
 // and PostgreSQL/libc can order underscores differently on CI Linux.
 // Capture the same native order without changing the validator or its seals.
 const nativeOrder=async(entries,key)=>(await db.query(`SELECT jsonb_agg(entry ORDER BY entry->>'${key}') value FROM jsonb_array_elements($1::jsonb) entry`,[JSON.stringify(entries)])).rows[0].value;
 const contract={functions:await nativeOrder(capturedFunctions,'signature'),views:await nativeOrder(views,'name'),table,policies};
 const candidate=contract.functions.find(f=>f.signature==='private.ws_candidate_sectors(text,jsonb)');
 if(candidate.body_md5!=='5a973d9df5347207882078da045028d0')throw new Error('Real candidate source not reproduced');
 candidate.body_md5='053700c980ce36b0e1cc6036df331acc';
 const envelope=await Promise.all(baseline.status.envelope.map(item=>captureFn(item.signature)));
 const details=await Promise.all(baseline.details.contract.map(item=>captureFn(item.signature,true)));
 const detailsEnvelope=await Promise.all(baseline.details.envelope.map(item=>captureFn(item.signature,true)));
 await db.query('INSERT INTO private.collection_piece_status_scope_contract_v1 VALUES(true,$1,$2)',[JSON.stringify(contract),JSON.stringify(envelope)]);
 await db.query('INSERT INTO private.collection_piece_details_contract_v1 VALUES(true,$1,$2)',[JSON.stringify(details),JSON.stringify(detailsEnvelope)]);
 return {contract,envelope};
}
