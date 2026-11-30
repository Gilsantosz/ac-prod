import { useContext, useEffect, useMemo, useRef, useState } from 'react';
import { Sparkles, FileText, AlertTriangle, Settings, X, Save } from 'lucide-react';
import { QueryClientContext } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { usePeopleWorkspace } from '@/hooks/usePeopleWorkspace';
import { usePeopleDashboardSources } from '@/hooks/usePeopleDashboardSources';
import { generateVacationPlan } from '@/lib/peopleVacationAutoPlanner';
import { getUnitLabel } from '@/lib/productionUnitRules';
import { registeredPeopleTeam } from '@/lib/peopleRegisteredTeam';
import { addCivilDays } from '@/lib/peopleCapacityDomain';
import { validPeopleDateRange } from '@/lib/peopleDashboardNavigation';
import { civilDate, civilToday, fmtNumber, canEditPeopleEntity } from './peoplePresentation';
import { PeopleVacationDateInput } from './PeopleVacationDates';
import './peopleVacationReferences.css';

const impactLevel=suggestion=>!suggestion.production_ranked?['pending','A conferir']:suggestion.production_impact.score<=.1?['low','Baixo']:suggestion.production_impact.score<=.3?['medium','Médio']:['high','Alto'];
export default function PeopleVacationAutoPlanner({ filters, onUse, standalone = false, onOpenStandalone, canSaveAll = false }) {
  // Opcional: a revisão isolada do gerador pode não ter um QueryClient (testes de unidade).
  const queryClient = useContext(QueryClientContext);
  const [open, setOpen] = useState(standalone);
  const [from, setFrom] = useState(validPeopleDateRange(filters.from,filters.from)?filters.from:civilToday());
  const [to, setTo] = useState(() => validPeopleDateRange(from,filters.to) && filters.to <= addCivilDays(from, 365) ? filters.to : addCivilDays(from, 365));
  const [days, setDays] = useState('30');
  // Padrão: cada pessoa recebe o saldo do período aquisitivo (CLT). Digitar dias passa para duração fixa.
  const [durationMode, setDurationMode] = useState('acquisitive');
  const [bulk, setBulk] = useState(null);
  const [employee, setEmployee] = useState('');
  const [personMode,setPersonMode]=useState('team');
  const [generated, setGenerated] = useState(null);
  const [error, setError] = useState('');
  const [running,setRunning]=useState(false);
  const [progress,setProgress]=useState(null);
  const worker=useRef(null);
  const workerTimeout=useRef(null);
  const cells = filters.cells || [], shifts = filters.shifts || [];
  const validWindow = validPeopleDateRange(from, to) && to <= addCivilDays(from, 365);
  const validDuration=validWindow&&(durationMode==='acquisitive'||(Number.isInteger(Number(days))&&Number(days)>=1&&Number(days)<=61&&addCivilDays(from,Number(days)-1)<=to));
  const workspace = usePeopleWorkspace({ from, to, cell: cells, shift: shifts, capacity: false, goals: true, detail: true, enabled: open && validWindow });
  const today=civilToday();
  const historicalTo=validWindow&&from<today?addCivilDays(from,-1):addCivilDays(today,-1);
  const historicalFrom=addCivilDays(historicalTo,-29);
  const sources=usePeopleDashboardSources({from:historicalFrom,to:historicalTo,enabled:open&&validWindow,includePcp:false});
  const data = workspace.data;
  const production=sources.production;
  const goalFingerprint=useMemo(()=>JSON.stringify([workspace.goalsLoading,data?.goalError,data?.goalContext]),[workspace.goalsLoading,data?.goalError,data?.goalContext]);
  const fingerprint = JSON.stringify([goalFingerprint,from, to, days, durationMode, employee, personMode, cells, shifts, workspace.scope?.id, workspace.scope?.generation, workspace.user?.id, workspace.user?.permission_version, data?.revision, data?.config?.revision, production?.state, production?.source_revision]);
  const result = generated?.fingerprint === fingerprint ? generated.result : null;
  useEffect(() => { setError('');setRunning(false);setProgress(null);clearTimeout(workerTimeout.current);worker.current?.terminate();worker.current=null;return()=>{clearTimeout(workerTimeout.current);worker.current?.terminate();worker.current=null;}; }, [fingerprint]);
  const cancel=()=>{clearTimeout(workerTimeout.current);worker.current?.terminate();worker.current=null;setRunning(false);setProgress(null);setError('Geração cancelada. Nenhuma sugestão foi salva.');};
  const generate = () => {
    setError('');
    try {
      if (!data || workspace.isFetching || workspace.error) throw new Error('Aguarde a atualização da equipe e dos períodos.');
      if(workspace.goalsLoading)throw new Error('Aguarde a consulta das metas antes de gerar a proposta.');
      if(!validDuration)throw new Error('Informe de 1 a 61 dias e uma janela que comporte todo o período.');
      if(personMode==='person'&&!employee)throw new Error('Selecione o colaborador para gerar a proposta individual.');
      const params={data,from,to,days,mode:durationMode,cells,shifts,employee:personMode==='person'?employee:'',today};
      const finish=value=>{clearTimeout(workerTimeout.current);setGenerated({fingerprint,result:value});setRunning(false);setProgress(null);worker.current?.terminate();worker.current=null;};
      const fallback=message=>{setError(message);try{finish(generateVacationPlan(params));}catch(failure){clearTimeout(workerTimeout.current);worker.current?.terminate();worker.current=null;setRunning(false);setProgress(null);setError(failure.message||message);}};
      if(typeof Worker==='undefined'){finish(generateVacationPlan(params));return;}
      setRunning(true);setProgress(null);
      const current=new Worker(new URL('../../lib/peopleVacationPlanner.worker.js',import.meta.url),{type:'module'});
      worker.current=current;
      const requestId=crypto.randomUUID();
      current.onmessage=event=>{
        if(worker.current!==current||event.data.requestId!==requestId)return;
        if(event.data.progress){setProgress(event.data.progress);return;}
        if(event.data.error){fallback('A comparação produtiva não foi confirmada. As sugestões abaixo usam a cobertura cadastrada. '+event.data.error);return;}
        finish(event.data.result);
      };
      current.onerror=()=>{if(worker.current!==current)return;fallback('A comparação produtiva não foi confirmada. As sugestões abaixo usam a cobertura cadastrada.');};
      workerTimeout.current=setTimeout(()=>{if(worker.current!==current)return;fallback('O limite de 45 segundos da comparação produtiva foi atingido. As sugestões abaixo usam a cobertura cadastrada.');},45000);
      current.postMessage({requestId,params,production:{productionSource:production,historicalFrom,historicalTo}});
    } catch (failure) { setRunning(false);setError(failure.message); }
  };
  const team = data ? registeredPeopleTeam(data, { from, to, cells, shifts }) : [];
  const saveAll = async suggestions => {
    if (bulk?.running) return;
    const state = { running: true, done: 0, total: suggestions.length, saved: 0, failed: [] };
    setBulk({ ...state });
    // Carregado só ao salvar: a revisão das sugestões não depende do cliente do banco.
    const [{ savePeopleControlVacation }, { refreshPeopleAfterSave }] = await Promise.all([
      import('@/lib/peopleControlService'), import('@/lib/peopleRefresh')]);
    for (const suggestion of suggestions) {
      try {
        await savePeopleControlVacation({ requestId: crypto.randomUUID(), payload: { employee_id: suggestion.employee_id,
          start_date: suggestion.start_date, end_date: suggestion.end_date, abono_days: 0, control_confirmed: false } });
        state.saved += 1;
      } catch (failure) { state.failed.push(`${suggestion.name}: ${failure.message}`); }
      state.done += 1; setBulk({ ...state });
    }
    setBulk({ ...state, running: false });
    if (queryClient) await refreshPeopleAfterSave(queryClient);
  };
  const review= suggestion=>onUse(suggestion);
  const setupUrl=entity=>{const params=new URLSearchParams({tab:'coverage',editor:entity,from,to});for(const cell of cells)params.append('cell',cell);for(const shift of shifts)params.append('shift',shift);if(workspace.scope?.id)params.set('sector',workspace.scope.id);return '/capacidade-pessoas?'+params;};
  const pendingReferences=result?.suggestions.filter(s=>s.reference_pending)||[];
  const emergency=result?.suggestions.filter(s=>s.approval_kind==='emergency')||[];
  const ranked=result?.suggestions.filter(s=>s.production_ranked).length||0;
  const content=<section aria-label="Gerador automático de férias">
    {onOpenStandalone&&<Button variant="ghost" onClick={onOpenStandalone}>Abrir visão do gerador</Button>}
    <div className="people-auto-planner-form"><header className="people-auto-planner-heading"><FileText aria-hidden="true" /><div><h2>Gerar proposta de férias</h2><p>Defina o período de análise e os critérios para gerar datas com menor impacto na produção.</p></div></header>
      <div className="people-auto-planner-fields">
        <div><Label htmlFor="auto-vacation-from">Início da janela</Label><PeopleVacationDateInput id="auto-vacation-from" disabled={running} value={from} onChange={e => setFrom(e.target.value)} /></div>
        <div><Label htmlFor="auto-vacation-to">Fim da janela</Label><PeopleVacationDateInput id="auto-vacation-to" disabled={running} value={to} onChange={e => setTo(e.target.value)} /></div>
        <fieldset disabled={running}><legend>Duração das férias</legend><div className="people-auto-planner-person"><label><input type="radio" name="people-planner-duration" value="acquisitive" checked={durationMode==='acquisitive'} onChange={()=>setDurationMode('acquisitive')} />Saldo do período aquisitivo (CLT)</label><label><input type="radio" name="people-planner-duration" value="fixed" checked={durationMode==='fixed'} onChange={()=>setDurationMode('fixed')} />Dias informados</label></div></fieldset>
        <div><Label htmlFor="auto-vacation-days">Dias por colaborador</Label><Input id="auto-vacation-days" type="number" min="1" max="61" step="1" disabled={running} value={days} onChange={e => { setDays(e.target.value); setDurationMode('fixed'); }} /></div>
        <fieldset disabled={running}><legend>Gerar para</legend><div className="people-auto-planner-person"><label><input type="radio" name="people-planner-mode" value="team" checked={personMode==='team'} onChange={()=>{setPersonMode('team');setEmployee('');}} />Toda a equipe filtrada</label><label><input type="radio" name="people-planner-mode" value="person" checked={personMode==='person'} onChange={()=>setPersonMode('person')} />Um colaborador</label><select aria-label="Colaborador da proposta" className="people-field" value={employee} disabled={personMode!=='person'} onChange={e=>setEmployee(e.target.value)}><option value="">Selecione um colaborador</option>{team.map(person=><option key={person.id} value={person.id}>{person.name}</option>)}</select></div></fieldset>
        <Button type="button" disabled={running||!validDuration||!data||workspace.isFetching||workspace.goalsLoading||production?.state==='loading'||!!workspace.error} onClick={generate}><Sparkles aria-hidden="true" />{running?'Avaliando janelas…':'Gerar melhores datas'}</Button>
      </div>
      {!validWindow && <p role="alert" className="text-sm text-destructive">Defina uma janela válida de até 366 dias.</p>}
      {validWindow&&!validDuration&&<p role="alert" className="text-sm text-destructive">Informe de 1 a 61 dias e uma janela que comporte todo o período.</p>}
      {workspace.isLoading && <p role="status" className="people-planner-generation-status">Consultando equipe, férias e ausências desta janela…</p>}
      {workspace.error && <div role="alert" className="text-sm text-destructive">{workspace.error.message}<Button type="button" variant="outline" onClick={() => workspace.refetch()}>Tentar novamente</Button></div>}
      {workspace.goalsLoading&&<p className="people-planner-source-note">Consultando as metas vigentes para comparar as janelas na mesma base.</p>}
      {production?.state==='loading'&&<p className="people-planner-source-note">Consultando a produção histórica. Se a base não for confirmada, as sugestões usarão a cobertura cadastrada.</p>}
      {error && <p role="alert" className="mt-3 text-xs text-destructive">{error}</p>}
      {running&&<div className="people-planner-generation-status" role="status">{progress?`${progress.completed} de ${progress.total} colaboradores avaliados`:'Preparando modelos e jornadas…'}<Button variant="ghost" onClick={cancel}><X aria-hidden="true" />Cancelar geração</Button></div>}
    </div>
    {result&&<><div className="people-planner-source-note" role="status"><strong>{result.suggestions.length} sugestões geradas</strong> · Menor equipe prevista na janela: {result.before} antes → {result.after} com as sugestões. Nenhuma sugestão foi salva ou aprovada.</div>
      {canSaveAll&&result.suggestions.length>0&&<div className="people-planner-source-note flex flex-wrap items-center gap-3"><Button type="button" disabled={!!bulk?.running||workspace.isFetching} onClick={()=>saveAll(result.suggestions)}><Save aria-hidden="true" />{bulk?.running?`Salvando ${bulk.done} de ${bulk.total}…`:'Salvar todas como planejamento'}</Button><span>As férias ficam como <strong>planejadas</strong> para revisão e aprovação; nada é aprovado automaticamente.</span>{bulk&&!bulk.running&&<span role="status">{bulk.saved} salvas{bulk.failed.length?` · ${bulk.failed.length} com erro: ${bulk.failed.join('; ')}`:''}</span>}</div>}
      <div className="people-auto-planner-results"><section><header><h3>Impacto previsto por célula e turno</h3><p>Comparativo da equipe disponível antes e com as sugestões de férias.</p></header><div><table><thead><tr><th>Célula</th><th>Turno</th><th>Colaboradores cadastrados</th><th>Menor equipe antes<br />(no período)</th><th>Menor equipe com sugestões<br />(no período)</th></tr></thead><tbody>{result.groups.map(group=><tr key={`${group.cell}/${group.shift}`}><td>{group.cell}{group.context_pending&&<span className="block">Contexto a conferir</span>}</td><td>{group.shift}</td><td>{group.registered_people}</td><td>{group.before}</td><td>{group.after}{group.after===0&&<span className="block text-destructive">Sem cobertura no pico</span>}</td></tr>)}</tbody></table></div></section>
      <section><header><h3>Sugestões de férias ({result.suggestions.length})</h3><p>Datas sugeridas priorizando menor impacto entre as janelas avaliadas.</p></header><div><table><thead><tr><th>Colaborador</th><th>Célula</th><th>Período sugerido</th><th>Dias</th><th>Impacto no grupo</th><th aria-label="Ações" /></tr></thead><tbody>{result.suggestions.map(s=>{const [level,label]=impactLevel(s);return <tr key={s.employee_id}><th>{s.name}</th><td>{s.impact.map(group=>group.cell).filter((value,index,array)=>array.indexOf(value)===index).join(', ')}</td><td title={civilDate(s.start_date)+' a '+civilDate(s.end_date)}>{s.start_date.slice(0,4)===s.end_date.slice(0,4)?civilDate(s.start_date).slice(0,5)+' a '+civilDate(s.end_date).slice(0,5):civilDate(s.start_date)+' a '+civilDate(s.end_date)}{s.deadline&&<span className="block text-xs text-muted-foreground">Prazo legal: {civilDate(s.deadline)}{s.approval_kind==='emergency'?' · fora do prazo':''}</span>}</td><td>{s.days}</td><td><span className="people-planner-level" data-level={level}><i />{label}</span></td><td><Button type="button" variant="outline" aria-label="Revisar para salvar" disabled={workspace.isFetching||!!workspace.error||workspace.isSaving} onClick={()=>review(s)}>Revisar</Button></td></tr>;})}</tbody></table></div></section></div>
      <p className="people-planner-source-note">{ranked?`${ranked} ${ranked===1?'proposta com comparação produtiva completa':'propostas com comparação produtiva completa'}. Até 8 janelas por colaborador, após os critérios de prazo e cobertura. Indicador: exposição à meta ou perda pelo modelo, conforme identificado em cada proposta. Baixo: até 10%; médio: até 30%; alto: acima de 30%. As bases não se misturam no ranking.`:'Comparação produtiva pendente. As datas usam a heurística de cobertura da equipe; não representam produção estimada.'} Histórico consultado: {civilDate(historicalFrom)} a {civilDate(historicalTo)}. Recursos e unidades permanecem separados.</p>
      {ranked<result.suggestions.length&&<nav className="people-planner-setup-links" aria-label="Completar base para simulação produtiva">{canEditPeopleEntity(data?.permissions,'schedule')&&<Link to={setupUrl('schedule')}>Configurar jornadas</Link>}{canEditPeopleEntity(data?.permissions,'capacity_model')&&<Link to={setupUrl('capacity_model')}>Configurar modelos de capacidade</Link>}{canEditPeopleEntity(data?.permissions,'schedule')?<Link to="/pessoas-capacidade?tab=references">Conferir referências</Link>:<span>Solicite ao responsável a conferência de jornadas, modelos e referências.</span>}</nav>}
      <details className="people-planner-production-details"><summary>Conferir modelos, amostra e impacto por recurso</summary>{result.suggestions.map(s=><section key={s.employee_id}><h4 className="mt-3 font-semibold">{s.name} · {s.production_candidates||0} janelas produtivas avaliadas</h4>{s.production_impact?.score_basis&&<p>{s.production_impact.score_basis==='goal_deficit'?'Exposição à meta':s.production_impact.score_basis==='model_loss'?'Perda pelo modelo · meta/carga não comparável':'Base do indicador a conferir'}</p>}{(s.production_pending||s.production_impact?.pending||['Comparação produtiva não disponível neste ambiente.']).map(message=><p key={message}>{message}</p>)}{!!s.production_impact?.rows?.length&&<div className="overflow-x-auto"><table><thead><tr><th>Data</th><th>Célula / turno</th><th>Recurso / unidade</th><th>Capacidade antes</th><th>Com proposta</th><th>Variação</th><th>Amostra observada</th></tr></thead><tbody>{s.production_impact.rows.map(row=><tr key={row.id}><td>{civilDate(row.date)}</td><td>{row.cell} · {row.shift}</td><td>{row.machine_name||row.machine_id||'Célula'} · {row.unit?getUnitLabel(row.unit):'Unidade a conferir'}</td><td>{fmtNumber(row.before_capacity)}</td><td>{fmtNumber(row.after_capacity)}</td><td>{fmtNumber(row.delta_capacity)}</td><td>{fmtNumber(row.observed_quantity)} · {row.observed_days} dias</td></tr>)}</tbody></table></div>}</section>)}</details>
      <div className="people-planner-notices"><details><summary><AlertTriangle aria-hidden="true" /><span><strong>Referências pendentes ({pendingReferences.length})</strong><small>Colaboradores sem referência de férias no período selecionado.</small></span></summary><ul>{pendingReferences.length?pendingReferences.map(s=><li key={s.employee_id}>{s.name}: período aquisitivo não informado.</li>):<li>Nenhuma referência pendente entre as propostas.</li>}</ul></details><details><summary><AlertTriangle aria-hidden="true" /><span><strong>Sugestões emergenciais ({emergency.length})</strong><small>Confira as datas fora do prazo ou período de referência.</small></span></summary><ul>{emergency.length?emergency.map(s=><li key={s.employee_id}>{s.name}: pode ser aprovado em caráter emergencial após revisão.</li>):<li>Nenhuma sugestão emergencial.</li>}</ul></details></div>
      {result.skipped.length>0&&<details className="people-planner-source-note"><summary>{result.skipped.length} pessoas sem nova sugestão</summary><ul>{result.skipped.map(person=><li key={person.employee_id}>{person.name}: {person.reason}</li>)}</ul></details>}
    </>}
    {!result&&!running&&<p className="people-planner-source-note">As sugestões respeitam os filtros de célula e turno. Gere a proposta para conferir cobertura, referências e dados produtivos disponíveis.</p>}
  </section>;
  // Aberto pelo Copilot com ?gerar=1: gera a proposta sozinho quando a base termina de carregar (nada é salvo).
  const autoRun = useRef(standalone && new URLSearchParams(filters.query || '').get('gerar') === '1');
  // Espera também o histórico de produção: se ele chegar no meio, a geração em
  // andamento é cancelada (muda o fingerprint) e precisa recomeçar.
  useEffect(() => {
    if (!autoRun.current) return;
    if (result || error) { autoRun.current = false; return; }
    if (!data || workspace.isFetching || workspace.error || workspace.goalsLoading || running || production?.state === 'loading') return;
    generate();
  });
  if(standalone)return <div className="people-auto-planner is-standalone">{content}</div>;
  return <details className="people-auto-planner" onToggle={event=>setOpen(event.currentTarget.open)}><summary className="people-vacation-disclosure-title"><Settings aria-hidden="true" /><span><strong>Gerador automático de férias</strong><small>Sugere períodos com base no saldo, histórico e cobertura da equipe.</small></span></summary>{open&&content}</details>;
}
