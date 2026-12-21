import { useState } from 'react';
import { toast } from 'sonner';
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { approveReplacement } from '@/lib/replacementApprovalService';
import { replacementDisplayPiece } from '@/lib/replacementPieceModel';
import { formatStageName } from '@/lib/replacementService';

/**
 * A aprovação é uma autorização de produção, não uma baixa produtiva. Por isso
 * não há formulário, senha, justificativa nem seleção de células: só uma
 * confirmação curta, igual à da liberação em massa, para um toque sem querer
 * não mandar a peça substituta para a fila do posto.
 */
export default function ReplacementApproveModal({
  open = false,
  onOpenChange = null,
  order = null,
  orderId: orderIdProp = null,
  onApproved = null,
}) {
  const orderId = order?.id || orderIdProp || null;
  const [approving, setApproving] = useState(false);
  const piece = order ? replacementDisplayPiece(order) : null;
  const code = order?.replacement_code || null;

  const confirm = async () => {
    if (!orderId || approving) return;
    setApproving(true);
    const toastId = toast.loading('Aprovando reposição e enviando a peça substituta para a fila produtiva...');
    try {
      const result = await approveReplacement(orderId);
      const nextStage = result?.next_step_label || (result?.next_step ? formatStageName(result.next_step) : null);
      toast.success(
        nextStage
          ? `Reposição aprovada. A peça está disponível no posto de ${nextStage}.`
          : 'Reposição aprovada e enviada ao posto produtivo correspondente.',
        { id: toastId },
      );
      onApproved?.(result);
      onOpenChange?.(false);
    } catch (error) {
      console.error('Erro ao aprovar reposição:', error);
      toast.error(error.message || 'Falha ao aprovar a reposição.', { id: toastId });
      onOpenChange?.(false);
    } finally {
      setApproving(false);
    }
  };

  return (
    <AlertDialog open={open && !!orderId} onOpenChange={(next) => { if (!approving) onOpenChange?.(next); }}>
      <AlertDialogContent className="rounded-2xl">
        <AlertDialogHeader>
          <AlertDialogTitle>{code ? `Aprovar a reposição ${code}?` : 'Aprovar esta reposição?'}</AlertDialogTitle>
          <AlertDialogDescription>
            {piece?.piece_name ? `${piece.piece_name}. ` : ''}
            A peça substituta vai para a fila do posto da primeira etapa e a aprovação fica registrada na auditoria.
            Nenhuma produção é baixada agora.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel disabled={approving}>Voltar</AlertDialogCancel>
          <AlertDialogAction disabled={approving} onClick={(event) => { event.preventDefault(); confirm(); }}>
            {approving ? 'Aprovando...' : 'Aprovar reposição'}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
