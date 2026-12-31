import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from '@/components/ui/alert-dialog';
import { buttonVariants } from '@/components/ui/button';

/** Confirma a remoção de uma meta dizendo o que sai de verdade. `target`: { title, text }. */
export default function GoalRemoveDialog({ target, busy = false, onClose, onConfirm }) {
  if (!target) return null;
  return <AlertDialog open onOpenChange={(open) => { if (!open && !busy) onClose(); }}>
    <AlertDialogContent className="leoflow-design-dialog">
      <AlertDialogHeader><AlertDialogTitle>{target.title}</AlertDialogTitle><AlertDialogDescription>{target.text}</AlertDialogDescription></AlertDialogHeader>
      <AlertDialogFooter>
        <AlertDialogCancel disabled={busy}>Cancelar</AlertDialogCancel>
        <AlertDialogAction className={buttonVariants({ variant: 'destructive' })} disabled={busy} onClick={(event) => { event.preventDefault(); onConfirm(); }}>{busy ? 'Removendo…' : 'Remover meta'}</AlertDialogAction>
      </AlertDialogFooter>
    </AlertDialogContent>
  </AlertDialog>;
}
