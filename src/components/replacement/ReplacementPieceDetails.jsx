import { useMemo } from 'react';
import { Printer, ShieldAlert } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import PieceDrawingPreview from '@/components/consultation/PieceDrawingPreview';
import PieceIdentificationCodes from '@/components/consultation/PieceIdentificationCodes';
import { useSectorWorkspace } from '@/components/sectors/SectorWorkspace';
import { getWorkspaceContext } from '@/lib/sectorWorkspaceRuntime.mjs';
import { replacementDisplayPiece } from '@/lib/replacementPieceModel';
import { pieceMaterialAppearance } from '@/lib/pieceMaterialAppearance.mjs';
import { formatStageName } from '@/lib/replacementService';

export default function ReplacementPieceDetails({ order, onPrint, completed = false, currentStep, embedded = false }) {
  const workspace = useSectorWorkspace();
  const sector = workspace?.context || getWorkspaceContext();
  const piece = useMemo(() => replacementDisplayPiece(order), [order]);
  // The original piece owns the exact PCP drawing even when the replacement uses a new barcode.
  const drawingPiece = useMemo(() => ({ ...order.original_piece, length: piece.length, width: piece.width, thickness: piece.thickness }), [order.original_piece, piece.length, piece.width, piece.thickness]);
  const appearance = pieceMaterialAppearance(piece);
  const done = new Set(piece.completed_steps.map(step => formatStageName(step)));
  return <section aria-label="Detalhes da peça de reposição" className="space-y-4">
    <header className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-border/60 bg-secondary/15 p-4">
      <div className="flex flex-wrap gap-3">{[['Lote',piece.general_lot_code],['Pedido',piece.order_number], ...(piece.pcp_order_load_code ? [['Carga',piece.pcp_order_load_code]] : [])].map(([label,code]) => <div key={label} className="rounded-full border border-emerald-500/20 bg-emerald-500/10 px-4 py-2"><span className="mr-2 text-xs font-semibold uppercase text-emerald-800 dark:text-emerald-200">{label}</span><strong className="font-mono text-2xl tabular-nums">{code || 'Não informado'}</strong></div>)}</div>
      {onPrint && !embedded && <Button className="gap-2 rounded-xl" disabled={order.status === 'cancelled'} onClick={() => onPrint(order)}><Printer className="h-4 w-4" />Imprimir etiqueta da peça</Button>}
      <h3 className="w-full break-words text-base font-bold">{piece.piece_name || 'Peça sem descrição'}</h3>
    </header>
    <div className={embedded ? "grid items-start gap-4 lg:grid-cols-2" : "grid items-start gap-4 xl:grid-cols-2"}>
      <div className="min-w-0 space-y-3">
        <PieceDrawingPreview piece={drawingPiece} sector={sector} replacementOrderId={order.id} compact={embedded} />
        <dl className="grid grid-cols-2 gap-3 rounded-xl border border-border/60 p-4 text-sm">
          {[['Cliente',piece.customer_name],['Ambiente',piece.environment],['Material',appearance.material],['Cor / padrão',appearance.color]].map(([label,text]) => <div key={label} className="min-w-0"><dt className="text-xs text-muted-foreground">{label}</dt><dd className="mt-1 break-words font-semibold">{text || 'Não informado'}</dd></div>)}
        </dl>
      </div>
      <div className="min-w-0 space-y-3">
        <section className="rounded-xl border border-border/60 p-4"><h4 className="text-sm font-semibold">Roteiro da reposição</h4><div className="mt-3 flex flex-wrap gap-2">{piece.route_steps.map((step,index) => <Badge key={`${step}-${index}`} variant="outline" className={completed || done.has(formatStageName(step)) ? 'border-emerald-500/30 text-emerald-700 dark:text-emerald-300' : formatStageName(step) === formatStageName(currentStep) ? 'border-amber-500/40 bg-amber-500/10 text-amber-800 dark:text-amber-200' : ''}>{formatStageName(step)} · {completed || done.has(formatStageName(step)) ? 'Concluída' : formatStageName(step) === formatStageName(currentStep) ? 'Etapa atual' : 'Pendente'}</Badge>)}{!piece.route_steps.length && <p className="text-sm text-muted-foreground">Roteiro não informado.</p>}</div></section>
        <PieceIdentificationCodes piece={piece} />
        <section className="rounded-xl border border-rose-500/20 bg-rose-500/5 p-4"><h4 className="flex items-center gap-2 text-sm font-semibold"><ShieldAlert className="h-4 w-4 text-rose-500" />Motivo da reposição</h4><p className="mt-2 text-sm">{order.reason || order.rejection_reason || 'Não informado'}</p></section>
        {order.original_piece?.traceability_code && order.original_piece.traceability_code !== piece.traceability_code && <p className="break-all text-xs text-muted-foreground">Rastreabilidade da peça original: <strong className="font-mono">{order.original_piece.traceability_code}</strong></p>}
      </div>
    </div>
  </section>;
}
