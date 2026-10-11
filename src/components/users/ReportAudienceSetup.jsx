import { useEffect } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { recipientTelegramStatus } from '@/lib/reportAudience';
import ReportRecipientSetup from './ReportRecipientSetup';

export default function ReportAudienceSetup({recipients,data,action,busy=false}) {
 const qc=useQueryClient();
 const pending=recipients.filter(p=>!recipientTelegramStatus(p,data).ready);
 // One poll for the whole audience, even when many invitations are open.
 useEffect(()=>{
  if(!pending.length || !data.configured) return;
  const timer=setInterval(()=>{if(!document.hidden)qc.invalidateQueries({queryKey:['telegramReports']},{cancelRefetch:false});},10000);
  return ()=>clearInterval(timer);
 },[qc,pending.length,data.configured]);
 if(!recipients.length) return null;
 return <div className="min-w-0 space-y-3 rounded-xl bg-muted/40 p-3">
  <div aria-live="polite"><p className="text-sm font-semibold">{pending.length?`${pending.length} pessoa(s) precisam concluir o recebimento`:'Todos os contatos estão prontos para Telegram'}</p><p className="mt-1 text-pretty text-xs text-muted-foreground">{pending.length?'Você pode salvar agora. Para enviar, conclua as etapas abaixo. O bot já cadastrado é usado por todos.':'Escolha o horário e salve o envio. A confirmação de cada celular será reutilizada.'}</p></div>
  {pending.length>0 && <div className="max-h-80 space-y-2 overflow-y-auto">{pending.map(p=><ReportRecipientSetup key={p.id} recipient={p} data={data} action={action} busy={busy} poll={false}/>)}</div>}
 </div>;
}
