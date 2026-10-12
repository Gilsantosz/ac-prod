import { useEffect, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useSearchParams } from 'react-router-dom';
import { toast } from 'sonner';
import { useAuth } from '@/lib/AuthContext';
import { supabase } from '@/lib/supabaseClient';
import { useSectorWorkspace } from '@/components/sectors/SectorWorkspace';
import { getWorkspaceContext } from '@/lib/sectorWorkspaceRuntime.mjs';
import { getWorkstations, getEffectiveProductionGoals } from '@/lib/cellsGoalsService';
import { canonicalProductionStage } from '@/lib/productionStagePolicyService';
import { getUnitLabel } from '@/lib/productionUnitRules';
import { assessPlanningLoad } from '@/lib/pcpPlanning';
import { getPcpV3Orders, getPcpV3Plan, getPcpV3Plans, getPcpV3Sources, getPcpV3Source, getPcpV3Revisions,
  mutatePcpV3Plan, validatePcpV3Plan, pcpTrackingHref, pcpErrorMessage } from '@/lib/pcpV3Service';
import { CalendarDays, Download, FileText, History, ArrowRight, Check, X } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import PeopleCoverageSummary from '@/components/people/PeopleCoverageSummary';
import PeoplePcpPlanningPanel from '@/components/people/PeoplePcpPlanningPanel';

const STAGES = { cut:'Corte', edge:'Borda', drill:'Furação', cnc:'Usinagem', joinery:'Marcenaria', separation:'Separação', packaging:'Embalagem', shipping:'Expedição' };
const STATUS = { draft:'Rascunho', published:'Publicada', superseded:'Substituída', cancelled:'Cancelada' };
const statusTone = status => status==='draft'?'border-amber-500/30 bg-amber-500/10 text-amber-600 dark:text-amber-400':status==='published'?'border-emerald-500/30 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400':'bg-secondary text-muted-foreground';
const scopeKey = t => `${t.orderId}:${t.stage}:${t.unit}`;
const today = () => new Date().toLocaleDateString('en-CA', { timeZone:'America/Sao_Paulo' });
const selectStyle = 'h-10 w-full rounded-xl border border-input bg-background px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring';
const shifts = ['1º Turno','2º Turno','3º Turno'];
const rowShifts = station => station?.shifts?.length ? station.shifts : shifts;
const panelStyle = 'min-w-0 rounded-3xl border-border p-4 sm:p-6 space-y-4';
const tableStyle = 'w-full min-w-[1000px] text-sm [&_th]:bg-secondary/40 [&_th]:px-4 [&_th]:py-3 [&_th]:text-left [&_th]:text-[10px] [&_th]:uppercase [&_th]:tracking-wider [&_th]:text-muted-foreground [&_td]:px-4 [&_td]:py-3 [&_tbody_tr]:border-t [&_tbody_tr]:border-border/60';
function Pages({ page, count, size, change }) {
  return <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground"><span>{count == null ? 'Contagem indisponível' : `${count} registros · página ${page+1}`}</span><div className="flex gap-2"><Button size="sm" variant="outline" disabled={page===0} onClick={()=>change(page-1)}>Anterior</Button><Button size="sm" variant="outline" disabled={count == null || (page+1)*size>=count} onClick={()=>change(page+1)}>Próxima</Button></div></div>;
}

export default function PcpV3PlanningTab({ release, onDownloadOriginal }) {
  const { user } = useAuth();
  const workspace = useSectorWorkspace();
  const sectorId = workspace?.context?.id || release.sector_id;
  const queryClient = useQueryClient();
  const [params,setParams] = useSearchParams();
  const batchId = params.get('importId') || '';
  const planId = params.get('planId') || '';
  const revisionId = params.get('revisionId') || '';
  const requestedStage = params.get('operation');
  const stage = requestedStage && !['packaging','shipping'].includes(requestedStage) ? requestedStage : 'drill';
  const unit = params.get('unit') || 'pieces';
  const search = params.get('orderSearch') || '';
  const page = Math.max(0,Number(params.get('orderPage')) || 0);
  const [sourcePage,setSourcePage] = useState(0);
  const [planPage,setPlanPage] = useState(0);
  const [tasks,setTasks] = useState([]);
  const [dirty,setDirty] = useState(false);
  const dirtyRef = useRef(false);
  const loaded = useRef('');
  const requestRef = useRef(null);
  const peopleRevisionRef = useRef(null);
  const [remoteChanged,setRemoteChanged] = useState(false);
  const [conflicts,setConflicts] = useState(null);
  const [reason,setReason] = useState('');
  const [form,setForm] = useState({ date:today(), orderId:'', machineId:'', shift:'1º Turno', quantity:'', priority:5, sequence:1 });
  const [quantities,setQuantities] = useState({});
  const [view,setView] = useState('queue');
  const [revisionPage,setRevisionPage] = useState(0);
  const cacheScope = [sectorId,user?.id,user?.permission_version];
  const changeParams = patch => setParams(previous=>{const next=new URLSearchParams(previous);for(const [k,v] of Object.entries(patch)){if(v)next.set(k,String(v));else next.delete(k);}next.set('tab','planning');return next;});
  const editTasks = next => { dirtyRef.current=true;setDirty(true);setTasks(next);setConflicts(null);requestRef.current=null; };
  const sourcesQuery = useQuery({queryKey:['pcp-v3','sources',...cacheScope,sourcePage],queryFn:({signal})=>getPcpV3Sources(sourcePage,signal),enabled:!batchId});
  const sourceQuery = useQuery({queryKey:['pcp-v3','source',...cacheScope,batchId],queryFn:({signal})=>getPcpV3Source(sectorId,batchId,signal),enabled:Boolean(batchId)});
  const plansQuery = useQuery({queryKey:['pcp-v3','plans',...cacheScope,batchId,planPage],queryFn:({signal})=>getPcpV3Plans(sectorId,batchId,planPage,signal),enabled:Boolean(batchId)});
  const planQuery = useQuery({queryKey:['pcp-v3','plan',...cacheScope,planId,revisionId],queryFn:({signal})=>getPcpV3Plan(sectorId,planId,revisionId,signal),enabled:Boolean(planId),refetchOnWindowFocus:false});
  const ordersQuery = useQuery({queryKey:['pcp-v3','orders',...cacheScope,batchId,planId,stage,unit,search,page],queryFn:({signal})=>getPcpV3Orders({sectorId,batchId,planId,stage,unit,search,page,signal}),enabled:Boolean(batchId)});
  const capacityDates = [...new Set([form.date,...tasks.map(t=>t.date)])].sort();
  const resources = useQuery({queryKey:['pcp-v3','resources',...cacheScope,capacityDates],queryFn:async()=>{
    const [stations,goals]=await Promise.all([getWorkstations(),Promise.all(capacityDates.map(date=>getEffectiveProductionGoals(date))).then(groups=>groups.flat())]);
    return {stations:stations.filter(s=>s.active!==false),goals};
  },enabled:Boolean(batchId)});
  const revisionsQuery = useQuery({queryKey:['pcp-v3','revisions',...cacheScope,planId,revisionPage],queryFn:({signal})=>getPcpV3Revisions(planId,revisionPage,signal),enabled:Boolean(planId)&&view==='revisions'});
  const plan=planQuery.data;
  const source=plan?.source || sourceQuery.data;
  const readOnly=Boolean(planId) && (!plan || plan.revision.status!=='draft');
  const partial=source && (source.partial || !['imported','completed','processed'].includes(source.status) || Number(source.total_errors)>0);
  useEffect(()=>{
    const identity=`${sectorId}:${batchId}:${planId}:${revisionId}`;
    loaded.current='';dirtyRef.current=false;setDirty(false);setTasks([]);setConflicts(null);setRemoteChanged(false);requestRef.current=null;
    setQuantities({});setView('queue');setRevisionPage(0);setForm(f=>({...f,orderId:'',machineId:'',quantity:''}));
    return ()=>{if(loaded.current===identity)loaded.current='';};
  },[sectorId,batchId,planId,revisionId]);
  useEffect(()=>{
    if(!plan || dirtyRef.current)return;
    const identity=`${sectorId}:${batchId}:${planId}:${revisionId}`;
    if(loaded.current===identity)return;
    loaded.current=identity;setTasks(plan.revision.tasks || []);setRemoteChanged(false);
  },[plan,sectorId,batchId,planId,revisionId]);
  // Subscribe only while the planning tab is mounted. Never replace local edits.
  useEffect(()=>{
    const listener=event=>{
      if(event.detail?.sectorId!==sectorId)return;
      setRemoteChanged(true);
      void queryClient.invalidateQueries({queryKey:['pcp-v3','orders']});
      void queryClient.invalidateQueries({queryKey:['pcp-v3','plans']});
    };
    window.addEventListener('pcp-plan-changed',listener);
    const channel=supabase.channel(`pcp-v3:${sectorId}:${user?.id}`).on('postgres_changes',{
      event:'*',schema:'public',table:'pcp_plan_notifications',filter:`sector_id=eq.${sectorId}`,
    },()=>listener({detail:{sectorId}})).subscribe();
    return ()=>{window.removeEventListener('pcp-plan-changed',listener);void supabase.removeChannel(channel);};
  },[queryClient,sectorId,user?.id]);
  const mutation=useMutation({mutationFn:mutatePcpV3Plan,onSuccess:async(result)=>{
    requestRef.current=null;dirtyRef.current=false;setDirty(false);loaded.current='';setConflicts(null);setRemoteChanged(false);
    changeParams({planId:result.plan_id,revisionId:result.revision_id});
    await queryClient.invalidateQueries({queryKey:['pcp-v3']});
    window.dispatchEvent(new CustomEvent('pcp-plan-changed',{detail:{sectorId,planId:result.plan_id}}));
    toast.success(`R${result.number} · ${STATUS[result.status] || result.status}`);
  },onError:error=>toast.error(pcpErrorMessage(error))});
  const act=action=>{
    const request={p_sector_id:sectorId,p_action:action,p_plan_id:planId||null,p_batch_id:batchId||null,
      p_revision_id:plan?.revision.id||null,p_expected_version:plan?.plan.version||0,
      p_tasks:action==='save'?tasks:[],p_reason:reason||null};
    const identity=JSON.stringify(request);
    if(requestRef.current?.identity!==identity)requestRef.current={identity,id:crypto.randomUUID()};
    mutation.mutate({...request,p_request_id:requestRef.current.id});
  };
  const validate=async()=>{try{const result=await validatePcpV3Plan(sectorId,plan);setConflicts(result.conflicts);if(!result.conflicts.length)toast.success('Saldo e origem conferidos. O servidor verificará novamente ao publicar.');}catch(error){toast.error(pcpErrorMessage(error));}};
  const applyPeopleProposal=async proposal=>{
    if(!plan || !release.can_edit || dirty || mutation.isPending)throw new Error('Salve ou descarte a edição atual antes de propor outra revisão.');
    const justification=`Redistribuição por cobertura de pessoas (${proposal.methodology}); sem alteração de origem ou volume.`;
    const captured=getWorkspaceContext();
    const assertScope=()=>{const current=getWorkspaceContext();if(current?.id!==sectorId || current?.id!==captured?.id || current?.generation!==captured?.generation || current?.accountId!==captured?.accountId)throw new Error('O setor mudou durante a operação. Confira a revisão de rascunho no setor de origem antes de continuar.');};
    assertScope();
    if(plan.revision.status==='draft'){editTasks(proposal.tasks);setReason(justification);return;}
    const identity=JSON.stringify([sectorId,plan.plan.id,plan.revision.id,plan.plan.version,proposal.tasks]);
    if(peopleRevisionRef.current?.identity!==identity)peopleRevisionRef.current={identity,forkId:crypto.randomUUID(),saveId:crypto.randomUUID(),fork:null};
    const receipt=peopleRevisionRef.current;
    if(!receipt.fork)receipt.fork=await mutation.mutateAsync({p_sector_id:sectorId,p_action:'fork',p_plan_id:plan.plan.id,p_batch_id:batchId,p_revision_id:plan.revision.id,p_expected_version:plan.plan.version,p_request_id:receipt.forkId,p_tasks:[],p_reason:justification});
    assertScope();
    try{await mutation.mutateAsync({p_sector_id:sectorId,p_action:'save',p_plan_id:receipt.fork.plan_id,p_batch_id:batchId,p_revision_id:receipt.fork.revision_id,p_expected_version:receipt.fork.version,p_request_id:receipt.saveId,p_tasks:proposal.tasks,p_reason:justification});peopleRevisionRef.current=null;}
    catch(error){throw new Error(`A revisão de rascunho foi criada, mas a proposta não foi salva: ${pcpErrorMessage(error)}. A revisão publicada continua vigente.`);}
  };
  const refreshTokens=()=>{
    const tokens=new Map(conflicts.filter(c=>c.snapshot_token).map(c=>[`${c.order_id}:${c.stage}:${c.unit}`,c.snapshot_token]));
    editTasks(tasks.map(t=>tokens.has(scopeKey(t))?{...t,snapshot_token:tokens.get(scopeKey(t))}:t));
    void ordersQuery.refetch();toast.info('Saldos atualizados. As quantidades foram mantidas; confira e salve novamente.');
  };
  const addTask=(order)=>{
    if (!form.machineId || !rowShifts(resources.data?.stations.find(s=>s.id===form.machineId)).includes(form.shift)) { toast.error('Selecione máquina e turno autorizados.'); return; }
    const q=Number(quantities[order.order_id]);
    const allocated=tasks.filter(t=>t.orderId===order.order_id&&t.stage===stage&&t.unit===unit).reduce((sum,t)=>sum+Number(t.quantity),0);
    if(!Number.isFinite(q)||q<=0||unit!=='meters'&&!Number.isInteger(q)||q!==Math.round(q*1000)/1000){toast.error('Informe uma quantidade válida na unidade do posto.');return;}
    if(order.unit_unavailable){toast.error('Esta origem não contém medidas suficientes nesta unidade.');return;}
    if(q>Math.max(0,Number(order.available)-allocated)){toast.error('A quantidade excede o saldo livre deste pedido.');return;}
    const nextSequence=Math.max(0,...tasks.filter(t=>t.machineId===form.machineId&&t.shift===form.shift&&t.date===form.date).map(t=>Number(t.sequence)))+1;
    editTasks([...tasks,{...form,id:crypto.randomUUID(),orderId:order.order_id,stage,unit,quantity:q,priority:Number(form.priority),sequence:nextSequence,
      orderLabel:order.order_code,snapshot_token:order.snapshot_token}]);
    setQuantities(previous=>({...previous,[order.order_id]:''}));
  };
  const updateTask=(id,patch)=>editTasks(tasks.map(task=>task.id===id?{...task,...patch}:task));
  const load=assessPlanningLoad(tasks,resources.data?.stations,resources.data?.goals);
  const stations=(resources.data?.stations||[]).filter(s=>canonicalProductionStage(s.cell_name)===stage&&s.metric_unit===unit);
  const error=sourceQuery.error||plansQuery.error||planQuery.error||ordersQuery.error||resources.error||sourcesQuery.error||revisionsQuery.error;
  const editable = !readOnly && release.can_edit && !mutation.isPending;
  const activeRevision = plan?.revisions.find(r=>r.id===plan.plan.current_revision_id);
  const orderedTasks = [...tasks].sort((a,b)=>a.date.localeCompare(b.date)||a.machineId.localeCompare(b.machineId)||a.shift.localeCompare(b.shift)||Number(a.sequence)-Number(b.sequence)||Number(a.priority)-Number(b.priority));
  const setOperation = operation => {setQuantities({});setForm(f=>({...f,machineId:''}));changeParams({operation,orderPage:''});};
  const setUnit = nextUnit => {setQuantities({});setForm(f=>({...f,machineId:''}));changeParams({unit:nextUnit,orderPage:''});};
  const trackingHref = source && pcpTrackingHref({batchId:source.id,generalLotCode:source.general_lot_code,planId,revisionId:plan?.revision.id,sectorId,returnSearch:params.toString()});
  return <div className="min-w-0 space-y-5" data-testid="pcp-v3-planning">
    <PeopleCoverageSummary from={capacityDates[0] || today()} to={capacityDates.at(-1) || today()} compact />
    {error&&<p role="alert" className="rounded-xl border border-destructive p-4 text-sm">{pcpErrorMessage(error)} <Button size="sm" variant="outline" onClick={()=>queryClient.invalidateQueries({queryKey:['pcp-v3']})}>Tentar novamente</Button></p>}
    {!batchId ? <Card className={panelStyle}>
      <div><h2 className="text-lg font-bold">Escolha uma importação existente</h2><p className="mt-1 text-xs text-muted-foreground">Use a mesma origem para consultar saldos e preparar a programação.</p></div>
      {sourcesQuery.isPending ? <p>Consultando importações…</p> : !sourcesQuery.error && <>
        <div className="space-y-3">{sourcesQuery.data?.rows.map(s=><div key={s.id} className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border p-4">
          <div className="min-w-0"><p className="break-all text-sm font-semibold">{s.file_name}</p><p className="mt-1 text-xs text-muted-foreground">{s.general_lot_code||'Sem lote geral'} · {s.status}</p></div>
          <Button onClick={()=>changeParams({importId:s.id,planId:'',revisionId:''})}><CalendarDays className="mr-2 h-4 w-4" />Planejar esta importação</Button>
        </div>)}{!sourcesQuery.data?.rows.length&&<p>Nenhuma importação autorizada neste setor.</p>}</div>
        <Pages page={sourcePage} size={10} count={sourcesQuery.data?.count} change={setSourcePage}/>
      </>}
    </Card> : <>
      {sourceQuery.isPending&&<p>Confirmando origem…</p>}
      {source&&<Card className={panelStyle}>
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="min-w-0"><p className="mb-2 text-[10px] font-bold uppercase tracking-widest text-muted-foreground">Arquivo de origem</p><h2 className="flex items-start gap-2 break-all text-sm font-semibold"><FileText className="h-4 w-4 shrink-0" />{source.file_name}</h2><p className="mt-2 text-xs text-muted-foreground">{source.general_lot_code||'Lote geral não informado'} · {source.orders?.length||0} pedidos · {source.status}</p></div>
          <div className="flex flex-wrap gap-2"><Button variant="outline" onClick={()=>onDownloadOriginal?.({batchId:source.id,fileName:source.file_name,storagePath:source.original_storage_path||source.raw_xml_storage_path})}><Download className="mr-2 h-4 w-4" />Baixar arquivo original</Button><Button variant="outline" disabled={dirty} onClick={()=>changeParams({importId:'',planId:'',revisionId:''})}><History className="mr-2 h-4 w-4" />Trocar importação</Button></div>
        </div>
        {partial&&<p role="status" className="text-sm text-amber-600 dark:text-amber-400">Origem parcial ou com falhas. Conclua o processamento no Histórico antes de salvar ou publicar.</p>}
        <details className="text-xs"><summary className="cursor-pointer text-muted-foreground">Pedidos relacionados ({source.orders?.length||0})</summary><p className="mt-2 break-words">{source.orders?.map(o=>o.order_code).join(' · ')||'Nenhum pedido vinculado'}</p></details>
      </Card>}
      {!planId&&!sourceQuery.error&&(plansQuery.isPending||plansQuery.data?.rows.length>0)&&<Card className={panelStyle}>
        <h3 className="font-semibold">Planos desta importação</h3>{plansQuery.isPending?<p>Consultando planos…</p>:<><div className="flex flex-wrap gap-2">{plansQuery.data?.rows.map(p=><Button key={p.id} variant="outline" disabled={dirty} onClick={()=>changeParams({planId:p.id,revisionId:''})}>Abrir plano {p.id.slice(0,8)} · versão {p.version}</Button>)}</div><Pages page={planPage} size={10} count={plansQuery.data?.count} change={setPlanPage}/></>}
      </Card>}
      {planQuery.isPending&&planId&&<p>Recuperando revisão persistente…</p>}
      {remoteChanged&&<p role="status" className="rounded-xl border p-4 text-sm">Há uma atualização no servidor. {dirty?'Suas edições locais foram preservadas.':'Recarregue a revisão para consultar a versão atual.'}<Button variant="outline" size="sm" disabled={dirty} onClick={()=>{loaded.current='';void planQuery.refetch();}}>Recarregar revisão</Button></p>}
      <Card className={panelStyle}>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div><h2 className="text-lg font-bold">Programação PCP — {plan?`R${plan.revision.number}`:'novo plano'}{dirty?' com alterações':''}</h2><p className="mt-1 text-xs text-muted-foreground">Revisão vigente: {activeRevision?`R${activeRevision.number}`:'nenhuma publicada'} · {dirty?'Alterações ainda não salvas.':'Rascunhos são mantidos no servidor.'}</p></div>
          <Badge variant="outline" className={statusTone(dirty?'draft':plan?.revision.status||'draft')}>{dirty?'Rascunho alterado':plan?STATUS[plan.revision.status]:'Novo rascunho'}</Badge>
        </div>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <label className="space-y-2 text-xs text-muted-foreground">Data da programação<Input aria-label="Data da programação" type="date" value={form.date} onChange={e=>setForm({...form,date:e.target.value})}/></label>
          <label className="space-y-2 text-xs text-muted-foreground">Célula / operação<select className={selectStyle} aria-label="Operação" value={stage} onChange={e=>setOperation(e.target.value)}>{Object.entries(STAGES).filter(([v])=>!['packaging','shipping'].includes(v)).map(([v,l])=><option key={v} value={v}>{l}</option>)}</select></label>
          <label className="space-y-2 text-xs text-muted-foreground">Máquina / posto<select className={selectStyle} aria-label="Máquina / posto" disabled={!editable||resources.isPending} value={form.machineId} onChange={e=>{const station=stations.find(s=>s.id===e.target.value);setForm({...form,machineId:e.target.value,shift:rowShifts(station).includes(form.shift)?form.shift:rowShifts(station)[0]});}}><option value="">Selecione</option>{stations.map(s=><option key={s.id} value={s.id}>{s.name}</option>)}</select></label>
          <label className="space-y-2 text-xs text-muted-foreground">Turno<select className={selectStyle} aria-label="Turno da programação" disabled={!editable} value={form.shift} onChange={e=>setForm({...form,shift:e.target.value})}>{rowShifts(stations.find(s=>s.id===form.machineId)).map(v=><option key={v}>{v}</option>)}</select></label>
        </div>
        <div className="flex flex-wrap items-center gap-3 text-xs text-muted-foreground"><label className="flex items-center gap-2">Unidade<select className={`${selectStyle} max-w-[150px]`} aria-label="Unidade" value={unit} onChange={e=>setUnit(e.target.value)}>{['pieces','meters','sheets','covers'].map(v=><option key={v} value={v}>{getUnitLabel(v)}</option>)}</select></label><span>Embalagem e expedição são realizadas no Promob.</span></div>
        {!resources.isPending&&!resources.error&&!stations.length&&<p className="text-xs text-amber-600 dark:text-amber-400">Nenhum posto cadastrado para esta operação e unidade.</p>}
      </Card>
      {view==='queue'?<>
        <Card className={panelStyle}>
          <div className="flex flex-wrap items-center justify-between gap-3"><div><h3 className="text-lg font-bold">Saldo para programar · {STAGES[stage]}</h3><p className="mt-1 text-xs text-muted-foreground">Peças do pedido e operações exigidas são contagens distintas. O saldo respeita o roteiro.</p></div><Badge variant="outline">Somente esta importação</Badge></div>
          <Input aria-label="Buscar Pedido" placeholder="Buscar pedido nesta importação…" value={search} onChange={e=>changeParams({orderSearch:e.target.value,orderPage:''})}/>
          {ordersQuery.isPending?<p>Consultando saldo por operação…</p>:!ordersQuery.error&&<>
            <div className="max-w-full overflow-x-auto rounded-2xl border"><table className={tableStyle}>
              <thead><tr>{['Pedido','Peças no pedido','Exigem esta operação','Já confirmadas','Bloqueios','Pré-requisitos','Outros planos','Neste rascunho','Livre para programar','Quantidade / ação'].map(h=><th key={h}>{h}</th>)}</tr></thead>
              <tbody>{ordersQuery.data?.rows.map(o=>{
                const allocated=tasks.filter(t=>t.orderId===o.order_id&&t.stage===stage&&t.unit===unit).reduce((sum,t)=>sum+Number(t.quantity),0);
                const free=Number(o.available)-(plan?.revision.status==='published'?Number(o.own_pending):allocated);
                return <tr key={o.order_id}><td className="font-semibold whitespace-nowrap">{o.order_code}</td><td>{o.pieces}</td><td>{o.unit_unavailable?'Medida não informada':o.required}</td><td>{o.confirmed}</td><td>{o.blocked}</td><td>{o.prerequisites}</td><td>{o.committed}</td><td>{allocated}</td><td className={free<0?'font-semibold text-destructive':'font-semibold text-emerald-600 dark:text-emerald-400'}>{o.unit_unavailable?'Indisponível':free}</td><td><div className="flex items-center gap-2"><Input className="h-9 w-20" aria-label={`Quantidade para ${o.order_code}`} type="number" min={unit==='meters'?'0.001':'1'} step={unit==='meters'?'0.001':'1'} max={Math.max(0,free)} disabled={!editable||o.unit_unavailable} value={quantities[o.order_id]||''} onChange={e=>setQuantities({...quantities,[o.order_id]:e.target.value})}/><Button size="sm" variant="outline" aria-label={`Programar ${o.order_code}`} disabled={!editable||o.unit_unavailable||!form.machineId||!Number(quantities[o.order_id])||resources.isPending||Boolean(error)||partial} onClick={()=>addTask(o)}><CalendarDays className="mr-1.5 h-4 w-4"/>Programar</Button></div></td></tr>;
              })}</tbody>
            </table></div>
            {!ordersQuery.data?.rows.length&&<p>Nenhuma operação elegível para os filtros nesta origem.</p>}
            <p className="text-xs text-muted-foreground">Livre = saldo ainda não confirmado − reservas de outros planos − alocações desta revisão. Bloqueios e pré-requisitos continuam impedindo a execução. Sem medidas ou identidade de operação, o saldo fica indisponível.</p>
            <Pages page={page} size={25} count={ordersQuery.data?.count} change={p=>changeParams({orderPage:p})}/>
          </>}
        </Card>
        <Card className={panelStyle}>
          <div className="flex flex-wrap items-center justify-between gap-3"><div><h3 className="text-lg font-bold">Sequência por máquina e turno</h3><p className="mt-1 text-xs text-muted-foreground">Data, pedido, posto, turno, prioridade, sequência e quantidade desta revisão.</p></div>{plan&&<Button variant="outline" disabled={dirty} onClick={()=>setView('revisions')}><History className="mr-2 h-4 w-4"/>Ver revisões</Button>}</div>
          <PeoplePcpPlanningPanel tasks={tasks} stations={resources.data?.stations || []} canEdit={!!plan && release.can_edit && !dirty} busy={mutation.isPending} revisionStatus={plan?.revision.status} onApply={applyPeopleProposal} />
          <div className="max-w-full overflow-x-auto rounded-2xl border"><table className={`${tableStyle} min-w-[1100px]`}><thead><tr>{['Data','Máquina / turno','Pedido','Prioridade','Sequência','Carga','Ação'].map(h=><th key={h}>{h}</th>)}</tr></thead><tbody>{orderedTasks.map(t=>{
            const machine=resources.data?.stations.find(s=>s.id===t.machineId);
            const candidates=(resources.data?.stations||[]).filter(s=>canonicalProductionStage(s.cell_name)===t.stage&&s.metric_unit===t.unit);
            return <tr key={t.id}><td>{editable?<Input className="w-36" type="date" aria-label={`Data de ${t.orderLabel||t.orderId}`} value={t.date} onChange={e=>updateTask(t.id,{date:e.target.value})}/>:t.date}</td><td><p className="mb-1 text-xs text-muted-foreground">{STAGES[t.stage]}</p>{editable?<><select aria-label={`Máquina de ${t.orderLabel||t.orderId}`} className={`${selectStyle} min-w-[150px]`} value={t.machineId} onChange={e=>{const next=candidates.find(s=>s.id===e.target.value);updateTask(t.id,{machineId:e.target.value,shift:rowShifts(next).includes(t.shift)?t.shift:rowShifts(next)[0]});}}>{candidates.map(s=><option key={s.id} value={s.id}>{s.name}</option>)}</select><select aria-label={`Turno de ${t.orderLabel||t.orderId}`} className={`${selectStyle} mt-2`} value={t.shift} onChange={e=>updateTask(t.id,{shift:e.target.value})}>{rowShifts(machine).map(v=><option key={v}>{v}</option>)}</select></>:<><p>{machine?.name||'Posto indisponível'}</p><p className="mt-1 text-xs text-muted-foreground">{t.shift}</p></>}</td><td className="font-semibold whitespace-nowrap">{t.orderLabel||t.orderId}</td><td>{editable?<Input className="w-20" aria-label={`Prioridade de ${t.orderLabel||t.orderId}`} type="number" min="1" max="10" step="1" value={t.priority} onChange={e=>updateTask(t.id,{priority:Number(e.target.value)})}/>:t.priority}</td><td>{editable?<Input className="w-20" aria-label={`Sequência de ${t.orderLabel||t.orderId}`} type="number" min="1" step="1" value={t.sequence} onChange={e=>updateTask(t.id,{sequence:Number(e.target.value)})}/>:t.sequence}</td><td><div className="flex items-center gap-2">{editable?<Input className="w-20" aria-label={`Carga de ${t.orderLabel||t.orderId}`} type="number" min={t.unit==='meters'?'0.001':'1'} step={t.unit==='meters'?'0.001':'1'} value={t.quantity} onChange={e=>updateTask(t.id,{quantity:Number(e.target.value)})}/>:t.quantity}<span className="text-xs text-muted-foreground">{getUnitLabel(t.unit)}</span></div></td><td>{editable&&<Button variant="outline" size="sm" aria-label={`Remover ${t.orderLabel||t.orderId}`} onClick={()=>editTasks(tasks.filter(x=>x.id!==t.id))}><X className="mr-1 h-4 w-4"/>Remover</Button>}</td></tr>;
          })}</tbody></table></div>
          {!tasks.length&&<p className="text-sm text-muted-foreground">Nenhuma alocação nesta revisão. Selecione máquina e turno e programe a quantidade na linha do pedido.</p>}
          <div className="grid gap-3 sm:grid-cols-2">{load.map(l=><div key={l.key} className="rounded-2xl border p-4"><h4 className="text-xs text-muted-foreground">{l.cell} · {l.shift} · {l.date}</h4><p className="mt-2 text-lg font-bold">{l.quantity} / {l.capacity??'—'} {getUnitLabel(l.unit)}</p>{l.capacity!==null&&<><div className="mt-2 h-1.5 overflow-hidden rounded-full bg-secondary"><div className={l.excess>0?'h-full bg-amber-500':'h-full bg-emerald-500'} style={{width:`${Math.min(100,Math.max(0,l.utilization))}%`}}/></div><p className="mt-2 text-xs text-muted-foreground">{l.utilization.toFixed(1)}% de carga nominal · capacidade compartilhada pela célula.</p></>}{l.capacity===null&&<p className="mt-2 text-xs text-muted-foreground">Capacidade não informada ou ambígua para esta célula, data e turno.</p>}{l.excess>0&&<p className="mt-2 text-xs text-amber-600 dark:text-amber-400">Sobrecarga de {l.excess} {getUnitLabel(l.unit)}.</p>}</div>)}</div>
          <p className="text-xs text-muted-foreground">Término não calculado: a capacidade nominal da célula não define horários de conclusão por máquina.</p>
          {plan&&<label className="block space-y-2 text-xs text-muted-foreground">Motivo de substituição ou cancelamento<Input aria-label="Motivo da revisão" value={reason} onChange={e=>setReason(e.target.value)}/></label>}
          <div className="flex flex-wrap justify-end gap-2">
            {editable&&<Button variant="outline" disabled={Boolean(error)||!source||!tasks.length||partial} onClick={()=>act('save')}><FileText className="mr-2 h-4 w-4"/>Salvar rascunho</Button>}
            {plan?.revision.status==='draft'&&<><Button variant="outline" disabled={dirty||mutation.isPending} onClick={validate}>Validar revisão</Button>{release.can_publish&&<Button className="bg-emerald-700 text-white hover:bg-emerald-800" disabled={dirty||mutation.isPending||Boolean(error)||!conflicts||conflicts.length>0} onClick={()=>act('publish')}><Check className="mr-2 h-4 w-4"/>Publicar R{plan.revision.number}</Button>}</>}
            {readOnly&&plan&&release.can_edit&&<Button variant="outline" disabled={mutation.isPending} onClick={()=>act('fork')}>Criar nova revisão</Button>}
            {plan?.revision.status==='published'&&release.can_publish&&<Button variant="destructive" disabled={mutation.isPending||!reason.trim()} onClick={()=>act('cancel')}>Cancelar programação</Button>}
            {plan&&<Button variant="outline" disabled={dirty||mutation.isPending} onClick={()=>changeParams({planId:'',revisionId:''})}>Novo plano desta origem</Button>}
          </div>
          {conflicts!==null&&<div role="status" className="space-y-2 text-sm">{!conflicts.length?<p>Revisão validada. A publicação faz nova conferência transacional.</p>:<><p>Há divergências: confira as quantidades antes de publicar.</p>{conflicts.map(c=><p key={`${c.order_id}:${c.stage}:${c.unit}`}>{c.order_id} · {STAGES[c.stage]} · solicitado {c.requested} / disponível {c.available??'indisponível'} · {c.code}</p>)}{editable&&<Button variant="outline" onClick={refreshTokens}>Atualizar saldos sem alterar quantidades</Button>}</>}</div>}
        </Card>
      </> : <Card className={panelStyle}>
        <div className="flex flex-wrap items-center justify-between gap-3"><div><h3 className="text-lg font-bold">Revisões da programação</h3><p className="mt-1 text-xs text-muted-foreground">R{activeRevision?.number||'—'} continua vigente durante a preparação de uma nova revisão.</p></div><Button variant="outline" onClick={()=>setView('queue')}><ArrowRight className="mr-2 h-4 w-4"/>Voltar à fila</Button></div>
        {revisionsQuery.isPending?<p>Consultando revisões…</p>:!revisionsQuery.error&&<>
          <div className="max-w-full overflow-x-auto rounded-2xl border"><table className={`${tableStyle} min-w-[750px]`}><thead><tr>{['Revisão','Estado','Publicada em','Arquivo de origem','Consulta'].map(h=><th key={h}>{h}</th>)}</tr></thead><tbody>{revisionsQuery.data?.rows.map(r=><tr key={r.id}><td className="font-semibold">R{r.number}</td><td><Badge variant="outline" className={statusTone(r.status)}>{r.id===plan.plan.current_revision_id?'Vigente':STATUS[r.status]}</Badge></td><td>{r.published_at?new Date(r.published_at).toLocaleString('pt-BR'):'Ainda não publicada'}</td><td className="max-w-[240px] break-all">{source?.file_name}</td><td><Button size="sm" variant="outline" onClick={()=>{setView('queue');changeParams({revisionId:r.id});}}>Abrir R{r.number}</Button></td></tr>)}</tbody></table></div>
          <Pages page={revisionPage} size={10} count={revisionsQuery.data?.count} change={setRevisionPage}/>
        </>}
      </Card>}
      {source&&<Card className="flex flex-wrap items-center justify-between gap-4 rounded-2xl p-4 sm:p-5"><div><h3 className="text-sm font-semibold">Acompanhamento do lote</h3><p className="mt-1 text-xs text-muted-foreground">Consulte a execução no acompanhamento existente.</p></div><Button asChild variant="outline" disabled={dirty}><Link aria-disabled={dirty} tabIndex={dirty?-1:undefined} onClick={e=>{if(dirty)e.preventDefault();}} to={trackingHref}><ArrowRight className="mr-2 h-4 w-4"/>Abrir acompanhamento do lote</Link></Button></Card>}
    </>}
  </div>;
}
