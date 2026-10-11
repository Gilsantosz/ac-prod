import {beforeEach,afterEach,it,expect,vi} from 'vitest';
import {sectorRuntime} from '@/lib/sectorWorkspaceRuntime.mjs';
const api=vi.hoisted(()=>({invoke:vi.fn(),from:vi.fn()}));
vi.mock('@/lib/supabaseClient',async original=>({...await original(),supabase:{functions:{invoke:api.invoke},from:api.from}}));
import {base44} from './localDb';
beforeEach(()=>{api.invoke.mockReset();api.from.mockReset();sectorRuntime.activate({id:'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',name:'LSM',active:true,cells:[]});});
afterEach(()=>sectorRuntime.reset());
it('saves a profile phone through the administrative service and waits for its acknowledgement',async()=>{
 const payload={name:'Contato',report_phone:'+5511966666666'},user={id:'synthetic',...payload};
 api.invoke.mockResolvedValue({data:{success:true,user},error:null});
 expect(await base44.users.updateUser('synthetic',payload)).toEqual(user);
 expect(api.invoke).toHaveBeenCalledWith('admin-users',{body:{action:'update_profile',userId:'synthetic',payload},headers:{'x-client-info':'acprod-workspace/1/aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'}});
 expect(api.from).not.toHaveBeenCalled();
});
it('returns a safe server validation error without falling back to a direct phone write',async()=>{
 api.invoke.mockResolvedValue({data:null,error:{message:'Request failed',context:{json:async()=>({error:'Este celular já está cadastrado.'})}}});
 await expect(base44.users.updateUser('synthetic',{report_phone:null})).rejects.toThrow('Este celular já está cadastrado.');
 expect(api.from).not.toHaveBeenCalled();
});
it('rejects a successful HTTP response that does not confirm the saved profile',async()=>{
 api.invoke.mockResolvedValue({data:{success:true},error:null});
 await expect(base44.users.updateUser('synthetic',{report_phone:null})).rejects.toThrow('não confirmou');
});
it('blocks switching sectors during the write and discards a response from a replaced context',async()=>{
 api.invoke.mockImplementation(async()=>{
  expect(()=>sectorRuntime.freeze()).toThrow('salvamento');
  sectorRuntime.activate({id:'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',name:'CS',active:true,cells:[]});
  return {data:{success:true,user:{id:'synthetic'}},error:null};
 });
 await expect(base44.users.updateUser('synthetic',{report_phone:null})).rejects.toThrow('setor mudou');
 expect(sectorRuntime.snapshot().writes).toBe(0);
});
