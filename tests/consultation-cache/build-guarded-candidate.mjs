import assert from 'node:assert/strict';
import {readFile,writeFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';
export async function guardedCandidate(){
 const source=await readFile(new URL('./consultation-cache-workspace-candidate.sql',import.meta.url),'utf8');
 assert.equal(createHash('sha256').update(source).digest('hex'),'b238557a78a7a0089610943558e1a7329b06562f8d765361bc37f3f1513eddb8');
 const helper=`CREATE FUNCTION private.consultation_cache_semantic_v3(document jsonb) RETURNS jsonb
LANGUAGE plpgsql IMMUTABLE SECURITY INVOKER SET search_path=pg_catalog AS $f$
BEGIN
 IF jsonb_typeof(document)='object' THEN
  RETURN coalesce((SELECT jsonb_object_agg(key,private.consultation_cache_semantic_v3(value)) FROM jsonb_each(document) WHERE key<>'xmin'),'{}'::jsonb);
 ELSIF jsonb_typeof(document)='array' THEN
  RETURN coalesce((SELECT jsonb_agg(private.consultation_cache_semantic_v3(value) ORDER BY ordinality) FROM jsonb_array_elements(document) WITH ORDINALITY),'[]'::jsonb);
 END IF;
 RETURN document;
END $f$;
`;
 const marker='CREATE FUNCTION private.consultation_cache_activate_v3() RETURNS void';assert.equal(source.split(marker).length,2);
 const helperBody=helper.match(/AS \$f\$([\s\S]*?)\$f\$/)[1],helperMd5=createHash('md5').update(helperBody).digest('hex');
 const captured=JSON.parse(await readFile(new URL('./catalog/revision-trigger-catalog.json',import.meta.url),'utf8'));
 const tables=[...new Set(captured.triggers.filter(t=>/^consultation_revision_(insert|update|delete)_v2$/.test(t.name)).map(t=>t.definition.match(/ON ([a-z_.]+) /)[1]).concat(['private.ws_edges','private.ws_relations','private.sector_access_control','private.external_packaging_evidence']))].sort();assert.equal(tables.length,21);
 const loop="FOR relation IN SELECT DISTINCT tgrelid::regclass::text FROM pg_trigger WHERE tgname='consultation_revision_insert_v2' LOOP";assert.equal(source.split(loop).length,2);
 let result=source.replace(marker,helper+marker).replace(loop,"FOR relation IN SELECT target FROM unnest(ARRAY["+tables.map(t=>"'"+t+"'").join(',')+"]::text[]) roots(target) LOOP");
 const before="BEGIN\n IF (SELECT array_agg(tgname ORDER BY tgname) FROM pg_trigger WHERE tgrelid='private.consultation_cache_entries_v3'::regclass AND NOT tgisinternal)";
 assert.equal(result.split(before).length,2);
 result=result.replace(before,"BEGIN\n IF (SELECT md5(prosrc) FROM pg_proc WHERE oid='private.consultation_cache_semantic_v3(jsonb)'::regprocedure) IS DISTINCT FROM '"+helperMd5+"' THEN RAISE EXCEPTION 'CONSULTATION_CACHE_DEPLOYMENT_DRIFT';END IF;\n IF NOT EXISTS(SELECT 1 FROM private.consultation_cache_contract_v3 WHERE singleton AND expected IS NOT NULL AND private.consultation_cache_semantic_v3(expected)=private.consultation_cache_semantic_v3(private.consultation_cache_catalog_v3())) THEN RAISE EXCEPTION 'CONSULTATION_CACHE_DEPLOYMENT_DRIFT';END IF;\n IF (SELECT array_agg(tgname ORDER BY tgname) FROM pg_trigger WHERE tgrelid='private.consultation_cache_entries_v3'::regclass AND NOT tgisinternal)");
 result+='\n-- Installation seals only this known candidate, while flags remain OFF.\nUPDATE private.consultation_cache_contract_v3 SET expected=private.consultation_cache_catalog_v3() WHERE singleton;\n';
 return result;
}
if(process.argv[1]===fileURLToPath(import.meta.url)){
 const generated=await guardedCandidate(),path=new URL('./guarded-cache-candidate.sql',import.meta.url);
 if(process.argv[2]==='--check')assert.equal(await readFile(path,'utf8'),generated,'Guarded cache candidate is stale');
 else{assert.equal(process.argv.length,2);await writeFile(path,generated);}
 console.log(JSON.stringify({guarded_candidate_sha256:createHash('sha256').update(generated).digest('hex'),generated:true,remote_calls:0}));
}
