import { beforeEach, describe, it, expect, vi } from 'vitest';
const {rpc,from}=vi.hoisted(()=>({rpc:vi.fn(),from:vi.fn()}));
vi.mock('@/lib/supabaseClient',()=>({supabase:{rpc,from}}));
import { getPcpV3Context,getPcpV3Orders,mutatePcpV3Plan,pcpTrackingHref } from './pcpV3Service';
beforeEach(()=>vi.resetAllMocks());
describe('PCP V3 transport',()=>{
 it('falls back only when the endpoint is absent',async()=>{
   rpc.mockResolvedValue({error:{code:'PGRST202'}});expect(await getPcpV3Context()).toEqual({enabled:false,version:null});
   rpc.mockResolvedValue({error:{code:'42501',message:'access denied'}});await expect(getPcpV3Context()).rejects.toMatchObject({code:'42501'});
 });
 it('keeps canonical source, sector and pagination on the server',async()=>{
   rpc.mockResolvedValue({data:{rows:[],count:125}});
   await getPcpV3Orders({sectorId:'sector',batchId:'batch',planId:'plan',stage:'drill',unit:'pieces',page:4,search:'099'});
   expect(rpc).toHaveBeenCalledWith('get_pcp_v3_orders',{p_sector_id:'sector',p_batch_id:'batch',p_plan_id:'plan',p_stage:'drill',p_unit:'pieces',p_page:4,p_search:'099'});
   expect(from).not.toHaveBeenCalled();
 });
 it('passes request identity and optimistic version without production writes',async()=>{
   rpc.mockResolvedValue({data:{version:3}});const request={p_action:'publish',p_request_id:'request',p_expected_version:2};
   await mutatePcpV3Plan(request);expect(rpc).toHaveBeenCalledWith('mutate_pcp_v3_plan',request);expect(from).not.toHaveBeenCalled();
 });
 it('links canonical batch and restores all return filters',()=>{
   const url=new URL(pcpTrackingHref({batchId:'batch',generalLotCode:'Lote + 1',planId:'plan',revisionId:'revision',sectorId:'LSM',returnSearch:'tab=planning&orderSearch=099&orderPage=2'}),'http://localhost');
   expect(url.pathname).toBe('/acompanhamento-lotes');expect(url.searchParams.get('batchId')).toBe('batch');
   expect(url.searchParams.get('pcpReturn')).toBe('tab=planning&orderSearch=099&orderPage=2');expect(url.searchParams.get('pcpRevision')).toBe('revision');
 });
});
