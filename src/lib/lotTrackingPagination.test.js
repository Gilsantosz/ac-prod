import {beforeEach,describe,it,expect,vi} from 'vitest';
const m=vi.hoisted(()=>({from:vi.fn(),rpc:vi.fn()}));
vi.mock('@/lib/supabaseClient',()=>({supabase:m}));
import {fetchLotTrackingPage,findTrackingBatch} from './lotTrackingService';
let q;
beforeEach(()=>{vi.clearAllMocks();q={select:vi.fn(()=>q),not:vi.fn(()=>q),order:vi.fn(()=>q),range:vi.fn(),ilike:vi.fn(()=>q),limit:vi.fn()};m.from.mockReturnValue(q);});
describe('catálogo de lotes autorizado',()=>{
 it('página vazia mantém total exato sem fabricar volumes globais',async()=>{q.range.mockResolvedValue({data:[],count:127});const r=await fetchLotTrackingPage({page:6});expect(q.range).toHaveBeenCalledWith(60,69);expect(q.select).toHaveBeenCalledWith('id,production_lots!inner(id)',{count:'exact'});expect(r).toMatchObject({totalBatches:127,totalsScope:'page',general_lots:[]});});
 it('consulta deeplink diretamente, preserva ausência e propaga acesso negado',async()=>{q.limit.mockResolvedValueOnce({data:[]});expect(await findTrackingBatch(' AUSENTE ')).toBeNull();expect(q.ilike).toHaveBeenCalledWith('general_lot_code','AUSENTE');q.limit.mockResolvedValueOnce({error:new Error('negado')});await expect(findTrackingBatch('X')).rejects.toThrow('negado');});
 it('resolve mixed-case sem transformar curingas em busca ampla',async()=>{q.limit.mockResolvedValue({data:[{id:'mixed-case'}]});expect(await findTrackingBatch(' Lot_AbC% ')).toBe('mixed-case');expect(q.ilike).toHaveBeenCalledWith('general_lot_code','Lot\\_AbC\\%');});
 it('não substitui código ambíguo pelo primeiro lote',async()=>{q.limit.mockResolvedValue({data:[{id:'a'},{id:'b'}]});await expect(findTrackingBatch('X')).rejects.toThrow('ambíguo');});
});
