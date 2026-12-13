import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { usePeopleLsmSource } from '@/hooks/usePeopleLsmSource';
import { getWorkspaceContext } from '@/lib/sectorWorkspaceRuntime.mjs';
import { buildIndustrialReferencePlanning } from '@/lib/peopleIndustrialPlanning';
import { getUnitLabel } from '@/lib/productionUnitRules';
import { CellLabel, ShiftLabel } from '@/components/daily/DailyTableElements';
import { PeoplePanel, PeopleTable, Notice } from './PeopleShared';
import { fmtNumber } from './peoplePresentation';
import { Button } from '@/components/ui/button';
import { Dialog,DialogContent,DialogHeader,DialogTitle,DialogDescription } from '@/components/ui/dialog';

export default function PeopleIndustrialPlanningPanel({ workspace, filters, production, buildOriginUrl }) {
  const enabled=workspace.data?.permissions?.manage_hr_records===true;
  const query=usePeopleLsmSource(enabled);
  const scope=getWorkspaceContext();
  const [scenarioName,setScenarioName]=useState('');
  const [distributionId,setDistributionId]=useState(null);
  const context=production?.context || workspace.data?.goalContext;
  const result=useMemo(()=>query.data?.available?buildIndustrialReferencePlanning({source:query.data,cells:scope?.cells,sectorId:scope?.id,goalContext:context,goalError:production&&production.state!=='ready'?'Metas ainda não confirmadas':workspace.data?.goalError,from:filters.from,to:filters.to,selectedCells:filters.cells,selectedShifts:filters.shifts,scenarioName,production:production?.rows,people:workspace.data}):null,[query.data,scope?.id,scope?.cells,context,production,workspace.data,filters.from,filters.to,filters.cells,filters.shifts,scenarioName]);
  if(!enabled || !result) return null;
  const distributionRow=result.rows.find(row=>row.id===distributionId && !row.distribution_suspended && row.goal_distribution==='equal');
  return <PeoplePanel title="Planejamento industrial vinculado às metas" visualKind="capacity" description="Estimativa mensal por célula, turno e unidade, com metas do cadastro produtivo do LeoFlow."
    actions={<label className="text-xs font-medium">Hipótese industrial<select aria-label="Hipótese industrial" className="people-field" value={scenarioName} onChange={e=>setScenarioName(e.target.value)}><option value="">Base industrial</option>{scenarioName&&!result.scenarioNames.includes(scenarioName)&&<option value={scenarioName} disabled>Hipótese selecionada indisponível</option>}{result.scenarioNames.map(name=><option key={name} value={name}>{name}</option>)}</select></label>}>
    <div className="p-4"><Notice warning={!result.active} title={result.active?'Estimativa de referência mensal':'Base LSM pausada no planejamento'} text="Equipe, horas mensais, produtividade e eficiência são premissas editáveis. A estimativa não substitui a escala diária ou a validação de competências. Meses parciais mostram a meta do recorte; a comparação exige o mês completo." /></div>
    <PeopleTable rows={result.rows} columns={[
      {key:'month',label:'Mês'},
      {key:'cell',label:'Célula / turno',render:row=><div className="space-y-1"><CellLabel cell={row.cell}/><ShiftLabel shift={`${row.shift}º Turno`} clock/></div>},
      {key:'unit',label:'Unidade',render:row=><div>{row.unit?getUnitLabel(row.unit):'Vincular unidade'}{row.unit_inferred&&<p className="text-xs text-muted-foreground">Conforme a meta nativa</p>}</div>},
      {key:'goal',label:'Meta nativa do recorte',render:row=><Link className="font-semibold text-blue-600" to={`/celulas-metas?tab=goals&date=${encodeURIComponent(row.from)}&cell=${encodeURIComponent(row.cell_id)}&shift=${encodeURIComponent(`${row.shift}º Turno`)}&unit=${encodeURIComponent(row.unit||'')}`}>{fmtNumber(row.goal)}</Link>},
      ...(scenarioName?[{key:'scenario_goal',label:'Meta na hipótese',render:row=>fmtNumber(row.scenario_goal)}]:[]),
      {key:'capacity_month',label:'Capacidade de referência / mês',render:row=><div>{fmtNumber(row.capacity_month)}<p className="text-xs text-amber-700 dark:text-amber-400">Estimativa{row.staff_basis==='native_allocations'?' · equipe e férias nativas':''}</p></div>},
      {key:'forecast_gap',label:'Saldo da estimativa',render:row=>fmtNumber(row.forecast_gap)},
      {key:'goal_distribution',label:'Distribuição da meta',render:row=>row.distribution_suspended?'Distribuição pausada':row.goal_distribution==='equal'?<Button size="sm" variant="outline" onClick={()=>setDistributionId(row.id)}>Ver metas por pessoa</Button>:'Coletiva da célula'},
      {key:'issues',label:'Origem e pendências',render:row=><div className="max-w-72 space-y-2"><p className="text-xs text-muted-foreground">{row.issues.join(' ')||'Mesma célula, turno, período e unidade.'}</p>{!row.full_month&&buildOriginUrl&&<Link className="text-xs text-blue-600" to={buildOriginUrl('/pessoas-capacidade',{from:`${row.month}-01`,to:row.month_end,window:'',detail:''})}>Abrir mês completo</Link>}<Link className="block text-xs text-blue-600" to={`/pessoas-analise?from=${filters.from}&to=${filters.to}&section=lsm#people-lsm-source`}>Editar e pausar referências</Link></div>},
    ]} empty="Nenhuma meta ou referência industrial vinculada neste filtro."/>
    {distributionRow&&<Dialog open onOpenChange={open=>!open&&setDistributionId(null)}><DialogContent className="max-w-xl"><DialogHeader><DialogTitle>Metas por pessoa · {distributionRow.cell}</DialogTitle><DialogDescription>Divisão da meta nativa pelos participantes com alocação vigente, excluindo férias aprovadas. A produção permanece coletiva. Revise as jornadas e outras ausências antes de transformar o planejamento em cobrança individual.</DialogDescription></DialogHeader><p className="text-sm">Meta da célula: {fmtNumber(distributionRow.goal)} · Sem destinatário: {fmtNumber(distributionRow.unassigned_target)}</p><PeopleTable rows={distributionRow.person_goals.map(row=>({...row,id:row.employee_id}))} columns={[{key:'name',label:'Participante'},{key:'goal',label:'Meta planejada',render:row=>fmtNumber(row.goal)}]} empty="Confirme os participantes nas alocações da célula para distribuir a meta."/><Button variant="outline" onClick={()=>setDistributionId(null)}>Fechar</Button></DialogContent></Dialog>}
  </PeoplePanel>;
}
