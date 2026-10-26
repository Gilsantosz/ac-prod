import { useEffect, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { recipientTelegramStatus } from '@/lib/reportAudience';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { Copy, CheckCircle2, MessageCircle, RefreshCw } from 'lucide-react';
import { toast } from 'sonner';

// A phone is a contact identifier, never a Telegram chat ID. Confirmation stays
// with its owner; this panel brings that existing flow into groups and sends.
export default function ReportRecipientSetup({recipient,data,action,busy=false,poll=true}) {
 const qc=useQueryClient(), [link,setLink]=useState(null);
 const status=recipientTelegramStatus(recipient,data);
 const destination=(data.destinations || []).find(d=>recipient.kind==='contact'?d.contact_id===recipient.id:d.profile_id===recipient.id);
 const linked=Boolean(destination?.link_verified_at && destination.token_version===data.tokenVersion);
 const linkValid=Boolean(link && link.phone===recipient.report_phone && link.tokenVersion===data.tokenVersion && (!link.expiresAt || new Date(link.expiresAt).getTime()>Date.now()));
 const canInvite=data.configured && data.webhookReady!==false && recipient.report_phone && recipient.report_delivery_enabled;
 useEffect(()=>{
  if(!poll || !linkValid || linked) return;
  const timer=setInterval(()=>{if(!document.hidden)qc.invalidateQueries({queryKey:['telegramReports']},{cancelRefetch:false});},10000);
  return ()=>clearInterval(timer);
 },[qc,linkValid,linked,poll]);
 async function copyInvite() {
  const copy=async url=>{try{await navigator.clipboard.writeText(url);toast.success(`Convite de ${recipient.name} copiado.`);}catch{toast.error('Abra Mostrar link e copie o convite.');}};
  if(linkValid) {await copy(link.url);return;}
  await action({action:'create_link',...(recipient.kind==='contact'?{contactId:recipient.id}:{profileId:recipient.id})},async result=>{
   setLink({...result,phone:recipient.report_phone,tokenVersion:data.tokenVersion});
   await copy(result.url);
  });
 }
 return <section aria-label={`Preparar Telegram de ${recipient.name}`} className="min-w-0 space-y-3 rounded-xl border bg-background p-3">
  <div className="flex flex-wrap items-start justify-between gap-2"><div className="min-w-0"><p className="break-words text-sm font-semibold">{recipient.name}</p><p className="text-xs tabular-nums text-muted-foreground">{recipient.report_phone || 'Celular ainda não cadastrado'}</p></div><Badge variant={status.ready?'secondary':'outline'} className="whitespace-normal text-xs">{status.label}</Badge></div>
  {status.ready?<><p className="flex items-center gap-2 text-xs text-muted-foreground"><CheckCircle2 className="size-4 shrink-0 text-primary"/>Pode receber novos envios com o mesmo bot.</p><Button type="button" size="sm" variant="outline" disabled={busy} onClick={()=>action({action:'test_recipient',id:destination.id},()=>toast.success(`${recipient.name}: teste aceito pelo Telegram.`))}><MessageCircle className="mr-2 size-4"/>Enviar novo teste</Button></>:<>
   {!linked && <><p className="text-pretty text-xs text-muted-foreground">{!recipient.report_phone?'Cadastre o celular desta pessoa em Destinatários.':!recipient.report_delivery_enabled?'O recebimento está pausado no cadastro desta pessoa.':'A pessoa abre o link, toca em Iniciar e confirma o próprio telefone. Ela faz isso uma única vez.'}</p><Button type="button" size="sm" disabled={busy || !canInvite} onClick={copyInvite}><Copy className="mr-2 size-4"/>{linkValid?'Copiar link de ativação novamente':'Copiar link de ativação'}</Button>
    {linkValid && <div className="space-y-2"><p role="status" className="text-xs text-muted-foreground">Link de ativação pronto para {recipient.name}. A confirmação será atualizada aqui automaticamente.</p><details><summary className="cursor-pointer text-xs text-muted-foreground">Mostrar link de ativação</summary><Input className="mt-2" aria-label={`Convite Telegram de ${recipient.name}`} readOnly value={link.url}/><p className="mt-1 text-xs text-muted-foreground">Válido por 24 horas. Entregue somente a esta pessoa.</p></details><Button type="button" variant="ghost" size="sm" disabled={busy} onClick={()=>qc.invalidateQueries({queryKey:['telegramReports']})}><RefreshCw className="mr-2 size-3"/>Atualizar confirmação</Button></div>}
   </>}
   {linked && <><p className="text-xs text-muted-foreground">Telefone confirmado. Envie uma mensagem de teste para liberar o recebimento dos relatórios.</p><Button type="button" size="sm" disabled={busy || !recipient.report_delivery_enabled} onClick={()=>action({action:'test_recipient',id:destination.id},()=>toast.success(`${recipient.name}: teste aceito e recebimento liberado.`))}><MessageCircle className="mr-2 size-4"/>Enviar teste e liberar</Button></>}
  </>}
 </section>;
}
