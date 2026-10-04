import { useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '@/lib/AuthContext';
import { getPcpV3Audit, getPcpV3Plan, pcpErrorMessage } from '@/lib/pcpV3Service';
import { Card } from '@/components/ui/card';
import { Button } from '@/components/ui/button';

const ACTIONS={save:'Rascunho salvo',fork:'Nova revisão',publish:'Revisão publicada',cancel:'Programação cancelada'};
export default function PcpRevisionLog({sectorId}) {
  const {user}=useAuth();
  const navigate=useNavigate();
  const [page,setPage]=useState(0);
  const [opening,setOpening]=useState(null);
  const [openError,setOpenError]=useState(null);
  const openController=useRef(null);
  useEffect(()=>()=>openController.current?.abort(),[sectorId]);
  const query=useQuery({queryKey:['pcp-v3','audit',sectorId,user?.id,user?.permission_version,page],
    queryFn:({signal})=>getPcpV3Audit(sectorId,page,signal),enabled:Boolean(sectorId)});
  const open=async(row)=>{
    openController.current?.abort();
    const controller=new AbortController();openController.current=controller;
    setOpening(row.id);setOpenError(null);
    try {
      const plan=await getPcpV3Plan(sectorId,row.plan_id,row.revision_id,controller.signal);
      if(controller.signal.aborted)return;
      navigate(`/pcp?${new URLSearchParams({tab:'planning',importId:plan.source.id,planId:row.plan_id,revisionId:row.revision_id})}`);
    } catch(error) {if(!controller.signal.aborted)setOpenError(error);}
    finally {if(!controller.signal.aborted)setOpening(null);}
  };
  return <Card className="min-w-0 space-y-4 rounded-3xl p-4 sm:p-6">
    <div><h2 className="text-lg font-bold">Eventos da programação</h2><p className="mt-1 text-xs text-muted-foreground">Salvamentos, publicações e revisões registrados no servidor para este setor.</p></div>
    {(query.error||openError)&&<p role="alert" className="text-sm text-destructive">{pcpErrorMessage(query.error||openError)} <Button variant="outline" size="sm" onClick={()=>{setOpenError(null);void query.refetch();}}>Tentar novamente</Button></p>}
    {query.isPending?<p>Consultando eventos…</p>:!query.error&&<>
      <div className="max-w-full overflow-x-auto rounded-2xl border"><table className="w-full min-w-[650px] text-sm"><thead className="bg-secondary/40 text-left text-xs text-muted-foreground"><tr>{['Data / hora','Evento','Revisão','Motivo','Consulta'].map(h=><th className="px-4 py-3" key={h}>{h}</th>)}</tr></thead><tbody>{query.data?.rows.map(row=><tr key={row.id} className="border-t"><td className="whitespace-nowrap px-4 py-3 text-xs">{new Date(row.created_at).toLocaleString('pt-BR')}</td><td className="px-4 py-3">{ACTIONS[row.action]||row.action}</td><td className="px-4 py-3">{row.result?.number?`R${row.result.number}`:'—'}</td><td className="max-w-[260px] break-words px-4 py-3 text-xs">{row.reason||'—'}</td><td className="px-4 py-3"><Button variant="outline" size="sm" disabled={opening!==null} onClick={()=>open(row)}>{opening===row.id?'Abrindo…':'Consultar revisão'}</Button></td></tr>)}</tbody></table></div>
      {!query.data?.rows.length&&<p className="text-sm text-muted-foreground">Nenhum evento de programação neste setor.</p>}
      <div className="flex flex-wrap items-center justify-between gap-3 text-xs text-muted-foreground"><p>{query.data?.count==null?'Contagem indisponível':`${query.data.count} eventos · página ${page+1}`}</p><div className="flex gap-2"><Button size="sm" variant="outline" disabled={page===0} onClick={()=>setPage(page-1)}>Anterior</Button><Button size="sm" variant="outline" disabled={query.data?.count==null||(page+1)*10>=query.data.count} onClick={()=>setPage(page+1)}>Próxima</Button></div></div>
    </>}
  </Card>;
}
