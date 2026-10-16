import { it } from 'vitest';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
it('executa a RPC PCP real em Postgres descartável com os roteiros e rollback', async()=>{
 await promisify(execFile)(process.execPath,['tests/pcp-identification/database.mjs'],{cwd:process.cwd(),timeout:60000});
},60000);
