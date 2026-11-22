import { beforeEach, expect, it, vi } from 'vitest';
const state = vi.hoisted(() => ({ tables: {}, requests: [] }));
vi.mock('./aiLotContextService', () => ({ resolveAiLotContext: async () => ({ clientLotCodes: [] }) }));
vi.mock('@/config/appRoutes', () => ({ canUserViewRoute: () => true }));
vi.mock('@/lib/supabaseClient', () => ({ supabase: { from(table) {
  const q = {};
  for (const method of ['select','order','gte','lte','in','eq','limit']) q[method] = () => q;
  q.range = async (from, to) => { state.requests.push({ table, from, to }); return { data: (state.tables[table] || []).slice(from, to + 1) }; };
  return q;
} } }));
import { fetchAiContext } from './aiContextService';
import { analyzeProductionContext } from './aiInsightService';
beforeEach(() => { state.tables = {}; state.requests = []; });
it('aggregates all pages, trims legacy cell names and resolves the PCP load by batch AND order', async () => {
  state.tables.production_entries = Array.from({length:1201},(_,id)=>({id,date:'2026-11-20',cell:'Furação ',produced:1,target:2}));
  state.tables.production_entries.push({id:'excluded',cell:'Embalagem',produced:90000});
  state.tables.production_lots = [{id:'a',pcp_import_batch_id:'batch-a',lot_code:'780022',order_number:'780022',import_batch:{general_lot_code:'14001'},production_orders:{order_code:'780022',customer_name:'Cliente A'}}];
  state.tables.pcp_order_load_assignments = [{batch_id:'batch-b',order_number:'780022',load_code:'ERRADA'},{batch_id:'batch-a',order_number:'780022',load_code:'CARGA-42'}];
  const context = await fetchAiContext({startDate:'2026-11-01',endDate:'2026-11-22',cells:['Furação']},{id:'admin',role:'admin'});
  expect(context.entries).toHaveLength(1201); expect(analyzeProductionContext(context).kpis).toMatchObject({produced:1201,target:2402,efficiency:50});
  expect(context.lots[0]).toMatchObject({general_lot_code:'14001',load_number:'CARGA-42'});
  expect(context.warnings).toEqual([]);
  expect(state.requests.filter(row=>row.table==='production_entries')).toHaveLength(3);
});
