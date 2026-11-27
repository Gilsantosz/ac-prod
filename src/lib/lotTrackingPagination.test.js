import {beforeEach,describe,it,expect,vi} from 'vitest';
const m=vi.hoisted(()=>({from:vi.fn(),rpc:vi.fn()}));
vi.mock('@/lib/supabaseClient',()=>({supabase:m}));
import {fetchLotTrackingPage,findTrackingBatch} from './lotTrackingService';
let q;
beforeEach(()=>{vi.clearAllMocks();q={select:vi.fn(()=>q),eq:vi.fn(()=>q),or:vi.fn(()=>q),maybeSingle:vi.fn(),not:vi.fn(()=>q),order:vi.fn(()=>q),range:vi.fn(),filter:vi.fn(()=>q),ilike:vi.fn(()=>q),limit:vi.fn()};m.from.mockReturnValue(q);});
describe('catálogo de lotes autorizado',()=>{
 it('usa identidade canônica e rejeita origem inexistente ou incompatível',async()=>{
  q.maybeSingle.mockResolvedValue({data:{id:'batch-id',general_lot_code:'ABC'}});
  expect(await findTrackingBatch('ABC','batch-id')).toBe('batch-id');expect(q.eq).toHaveBeenCalledWith('id','batch-id');
  await expect(findTrackingBatch('OUTRO','batch-id')).rejects.toThrow('não corresponde');
  q.maybeSingle.mockResolvedValue({data:null});await expect(findTrackingBatch('ABC','absent')).rejects.toThrow('inexistente');
  q.maybeSingle.mockResolvedValue({error:new Error('sem acesso')});await expect(findTrackingBatch('ABC','denied')).rejects.toThrow('sem acesso');
 });
 it('lote concluído há menos de 1 dia ainda abre; depois disso vai para o Histórico do PCP',async()=>{
  q.maybeSingle.mockResolvedValue({data:{id:'b1',general_lot_code:'16037',production_archived:true,production_completed_at:new Date(Date.now()-3600e3).toISOString()}});
  expect(await findTrackingBatch('16037','b1')).toBe('b1');
  q.maybeSingle.mockResolvedValue({data:{id:'b1',general_lot_code:'16037',production_archived:true,production_completed_at:new Date(Date.now()-26*3600e3).toISOString()}});
  await expect(findTrackingBatch('16037','b1')).rejects.toMatchObject({code:'BATCH_PRODUCTION_COMPLETED'});
 });
 it('página vazia mantém total exato sem fabricar volumes globais',async()=>{q.range.mockResolvedValue({data:[],count:127});const r=await fetchLotTrackingPage({page:6});expect(q.range).toHaveBeenCalledWith(60,69);expect(q.or).toHaveBeenCalledWith(expect.stringMatching(/^production_archived\.eq\.false,production_completed_at\.gt\."\d{4}-\d{2}-\d{2}T/));expect(q.select).toHaveBeenCalledWith('id,general_lot_code,total_parts,completed_parts,pending_parts,progress_percent,documented_missing_parts,production_archived,production_completed_at,production_lots!inner(id)',{count:'exact'});expect(r).toMatchObject({totalBatches:127,totalsScope:'selected-batch',general_lots:[]});});
 it('mostra o catálogo sem bloquear na previsão de todos os lotes',async()=>{
  q.range.mockResolvedValue({data:[{id:'a',general_lot_code:'A',total_parts:90,completed_parts:86,pending_parts:4,progress_percent:95.5},{id:'b',general_lot_code:'B'}],count:127});
  const r=await fetchLotTrackingPage();
  expect(m.rpc).not.toHaveBeenCalled();
  const empty={total_parts:null,completed_parts:null,pending_parts:null,progress_percent:null};
  expect(r.general_lots).toEqual([{batch_id:'a',general_lot_code:'A',catalogOnly:true,total_parts:90,completed_parts:86,pending_parts:4,progress_percent:95.5,documented_missing_parts:0,production_archived:false,production_completed_at:null},{batch_id:'b',general_lot_code:'B',catalogOnly:true,...empty,documented_missing_parts:0,production_archived:false,production_completed_at:null}]);
  expect(r.general_lots[0]).not.toHaveProperty('total_pieces');
 });
 it('busca no servidor sem ampliar curingas literais e mantém paginação exata',async()=>{
  q.range.mockResolvedValue({data:[],count:27});
  const result=await fetchLotTrackingPage({search:' A_%\\ ',page:1});
  expect(q.ilike).toHaveBeenCalledWith('general_lot_code',String.raw`%A\_\%\\%`);
  expect(q.range).toHaveBeenCalledWith(10,19);
  expect(result.totalBatches).toBe(27);
  expect(m.rpc).not.toHaveBeenCalled();
 });
 it('consulta deeplink diretamente, preserva ausência e propaga acesso negado',async()=>{q.limit.mockResolvedValueOnce({data:[]});expect(await findTrackingBatch(' AUSENTE ')).toBeNull();expect(q.filter).toHaveBeenCalledWith('general_lot_code','imatch','^AUSENTE$');q.limit.mockResolvedValueOnce({error:new Error('negado')});await expect(findTrackingBatch('X')).rejects.toThrow('negado');});
 it('resolve mixed-case sem transformar curingas em busca ampla',async()=>{q.limit.mockResolvedValue({data:[{id:'mixed-case'}]});expect(await findTrackingBatch(' Lot_AbC% ')).toBe('mixed-case');expect(q.filter).toHaveBeenCalledWith('general_lot_code','imatch','^Lot_AbC%$');});
 it.each(['*','%','_','\\','/','.', '[a]','(a)','a+b','a?b','a|b','^a$'])('mantém o código literal %s',async(code)=>{q.limit.mockResolvedValue({data:[]});await findTrackingBatch(code);const pattern=q.filter.mock.calls[0][2];expect(new RegExp(pattern,'i').test(code)).toBe(true);expect(new RegExp(pattern,'i').test(`prefix${code}`)).toBe(false);expect(new RegExp(pattern,'i').test(`${code}suffix`)).toBe(false);});
 it('não substitui código ambíguo pelo primeiro lote',async()=>{q.limit.mockResolvedValue({data:[{id:'a'},{id:'b'}]});await expect(findTrackingBatch('X')).rejects.toThrow('ambíguo');});
});


describe('lotes concluídos permanecem acessíveis pelo histórico do PCP', () => {
 it('informa conclusão em deeplink sem carregar os detalhes da rastreabilidade ativa', async () => {
  q.maybeSingle.mockResolvedValue({data:{id:'done',general_lot_code:'15921',production_archived:true}});
  await expect(findTrackingBatch('15921','done')).rejects.toMatchObject({code:'BATCH_PRODUCTION_COMPLETED',generalLotCode:'15921',batchId:'done'});
  expect(m.rpc).not.toHaveBeenCalled();
 });
 it('prefere lote ativo homônimo e não substitui a identidade de um lote concluído', async () => {
  q.limit.mockResolvedValue({data:[{id:'active',general_lot_code:'15921',production_archived:false},{id:'closed',general_lot_code:'15921',production_archived:true}]});
  expect(await findTrackingBatch('15921')).toBe('active');
  expect(q.order).toHaveBeenCalledWith('production_archived',{ascending:true});
  q.limit.mockResolvedValue({data:[{id:'closed',general_lot_code:'15921',production_archived:true}]});
  await expect(findTrackingBatch('15921')).rejects.toMatchObject({code:'BATCH_PRODUCTION_COMPLETED'});
 });
});
