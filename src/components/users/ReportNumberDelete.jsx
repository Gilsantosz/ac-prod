import { useState } from 'react';
import { Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { AlertDialog, AlertDialogContent, AlertDialogHeader, AlertDialogTitle, AlertDialogDescription, AlertDialogFooter, AlertDialogCancel, AlertDialogAction } from '@/components/ui/alert-dialog';

// Contato externo: apaga o cadastro de vez (número e e-mail). Usuário do LeoFlow:
// apaga só o celular de relatórios; a conta continua e é excluída na aba Contas.
export default function ReportNumberDelete({recipient,action,busy,onDeleted}) {
 const [open,setOpen]=useState(false);
 const contact=recipient.kind==='contact';
 const ending=String(recipient.report_phone || '').replace(/\D/g,'').slice(-4);
 const number=ending?`o número (final ${ending})`:'o número';
 const confirm=event=>{
  event.preventDefault();
  const body=contact
   ? {action:'purge_contact',contactId:recipient.id,confirmed:true}
   : {action:'save_contact',profileId:recipient.id,phone:'',email:recipient.report_email || '',enabled:Boolean(recipient.report_delivery_enabled)};
  action(body,result=>{
   setOpen(false);
   onDeleted?.();
   const paused=(result?.schedulesPaused || 0)+(result?.whatsappSchedulesRemoved || 0);
   toast.success(contact
    ? `Número de ${recipient.name} excluído do sistema.${paused?` ${paused} envio(s) automático(s) só para ele foram desligados.`:''}`
    : `Celular de ${recipient.name} apagado. A conta continua no LeoFlow.`);
  });
 };
 return <>
  <Button type="button" variant="outline" size="sm" className="text-destructive" disabled={busy} onClick={()=>setOpen(true)} aria-label={`${contact?'Excluir número de':'Apagar celular de'} ${recipient.name}`}>
   <Trash2 className="size-4" aria-hidden="true"/><span className="sr-only sm:not-sr-only sm:ml-1">{contact?'Excluir número':'Apagar celular'}</span>
  </Button>
  <AlertDialog open={open} onOpenChange={value=>!busy && setOpen(value)}>
   <AlertDialogContent>
    <AlertDialogHeader>
     <AlertDialogTitle>{contact?`Excluir o número de ${recipient.name}?`:`Apagar o celular de ${recipient.name}?`}</AlertDialogTitle>
     <AlertDialogDescription>{contact
      ? `O contato e ${number} serão apagados do LeoFlow, junto com o e-mail dele. Ele sai dos grupos, das conexões do Telegram e dos envios automáticos. O histórico dos envios já feitos continua, sem o número. Não dá para desfazer.`
      : `O celular sai do cadastro de relatórios desta pessoa e a conexão do Telegram é desfeita. A conta e o e-mail continuam no LeoFlow; para excluir a conta, use a aba Contas.`}
     </AlertDialogDescription>
    </AlertDialogHeader>
    <AlertDialogFooter>
     <AlertDialogCancel disabled={busy}>Cancelar</AlertDialogCancel>
     <AlertDialogAction disabled={busy} onClick={confirm}>{contact?'Excluir definitivamente':'Apagar celular'}</AlertDialogAction>
    </AlertDialogFooter>
   </AlertDialogContent>
  </AlertDialog>
 </>;
}
