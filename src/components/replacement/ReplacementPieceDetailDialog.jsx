import { useMemo } from 'react';

import { FileDown, Printer, RotateCcw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogFooter } from '@/components/ui/dialog';
import ConsultationPieceDetailContent, { CONSULTATION_PIECE_DIALOG_CLASS } from '@/components/consultation/ConsultationPieceDetailContent';
import { useSectorWorkspace } from '@/components/sectors/SectorWorkspace';
import { getWorkspaceContext } from '@/lib/sectorWorkspaceRuntime.mjs';
import { classifyConsultationPiece, consultationProgress } from '@/lib/orderConsultationModel.mjs';
import { replacementDisplayPiece } from '@/lib/replacementPieceModel';
import { REPLACEMENT_STATUS_LABELS } from '@/lib/replacementService';

/** A replacement order shaped as the consultation piece the standard modal renders. */
export function replacementConsultationPiece(order, { completed = false, currentStep = null } = {}) {
  const display = replacementDisplayPiece(order);
  // The stored PCP axes (F = width, G = height) drive the drawing and the 3D. The display model
  // rewrites length/width from the description, which mixed axes (510×80 became 80×80).
  const original = order.original_piece || {};
  const stored = ['length', 'width', 'height', 'thickness'].every(key => original[key] == null) ? {}
    : { length: original.length ?? display.length, width: original.width ?? display.width, height: original.height ?? null, thickness: original.thickness ?? display.thickness };
  const route = Array.isArray(display.route_steps) ? display.route_steps : [];
  const piece = { ...display, ...stored, is_replacement: true, is_active: true,
    completed_steps: completed ? route : display.completed_steps || [],
    current_stage: currentStep || display.current_stage || null,
    quantity: display.quantity ?? 1 };
  const classification = classifyConsultationPiece(piece), progress = consultationProgress(piece);
  return { ...piece, classification, progress, needs_review: classification.needs_review || progress.state === 'unknown' };
}

/**
 * The piece-detail modal of Consulta de Lotes e Pedidos, rendered by the same component, for a
 * replacement order. The drawing and the 3D read the original piece through the replacement
 * order, so station operators need no order-consultation permission.
 */
export default function ReplacementPieceDetailDialog({ order, open, onOpenChange, onPrint, onReport, onApprove, completed = false, currentStep }) {
  const workspace = useSectorWorkspace();
  const sector = workspace?.context || getWorkspaceContext();
  const piece = useMemo(() => order ? replacementConsultationPiece(order, { completed, currentStep }) : null, [order, completed, currentStep]);
  // The original piece owns the exact PCP drawing even when the replacement uses a new barcode.
  const drawingPiece = order?.original_piece || null;
  if (!order || !piece) return null;
  const status = REPLACEMENT_STATUS_LABELS[order.status]?.label || order.status;
  const originalTrace = order.original_piece?.traceability_code;
  const extra = <section className="piece-reference-panel" aria-label="Dados da reposição">
    <h4><RotateCcw aria-hidden="true" />Reposição {order.replacement_code}</h4>
    <dl className="piece-reference-facts">
      <div><dt>Situação</dt><dd>{status || 'Não informada'}</dd></div>
      <div><dt>Motivo</dt><dd>{order.reason || order.rejection_reason || 'Não informado'}</dd></div>
      {originalTrace && originalTrace !== piece.traceability_code && <div><dt>Peça original</dt><dd className="break-all font-mono">{originalTrace}</dd></div>}
    </dl>
  </section>;
  return <Dialog open={open} onOpenChange={onOpenChange}>
    <DialogContent className={CONSULTATION_PIECE_DIALOG_CLASS}>
      <ConsultationPieceDetailContent piece={piece} sector={sector} drawingPiece={drawingPiece} replacementOrderId={order.id} extraPanels={extra}>
        <DialogFooter className="piece-reference-footer shrink-0">
          {onPrint && <Button variant="outline" disabled={order.status === 'cancelled'} onClick={() => onPrint(order)} className="gap-2"><Printer className="size-4" />Imprimir etiqueta</Button>}
          {onReport && <Button variant="outline" onClick={() => onReport(order)} className="gap-2"><FileDown className="size-4" />Relatório PDF</Button>}
          {onApprove && <Button variant="outline" onClick={() => onApprove(order)}><RotateCcw className="size-4" />Aprovar reposição</Button>}
          <Button variant="outline" className="piece-reference-close" aria-label="Fechar detalhes" onClick={() => onOpenChange(false)}>Fechar</Button>
        </DialogFooter>
      </ConsultationPieceDetailContent>
    </DialogContent>
  </Dialog>;
}
