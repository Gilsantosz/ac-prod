import assert from 'node:assert/strict';
import {readFile,readdir} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';
const digest=s=>createHash('sha256').update(s).digest('hex');
export async function checkCatalog(){
 const manifest=JSON.parse(await readFile(new URL('./catalog/manifest.json',import.meta.url),'utf8'));
 for(const [path,expected]of Object.entries(manifest.files)){assert.match(path,/^catalog\/[a-z0-9.-]+\.json$/);assert.equal(digest(await readFile(new URL('./'+path,import.meta.url))),expected,'captured metadata changed: '+path);}
 const load=async name=>JSON.parse(await readFile(new URL('./catalog/'+name,import.meta.url),'utf8'));
 const schema=await load('leoflow-real-rls-schema-complete.json'),functions=await load('leoflow-real-rls-functions-with-policies.json'),triggers=await load('revision-trigger-catalog.json');
 assert.equal(schema.roles.length,34);assert.equal(schema.memberships.length,28);assert.equal(schema.relations.length,57);assert.equal(schema.relations.reduce((n,r)=>n+(r.policies?.length||0),0),125);assert.equal(functions.functions.length,86);assert.equal(triggers.triggers.filter(t=>/^consultation_revision_(insert|update|delete)_v2$/.test(t.name)).length,51);
 assert.equal(digest(await readFile(new URL('./consultation-cache-workspace-candidate.sql',import.meta.url))),'b238557a78a7a0089610943558e1a7329b06562f8d765361bc37f3f1513eddb8');
 assert.equal(digest(await readFile(new URL('./combined-scope-fix.sql',import.meta.url))),'c23d7561b194def4806bc3f3b60f991482d1a91cc39a4d3b40019de8e0195503');
 assert.equal(digest(await readFile(new URL('./complete-scope-fix.sql',import.meta.url))),'8221dafd7fa273d1973ef5f363e487ac4198176f0115b83e4b6545b1d44184e1');
 const inputs={};async function walk(url,prefix=''){for(const entry of await readdir(url,{withFileTypes:true})){const relative=prefix+entry.name;if(entry.isDirectory())await walk(new URL(entry.name+'/',url),relative+'/');else if(/\.(mjs|json|sql|md)$/.test(entry.name))inputs[relative]=digest(await readFile(new URL(entry.name,url)));}}
 await walk(new URL('./',import.meta.url));inputs['../hr/postgres-client.mjs']=digest(await readFile(new URL('../hr/postgres-client.mjs',import.meta.url)));
 return {status:'PASS',functions:86,relations:57,policies:125,roles:34,revision_triggers:51,inputs,input_manifest_sha256:digest(JSON.stringify(Object.entries(inputs).sort(([a],[b])=>a.localeCompare(b))))};
}
if(process.argv[1]===fileURLToPath(import.meta.url))console.log(JSON.stringify(await checkCatalog()));
