import { it, expect, vi } from 'vitest';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
const {rpc}=vi.hoisted(()=>({rpc:vi.fn()}));
vi.mock('@/lib/supabaseClient',()=>({supabase:{rpc}}));
import { loadPcpImageHistory } from './pcpImageHistory';
it('preserves image coverage, sector isolation, invoker rights and rollback',async()=>{
  const {stdout}=await promisify(execFile)(process.execPath,['tests/pcp-identification/image-history.mjs'],{cwd:process.cwd(),timeout:60000});
  expect(stdout).toContain('checks passed');
},60000);
it('reports a failed lookup instead of claiming no pending images',async()=>{
  rpc.mockResolvedValueOnce({data:null,error:{message:'temporarily unavailable'}});
  await expect(loadPcpImageHistory(['batch'])).rejects.toMatchObject({message:'temporarily unavailable'});
  expect(await loadPcpImageHistory([])).toEqual([]);
});
