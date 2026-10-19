import { beforeEach, describe, expect, it, vi } from 'vitest';
const m=vi.hoisted(()=>({rpc:vi.fn(),from:vi.fn(),remove:vi.fn(),workspace:{id:'s1',generation:1}}));
vi.mock('@/lib/supabaseClient',()=>({supabase:{rpc:m.rpc,from:m.from,storage:{from:()=>({remove:m.remove})}}}));
vi.mock('@/lib/sectorWorkspaceRuntime.mjs',()=>({getWorkspaceContext:()=>m.workspace}));
vi.mock('@/lib/pcpBatchDeletionService',()=>({refreshAfterPcpBatchDeletion:vi.fn()}));
import { applyResetLots, cleanupResetReceipt, previewResetLots } from './scopedPcpResetService';
const batch='00000000-0000-4000-8000-000000000010',request='00000000-0000-4000-8000-000000000050';
const scope={userId:'u1',sectorId:'s1',generation:1};
const plan={batch_ids:[batch],can_apply:true,fingerprint:'hash'};
beforeEach(()=>{vi.clearAllMocks();localStorage.clear();m.workspace={id:'s1',generation:1};});
describe('serviço de limpeza por lote',()=>{
 it('não remove arquivos se a exclusão do banco falhar',async()=>{m.rpc.mockResolvedValue({error:new Error('timeout')});await expect(applyResetLots(plan,request,scope)).rejects.toThrow('timeout');expect(localStorage.getItem('leoflow:scoped-pcp-reset:v1:u1:s1')).toContain(request);expect(m.remove).not.toHaveBeenCalled();});
 it('não aceita resposta de exclusão com uma seleção diferente',async()=>{m.rpc.mockResolvedValue({data:{success:true,mode:'scoped_reset',request_id:request,batch_ids:[]}});await expect(applyResetLots(plan,request,scope)).rejects.toThrow('não foi confirmada');expect(m.remove).not.toHaveBeenCalled();});
 it('remove somente os arquivos do recibo confirmado e verifica o restante',async()=>{const result={success:true,mode:'scoped_reset',request_id:request,batch_ids:[batch]};m.rpc.mockResolvedValueOnce({data:result}).mockResolvedValueOnce({data:{...result,storage_cleanup:[{bucket:'productive-backups',path:'specific/source.csv'}]}}).mockResolvedValueOnce({data:{...result,storage_cleanup:[]}});m.remove.mockResolvedValue({data:[]});expect((await applyResetLots(plan,request,scope)).filesPending).toBe(false);expect(m.remove).toHaveBeenCalledWith(['specific/source.csv']);});
 it('preserva o recibo para retomar a limpeza após falha no Storage',async()=>{const result={success:true,mode:'scoped_reset',request_id:request,batch_ids:[batch]};m.rpc.mockResolvedValueOnce({data:result}).mockResolvedValueOnce({data:{...result,storage_cleanup:[{bucket:'productive-backups',path:'specific/source.csv'}]}});m.remove.mockResolvedValue({error:new Error('Storage indisponível')});const applied=await applyResetLots(plan,request,scope);expect(applied.success).toBe(true);expect(applied.filesPending).toBe(true);expect(localStorage.getItem('leoflow:scoped-pcp-reset:v1:u1:s1')).toContain(request);});
 it('recusa troca de setor antes da chamada ou antes da limpeza',async()=>{m.workspace={id:'s2',generation:2};await expect(previewResetLots([batch],scope)).rejects.toThrow('setor mudou');expect(m.rpc).not.toHaveBeenCalled();await expect(cleanupResetReceipt(request,scope)).rejects.toThrow('setor mudou');expect(m.remove).not.toHaveBeenCalled();});
});
