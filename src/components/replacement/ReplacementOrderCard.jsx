import { pieceMachiningText } from '@/lib/pieceMachining.mjs';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { FileSearch, Printer, Layers, History, FileText } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Checkbox } from '@/components/ui/checkbox';
import { REPLACEMENT_PRIORITY_LABELS, REPLACEMENT_STATUS_LABELS } from '@/lib/replacementService';
import { replacementDisplayPiece } from '@/lib/replacementPieceModel';
import ReplacementPieceDetailDialog from './ReplacementPieceDetailDialog';

const CLOSED = new Set(['completed','cancelled','Finalizada','Cancelada']);
export default function ReplacementOrderCard({ order, onApprove, onRelease, onComplete, onCancel,
  userPermissions = {}, isSelected = false, onToggleSelect = () => {}, onOpenLabelModal = () => {},
  onOpenPdfReport = () => {}, onOpenHistoryModal = () => {} }) {
  const [expanded, setExpanded] = useState(false);
  const piece = replacementDisplayPiece(order);
  const status = REPLACEMENT_STATUS_LABELS[order.status] || { label: order.status };
  const priority = REPLACEMENT_PRIORITY_LABELS[order.priority] || { label: order.priority || 'Normal' };
  const canApprove = ['requested','under_review','Reposição solicitada'].includes(order.status) && (userPermissions.approve_replacements || userPermissions.admin);
  const canRelease = order.status === 'approved' && (userPermissions.manage_replacements || userPermissions.admin);
  const canComplete = !CLOSED.has(order.status) && ((userPermissions.force_complete_replacements ?? userPermissions.approve_replacements) || userPermissions.admin);
  const canCancel = !CLOSED.has(order.status) && (userPermissions.manage_replacements || userPermissions.admin);
  return <article className={`space-y-4 rounded-3xl border bg-card p-4 shadow-sm md:p-5 ${isSelected ? 'border-amber-500 ring-2 ring-amber-500/15' : 'border-border/70'}`}>
    <header className="flex flex-wrap items-start justify-between gap-3">
      <div className="flex min-w-0 items-start gap-3"><Checkbox aria-label={`Selecionar ${order.replacement_code}`} checked={isSelected} onCheckedChange={onToggleSelect} className="relative mt-1 after:absolute after:-inset-2.5 after:content-['']" />
        <div className="min-w-0"><div className="flex flex-wrap items-center gap-2"><strong className="font-mono">{order.replacement_code}</strong><Badge variant="outline" className={status.color}>{status.label}</Badge><Badge variant="outline">{priority.label}</Badge></div>
          <p className="mt-2 break-words text-sm font-semibold">{piece.piece_name || 'Peça não informada'}</p>
        </div>
      </div>
      <Button variant="outline" size="sm" aria-haspopup="dialog" onClick={() => setExpanded(true)} className="h-10 w-full gap-2 rounded-xl sm:h-9 sm:w-auto"><FileSearch className="h-4 w-4" />Exibir detalhes</Button>
    </header>
    {expanded && <ReplacementPieceDetailDialog open order={order} completed={order.status === 'completed'} onOpenChange={setExpanded} onPrint={value => { setExpanded(false); onOpenLabelModal(value); }} onReport={onOpenPdfReport} onApprove={canApprove ? value => { setExpanded(false); onApprove(value); } : undefined} />}
    <div className="grid gap-3 rounded-2xl bg-secondary/20 p-3 text-sm sm:grid-cols-2 xl:grid-cols-4">
      {[['Lote',piece.general_lot_code],['Pedido',piece.order_number],...(piece.pcp_order_load_code ? [['Carga',piece.pcp_order_load_code]] : []),['Rastreabilidade',piece.traceability_code],['Usinagem',pieceMachiningText(piece)]].map(([label,value]) => <div key={label} className="min-w-0"><p className="text-xs text-muted-foreground">{label}</p><p className="mt-1 break-all font-mono font-bold">{value || 'Não informado'}</p></div>)}
      <p className="break-words text-xs text-muted-foreground sm:col-span-2 xl:col-span-4">{piece.customer_name} · {piece.environment} · {order.reason || 'Motivo não informado'}</p>
    </div>
    <footer className="grid grid-cols-2 gap-2 border-t border-border/50 pt-3 sm:flex sm:flex-wrap sm:items-center sm:justify-end [&>*]:min-h-10 sm:[&>*]:min-h-0">
      <Button asChild variant="ghost" size="sm"><Link to="/rastreabilidade?tab=kanban"><Layers className="mr-1.5 h-4 w-4" />Kanban</Link></Button>
      <Button variant="ghost" size="sm" onClick={() => onOpenHistoryModal(order)}><History className="mr-1.5 h-4 w-4" />Histórico</Button>
      <Button variant="ghost" size="sm" onClick={() => onOpenPdfReport(order)}><FileText className="mr-1.5 h-4 w-4" />Relatório</Button>
      <Button variant="outline" size="sm" disabled={order.status === 'cancelled'} onClick={() => onOpenLabelModal(order)}><Printer className="mr-1.5 h-4 w-4" />Imprimir etiqueta</Button>
      {canApprove && <Button size="sm" onClick={() => onApprove(order)}>Aprovar Reposição</Button>}
      {canRelease && <Button size="sm" className="bg-emerald-700 text-white hover:bg-emerald-800" onClick={() => onRelease(order)}>Liberar para fabricação</Button>}
      {canComplete && <Button size="sm" variant="outline" onClick={() => onComplete(order)}>Concluir Forçada</Button>}
      {canCancel && <Button size="sm" variant="ghost" onClick={() => onCancel(order)} className="text-destructive">Cancelar</Button>}
    </footer>
  </article>;
}
