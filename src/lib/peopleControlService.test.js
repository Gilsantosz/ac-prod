import { beforeEach, describe, expect, it, vi } from 'vitest';
const mocks=vi.hoisted(()=>({ scope:null, rpc:vi.fn() }));
vi.mock('@/lib/supabaseClient',()=>({supabase:{rpc:mocks.rpc}}));
vi.mock('@/lib/sectorWorkspaceRuntime.mjs',()=>({getWorkspaceContext:()=>mocks.scope,workspaceError:()=>new Error('Setor alterado')}));
import { saveEmployeeSupervisor } from './peopleControlService';
const input={employeeId:'employee-a',supervisorId:'supervisor-a',requestId:'request-a',expectedRevision:2};
const response=()=>({data:{sector_id:'lsm',record:{employee_id:input.employeeId,supervisor_id:input.supervisorId,revision:3}},error:null});
beforeEach(()=>{mocks.scope={id:'lsm',accountId:'admin',generation:1};mocks.rpc.mockReset().mockResolvedValue(response());});
describe('supervisor binding service',()=>{
 it('uses the bounded audited RPC without writing an employee profile directly',async()=>{
  await saveEmployeeSupervisor(input);
  expect(mocks.rpc).toHaveBeenCalledExactlyOnceWith('set_employee_supervisor_v1',{p_request_id:'request-a',p_employee_id:'employee-a',p_supervisor_id:'supervisor-a',p_expected_revision:2});
 });
 it('rejects a result if the workspace changes while saving',async()=>{
  mocks.rpc.mockImplementation(async()=>{mocks.scope={...mocks.scope,id:'cs',generation:2};return response();});
  await expect(saveEmployeeSupervisor(input)).rejects.toThrow('Setor alterado');
 });
 it('rejects a mismatched confirmation and shows an authorization error from the server',async()=>{
  mocks.rpc.mockResolvedValueOnce({data:{...response().data,record:{employee_id:'other',supervisor_id:'supervisor-a'}},error:null});
  await expect(saveEmployeeSupervisor(input)).rejects.toThrow('não confirmou');
  mocks.rpc.mockResolvedValueOnce({data:null,error:{message:'HR_SUPERVISOR_ADMIN_REQUIRED'}});
  await expect(saveEmployeeSupervisor(input)).rejects.toThrow('Somente administradores');
 });
});
