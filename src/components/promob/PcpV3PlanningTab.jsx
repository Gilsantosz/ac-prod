import { useEffect, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useSearchParams } from 'react-router-dom';
import { toast } from 'sonner';
import { useAuth } from '@/lib/AuthContext';
import { supabase } from '@/lib/supabaseClient';
import { useSectorWorkspace } from '@/components/sectors/SectorWorkspace';
import { getWorkstations, getEffectiveProductionGoals } from '@/lib/cellsGoalsService';
import { canonicalProductionStage } from '@/lib/productionStagePolicyService';
import { getUnitLabel } from '@/lib/productionUnitRules';
import { assessPlanningLoad } from '@/lib/pcpPlanning';
import { getPcpV3Orders, getPcpV3Plan, getPcpV3Plans, getPcpV3Sources, getPcpV3Source,
  mutatePcpV3Plan, validatePcpV3Plan, pcpTrackingHref, pcpErrorMessage } from '@/lib/pcpV3Service';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';

const STAGES = { cut:'Corte', edge:'Borda', drill:'Furação', cnc:'Usinagem', joinery:'Marcenaria', separation:'Separação', packaging:'Embalagem', shipping:'Expedição' };
const STATUS = { draft:'Rascunho', published:'Publicada', superseded:'Substituída', cancelled:'Cancelada' };
const scopeKey = t => `${t.orderId}:${t.stage}:${t.unit}`;
const today = () => new Date().toLocaleDateString('en-CA', { timeZone:'America/Sao_Paulo' });
const selectStyle = 'w-full rounded-md border border-input bg-background p-2 text-sm';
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
  const stage = params.get('operation') || 'drill';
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
  const [remoteChanged,setRemoteChanged] = useState(false);
  const [conflicts,setConflicts] = useState(null);
  const [reason,setReason] = useState('');
  const [form,setForm] = useState({ date:today(), orderId:'', machineId:'', shift:'1º Turno', quantity:'', priority:5, sequence:1 });
  const [selectedOrder,setSelectedOrder] = useState(null);
  const cacheScope = [sectorId,user?.id,user?.permission_version];
  const changeParams = patch => setParams(previous=>{const next=new URLSearchParams(previous);for(const [k,v] of Object.entries(patch)){if(v)next.set(k,String(v));else next.delete(k);}next.set('tab','planning');return next;});
  const editTasks = next => { dirtyRef.current=true;setDirty(true);setTasks(next);setConflicts(null);requestRef.current=null; };
  const sourcesQuery = useQuery({queryKey:['pcp-v3','sources',...cacheScope,sourcePage],queryFn:({signal})=>getPcpV3Sources(sourcePage,signal),enabled:!batchId});
  const sourceQuery = useQuery({queryKey:['pcp-v3','source',...cacheScope,batchId],queryFn:({signal})=>getPcpV3Source(sectorId,batchId,signal),enabled:Boolean(batchId)});
  const plansQuery = useQuery({queryKey:['pcp-v3','plans',...cacheScope,batchId,planPage],queryFn:({signal})=>getPcpV3Plans(sectorId,batchId,planPage,signal),enabled:Boolean(batchId)});
  const planQuery = useQuery({queryKey:['pcp-v3','plan',...cacheScope,planId,revisionId],queryFn:({signal})=>getPcpV3Plan(sectorId,planId,revisionId,signal),enabled:Boolean(planId),refetchOnWindowFocus:false});
  const ordersQuery = useQuery({queryKey:['pcp-v3','orders',...cacheScope,batchId,planId,stage,unit,search,page],queryFn:({signal})=>getPcpV3Orders({sectorId,batchId,planId,stage,unit,search,page,signal}),enabled:Boolean(batchId)});
  const resources = useQuery({queryKey:['pcp-v3','resources',...cacheScope,form.date],queryFn:async()=>{
    const [stations,goals]=await Promise.all([getWorkstations(),getEffectiveProductionGoals(form.date)]);
    return {stations:stations.filter(s=>s.active!==false),goals};
  },enabled:Boolean(batchId)});
  const plan=planQuery.data;
  const source=plan?.source || sourceQuery.data;
  const readOnly=Boolean(planId) && (!plan || plan.revision.status!=='draft');
  const partial=source && (source.partial || !['imported','completed','processed'].includes(source.status) || Number(source.total_errors)>0);
  useEffect(()=>{
    const identity=`${sectorId}:${planId}:${revisionId}`;
    loaded.current='';dirtyRef.current=false;setDirty(false);setTasks([]);setConflicts(null);setRemoteChanged(false);requestRef.current=null;
    setSelectedOrder(null);setForm(f=>({...f,orderId:'',machineId:'',quantity:''}));
    return ()=>{if(loaded.current===identity)loaded.current='';};
  },[sectorId,planId,revisionId]);
  useEffect(()=>{
    if(!plan || dirtyRef.current)return;
    const identity=`${sectorId}:${planId}:${revisionId}`;
    if(loaded.current===identity)return;
    loaded.current=identity;setTasks(plan.revision.tasks || []);setRemoteChanged(false);
  },[plan,sectorId,planId,revisionId]);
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
  const refreshTokens=()=>{
    const tokens=new Map(conflicts.filter(c=>c.snapshot_token).map(c=>[`${c.order_id}:${c.stage}:${c.unit}`,c.snapshot_token]));
    editTasks(tasks.map(t=>tokens.has(scopeKey(t))?{...t,snapshot_token:tokens.get(scopeKey(t))}:t));
    void ordersQuery.refetch();toast.info('Saldos atualizados. As quantidades foram mantidas; confira e salve novamente.');
  };
  const addTask=e=>{
    e.preventDefault();if(!selectedOrder || !form.machineId)return;
    const q=Number(form.quantity);
    if(!Number.isFinite(q)||q<=0||unit!=='meters'&&!Number.isInteger(q)){toast.error('Informe uma quantidade válida na unidade do posto.');return;}
    if(selectedOrder.unit_unavailable){toast.error('Esta origem não contém medidas suficientes nesta unidade.');return;}
    editTasks([...tasks,{...form,id:crypto.randomUUID(),stage,unit,quantity:q,priority:Number(form.priority),sequence:Number(form.sequence),
      orderLabel:selectedOrder.order_code,snapshot_token:selectedOrder.snapshot_token}]);
    setForm(f=>({...f,quantity:'',sequence:Number(f.sequence)+1}));
  };
  const load=assessPlanningLoad(tasks,resources.data?.stations,resources.data?.goals);
  const stations=(resources.data?.stations||[]).filter(s=>canonicalProductionStage(s.cell_name)===stage&&s.metric_unit===unit);
  const error=sourceQuery.error||plansQuery.error||planQuery.error||ordersQuery.error||resources.error||sourcesQuery.error;
  return <div className="space-y-4" data-testid="pcp-v3-planning">
    <Card className="p-4 space-y-2"><h2 className="font-bold text-lg">Programação PCP · revisões</h2><p className="text-sm text-muted-foreground">Salvar mantém o rascunho no servidor. Publicar disponibiliza a revisão para consulta e compromete somente operações pendentes. A execução continua seguindo o roteiro e os pré-requisitos.</p></Card>
    {error&&<p role="alert" className="rounded-lg border border-destructive p-3">{pcpErrorMessage(error)} <Button size="sm" variant="outline" onClick={()=>queryClient.invalidateQueries({queryKey:['pcp-v3']})}>Tentar novamente</Button></p>}
    {!batchId?<Card className="p-4 space-y-3"><h3 className="font-semibold">Escolha uma importação existente</h3>{sourcesQuery.isPending?<p>Consultando importações…</p>:!sourcesQuery.error&&<><div className="space-y-2">{sourcesQuery.data?.rows.map(s=><div key={s.id} className="flex flex-wrap justify-between gap-2 rounded-lg border p-3"><div><p>{s.file_name}</p><p className="text-xs text-muted-foreground">{s.general_lot_code||'Sem lote geral'} · {s.status}</p></div><Button variant="outline" onClick={()=>changeParams({importId:s.id,planId:'',revisionId:''})}>Planejar esta importação</Button></div>)}{!sourcesQuery.data?.rows.length&&<p>Nenhuma importação autorizada neste setor.</p>}</div><Pages page={sourcePage} size={10} count={sourcesQuery.data?.count} change={setSourcePage}/></>}</Card>:<>
      {sourceQuery.isPending&&<p>Confirmando origem…</p>}
      {source&&<Card className="p-4 space-y-3"><div className="flex flex-wrap justify-between gap-3"><div><h3 className="font-semibold break-all">{source.file_name}</h3><p className="text-xs text-muted-foreground break-all">Importação {source.id} · lote geral {source.general_lot_code||'Não informado'} · {source.status}</p>{partial&&<p className="mt-1 text-sm text-amber-600 dark:text-amber-400">Origem parcial ou com falhas. Confira o Histórico; o servidor exige processamento finalizado para publicar.</p>}</div><div className="flex flex-wrap gap-2"><Button variant="outline" onClick={()=>onDownloadOriginal?.({batchId:source.id,fileName:source.file_name,storagePath:source.original_storage_path||source.raw_xml_storage_path})}>Baixar arquivo original</Button><Button variant="outline" disabled={dirty} onClick={()=>changeParams({importId:'',planId:'',revisionId:''})}>Trocar importação</Button></div></div>
        {plan&&<><div className="flex flex-wrap items-center gap-3"><label className="text-xs">Revisão selecionada<select aria-label="Revisão selecionada" className={selectStyle} value={plan.revision.id} disabled={dirty||mutation.isPending} onChange={e=>changeParams({revisionId:e.target.value})}>{plan.revisions.map(r=><option key={r.id} value={r.id}>R{r.number} · {STATUS[r.status]}</option>)}</select></label><p className="text-sm">Vigente: {plan.revisions.find(r=>r.id===plan.plan.current_revision_id)?`R${plan.revisions.find(r=>r.id===plan.plan.current_revision_id).number}`:'Nenhuma publicada'}</p><Button asChild variant="outline"><Link to={pcpTrackingHref({batchId:source.id,generalLotCode:source.general_lot_code,planId,revisionId:plan.revision.id,sectorId,returnSearch:params.toString()})}>Abrir acompanhamento do lote</Link></Button></div></>}
        <details className="text-xs"><summary>Pedidos relacionados ({source.orders?.length||0})</summary><p className="mt-2">{source.orders?.map(o=>o.order_code).join(' · ')||'Nenhum Pedido vinculado'}</p></details>
      </Card>}
      {!planId&&!sourceQuery.error&&<Card className="p-4 space-y-3"><h3 className="font-semibold">Planos desta importação</h3>{plansQuery.isPending?<p>Consultando planos…</p>:<>{plansQuery.data?.rows.map(p=><Button key={p.id} variant="outline" disabled={dirty} onClick={()=>changeParams({planId:p.id,revisionId:''})}>Abrir plano {p.id.slice(0,8)} · versão {p.version}</Button>)}{!plansQuery.error&&!plansQuery.data?.rows.length&&<p className="text-sm text-muted-foreground">Nenhum plano salvo. As alocações abaixo iniciarão o primeiro rascunho.</p>}<Pages page={planPage} size={10} count={plansQuery.data?.count} change={setPlanPage}/></>}</Card>}
      {planQuery.isPending&&planId&&<p>Recuperando revisão persistente…</p>}
      {remoteChanged&&<p role="status" className="rounded-lg border p-3 text-sm">Há uma atualização no servidor. {dirty?'Suas edições locais foram preservadas.':'Recarregue a revisão para consultar a versão atual.'}<Button variant="outline" size="sm" disabled={dirty} onClick={()=>{loaded.current='';void planQuery.refetch();}}>Recarregar revisão</Button></p>}
      <Card className="p-4 space-y-3"><div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4"><label className="text-xs">Célula / operação<select className={selectStyle} aria-label="Operação" value={stage} onChange={e=>{setSelectedOrder(null);setForm(f=>({...f,orderId:'',machineId:''}));changeParams({operation:e.target.value,orderPage:''});}}>{Object.entries(STAGES).map(([v,l])=><option key={v} value={v}>{l}</option>)}</select></label><label className="text-xs">Unidade<select className={selectStyle} aria-label="Unidade" value={unit} onChange={e=>{setSelectedOrder(null);setForm(f=>({...f,orderId:'',machineId:''}));changeParams({unit:e.target.value,orderPage:''});}}>{['pieces','meters','sheets','covers'].map(v=><option key={v} value={v}>{getUnitLabel(v)}</option>)}</select></label><label className="text-xs sm:col-span-2">Buscar Pedido<Input aria-label="Buscar Pedido" value={search} onChange={e=>changeParams({orderSearch:e.target.value,orderPage:''})}/></label></div>
        <p className="text-xs text-muted-foreground">Saldo em {getUnitLabel(unit)}. Peças e operações são contagens distintas. Pré-requisitos pendentes permitem programação futura e continuam bloqueando a execução. Sem medidas vinculadas ou com baixas agregadas sem identidade de operação, o saldo exige conferência da origem.</p>
        {ordersQuery.isPending?<p>Consultando saldos por operação…</p>:!ordersQuery.error&&<><div className="overflow-x-auto"><table className="w-full min-w-[940px] text-xs"><thead><tr>{['Pedido','Peças','Exigidas','Confirmadas','Bloqueios','Pré-requisitos','Outros planos','Nesta revisão','Disponível após','Seleção'].map(h=><th className="p-2 text-left" key={h}>{h}</th>)}</tr></thead><tbody>{ordersQuery.data?.rows.map(o=>{const allocated=tasks.filter(t=>t.orderId===o.order_id&&t.stage===stage&&t.unit===unit).reduce((sum,t)=>sum+Number(t.quantity),0);return <tr className="border-t" key={o.order_id}><td className="p-2">{o.order_code}</td><td>{o.pieces}</td><td>{o.required}</td><td>{o.confirmed}</td><td>{o.blocked}</td><td>{o.prerequisites}</td><td>{o.committed}</td><td>{allocated}</td><td>{o.unit_unavailable?'Medida não informada':Number(o.available)-(plan?.revision.status==='published'?Number(o.own_pending):allocated)}</td><td><Button size="sm" variant="outline" disabled={readOnly||!release.can_edit||o.unit_unavailable} onClick={()=>{setSelectedOrder(o);setForm(f=>({...f,orderId:o.order_id}));}}>Selecionar</Button></td></tr>;})}</tbody></table></div>{!ordersQuery.data?.rows.length&&<p>Nenhuma operação elegível para os filtros nesta origem.</p>}<Pages page={page} size={25} count={ordersQuery.data?.count} change={p=>changeParams({orderPage:p})}/></>}
      </Card>
      {!readOnly&&release.can_edit&&<form onSubmit={addTask} className="grid gap-3 rounded-xl border p-4 sm:grid-cols-3 lg:grid-cols-4"><label className="text-xs">Data<Input aria-label="Data da programação" required type="date" value={form.date} onChange={e=>setForm({...form,date:e.target.value})}/></label><label className="text-xs">Pedido selecionado<Input readOnly value={selectedOrder?.order_code||'Selecione na tabela'}/></label><label className="text-xs">Máquina / posto<select className={selectStyle} required aria-label="Máquina / posto" value={form.machineId} onChange={e=>setForm({...form,machineId:e.target.value})}><option value="">Selecione</option>{stations.map(s=><option key={s.id} value={s.id}>{s.cell_name} · {s.name}</option>)}</select></label><label className="text-xs">Turno<select className={selectStyle} value={form.shift} onChange={e=>setForm({...form,shift:e.target.value})}>{['1º Turno','2º Turno','3º Turno'].map(v=><option key={v}>{v}</option>)}</select></label><label className="text-xs">Prioridade<Input required type="number" min="1" max="10" value={form.priority} onChange={e=>setForm({...form,priority:e.target.value})}/></label><label className="text-xs">Sequência<Input required type="number" min="1" step="1" value={form.sequence} onChange={e=>setForm({...form,sequence:e.target.value})}/></label><label className="text-xs">Quantidade ({getUnitLabel(unit)})<Input required aria-label="Quantidade planejada" type="number" min={unit==='meters'?'0.001':'1'} step={unit==='meters'?'0.001':'1'} value={form.quantity} onChange={e=>setForm({...form,quantity:e.target.value})}/></label><Button disabled={!selectedOrder||mutation.isPending||resources.isPending||Boolean(error)} type="submit" className="self-end">Adicionar alocação</Button>{!resources.isPending&&!resources.error&&!stations.length&&<p className="text-xs text-amber-600 sm:col-span-3">Nenhum posto cadastrado para esta operação e unidade. Produtos de embalagem não são postos.</p>}</form>}
      <Card className="p-4 space-y-3"><h3 className="font-semibold">Alocações · {dirty?'alterações não salvas':plan?`R${plan.revision.number} · ${STATUS[plan.revision.status]}`:'novo rascunho'}</h3><div className="overflow-x-auto"><table className="w-full min-w-[740px] text-sm"><thead><tr>{['Data','Operação / posto','Pedido','Turno','Prioridade / sequência','Quantidade','Ação'].map(h=><th key={h} className="p-2 text-left">{h}</th>)}</tr></thead><tbody>{tasks.map(t=><tr key={t.id} className="border-t"><td className="p-2">{t.date}</td><td>{STAGES[t.stage]} · {resources.data?.stations.find(s=>s.id===t.machineId)?.name||t.machineId}</td><td>{t.orderLabel||t.orderId}</td><td>{t.shift}</td><td>{t.priority} / {t.sequence}</td><td>{t.quantity} {getUnitLabel(t.unit)}</td><td>{!readOnly&&release.can_edit&&<Button variant="outline" size="sm" disabled={mutation.isPending} onClick={()=>editTasks(tasks.filter(x=>x.id!==t.id))}>Remover</Button>}</td></tr>)}</tbody></table></div>{!tasks.length&&<p className="text-sm text-muted-foreground">Nenhuma alocação nesta revisão.</p>}
        <label className="block text-xs">Motivo de substituição ou cancelamento<Input aria-label="Motivo da revisão" value={reason} onChange={e=>setReason(e.target.value)}/></label><div className="flex flex-wrap gap-2">
          {!readOnly&&release.can_edit&&<Button disabled={mutation.isPending||Boolean(error)||!source||!tasks.length} onClick={()=>act('save')}>Salvar rascunho</Button>}
          {plan?.revision.status==='draft'&&<><Button variant="outline" disabled={dirty||mutation.isPending} onClick={validate}>Validar revisão</Button>{release.can_publish&&<Button disabled={dirty||mutation.isPending||Boolean(error)||!conflicts||conflicts.length>0} onClick={()=>act('publish')}>Publicar R{plan.revision.number}</Button>}</>}
          {readOnly&&plan&&release.can_edit&&<Button variant="outline" disabled={mutation.isPending} onClick={()=>act('fork')}>Criar nova revisão</Button>}
          {plan?.revision.status==='published'&&release.can_publish&&<Button variant="destructive" disabled={mutation.isPending||!reason.trim()} onClick={()=>act('cancel')}>Cancelar programação</Button>}
          {plan&&<Button variant="outline" disabled={dirty||mutation.isPending} onClick={()=>changeParams({planId:'',revisionId:''})}>Novo plano desta origem</Button>}
        </div>{conflicts!==null&&<div role="status" className="text-sm space-y-2">{!conflicts.length?<p>Revisão validada. A publicação faz nova conferência transacional.</p>:<><p>Há divergências: confira as quantidades antes de publicar.</p>{conflicts.map(c=><p key={`${c.order_id}:${c.stage}:${c.unit}`}>{c.order_id} · {STAGES[c.stage]} · solicitado {c.requested} / disponível {c.available??'indisponível'} · {c.code}</p>)}{release.can_edit&&!readOnly&&<Button variant="outline" onClick={refreshTokens}>Atualizar saldos sem alterar quantidades</Button>}</>}</div>}
      </Card>
      <div className="grid gap-3 sm:grid-cols-2">{load.map(l=><Card key={l.key} className="p-4"><h3 className="font-semibold">{l.date} · {l.cell} · {l.shift}</h3><p className="text-sm">Carga {l.quantity} {getUnitLabel(l.unit)}</p><p className="text-sm">{l.capacity==null?'Capacidade não informada':`Capacidade nominal ${l.capacity} ${getUnitLabel(l.unit)} · ${l.utilization.toFixed(1)}%`}</p>{l.excess>0&&<p className="text-sm text-amber-600 dark:text-amber-400">Sobrecarga de {l.excess} {getUnitLabel(l.unit)}. Fonte: capacidade cadastrada da célula/turno, compartilhada entre postos.</p>}<p className="text-xs text-muted-foreground">Término não calculado · programação nominal</p></Card>)}</div>
    </>}
  </div>;
}
