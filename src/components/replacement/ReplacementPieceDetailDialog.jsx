import { lazy, Suspense, useMemo, useRef, useState } from 'react';
import { Box, FileDown, Printer } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { CONSULTATION_PIECE_DIALOG_CLASS } from '@/components/consultation/ConsultationPieceDetailContent';
import { useSectorWorkspace } from '@/components/sectors/SectorWorkspace';
import { getWorkspaceContext } from '@/lib/sectorWorkspaceRuntime.mjs';
import { replacementDisplayPiece } from '@/lib/replacementPieceModel';
import ReplacementPieceDetails from './ReplacementPieceDetails';

const PieceAssemblyPanel = lazy(() => import('@/components/assembly/PieceAssemblyPanel'));

/**
 * The piece-detail modal of Consulta de Lotes e Pedidos (same shell, Detalhes/3D views and
 * footer) for a replacement order. Data and drawing come from the replacement order, so
 * station operators need no order-consultation permission. Full screen on phones.
 */
export default function ReplacementPieceDetailDialog({ order, open, onOpenChange, onPrint, onReport, onApprove, completed = false, currentStep }) {
  const [view, setView] = useState('details');
  const scroll = useRef(null), scrollTop = useRef(0);
  const workspace = useSectorWorkspace();
  const sector = workspace?.context || getWorkspaceContext();
  const piece = useMemo(() => order ? replacementDisplayPiece(order) : null, [order]);
  const drawingPiece = useMemo(() => order?.original_piece && piece ? { ...order.original_piece, length: piece.length, width: piece.width, thickness: piece.thickness } : null, [order?.original_piece, piece]);
  if (!order || !piece) return null;
  function changeView(next) {
    if (view === 'details') scrollTop.current = scroll.current?.scrollTop || 0;
    setView(next);
    if (next === 'details') requestAnimationFrame(() => { if (scroll.current) scroll.current.scrollTop = scrollTop.current; });
  }
  return <Dialog open={open} onOpenChange={next => { if (!next) setView('details'); onOpenChange(next); }}>
    <DialogContent className={CONSULTATION_PIECE_DIALOG_CLASS}>
      <DialogHeader className="piece-reference-header shrink-0 pr-8 text-left">
        <DialogTitle>Detalhes da peça</DialogTitle>
        <DialogDescription className="sr-only">Reposição {order.replacement_code}: identificação, desenho, roteiro e motivo.</DialogDescription>
        <div role="group" aria-label="Visualização da peça" className="flex flex-wrap items-center gap-2 pt-2">
          <Button size="sm" variant={view === 'details' ? 'default' : 'outline'} aria-pressed={view === 'details'} onClick={() => changeView('details')}>Detalhes</Button>
          <Button size="sm" variant={view === '3d' ? 'default' : 'outline'} aria-pressed={view === '3d'} onClick={() => changeView('3d')}><Box className="size-4" />3D</Button>
          {order.replacement_code && <span className="ml-auto rounded-full bg-secondary px-3 py-1 font-mono text-xs font-semibold">{order.replacement_code}</span>}
        </div>
      </DialogHeader>
      <div ref={scroll} hidden={view !== 'details'} style={view !== 'details' ? { display: 'none' } : undefined} className="min-h-0 overflow-y-auto overscroll-contain">
        <ReplacementPieceDetails order={order} completed={completed} currentStep={currentStep} embedded />
      </div>
      {view === '3d' && <div className="min-h-0 overflow-y-auto overscroll-contain"><Suspense fallback={<p role="status">Carregando 3D…</p>}>
        <PieceAssemblyPanel key={`${sector?.accountId}:${sector?.id}:${sector?.generation}:${order.id}`} piece={piece} drawingPiece={drawingPiece} sector={sector} replacementOrderId={order.id} onDetails={() => changeView('details')} />
      </Suspense></div>}
      <DialogFooter className="piece-reference-footer shrink-0">
        {onPrint && <Button variant="outline" disabled={order.status === 'cancelled'} onClick={() => onPrint(order)} className="gap-2"><Printer className="size-4" />Imprimir etiqueta</Button>}
        {onReport && <Button variant="outline" onClick={() => onReport(order)} className="gap-2"><FileDown className="size-4" />Relatório PDF</Button>}
        {onApprove && <Button onClick={() => onApprove(order)} className="bg-amber-500 text-black hover:bg-amber-600">Aprovar reposição</Button>}
        <Button variant="outline" className="piece-reference-close" aria-label="Fechar detalhes" onClick={() => onOpenChange(false)}>Fechar</Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>;
}
