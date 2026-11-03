import { describe, expect, it, vi } from 'vitest';
vi.mock('@/lib/supabaseClient', () => ({ supabase: {} }));
import { prepareVacationProductionImpact, evaluateVacationProductionImpact } from './peopleVacationProductionImpact';
import { generateVacationPlan } from './peopleVacationAutoPlanner';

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
const prepare = (data = base(), productionSource = source()) => prepareVacationProductionImpact({ data, filters, productionSource,
  historicalFrom:'2026-10-01',historicalTo:'2026-10-31',today:'2026-11-02' });
const candidate = { employee_id:'ana',start_date:date,end_date:date };

describe('impacto produtivo de férias em uma cópia da base', () => {
  it('intersecta jornadas reais, mantém amostra separada e não altera férias/modelos oficiais', () => {
    const data = base(), preserved = structuredClone(data);
    const result = evaluateVacationProductionImpact(prepare(data), candidate);
    expect(result).toMatchObject({ complete:true,score:0.5,scenario:true,official_approval:false,source_revision:'observed/2' });
    expect(result.rows).toHaveLength(1);
    expect(result.rows[0]).toMatchObject({ before_capacity:160,after_capacity:80,delta_capacity:-80,before_hours:16,after_hours:8,
      observed_quantity:150,observed_days:1,measurement_count:2,unit:'pieces',machine_id:null });
    expect(data).toEqual(preserved);
  });
  it('requer observações da mesma máquina e não replica o agregado da célula', () => {
    const data = base('machine-a');
    const missing = evaluateVacationProductionImpact(prepare(data, source()), candidate);
    expect(missing.complete).toBe(false); expect(missing.score).toBeNull();
    expect(missing.rows[0].observed_quantity).toBeNull();
    const matched = evaluateVacationProductionImpact(prepare(data, source('machine-a')), candidate);
    expect(matched.complete).toBe(true); expect(matched.rows[0].observed_quantity).toBe(150);
    expect(matched.score_basis).toBe('model_loss');expect(matched.goal_exposure_known).toBe(false);
  });
  it('mesma perda de 20 unidades prioriza a janela que não aumenta o déficit da meta', () => {
    const data=base(),second='2026-11-11';
    data.capacity_models[0].rate_per_labor_hour=12.5;
    data.schedules=[date,second].flatMap(day=>[
      {...data.schedules[0],id:`ana-${day}`,work_date:day,starts_at:`${day}T09:00:00Z`,ends_at:`${day}T10:36:00Z`},
      {...data.schedules[1],id:`bia-${day}`,work_date:day,starts_at:`${day}T03:00:00Z`,ends_at:`${day}T17:24:00Z`},
    ]);
    data.goalContext={goals:[date,second].map((day,index)=>({id:`goal-${index}`,date:day,cell_name:'Corte',shift:'1º Turno',metric_unit:'pieces',target:index?250:50,capacity:200})),calendar:[]};
    const prepared=prepareVacationProductionImpact({data,filters:{...filters,to:second},productionSource:source(),historicalFrom:'2026-10-01',historicalTo:'2026-10-31',today:'2026-11-02'});
    const free=evaluateVacationProductionImpact(prepared,candidate),exposed=evaluateVacationProductionImpact(prepared,{...candidate,start_date:second,end_date:second});
    expect(free).toMatchObject({complete:true,score_basis:'goal_deficit',goal_exposure_score:0});
    expect(exposed).toMatchObject({complete:true,score_basis:'goal_deficit',goal_exposure_score:.08});
    expect(free.rows[0]).toMatchObject({before_capacity:200,after_capacity:180,lost_capacity:20,incremental_deficit:0});
    expect(exposed.rows[0]).toMatchObject({before_capacity:200,after_capacity:180,lost_capacity:20,before_deficit:50,after_deficit:70,incremental_deficit:20});
    expect(free.score).toBeLessThan(exposed.score);
  });
  it('ausência de produção, unidade diferente e fonte parcial não viram amostra zero', () => {
    for (const production of [ { ...source(), complete:false }, { ...source(), rows:[] },
      { ...source(), rows:source().rows.map(row=>({...row,metric_unit:'meters'})) } ]) {
      const result = evaluateVacationProductionImpact(prepare(base(), production), candidate);
      expect(result.complete).toBe(false); expect(result.score).toBeNull(); expect(result.rows[0].observed_quantity).toBeNull();
    }
  });
  it('preserva zero efetivamente observado e não infere horas/modelo quando faltam', () => {
    const production = source(); production.rows[0].realized_quantity = 0;
    expect(evaluateVacationProductionImpact(prepare(base(), production), candidate).rows[0].observed_quantity).toBe(0);
    const data = base(); data.capacity_models[0].validation_status = 'pending';
    const result = evaluateVacationProductionImpact(prepare(data), candidate);
    expect(result.complete).toBe(false); expect(result.rows[0].after_capacity).toBeNull(); expect(result.score).toBeNull();
  });
  it('amostra observada não valida modelo pendente nem permite ranking produtivo no gerador real', () => {
    const data=base();data.capacity_models[0].validation_status='pending';delete data.capacity_models[0].calibration_source;
    const prepared=prepare(data);
    const plan=generateVacationPlan({data,from:date,to:date,days:1,employee:'ana',today:'2026-11-02',evaluateCandidate:request=>evaluateVacationProductionImpact(prepared,request)});
    expect(plan.suggestions).toHaveLength(1);
    expect(plan.suggestions[0]).toMatchObject({production_ranked:false,production_impact:{complete:false,score:null}});
    expect(plan.suggestions[0].production_impact.rows[0]).toMatchObject({observed_quantity:150,observed_days:1,after_capacity:null,coverage_complete:false});
  });
  it('sem jornadas confirmadas retorna pendência, sem projeção zero nem taxa inferida do histórico', () => {
    const data = base(); data.schedules = []; data.capacity_models = [];
    const result = evaluateVacationProductionImpact(prepare(data),candidate);
    expect(result.complete).toBe(false);expect(result.score).toBeNull();expect(result.rows).toEqual([]);
    expect(result.pending.join(' ')).toMatch(/Cadastre as jornadas/);
    expect(data.capacity_models).toEqual([]);
  });
  it('não classifica lacuna de jornada como folga; aceita somente repouso individual confirmado', () => {
    const data=base(),window={...filters,to:'2026-11-11'};
    const prepareWindow=()=>prepareVacationProductionImpact({data,filters:window,productionSource:source(),historicalFrom:'2026-10-01',historicalTo:'2026-10-31',today:'2026-11-02'});
    const request={...candidate,end_date:'2026-11-11'};
    const pending=evaluateVacationProductionImpact(prepareWindow(),request);
    expect(pending.complete).toBe(false);expect(pending.score).toBeNull();expect(pending.unconfirmed_dates).toEqual(['2026-11-11']);
    data.employments=[{id:'employment',employee_id:'ana',calendar_id:'calendar'}];
    data.calendars=[{id:'calendar',validation_status:'validated',days:[{date:'2026-11-11',is_workday:false}]}];
    const confirmed=evaluateVacationProductionImpact(prepareWindow(),request);
    expect(confirmed.complete).toBe(true);expect(confirmed.score).toBe(.25);expect(confirmed.unconfirmed_dates).toEqual([]);
  });
  it('rejeita identidade/janela inválida e não aceita fonte de outro setor ou histórico futuro', () => {
    expect(()=>evaluateVacationProductionImpact(prepare(), {...candidate,employee_id:'foreign'})).toThrow(/fora da base/);
    expect(()=>evaluateVacationProductionImpact(prepare(), {...candidate,start_date:'2026-11-09'})).toThrow(/janela/);
    expect(evaluateVacationProductionImpact(prepare(base(), {...source(),sector_id:'cs'}),candidate).complete).toBe(false);
    const prepared = prepareVacationProductionImpact({data:base(),filters,productionSource:source(),historicalFrom:date,historicalTo:date,today:'2026-11-11'});
    expect(evaluateVacationProductionImpact(prepared,candidate).complete).toBe(false);
  });
});
