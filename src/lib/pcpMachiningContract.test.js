import { it } from 'vitest';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
it('reconcilia P/Q no Postgres real, protege a importação e mantém reposições e segurança', async () => {
  await promisify(execFile)(process.execPath,['tests/pcp-machining/database.mjs'],{cwd:process.cwd(),timeout:60000});
},60000);
