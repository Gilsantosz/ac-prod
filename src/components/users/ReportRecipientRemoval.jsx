import { useState } from 'react';
import { Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { AlertDialog, AlertDialogContent, AlertDialogHeader, AlertDialogTitle, AlertDialogDescription, AlertDialogFooter, AlertDialogCancel, AlertDialogAction } from '@/components/ui/alert-dialog';
export default function ReportRecipientRemoval({recipient,action,busy,onRemoved}) {
 const [open,setOpen]=useState(false);
 return <><Button type="button" size="sm" variant="outline" className="text-destructive" disabled={busy} onClick={()=>setOpen(true)} aria-label={`Excluir contato ${recipient.name}`}><Trash2 className="mr-1 size-4"/>Excluir contato</Button>
  <AlertDialog open={open} onOpenChange={value=>!busy && setOpen(value)}><AlertDialogContent><AlertDialogHeader><AlertDialogTitle>Excluir contato {recipient.name}?</AlertDialogTitle><AlertDialogDescription>O contato será retirado dos destinatários e dos grupos de envio deste setor. O histórico de entregas e a conta do LeoFlow serão preservados. Você poderá restaurar o contato pela lista de removidos.</AlertDialogDescription></AlertDialogHeader><AlertDialogFooter><AlertDialogCancel disabled={busy}>Cancelar</AlertDialogCancel><AlertDialogAction disabled={busy} onClick={event=>{event.preventDefault();action({action:'delete_contact',...(recipient.kind==='contact'?{contactId:recipient.id}:{profileId:recipient.id}),confirmed:true},()=>{setOpen(false);onRemoved?.();toast.success('Contato excluído dos envios deste setor.');});}}>Confirmar exclusão do contato</AlertDialogAction></AlertDialogFooter></AlertDialogContent></AlertDialog></>;
}
