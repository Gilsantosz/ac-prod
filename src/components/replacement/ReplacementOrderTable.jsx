import { pieceMachiningText } from '@/lib/pieceMachining.mjs';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Clock3, FileSearch, MoreHorizontal, Printer, FileText, History, Layers, Flag, Play } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Badge } from '@/components/ui/badge';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { REPLACEMENT_PRIORITY_LABELS, REPLACEMENT_STATUS_LABELS } from '@/lib/replacementService';
import { replacementDisplayPiece } from '@/lib/replacementPieceModel';
import { pieceMaterialAppearance } from '@/lib/pieceMaterialAppearance.mjs';
import ReplacementPieceDetails from './ReplacementPieceDetails';

const CLOSED = new Set(['completed', 'cancelled']);
const format = value => Number(value).toLocaleString('pt-BR', { maximumFractionDigits: 2 });
export function replacementOpenTime(order, now = Date.now()) {
  const start = Date.parse(order.created_at);
  const end = CLOSED.has(order.status) ? Date.parse(order.completed_at || order.updated_at) : now;
  if (!Number.isFinite(start) || !Number.isFinite(end)) return { text: 'Não informado', delayed: false };
  const hours = Math.max(0, Math.floor((end - start) / 3600000));
  return { text: hours >= 24 ? `${Math.floor(hours / 24)} d ${hours % 24} h` : `${hours} h`, delayed: !CLOSED.has(order.status) && hours >= 24 };
}

export default function ReplacementOrderTable({ orders, selectedIds, onToggleSelect, userPermissions = {}, onApprove, onRelease, onComplete, onCancel, onPrint, onReport, onHistory }) {
  return <div className="lf-replacement-table overflow-x-auto rounded-lg border border-border/60"><table className="w-full min-w-[1000px] text-left text-sm">
    <thead className="border-b border-border/60 text-xs text-muted-foreground"><tr>{['Lote / Pedido', 'Peça', 'Motivo', 'Status', 'Tempo em aberto', 'Prioridade', 'Ações'].map(title => <th key={title} className="px-3 py-3 font-semibold">{title}</th>)}</tr></thead>
    <tbody>{orders.map(order => <OrderRow key={order.id} order={order} selected={selectedIds.includes(order.id)} onToggleSelect={onToggleSelect} userPermissions={userPermissions} onApprove={onApprove} onRelease={onRelease} onComplete={onComplete} onCancel={onCancel} onPrint={onPrint} onReport={onReport} onHistory={onHistory} />)}</tbody>
  </table></div>;
}

function OrderRow({ order, selected, onToggleSelect, userPermissions, onApprove, onRelease, onComplete, onCancel, onPrint, onReport, onHistory }) {
  const [expanded, setExpanded] = useState(false);
  const piece = replacementDisplayPiece(order);
  const material = pieceMaterialAppearance(piece);
  const status = REPLACEMENT_STATUS_LABELS[order.status] || { label: order.status };
  const priority = REPLACEMENT_PRIORITY_LABELS[order.priority] || { label: 'Normal' };
  const time = replacementOpenTime(order);
  const canApprove = ['requested', 'under_review', 'Reposição solicitada'].includes(order.status) && (userPermissions.approve_replacements || userPermissions.admin);
  const canRelease = order.status === 'approved' && (userPermissions.manage_replacements || userPermissions.admin);
  const canComplete = !CLOSED.has(order.status) && (userPermissions.force_complete_replacements || userPermissions.admin);
  const canCancel = !CLOSED.has(order.status) && (userPermissions.manage_replacements || userPermissions.admin);
  const dimensions = [piece.length, piece.width, piece.thickness].every(v => Number(v) > 0) ? `${format(piece.length)} × ${format(piece.width)} × ${format(piece.thickness)} mm` : 'Medidas não informadas';
  return <>
    <tr className={`border-b border-border/40 align-top transition-colors hover:bg-secondary/25 ${selected ? 'bg-primary/5' : 'even:bg-secondary/20'}`}>
      <td className="px-3 py-3"><div className="flex items-start gap-2.5"><Checkbox aria-label={`Selecionar ${order.replacement_code}`} checked={selected} onCheckedChange={() => onToggleSelect(order.id)} className="mt-1" /><div><p className="font-bold tabular-nums">{piece.general_lot_code || 'Sem lote'}</p><p className="mt-0.5 text-xs text-muted-foreground">Pedido <strong className="font-semibold">{piece.order_number || 'Não informado'}</strong></p>{piece.pcp_order_load_code && <p className="break-words text-xs text-muted-foreground">Carga <strong>{piece.pcp_order_load_code}</strong></p>}<p className="mt-1 font-mono text-[10px] text-muted-foreground">{order.replacement_code}</p></div></div></td>
      <td className="max-w-sm px-3 py-3"><p className="font-semibold leading-snug">{piece.piece_name || 'Peça não informada'}</p><p className="mt-0.5 text-xs text-muted-foreground"><span className="font-mono">{piece.traceability_code || 'Sem rastreio físico'}</span> · {dimensions}</p><p className="text-xs text-muted-foreground">{material.material} · {material.color}</p><p className="mt-1 break-all font-mono text-[10px] text-muted-foreground">Usinagem: {pieceMachiningText(piece) || 'Não informada'}</p></td>
      <td className="max-w-52 px-3 py-3 text-xs leading-relaxed">{order.reason || order.rejection_reason || 'Não informado'}</td>
      <td className="px-3 py-3"><Badge variant="outline" className={`whitespace-nowrap ${status.color || ''}`}>{status.label}</Badge></td>
      <td className="px-3 py-3"><p className={`flex items-center gap-1.5 whitespace-nowrap font-semibold tabular-nums ${time.delayed ? 'text-rose-600 dark:text-rose-400' : 'text-muted-foreground'}`}><Clock3 className="h-4 w-4" />{time.text}</p>{time.delayed && <p className="mt-0.5 text-xs text-muted-foreground">Atrasada</p>}</td>
      <td className="px-3 py-3"><span className={`inline-flex items-center gap-1.5 ${['critical', 'high'].includes(order.priority) ? 'text-rose-600 dark:text-rose-400' : 'text-muted-foreground'}`}><Flag className="h-3.5 w-3.5" /><Badge variant="secondary" className="whitespace-nowrap">{priority.label}</Badge></span></td>
      <td className="px-3 py-3"><div className="flex items-center gap-1.5">{canRelease && <Button variant="outline" size="sm" onClick={() => onRelease(order)} className="h-8 gap-1.5 rounded-lg"><Play className="h-3.5 w-3.5" />Liberar para produção</Button>}<Button variant="outline" size="sm" aria-label={canRelease ? `Detalhes de ${order.replacement_code}` : undefined} aria-expanded={expanded} aria-controls={`replacement-detail-${order.id}`} onClick={() => setExpanded(v => !v)} className="h-8 gap-1.5 rounded-lg"><FileSearch className="h-3.5 w-3.5" />{!canRelease && (expanded ? 'Recolher' : canApprove ? 'Analisar' : 'Detalhes')}</Button>
        <DropdownMenu><DropdownMenuTrigger asChild><Button variant="outline" size="icon" className="h-8 w-8 rounded-lg" aria-label={`Mais ações de ${order.replacement_code}`}><MoreHorizontal className="h-4 w-4" /></Button></DropdownMenuTrigger><DropdownMenuContent align="end">
          <DropdownMenuItem disabled={order.status === 'cancelled'} onClick={() => onPrint(order)}><Printer className="mr-2 h-4 w-4" />Imprimir etiqueta</DropdownMenuItem>
          <DropdownMenuItem onClick={() => onReport(order)}><FileText className="mr-2 h-4 w-4" />Relatório PDF</DropdownMenuItem>
          <DropdownMenuItem onClick={() => onHistory(order)}><History className="mr-2 h-4 w-4" />Histórico de impressão</DropdownMenuItem>
          <DropdownMenuItem asChild><Link to="/rastreabilidade?tab=kanban"><Layers className="mr-2 h-4 w-4" />Kanban</Link></DropdownMenuItem>
          {(canApprove || canRelease || canComplete || canCancel) && <DropdownMenuSeparator />}
          {canApprove && <DropdownMenuItem onClick={() => onApprove(order)}>Aprovar reposição</DropdownMenuItem>}
          {canRelease && <DropdownMenuItem onClick={() => onRelease(order)}>Liberar para produção</DropdownMenuItem>}
          {canComplete && <DropdownMenuItem onClick={() => onComplete(order)}>Concluir forçada</DropdownMenuItem>}
          {canCancel && <DropdownMenuItem onClick={() => onCancel(order)} className="text-destructive">Cancelar reposição</DropdownMenuItem>}
        </DropdownMenuContent></DropdownMenu>
      </div></td>
    </tr>
    {expanded && <tr><td colSpan={7} id={`replacement-detail-${order.id}`} className="border-b border-border bg-secondary/10 p-4"><ReplacementPieceDetails order={order} completed={order.status === 'completed'} onPrint={onPrint} />{canApprove && <div className="mt-3 flex justify-end"><Button onClick={() => onApprove(order)} className="bg-amber-500 text-black hover:bg-amber-600">Aprovar reposição</Button></div>}</td></tr>}
  </>;
}
