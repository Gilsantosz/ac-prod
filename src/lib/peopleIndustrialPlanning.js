import { supabase } from '@/lib/supabaseClient';
import { getWorkspaceContext, workspaceError } from '@/lib/sectorWorkspaceRuntime.mjs';
import { analyzeGoalProgress } from '@/lib/goalProgress';
import { getCanonicalCellKey } from '@/lib/productionStagePolicyService';
import { normalizeProductionUnit } from '@/lib/productionUnitRules';
import { civilDate, addCivilDays } from '@/lib/peopleCapacityDomain';
import { splitCollectiveGoal } from '@/lib/peopleGoalDistribution';

export const INDUSTRIAL_FIELDS = {
  capacity: [['equipeminima','Equipe mínima'],['equipeideal','Equipe de referência'],['equipemaxima','Equipe máxima'],['horasliquidasmes','Horas líquidas por pessoa/mês'],['oee','Eficiência de referência (0 a 1)'],['produtividadepadraounidh','Unidades por pessoa-hora'],['limitesimultaneoferias','Limite de férias simultâneas']],
  demand: [['ano','Ano'],['mes','Mês','text'],['previsaodemanda','Previsão de demanda'],['demandaconfirmada','Demanda de referência'],['fonte','Fonte','text']],
  scenarios: [['cenario','Nome do cenário','text'],['ano','Ano'],['mes','Mês','text'],['disponiveisbase','Equipe base da hipótese'],['afastamentosadicionais','Pessoas adicionais fora'],['temporarios','Pessoas temporárias'],['transferenciasrecebidas','Transferências recebidas'],['horasextradisponiveis','Horas extras de trabalho (pessoa-h)'],['aumentodemanda','Aumento da demanda (fração: 0,10 = 10%)']],
  routes: [['produto','Produto','text'],['operacao','Operação','text'],['turnopreferencial','Turno preferencial','text'],['tempopadraominunid','Minutos por unidade'],['observacao','Observação','text']],
  costs: [['customediorh','Custo por hora'],['adicionalhe','Adicional de hora extra'],['fonte','Fonte','text']],
  parameters: [['parametro','Parâmetro','text'],['valor','Valor','text'],['unidade','Unidade do parâmetro','text'],['observacao','Observação','text']],
};

export async function updatePeopleLsmPlanning({ source, category = null, sourceIndex = null, patch = {}, planningActive = null, requestId, client = supabase }) {
  const captured = getWorkspaceContext();
  if (!captured?.id || source?.sector_id !== captured.id) throw workspaceError();
  const { data, error } = await client.rpc('update_hr_lsm_planning_v1', {
    p_request_id: requestId, p_workbook_id: source.id, p_expected_revision: source.revision,
    p_category: category, p_source_index: sourceIndex, p_patch: patch, p_planning_active: planningActive,
  });
  const current = getWorkspaceContext();
  if (current?.id !== captured.id || current?.generation !== captured.generation || current?.accountId !== captured.accountId) throw workspaceError();
  if (error) throw new Error(/STALE_REVISION/.test(error.message) ? 'A referência foi alterada. Atualize antes de salvar novamente.' : error.message);
  if (data?.record?.sector_id !== captured.id) throw workspaceError();
  return data;
}

const shift = (value) => String(value || '').match(/[123]/)?.[0] || null;
const number = (value) => value !== null && value !== '' && value !== undefined && Number.isFinite(Number(value)) ? Number(value) : null;
const unit = (value) => normalizeProductionUnit(value, null);
const monthEnd = (month) => new Date(Date.UTC(Number(month.slice(0,4)), Number(month.slice(5,7)), 0)).toISOString().slice(0,10);
const monthNumber = (value) => {
  const names = ['jan','fev','mar','abr','mai','jun','jul','ago','set','out','nov','dez'];
  const index = names.indexOf(String(value || '').toLowerCase().slice(0,3));
  const result = index >= 0 ? index + 1 : Number(value);
  return result >= 1 && result <= 12 ? String(result).padStart(2,'0') : null;
};
export const industrialCell = (row, cells = []) => row.cell_id
  ? cells.find((cell) => cell.id === row.cell_id)
  : cells.filter((cell) => getCanonicalCellKey(cell.name) === getCanonicalCellKey(row.celula)).length === 1
    ? cells.find((cell) => getCanonicalCellKey(cell.name) === getCanonicalCellKey(row.celula)) : null;

/** Monthly estimates use editable assumptions, while targets always use the native goal engine.
 * Partial months are displayed with their own target but never compared to a full-month estimate. */
export function buildIndustrialReferencePlanning({ source, cells = [], sectorId, goalContext = {}, goalError, from, to, selectedCells = [], selectedShifts = [], scenarioName = '', production = [], people = {} }) {
  if(goalContext==null){goalContext={};goalError=goalError||'Metas nativas ainda não confirmadas.';}
  const days=civilDate(to).dayNumber-civilDate(from).dayNumber+1;
  if(days<1||days>366)throw new Error('Selecione um intervalo válido de até 366 dias para o planejamento industrial.');
  const monthCount = (Number(to.slice(0,4))-Number(from.slice(0,4)))*12 + Number(to.slice(5,7))-Number(from.slice(5,7)) + 1;
  if (monthCount < 1 || monthCount > 13) throw new Error('Selecione até 366 dias para o planejamento industrial.');
  if (!source?.available || source.sector_id !== sectorId) return { rows: [], scenarioNames: [], issues: ['Base industrial não confirmada neste setor.'] };
  const active = source.planning_active !== false;
  const references = (source.data?.capacity || []);
  const scenarioRows = (source.data?.scenarios || []).filter((row) => row.active !== false);
  const scenarioNames = [...new Set(scenarioRows.map(row => row.cenario).filter(Boolean))];
  const context = {
    goals: (goalContext.goals || []).filter(row => !row.sector_id || row.sector_id === sectorId).map(row => ({ ...row, sector_id:sectorId })),
    calendar: (goalContext.calendar || []).filter(row => !row.sector_id || row.sector_id === sectorId).map(row => ({ ...row, sector_id:sectorId })),
  };
  const buckets = goalError ? [] : analyzeGoalProgress([], context, { period:{from,to}, cellNames:cells.map(c=>c.name), filters:{sector_id:sectorId}, includeInsights:false }).goalBuckets;
  const groups = new Map();
  const key = (month,cellId,turn,metricUnit) => JSON.stringify([month,cellId,turn,metricUnit]);
  for (const bucket of buckets) {
    const cell = cells.find(row=>row.name===bucket.cell);
    if (!cell || !unit(bucket.metric_unit)) continue;
    const id = key(bucket.date.slice(0,7),cell.id,shift(bucket.shift),unit(bucket.metric_unit));
    if (!groups.has(id)) groups.set(id,{id,month:bucket.date.slice(0,7),cell_id:cell.id,cell:cell.name,shift:shift(bucket.shift),unit:unit(bucket.metric_unit),goal:0,goal_ids:[],goal_dates:[],missing_goal:false});
    const group = groups.get(id);
    if (bucket.target == null) group.missing_goal=true; else group.goal+=bucket.target;
    if(bucket.goal_id) group.goal_ids.push(bucket.goal_id);
    if(bucket.goal_date) group.goal_dates.push(bucket.goal_date);
  }
  for (let index=0;index<monthCount;index++) {
    const date = new Date(Date.UTC(Number(from.slice(0,4)),Number(from.slice(5,7))-1+index,1));
    const month = date.toISOString().slice(0,7);
    for (const ref of references) {
      const cell = industrialCell(ref,cells); if(!cell) continue;
      const turn=shift(ref.turno);
      const existing=[...groups.values()].filter(g=>g.month===month && g.cell_id===cell.id && g.shift===turn);
      const metric=unit(ref.metric_unit) || (existing.length===1 ? existing[0].unit:null);
      const id=key(month,cell.id,turn,metric);
      if(!existing.length && !groups.has(id)) groups.set(id,{id,month,cell_id:cell.id,cell:cell.name,shift:turn,unit:metric,goal:null,goal_ids:[],goal_dates:[],missing_goal:true});
    }
  }
  const rows=[...groups.values()].filter(g=>(!selectedCells.length || selectedCells.includes(g.cell_id) || selectedCells.includes(g.cell)) && (!selectedShifts.length || selectedShifts.some(s=>shift(s)===g.shift))).map(group=>{
    const matching=references.filter(ref=>industrialCell(ref,cells)?.id===group.cell_id && shift(ref.turno)===group.shift);
    const uniqueUnits=new Set([...groups.values()].filter(g=>g.month===group.month && g.cell_id===group.cell_id && g.shift===group.shift).map(g=>g.unit).filter(Boolean));
    const linked=matching.filter(ref=>unit(ref.metric_unit)===group.unit || (!ref.metric_unit && uniqueUnits.size===1 && !!group.unit));
    const enabled=linked.filter(ref=>ref.active!==false && (!ref.valid_from || ref.valid_from<=`${group.month}-01`) && (!ref.valid_until || ref.valid_until>=monthEnd(group.month)));
    const ref=enabled.length===1?enabled[0]:null;
    const issues=[];
    if(!active) issues.push('Base LSM pausada; não participa do planejamento.');
    if(goalError) issues.push('Metas nativas indisponíveis.');
    if(group.missing_goal) issues.push('Meta nativa não cadastrada para este recorte.');
    if(!group.unit || matching.some(r=>!r.metric_unit) && uniqueUnits.size>1) issues.push('Defina a unidade na referência; as metas têm unidades distintas.');
    if(!enabled.length) issues.push(linked.length?'Referência pausada ou fora da vigência.':'Vincule uma referência à célula, turno e unidade.');
    if(enabled.length>1) issues.push('Há referências ativas sobrepostas; pause a duplicada.');
    const fullMonth=from<=`${group.month}-01` && to>=monthEnd(group.month);
    if(!fullMonth) issues.push('Mês parcial: abra o mês completo para comparar com a capacidade mensal.');
    const scenarioMatches=scenarioName?scenarioRows.filter(row=>row.cenario===scenarioName && industrialCell(row,cells)?.id===group.cell_id && shift(row.turno)===group.shift && String(row.ano)===group.month.slice(0,4) && monthNumber(row.mes)===group.month.slice(5,7) && (row.metric_unit?unit(row.metric_unit)===group.unit:uniqueUnits.size===1) && (!row.valid_from||row.valid_from<=`${group.month}-01`) && (!row.valid_until||row.valid_until>=monthEnd(group.month))):[];
    const scenario=scenarioMatches.length===1?scenarioMatches[0]:null;
    if(scenarioName && !scenario) issues.push('Cenário ausente, pausado ou duplicado neste mês e turno.');
    const staff=number(scenario?.disponiveisbase ?? ref?.equipeideal);
    const extra=number(scenario?.horasextradisponiveis ?? 0);
    const staffCount=staff==null?null:staff-(number(scenario?.afastamentosadicionais??0)??0)+(number(scenario?.temporarios??0)??0)+(number(scenario?.transferenciasrecebidas??0)??0);
    const team=ref?.production_basis==='team';
    const referenceTeam=number(ref?.reference_team_size);
    const hours=number(ref?.horasliquidasmes),rate=number(team?ref?.team_rate_per_hour:ref?.produtividadepadraounidh),efficiency=number(ref?.oee);
    const premiseKnown=hours>0 && rate!=null && rate>=0 && efficiency!=null && efficiency>=0 && efficiency<=1 && staffCount!=null && staffCount>=0 && extra>=0 && (!team || referenceTeam>0);
    if(!premiseKnown) issues.push('Informe equipe, horas, produtividade e eficiência de referência válidas.');
    const teamKnown=!team || staffCount>=referenceTeam;
    if(team&&!teamKnown) issues.push('A equipe disponível é menor que a composição da taxa cadastrada. Cadastre uma curva para essa composição; a produção não é dividida entre os membros.');
    if(team&&extra>0) issues.push('Horas extras individuais não equivalem a horas de equipe; informe jornadas simultâneas no modelo diário.');
    const capacityMonth=active && ref && premiseKnown && teamKnown && (!team||extra===0) && (!scenarioName || scenario)?(team?hours:hours*staffCount+extra)*rate*efficiency:null;
    const target=group.missing_goal || goalError?null:group.goal;
    const scenarioTarget=target==null?null:target*(1+(number(scenario?.aumentodemanda??0)??0));
    const observed=production.filter(row=>row.cell_id===group.cell_id && shift(row.shift)===group.shift && unit(row.metric_unit ?? row.unit)===group.unit && row.date?.slice(0,7)===group.month && row.observed && Number.isFinite(row.realized_quantity));
    const distribution=ref?.goal_distribution || linked[0]?.goal_distribution || matching[0]?.goal_distribution || 'collective';
    const assigned=new Map();let unassigned=distribution==='equal'?target:0;
    const distributionSuspended=distribution==='equal'&&(!active||!ref);
    if(distribution==='equal'&&!distributionSuspended&&target!=null) {
      unassigned=0;
      for(const bucket of buckets.filter(row=>row.cell===group.cell && shift(row.shift)===group.shift && unit(row.metric_unit)===group.unit && row.date.slice(0,7)===group.month)) {
        const members=(people.employees||[]).filter(person=>person.active!==false&&(people.allocations||[]).some(allocation=>allocation.employee_id===person.id&&(!allocation.sector_id||allocation.sector_id===sectorId)&&allocation.cell_id===group.cell_id&&shift(allocation.shift)===group.shift&&allocation.valid_from<=bucket.date&&(!allocation.valid_until||allocation.valid_until>=bucket.date))&&!(people.vacations||[]).some(vacation=>vacation.employee_id===person.id&&['approved','in_progress','completed'].includes(vacation.status)&&vacation.start_date<=bucket.date&&vacation.end_date>=bucket.date));
        const part=splitCollectiveGoal(bucket.target,group.unit,members);
        if(!part.complete)unassigned+=bucket.target??0;
        for(const person of part.rows){const previous=assigned.get(person.employee_id)||{...person,goal:0};previous.goal+=person.goal;assigned.set(person.employee_id,previous);}
      }
      if(unassigned>0)issues.push('Parte da meta não tem participantes confirmados neste período; confira as alocações.');
    }
    return {...group,goal:target,scenario_goal:scenarioTarget,goal_ids:[...new Set(group.goal_ids)],goal_dates:[...new Set(group.goal_dates)],source_index:ref?.source_index ?? linked[0]?.source_index ?? matching[0]?.source_index,source_revision:source.revision,reference_active:active && !!ref,unit_inferred:!!ref&&!ref.metric_unit,capacity_month:capacityMonth,capacity:fullMonth?capacityMonth:null,forecast_gap:fullMonth && capacityMonth!=null && scenarioTarget!=null?capacityMonth-scenarioTarget:null,observed_production:observed.length?observed.reduce((sum,row)=>sum+row.realized_quantity,0):null,observed_days:new Set(observed.map(row=>row.date)).size,full_month:fullMonth,issues,estimated:true,goal_distribution:distribution,distribution_suspended:distributionSuspended,person_goals:[...assigned.values()],unassigned_target:unassigned,scenario_name:scenario?.cenario||null,from:from>`${group.month}-01`?from:`${group.month}-01`,to:to<monthEnd(group.month)?to:monthEnd(group.month),month_end:monthEnd(group.month),next_month:addCivilDays(monthEnd(group.month),1)};
  });
  return { rows,scenarioNames,active,methodology:'industrial-reference/monthly-v1',issues:goalError?[String(goalError)]:[] };
}
