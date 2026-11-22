import { beforeEach, describe, expect, it, vi } from 'vitest';
const mocks=vi.hoisted(()=>({rpc:vi.fn(),scope:{id:'10000000-0000-4000-8000-000000009002',accountId:'account-a',generation:1},reply:null}));
vi.mock('@/lib/supabaseClient',()=>({supabase:{rpc:mocks.rpc}}));
vi.mock('@/lib/sectorWorkspaceRuntime.mjs',()=>({getWorkspaceContext:()=>mocks.scope}));
import { assertOrderConsultationRevision,loadOrderConsultationInitial,loadOrderConsultationMissingPage,loadOrderConsultationPage,loadOrderConsultationSummary } from './orderConsultationService.js';
const id=n=>'10000000-0000-4000-8000-'+String(n).padStart(12,'0');
const sector=id(9002),batch=id(9001),revision='12.2.actor-sector-hash';
const base=()=>({version:2,found:true,sector_id:sector,revision});
const summary=()=>({quantity:1,records:1,original_quantity:1,replacement_quantity:0,special_quantity:0,special_pending_quantity:0,review_records:0,invalid_quantity_records:0,categories:{}});
beforeEach(()=>{
 mocks.scope={id:sector,accountId:'account-a',generation:1};mocks.rpc.mockReset();
 mocks.rpc.mockImplementation(()=>({abortSignal:async()=>mocks.reply}));
});
describe('server-paginated consultation contracts',()=>{
 it('reads a filtered live page and summary atomically without requiring the filtered count to equal the whole batch',async()=>{
  const filters={status:'pending',routeMode:'required',category:'all',population:'original'};
  const data={...base(),context:{kind:'general_lot',id:batch,record:{id:batch},lots:[],orders:[],batches:[]},
   summary_by_population:{original:{...summary(),records:8,quantity:8},replacement:summary()},missing_summary_by_population:null,official_import:null,
   initial_missing:false,initial_page:{...base(),rows:[],has_more:false,next_after:null,filtered_records:0,filtered_quantity:0}};
  mocks.reply={data};
  const result=await loadOrderConsultationInitial({kind:'general_lot',id:batch,view:{filters,pageSize:50}},sector);
  expect(result.initial_page.filtered_records).toBe(0);expect(result.summary_by_population.original.records).toBe(8);
  expect(result.initial_request_key).toBeTruthy();expect(mocks.rpc).toHaveBeenCalledOnce();
  expect(mocks.rpc).toHaveBeenCalledWith('get_order_consultation_view_v2',expect.objectContaining({p_kind:'general_lot',p_missing:false,p_filters:expect.objectContaining(filters)}));
  data.initial_page.revision='another';
  await expect(loadOrderConsultationInitial({kind:'general_lot',id:batch,view:{filters}},sector)).rejects.toThrow('página');
 });
 it('uses server global summaries with the same target header and zero implicit full composition reads',async()=>{
  mocks.reply={data:{...base(),as_of:'2026-10-29T23:00:00Z',context:{kind:'general_lot',id:batch,record:{id:batch,general_lot_code:'015940',file_name:'composition.csv'},lots:[],orders:[],batches:[]},summary_by_population:{original:summary(),replacement:summary()},missing_summary_by_population:null,official_import:null}};
  const result=await loadOrderConsultationSummary({kind:'general_lot',id:batch},sector);
  expect(result.target).toMatchObject({kind:'general_lot',id:batch,code:'015940'});expect(result.rows).toEqual([]);
  expect(result.summary_by_population.original.quantity).toBe(1);expect(mocks.rpc).toHaveBeenCalledTimes(1);
  expect(mocks.rpc).toHaveBeenCalledWith('get_order_consultation_summary_v2',{p_kind:'general_lot',p_target_id:batch});
 });
 it('loads the normalized summary and default physical first page in one revision-bound RPC',async()=>{
  const piece={id:id(1),piece_name:'RÉGUA 500X150X18MM',quantity:1,is_active:true,is_replacement:false};
  mocks.reply={data:{...base(),context:{kind:'general_lot',id:batch,record:{id:batch,general_lot_code:'015940'},lots:[],orders:[],batches:[]},
   summary_by_population:{original:summary(),replacement:summary()},missing_summary_by_population:null,official_import:null,
   initial_missing:false,initial_page:{...base(),rows:[piece],has_more:false,next_after:null,filtered_records:1,filtered_quantity:1}}};
  const result=await loadOrderConsultationInitial({kind:'general_lot',id:batch},sector);
  expect(result.target.code).toBe('015940');expect(result.initial_page.rows[0].classification).toBeTruthy();
  expect(result.initial_page.revision).toBe(result.revision);expect(result.rows).toEqual([]);
  expect(mocks.rpc).toHaveBeenCalledTimes(1);
  expect(mocks.rpc).toHaveBeenCalledWith('get_order_consultation_initial_v2',{p_kind:'general_lot',p_target_id:batch,p_limit:50,p_missing_limit:3});
 });
 it('opens an official zero-row missing declaration from metadata and its small empty initial page',async()=>{
  const zero={...summary(),quantity:0,records:0,original_quantity:0};
  mocks.reply={data:{...base(),context:{kind:'general_lot',id:batch,record:{id:batch},lots:[],orders:[],batches:[]},
   summary_by_population:{original:summary(),replacement:summary()},missing_summary_by_population:{original:zero,replacement:zero},
   official_import:{id:id(9007),state:'completed',source_item_count:0,source_quantity_total:0},missing_access_denied:false,
   initial_missing:true,initial_page:{...base(),rows:[],has_more:false,next_after:null,filtered_records:0,filtered_quantity:0}}};
  const result=await loadOrderConsultationInitial({kind:'general_lot',id:batch},sector);
  expect(result.initial_missing).toBe(true);expect(result.initial_page.rows).toEqual([]);expect(mocks.rpc).toHaveBeenCalledTimes(1);
 });
 it('rejects an initial page from another revision or inconsistent global totals',async()=>{
  const data={...base(),context:{kind:'general_lot',id:batch,record:{id:batch},lots:[],orders:[],batches:[]},
   summary_by_population:{original:summary(),replacement:summary()},missing_summary_by_population:null,official_import:null,
   initial_missing:false,initial_page:{...base(),revision:'stale',rows:[],has_more:false,next_after:null,filtered_records:1,filtered_quantity:1}};
  mocks.reply={data};await expect(loadOrderConsultationInitial({kind:'general_lot',id:batch},sector)).rejects.toThrow('página');
  data.initial_page.revision=revision;data.initial_page.filtered_quantity=2;
  await expect(loadOrderConsultationInitial({kind:'general_lot',id:batch},sector)).rejects.toThrow('totais');
 });
 it('keeps not-found without an initial page and opens closed production with its page',async()=>{
  mocks.reply={data:{version:2,found:false,sector_id:sector,initial_missing:false,initial_page:null}};
  expect((await loadOrderConsultationInitial({kind:'general_lot',id:batch},sector)).initial_page).toBeNull();
  mocks.reply={data:{...base(),context:{kind:'general_lot',id:batch,record:{id:batch,production_closed_at:'2026-10-29T12:00:00Z'},lots:[],orders:[],batches:[]},
   summary_by_population:{original:summary(),replacement:summary()},missing_summary_by_population:null,official_import:null,
   initial_missing:false,initial_page:{...base(),rows:[],has_more:false,next_after:null,filtered_records:1,filtered_quantity:1}}};
  const closed=await loadOrderConsultationInitial({kind:'general_lot',id:batch},sector);
  expect(closed.found).toBe(true);expect(closed.target.production_closed).toBe(true);
  expect(closed.initial_page).toMatchObject({rows:[],filtered_records:1});
 });
 it('keeps UUID cursor order and tells subsequent pages to skip repeated exact totals',async()=>{
  const piece=n=>({id:id(n),traceability_code:String(100-n).padStart(8,'0'),piece_name:'RÉGUA 500X150.75X18MM',quantity:1,is_active:true,route_steps:['cut'],completed_steps:[],is_replacement:false});
  mocks.reply={data:{...base(),rows:[piece(1),piece(2)],has_more:true,next_after:id(2),filtered_records:null,filtered_quantity:null}};
  const result=await loadOrderConsultationPage({kind:'general_lot',id:batch,revision,after:id(0),pageSize:2,filters:{measureSearch:'500x150.7'},includeTotals:false},sector);
  expect(result.rows.map(p=>p.id)).toEqual([id(1),id(2)]);
  expect(mocks.rpc.mock.calls[0][1]).toMatchObject({p_after:id(0),p_include_totals:false,p_filters:{measure:{completed:[500],prefix:'150.7'}}});
 });
 it('retains a source-only documented product without fabricating a physical barcode or routing',async()=>{
  mocks.reply={data:{...base(),rows:[{id:'csv:'+id(9007)+':3',source_import_id:id(9007),source_row:3,source_quantity:3,source_description:'SORRENTO 2600X120X18MM',piece_name:'SORRENTO 2600X120X18MM',quantity:3,is_documented_missing:true,is_active:true,is_replacement:false,physical_identity_available:false,physical_piece_ids:[],physical_root_piece_ids:[]}],has_more:false,next_after:null,filtered_records:1,filtered_quantity:3}};
  const result=await loadOrderConsultationMissingPage({id:batch,revision},sector);
  expect(result.rows[0]).toMatchObject({counted_quantity:3,physical_identity_available:false,progress:{state:'pending',source:'official_missing_csv'}});
  expect(result.rows[0].traceability_code).toBeUndefined();
 });
 it('turns a stale server revision into a controlled restart signal',async()=>{
  mocks.reply={error:{code:'40001',message:'CONSULTATION_REVISION_CHANGED'}};
  await expect(loadOrderConsultationPage({kind:'general_lot',id:batch,revision},sector)).rejects.toMatchObject({code:'40001',revisionChanged:true});
 });
 it('fences full exports when the canonical revision changed during preparation',async()=>{
  mocks.reply={data:{...base(),revision:'13.2.actor-sector-hash'}};
  await expect(assertOrderConsultationRevision({kind:'general_lot',id:batch,revision},sector)).rejects.toMatchObject({code:'40001',revisionChanged:true});
 });
 it('rejects data from another account even when the selected sector ID is unchanged',async()=>{
  mocks.rpc.mockImplementation(()=>({abortSignal:async()=>{mocks.scope={...mocks.scope,accountId:'account-b'};return {data:base()};}}));
  await expect(assertOrderConsultationRevision({kind:'general_lot',id:batch,revision},sector)).rejects.toThrow('conta mudou');
 });
 it('fails closed for invalid measures and absent database migration',async()=>{
  await expect(loadOrderConsultationPage({kind:'general_lot',id:batch,revision,filters:{measureSearch:'invalid'}},sector)).rejects.toMatchObject({code:'CONSULTATION_MEASURE_INVALID'});
  expect(mocks.rpc).not.toHaveBeenCalled();
  mocks.reply={error:{code:'PGRST202',message:'not installed'}};
  await expect(loadOrderConsultationPage({kind:'general_lot',id:batch,revision},sector)).rejects.toMatchObject({code:'PGRST202'});
  expect(mocks.rpc).toHaveBeenCalledTimes(1);
 });
});
