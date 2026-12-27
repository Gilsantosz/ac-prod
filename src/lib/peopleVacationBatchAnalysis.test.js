import { describe, expect, it, vi } from 'vitest';
vi.mock('@/lib/supabaseClient', () => ({ supabase: {} }));
import { analyzeVacationBatch } from './peopleVacationBatchAnalysis';
const date = '2026-11-10';
const filters = { from: date, to: date, cells: [], shifts: [] };
function source(resource = null) {
  const row = { date: '2026-10-20', cell_id: 'cut', cell: 'Corte', shift: '1º Turno', machine_id: resource,
    metric_unit: 'pieces', observed: true, realized_quantity: 150, count: 2 };
  return { state: 'ready', complete: true, sector_id: 'lsm', from: '2026-10-01', to: '2026-10-31',
    rows: [{ ...row, machine_id: null }], resourceRows: resource ? [row] : [], source_revision: 'observed/2' };
}
function base(machine_id = null) {
  return { sector_id: 'lsm', revision: 3, permissions:{manage_schedules:true}, cells: [{ id: 'cut', name: 'Corte' }], employees: [{id:'ana',name:'Ana'}, {id:'bia',name:'Bia'}],
    allocations: [{id:'a',employee_id:'ana',cell_id:'cut',cell_name:'Corte',shift:'1',valid_from:'2026-01-01',machine_id}],
    schedules: ['ana','bia'].map(id => ({ id, employee_id: id, allocation_id: id === 'ana' ? 'a' : null,
      machine_id, cell_id:'cut',cell_name:'Corte',shift:'1',work_date:date,starts_at:`${date}T09:00:00Z`,ends_at:`${date}T17:00:00Z`,break_intervals:[] })),
    capacity_models: [{id:'model',cell_id:'cut',cell_name:'Corte',shift:'1',machine_id,metric_unit:'pieces',model_type:'linear',rate_per_labor_hour:10,min_staff:1,required_skill_ids:[],valid_from:'2026-01-01',validation_status:'validated',revision:1}],
    vacations:[],absences:[],employee_skills:[],goalContext:{goals:[],calendar:[]} };
}

describe('combined productive impact',()=>{
 it('compares one shared resource before everyone leaves against the complete proposal, without double counting',()=>{
  const data=base(), original=structuredClone(data);
  const result=analyzeVacationBatch({data,rows:['ana','bia'].map(employee_id=>({employee_id,start_date:date,days:1})),...filters,today:'2026-11-02',
   production:{productionSource:source(),historicalFrom:'2026-10-01',historicalTo:'2026-10-31'}});
  expect(result.production.complete).toBe(true);
  expect(result.production.rows).toHaveLength(1);
  expect(result.production.rows[0]).toMatchObject({before_capacity:160,after_capacity:0,delta_capacity:-160});
  expect(result.team.after).toBe(0);
  expect(data).toEqual(original);
 });
 it('does not infer production when schedules are missing',()=>{
  const data=base();data.schedules=[];
  const result=analyzeVacationBatch({data,rows:[{employee_id:'ana',start_date:date,days:1}],...filters,today:'2026-11-02'});
  expect(result.production.complete).toBe(false);
  expect(result.production.rows).toEqual([]);
  expect(result.production.pending.join(' ')).toContain('jornadas');
 });
});
