import { describe,it,expect,vi } from 'vitest';
vi.mock('@/lib/supabaseClient',()=>({supabase:{}}));
import { buildIndustrialReferencePlanning } from './peopleIndustrialPlanning';
import { splitCollectiveGoal } from './peopleGoalDistribution';
const cells=[{id:'pack',name:'Embalagem'},{id:'cut',name:'Corte'}];
const source={id:'book',available:true,sector_id:'LSM',revision:2,planning_active:true,data:{capacity:[{source_index:1,celula:'Embalagem',turno:'Turno 1',equipeideal:9,equipeminima:9,horasliquidasmes:176,oee:0.85,produtividadepadraounidh:18}],scenarios:[]}};
const goals={goals:[{id:'g',date:'2026-07-01',cell_name:'Embalagem',shift:'1º Turno',metric_unit:'pieces',target:900,capacity:1200}],calendar:[]};
const build=(overrides={})=>buildIndustrialReferencePlanning({source,cells,sectorId:'LSM',goalContext:goals,from:'2026-11-01',to:'2026-11-30',...overrides});
describe('planejamento industrial vinculado, dinâmico e sem metas copiadas da planilha',()=>{
  it('recalcula capacidade pelos inputs e usa apenas metas nativas',()=>{
    const result=build({source:{...source,data:{...source.data,capacity:[{...source.data.capacity[0],capacidademensalunid:999999}]}}});
    expect(result.rows[0].capacity_month).toBeCloseTo(176*9*18*.85);
    expect(result.rows[0].goal).toBeGreaterThan(0);expect(result.rows[0].goal_ids).toEqual(['g']);
    const changed=build({goalContext:{...goals,goals:[{...goals.goals[0],target:1800}]}});
    expect(changed.rows[0].goal).toBe(result.rows[0].goal*2);
  });
  it('pausa a raiz e a linha sem apagar metas ou transformar ausência em zero',()=>{
    expect(build({source:{...source,planning_active:false}}).rows[0]).toMatchObject({capacity_month:null,goal_distribution:'collective'});
    expect(build({source:{...source,data:{...source.data,capacity:[{...source.data.capacity[0],active:false}]}}}).rows[0].capacity_month).toBeNull();
    expect(build({goalError:'timeout'}).rows[0].goal).toBeNull();
  });
  it('não compara mês parcial com capacidade de mês completo',()=>{
    expect(build({from:'2026-11-12'}).rows[0]).toMatchObject({full_month:false,capacity:null,forecast_gap:null});
  });
  it('não aplica uma unidade ambígua a dois tipos de metas',()=>{
    const mixedGoals={goals:[{...goals.goals[0],date:'2026-11-01',cell_name:'Corte'}, {...goals.goals[0],date:'2026-11-16',id:'sheet',cell_name:'Corte',metric_unit:'sheets',target:40}],calendar:[]};
    const ambiguous=build({source:{...source,data:{capacity:[{...source.data.capacity[0],celula:'Corte'}]}},goalContext:mixedGoals});
    expect(ambiguous.rows).toHaveLength(2);expect(ambiguous.rows.every(row=>row.capacity_month===null)).toBe(true);
    const linked=build({source:{...source,data:{capacity:[{...source.data.capacity[0],celula:'Corte',cell_id:'cut',metric_unit:'sheets'}]}},goalContext:mixedGoals});
    expect(linked.rows.find(row=>row.unit==='pieces').capacity_month).toBeNull();expect(linked.rows.find(row=>row.unit==='sheets').capacity_month).toBeGreaterThan(0);
  });
  it('calcula equipe como uma unidade produtiva sem multiplicar sua taxa pelos membros',()=>{
    const team={...source,data:{capacity:[{...source.data.capacity[0],production_basis:'team',team_rate_per_hour:100,reference_team_size:9}]}};
    expect(build({source:team}).rows[0].capacity_month).toBeCloseTo(176*100*.85);
    expect(build({source:{...team,data:{capacity:[{...team.data.capacity[0],equipeideal:18}]}}}).rows[0].capacity_month).toBeCloseTo(176*100*.85);
    expect(build({source:{...team,data:{capacity:[{...team.data.capacity[0],equipeideal:8}]}}}).rows[0].capacity_month).toBeNull();
  });
  it('não usa cenário pausado ou horas individuais como horas de equipe',()=>{
    const scenario={source_index:1,cenario:'Teste',ano:2026,mes:'Nov',celula:'Embalagem',turno:'Turno 1',disponiveisbase:9,horasextradisponiveis:8};
    const team={...source,data:{capacity:[{...source.data.capacity[0],production_basis:'team',team_rate_per_hour:100,reference_team_size:9}],scenarios:[scenario]}};
    expect(build({source:team,scenarioName:'Teste'}).rows[0].capacity_month).toBeNull();
    expect(build({source:{...team,data:{...team.data,scenarios:[{...scenario,active:false}]}},scenarioName:'Teste'}).rows[0].capacity_month).toBeNull();
  });
  it('exige fonte do setor selecionado e mantém capacidade indisponível para vigência mensal parcial',()=>{
    expect(build({source:{...source,sector_id:'CS'}}).rows).toEqual([]);
    expect(build({source:{...source,data:{capacity:[{...source.data.capacity[0],valid_from:'2026-11-15'}]}}}).rows[0].capacity_month).toBeNull();
  });
  it('distribui somente metas pelos vínculos nativos e preserva os totais',()=>{
    const people={employees:[{id:'p1',name:'Pessoa 1'},{id:'p2',name:'Pessoa 2'}],allocations:['p1','p2'].map(id=>({employee_id:id,cell_id:'pack',shift:'1º Turno',valid_from:'2026-01-01'})),vacations:[]};
    const result=build({source:{...source,data:{capacity:[{...source.data.capacity[0],goal_distribution:'equal'}]}},people});
    expect(result.rows[0].person_goals.reduce((total,row)=>total+row.goal,0)).toBe(result.rows[0].goal);
    expect(result.rows[0].person_goals).toHaveLength(2);
    expect(result.rows[0].unassigned_target).toBe(0);
    expect(result.rows[0].person_goals.every(row=>!('produced' in row))).toBe(true);
  });
});
describe('divisão da meta, com unidade física e soma preservada',()=>{
  it('usa nove participantes e distribui o resto de peças sem perder quantidade',()=>{
    const result=splitCollectiveGoal(901,'pieces',Array.from({length:9},(_,i)=>({id:String(i)})));
    expect(result.complete).toBe(true);expect(result.rows.reduce((sum,row)=>sum+row.goal,0)).toBe(901);expect(result.rows.every(row=>Number.isInteger(row.goal))).toBe(true);
  });
  it('preserva milésimos de metros e não atribui meta a uma equipe desconhecida',()=>{
    const result=splitCollectiveGoal(10.001,'meters',[{id:'a'},{id:'b'},{id:'c'}]);expect(result.rows.reduce((sum,row)=>sum+row.goal,0)).toBeCloseTo(10.001);
    expect(splitCollectiveGoal(900,'pieces',[])).toMatchObject({complete:false,unassigned_target:900});
  });
});
