import { lazy, Suspense } from 'react';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { CONSULTATION_PIECE_DIALOG_CLASS } from './ConsultationPieceDetailContent';

const MesAlertFullDetailDialog = lazy(() => import('@/components/traceability/MesAlertFullDetailDialog'));

// The one piece-detail modal of Consulta de Lotes e Pedidos, opened from any page.
// The read is the same authorized consultation of the current sector.
// `pieceExtra(piece)` adds host-specific content (for example, saving a label) inside the same modal.
export default function PieceDetailDialog({ pieceId, onClose, returnFocus = null, pieceExtra = null }) {
  if (!pieceId) return null;
  return <Suspense fallback={<Dialog open onOpenChange={open => { if (!open) onClose(); }}><DialogContent className={CONSULTATION_PIECE_DIALOG_CLASS}>
    <DialogHeader><DialogTitle>Detalhes da peça</DialogTitle><DialogDescription>Abrindo os detalhes da peça.</DialogDescription></DialogHeader>
    <p role="status">Carregando detalhes…</p></DialogContent></Dialog>}>
    <MesAlertFullDetailDialog key={pieceId} target={{ kind: 'piece', id: pieceId }} pieceDialogClassName={CONSULTATION_PIECE_DIALOG_CLASS}
      returnFocus={returnFocus} onClose={onClose} pieceExtra={pieceExtra} />
  </Suspense>;
}
