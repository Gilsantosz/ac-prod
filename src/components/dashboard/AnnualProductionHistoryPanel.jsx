import {useMemo,useState} from 'react';
import {useQuery} from '@tanstack/react-query';
import {toast} from 'sonner';
import {useAuth} from '@/lib/AuthContext';
import {getWorkspaceContext} from '@/lib/sectorWorkspaceRuntime.mjs';
import {fetchAnnualProductionHistory,annualProductionRows,annualProductionReport} from '@/lib/annualProductionHistory';
import ExportReportMenu from '@/components/reports/ExportReportMenu';
import {Button} from '@/components/ui/button';

export default function AnnualProductionHistoryPanel(){
 const {user}=useAuth(),scope=getWorkspaceContext();
 const [open,setOpen]=useState(false),[year,setYear]=useState(new Date().getFullYear()),[saving,setSaving]=useState(false);
 const query=useQuery({queryKey:['annual-production-history',scope?.id,scope?.generation,user?.id,user?.permission_version,year],
  queryFn:({signal})=>fetchAnnualProductionHistory(year,{signal}),enabled:open&&Boolean(scope?.id&&user?.id),staleTime:60000,retry:false,meta:{revisionTracked:true,manualRecoveryOnError:true,minRefreshIntervalMs:60000,recoveryStaleTimeMs:15*60000}});
 const rows=useMemo(()=>annualProductionRows(query.data),[query.data]);
 const report=useMemo(()=>query.data?annualProductionReport(query.data,user?.name||''):null,[query.data,user?.name]);
 async function consolidate(){
  setSaving(true);
  try{await fetchAnnualProductionHistory(year,{consolidate:true});await query.refetch({throwOnError:true});toast.success('Histórico anual consolidado. Os números serão preservados após o arquivamento.');}
  catch(error){toast.error(error.message||'Não foi possível consolidar o ano.');}
  finally{setSaving(false);}
 }
 return <details className="rounded-xl border border-border bg-card p-4 sm:p-5" open={open} onToggle={event=>setOpen(event.currentTarget.open)}>
  <summary className="cursor-pointer text-base font-semibold">Histórico anual preservado</summary>
  <p className="mt-2 text-sm text-muted-foreground">Consulte e exporte a produção por mês, célula, unidade e origem. Arquivos e detalhes têm retenção de 12 meses; os números consolidados permanecem disponíveis.</p>
  {open&&<div className="mt-4 space-y-4">
   <div className="flex flex-wrap items-center gap-3">
    <label className="text-sm font-medium">Ano <input aria-label="Ano do histórico preservado" type="number" min="2000" max="2200" value={year} onChange={event=>{const value=Number(event.target.value);if(Number.isInteger(value)&&value>=2000&&value<=2200)setYear(value);}} className="ml-2 w-24 rounded-md border border-input bg-background p-2"/></label>
    <Button size="sm" variant="outline" disabled={query.isFetching||!scope?.id} onClick={()=>query.refetch()}>Atualizar histórico</Button>
    {user?.role==='admin'&&<Button size="sm" variant="outline" disabled={saving||query.isFetching||!query.data||query.isError} onClick={consolidate}>{saving?'Consolidando…':'Consolidar ano'}</Button>}
    <ExportReportMenu report={report} disabled={query.isFetching||query.isError||!rows.length}/>
   </div>
   {!scope?.id&&<p role="status" className="text-sm">Selecione um setor para consultar o histórico.</p>}
   {query.isFetching&&<p role="status" className="text-sm text-muted-foreground">Consultando produção e histórico anual…</p>}
   {query.isError&&<p role="alert" className="text-sm text-destructive">Não foi possível confirmar os números do ano. {query.error?.message}</p>}
   {!query.isError&&query.data&&<><p className="text-xs text-muted-foreground">{query.data.consolidated_at?'Última consolidação: '+new Date(query.data.consolidated_at).toLocaleString('pt-BR'):'O ano ainda não foi consolidado para arquivamento.'} {query.data.archived_rows>0?'Inclui números de lotes arquivados.':''} Não some células ou unidades diferentes como se fossem peças únicas.</p>
    <div className="max-h-96 overflow-auto rounded-lg border border-border"><table className="w-full text-left text-sm"><thead className="sticky top-0 bg-card"><tr>{['Mês','Célula','Origem','Quantidade conhecida','Unidade','Peças sem medição'].map(label=><th key={label} className="p-3 font-medium">{label}</th>)}</tr></thead><tbody>{rows.map(row=><tr key={JSON.stringify([row.month,row.cell,row.unit,row.source])} className="border-t border-border"><td className="p-3">{row.month}</td><td className="p-3">{row.cell}</td><td className="p-3">{row.source}</td><td className="p-3">{row.quantity.toLocaleString('pt-BR',{maximumFractionDigits:3})}</td><td className="p-3">{row.unit_label}</td><td className="p-3">{row.unmeasured_pieces||'—'}</td></tr>)}</tbody></table>{!rows.length&&<p className="p-4 text-muted-foreground">Nenhuma produção confirmada para este ano e setor.</p>}</div>
    {query.data.warnings.map(message=><p key={message} className="text-xs text-muted-foreground">{message}</p>)}
   </>}
  </div>}
 </details>;
}
