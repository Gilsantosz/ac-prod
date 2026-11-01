import {mkdtemp,mkdir} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,isAbsolute} from 'node:path';
export const proofDirectory=process.env.LEOFLOW_CACHE_PROOF_OUTPUT||await mkdtemp(join(tmpdir(),'leoflow-cache-proof-'));
if(!isAbsolute(proofDirectory))throw new Error('The cache proof output must be an absolute local path');
await mkdir(proofDirectory,{recursive:true,mode:0o700});
export function proofPath(name){
 if(!/^[a-zA-Z0-9][a-zA-Z0-9_.-]*\.(json|sql|log)$/.test(name))throw new Error('Invalid local proof filename');
 return join(proofDirectory,name);
}
