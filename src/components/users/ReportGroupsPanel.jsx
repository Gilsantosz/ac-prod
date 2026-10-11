import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { base44 } from '@/lib/localDb';
import { useReportContacts, useReportGroupMembers } from '@/hooks/useReportContacts';
import { recipientTelegramStatus, reportRecipients } from '@/lib/reportAudience';
import { getWorkspaceContext } from '@/lib/sectorWorkspaceRuntime.mjs';
import ReportGroupEditor from './ReportGroupEditor';
import { Card } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from '@/components/ui/dialog';
import { AlertDialog, AlertDialogContent, AlertDialogHeader, AlertDialogTitle, AlertDialogDescription, AlertDialogFooter, AlertDialogCancel, AlertDialogAction } from '@/components/ui/alert-dialog';
import { Users, Plus, Send, Pencil, Trash2, Loader2 } from 'lucide-react';
import { toast } from 'sonner';

export default function ReportGroupsPanel({groups:listedGroups,groupsLoading=false,groupsError,onRetryGroups,onCreateSend,onManageContacts}) {
  const state=useReportContacts(), qc=useQueryClient(), context=getWorkspaceContext();
  const data=state.data, groups=listedGroups || data?.groups || [];
  const members=useReportGroupMembers(groups);
  const [editing,setEditing]=useState(null), [deleting,setDeleting]=useState(null), [busy,setBusy]=useState(false), [error,setError]=useState('');
  async function remove() {
    setBusy(true);setError('');
    try {await base44.entities.EmailRecipientGroup.delete(deleting.id);await Promise.all(['emailRecipientGroups','telegramReports','reportGroupMembers'].map(key=>qc.invalidateQueries({queryKey:[key]})));setDeleting(null);toast.success('Grupo excluído.');}
    catch(e){setError(e.message);}
    finally{setBusy(false);}
  }
  if(state.isPending || groupsLoading)return <p className="flex gap-2 text-sm"><Loader2 className="size-4 animate-spin"/>Carregando contatos e grupos…</p>;
  if(groupsError)return <Card className="space-y-3 p-4"><p role="alert" className="text-sm">Não foi possível carregar os grupos cadastrados. {groupsError.message}</p><Button onClick={onRetryGroups}>Tentar novamente</Button></Card>;
  if(state.error)return <Card className="space-y-3 p-4"><p role="alert">{state.error.message}</p><Button onClick={()=>state.refetch()}>Tentar novamente</Button></Card>;
  return <div className="space-y-4">
    <div className="flex flex-wrap items-start justify-between gap-3"><div><h3 className="text-balance text-lg font-semibold">Grupos de contatos</h3><p className="text-pretty text-sm text-muted-foreground">Reúna os números cadastrados e use o mesmo grupo em envios por Telegram ou e-mail.</p></div><Button onClick={()=>setEditing({})}><Plus className="mr-2 size-4"/>Criar grupo</Button></div>
    {members.error && <Card className="space-y-2 p-4"><p role="alert" className="text-sm text-destructive">Não foi possível carregar todos os integrantes. A edição está bloqueada para preservar o grupo.</p><Button variant="outline" onClick={()=>members.refetch()}>Tentar carregar integrantes</Button></Card>}
    {!groups.length?<Card className="space-y-3 p-6"><Users className="size-8 text-primary"/><h4 className="font-semibold">Organize o primeiro grupo</h4><p className="text-sm text-muted-foreground">Dê um nome e marque os contatos que receberão os relatórios.</p><Button variant="outline" onClick={()=>setEditing({})}>Criar meu primeiro grupo</Button></Card>:<div className="grid gap-4 md:grid-cols-2">{groups.map(g=>{
      const list=(members.data || []).filter(m=>m.group_id===g.id), ready=list.filter(m=>recipientTelegramStatus(reportRecipients(data).find(p=>p.id===(m.profile_id || m.contact_id)),data).ready).length;
      return <Card key={g.id} className="flex min-w-0 flex-col gap-4 p-5"><div className="flex items-start gap-3"><div className="rounded-xl bg-primary/10 p-3"><Users className="size-5 text-primary"/></div><div className="min-w-0 flex-1"><h4 className="truncate font-semibold">{g.name}</h4><p className="text-pretty text-xs text-muted-foreground">{g.description || 'Mensagens individuais para cada membro'}</p></div><Badge variant="outline">{g.active===false?'Pausado':'Grupo'}</Badge></div>
        {members.isPending?<p className="text-xs text-muted-foreground">Carregando integrantes…</p>:!members.error && <><p className="text-sm tabular-nums">{list.length} contato(s) · {ready} prontos para Telegram</p><p className="truncate text-xs text-muted-foreground">{list.map(m=>reportRecipients(data).find(p=>p.id===(m.profile_id || m.contact_id))?.name || m.recipient_name_snapshot || 'Contato indisponível').join(', ') || 'Sem integrantes'}</p></>}
        <div className="mt-auto flex flex-wrap gap-2 border-t pt-3">{list.length>ready && <Button variant="outline" size="sm" disabled={members.isPending || Boolean(members.error)} onClick={()=>setEditing(g)}>Concluir destinatários</Button>}<Button variant="outline" size="sm" disabled={g.active===false || !list.length || members.isPending || Boolean(members.error)} onClick={()=>onCreateSend(g)}><Send className="mr-2 size-4"/>Criar envio para este grupo</Button><Button variant="ghost" size="sm" disabled={members.isPending || Boolean(members.error)} onClick={()=>setEditing(g)}><Pencil className="mr-2 size-4"/>Editar</Button><Button variant="ghost" size="icon" aria-label={`Excluir grupo ${g.name}`} onClick={()=>setDeleting(g)}><Trash2 className="size-4"/></Button></div>
      </Card>;
    })}</div>}
    {onManageContacts && <Button variant="link" className="px-0" onClick={onManageContacts}>Cadastrar ou vincular os números em Destinatários</Button>}
    <Dialog open={Boolean(editing)} onOpenChange={open=>!open && setEditing(null)}><DialogContent className="max-h-[90vh] w-[calc(100vw-2rem)] min-w-0 max-w-2xl overflow-y-auto"><DialogHeader><DialogTitle>{editing?.id?'Editar grupo de contatos':'Criar grupo de contatos'}</DialogTitle><DialogDescription>Escolha os contatos e as opções deste setor. Cada destinatário recebe somente as células permitidas.</DialogDescription></DialogHeader>{editing && <ReportGroupEditor key={`${context.id}:${editing.id || 'new'}`} data={data} group={editing.id?editing:null} members={(members.data || []).filter(m=>m.group_id===editing.id)} onCancel={()=>setEditing(null)} onSaved={()=>setEditing(null)}/>}</DialogContent></Dialog>
    <AlertDialog open={Boolean(deleting)} onOpenChange={open=>!busy && !open && setDeleting(null)}><AlertDialogContent><AlertDialogHeader><AlertDialogTitle>Excluir grupo {deleting?.name}?</AlertDialogTitle><AlertDialogDescription>O grupo será removido dos envios. Os contatos cadastrados continuam disponíveis.</AlertDialogDescription></AlertDialogHeader>{error && <p role="alert" className="text-sm text-destructive">{error}</p>}<AlertDialogFooter><AlertDialogCancel disabled={busy}>Cancelar</AlertDialogCancel><AlertDialogAction disabled={busy} onClick={e=>{e.preventDefault();remove();}}>{busy?'Excluindo…':'Excluir grupo'}</AlertDialogAction></AlertDialogFooter></AlertDialogContent></AlertDialog>
  </div>;
}
