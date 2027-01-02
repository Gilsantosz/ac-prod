import { useEffect, useState } from 'react';
import { AlertTriangle, CalendarDays, Clock, Ellipsis, Eye, Layers, MapPin, Monitor, User } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { cn } from '@/lib/utils';
import {
  COLLECTION_STATES,
  collectionStateFromResult,
  isCollectionTerminalState,
} from '@/lib/collectionStateMachine';
import { stripReplacementSuffix } from '@/lib/pieceTraceability.mjs';

const compactStatuses = {
  [COLLECTION_STATES.APPROVED]: ['Aprovada', 'green'],
  [COLLECTION_STATES.REJECTED]: ['Reprovada', 'red'],
  [COLLECTION_STATES.BLOCKED]: ['Bloqueada', 'amber'],
  [COLLECTION_STATES.DUPLICATED]: ['Duplicada', 'amber'],
  [COLLECTION_STATES.CAPTURED_LOCAL]: ['Capturada local', 'neutral'],
  [COLLECTION_STATES.PENDING_DATABASE]: ['Aguardando envio', 'neutral'],
  [COLLECTION_STATES.DATABASE_ACKNOWLEDGED]: ['Registrada no banco', 'neutral'],
  [COLLECTION_STATES.PROCESSING]: ['Processando', 'neutral'],
  [COLLECTION_STATES.RETRYING]: ['Reenvio', 'neutral'],
  [COLLECTION_STATES.PENDING_REVIEW]: ['Em revisão', 'amber'],
  [COLLECTION_STATES.DEAD_LETTERED]: ['Análise manual', 'red'],
};

function formatStage(stage) {
  const labels = {
    cut: 'Corte', edge: 'Bordo', drill: 'Furação', cnc: 'Usinagem CNC',
    joinery: 'Marcenaria', separation: 'Separação', packaging: 'Embalagem',
  };
  return labels[String(stage || '').toLowerCase()] || stage || 'Não definida';
}

export default function CollectionReadItem({
  read,
  isSelected,
  onSelect,
  onReject,
  onCreateOccurrence,
  onOpenTraceability,
  canReject = false,
  compact = false,
  detailed = false,
  onOpenPiece,
  onDetailsOpenChange,
}) {
  const [detailsOpen, setDetailsOpen] = useState(false);
  const changeDetails = open => { setDetailsOpen(open); onDetailsOpenChange?.(open); };
  useEffect(() => {
    if (detailsOpen) return () => onDetailsOpenChange?.(false);
  }, [detailsOpen, onDetailsOpenChange]);
  // O snapshot da decisão é prioritário no histórico. Em itens locais, o
  // estado canônico da fila prevalece sobre aliases legados de transporte.
  const canonicalState = collectionStateFromResult({ collection_state: read.collection_state });
  const readingStatus = read.reading_status || read.result_status
    || canonicalState || read.event_status || read.status;
  const collectionState = collectionStateFromResult({ status: readingStatus });
  const isRejected = collectionState === COLLECTION_STATES.REJECTED;
  const isBlocked = collectionState === COLLECTION_STATES.BLOCKED;
  const isDuplicated = collectionState === COLLECTION_STATES.DUPLICATED;
  const isRework = readingStatus === 'rework';
  const isApproved = collectionState === COLLECTION_STATES.APPROVED;
  const isApprovedViaReplacement = readingStatus === 'approved_via_replacement';
  const pieceReplaced = read.piece_status === 'replaced' || read.replacement_status === 'replaced';
  const isNotFound = ['not_found', 'invalid'].includes(readingStatus);
  const entryType = read.entry_type || read.result_payload?.entry_type || read.result_payload?.source;
  const isReplacementEntry = ['baixa_reposicao', 'replacement_approval'].includes(entryType) || isApprovedViaReplacement;
  const canReportOccurrence = !!onCreateOccurrence && (isCollectionTerminalState(collectionState) || isApprovedViaReplacement || isRework);
  const canRejectReading = canReject && isApproved && !pieceReplaced && !!read.piece_id && !!onReject;
  const readingStage = formatStage(read.reading_stage_name || read.operation_name || read.result_payload?.route?.step_name || read.current_stage_name);
  const currentPieceStage = read.piece_current_stage ? formatStage(read.piece_current_stage) : null;
  const traceabilityCode = isReplacementEntry
    ? (stripReplacementSuffix(read.raw_value || read.result_payload?.barcode || read.traceability_code) || 'Sem identificação')
    : (stripReplacementSuffix(read.traceability_code || read.raw_value) || 'Sem identificação');

  const formatHour = (isoString) => {
    try {
      const d = new Date(isoString);
      return Number.isFinite(+d) ? d.toTimeString().slice(0, compact || detailed ? 8 : 5) : read.hour || '—';
    } catch {
      return read.hour || '';
    }
  };

  const formatDate = (isoString) => {
    try {
      return new Intl.DateTimeFormat('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric' }).format(new Date(isoString));
    } catch {
      return read.date || '';
    }
  };

  const getStatusBadge = () => {
    if (isNotFound) return <Badge className="bg-zinc-600 text-white border-0 text-[10px]">NÃO LOCALIZADA</Badge>;
    if (isRejected) return <Badge className="bg-rose-500 text-white border-0 text-[10px]">REPROVADA</Badge>;
    if (isBlocked) return <Badge className="bg-amber-500 text-white border-0 text-[10px]">BLOQUEADA</Badge>;
    if (isDuplicated) return <Badge className="bg-amber-500 text-white border-0 text-[10px]">DUPLICADA</Badge>;
    if (isRework) return <Badge className="bg-purple-500 text-white border-0 text-[10px]">RETRABALHO</Badge>;
    if (isApproved) return <Badge className="bg-emerald-500 text-white border-0 text-[10px]">APROVADA</Badge>;
    if (isApprovedViaReplacement) return (
      <Badge className="bg-indigo-600 text-white border-0 text-[10px] gap-1">
        ↻ APROVADA VIA REPOSIÇÃO
      </Badge>
    );
    if (collectionState === COLLECTION_STATES.CAPTURED_LOCAL) return <Badge className="border-blue-400/50 bg-blue-500/10 text-blue-700 dark:text-blue-300 text-[10px]">CAPTURADA LOCAL</Badge>;
    if (collectionState === COLLECTION_STATES.PENDING_DATABASE) return <Badge className="border-blue-400/50 bg-blue-500/10 text-blue-700 dark:text-blue-300 text-[10px]">AGUARDANDO ENVIO</Badge>;
    if (collectionState === COLLECTION_STATES.DATABASE_ACKNOWLEDGED) return <Badge className="border-sky-400/50 bg-sky-500/10 text-sky-700 dark:text-sky-300 text-[10px]">REGISTRADA NO BANCO</Badge>;
    if (collectionState === COLLECTION_STATES.PROCESSING) return <Badge className="border-sky-400/50 bg-sky-500/10 text-sky-700 dark:text-sky-300 text-[10px]">PROCESSANDO</Badge>;
    if (collectionState === COLLECTION_STATES.RETRYING) return <Badge className="border-blue-400/50 bg-blue-500/10 text-blue-700 dark:text-blue-300 text-[10px]">REENVIO</Badge>;
    if (collectionState === COLLECTION_STATES.PENDING_REVIEW) return <Badge className="bg-amber-500 text-white border-0 text-[10px]">EM REVISÃO</Badge>;
    if (collectionState === COLLECTION_STATES.DEAD_LETTERED) return <Badge className="bg-red-700 text-white border-0 text-[10px]">ANÁLISE MANUAL</Badge>;
    return <Badge variant="outline" className="text-[10px]">{readingStatus}</Badge>;
  };

  if (compact || detailed) {
    const opensPiece = Boolean(onOpenPiece && read.piece_id);
    const [label, tone] = isNotFound ? ['Não localizada', 'neutral']
      : isRework ? ['Retrabalho', 'purple']
      : isApprovedViaReplacement ? ['Aprovada via reposição', 'green']
      : compactStatuses[collectionState] || [readingStatus || 'Sem situação', 'neutral'];
    return (
      <tr className="lf-history-row" data-tone={tone} data-selected={Boolean(isSelected)}>
        <td><time title={formatDate(read.created_at)} dateTime={read.created_at || undefined}>{formatHour(read.created_at)}</time></td>
        <td>{opensPiece
          ? <Button type="button" variant="link" className="lf-history-code" aria-label={`Abrir detalhes da peça ${traceabilityCode}`} onClick={() => onOpenPiece(read.piece_id)}>{traceabilityCode}</Button>
          : <Button type="button" variant="link" className="lf-history-code" disabled={!read.piece_id} aria-pressed={Boolean(isSelected)}
            aria-label={`Selecionar peça ${traceabilityCode}`} onClick={() => onSelect(read)}>{traceabilityCode}</Button>}</td>
        <td><span className="lf-history-piece-name" title={read.piece_name}>{read.piece_name || '—'}</span></td>
        {detailed && <>
          <td><span className="lf-history-piece-name">{read.pcp_batch_name || read.lot_code || '—'}</span><small>Pedido {read.order_number || '—'}</small></td>
          <td><span className="lf-history-piece-name" title={read.operator_name}>{read.operator_name || '—'}</span>{(read.machine_name || read.station_name) && <small>{read.machine_name || read.station_name}</small>}</td>
        </>}
        <td><span className="lf-history-status">{label}</span></td>
        <td><div className="lf-history-row-actions">
          <Dialog open={detailsOpen} onOpenChange={changeDetails}>
            <DialogTrigger asChild>
              <Button type="button" variant="outline" size="icon" className="lf-history-detail" aria-label={`Ver leitura ${traceabilityCode}`}><Eye aria-hidden="true" /></Button>
            </DialogTrigger>
            <DialogContent>
              <DialogHeader><DialogTitle>Detalhes da leitura</DialogTitle><DialogDescription>{traceabilityCode}</DialogDescription></DialogHeader>
              <CollectionReadItem read={read} isSelected={isSelected} onSelect={onSelect} canReject={canReject}
                onReject={onReject && (item => { changeDetails(false); onReject(item); })}
                onCreateOccurrence={onCreateOccurrence && (item => { changeDetails(false); onCreateOccurrence(item); })}
                onOpenTraceability={onOpenTraceability && (item => { changeDetails(false); onOpenTraceability(item); })} />
            </DialogContent>
          </Dialog>
          <DropdownMenu modal={false}>
            <DropdownMenuTrigger asChild>
              <Button type="button" variant="outline" size="icon" className="lf-history-detail" aria-label={`Mais ações da leitura ${traceabilityCode}`}>
                <Ellipsis aria-hidden="true" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem onSelect={() => changeDetails(true)}>{opensPiece ? 'Ver leitura' : 'Ver detalhes'}</DropdownMenuItem>
              {opensPiece ? <DropdownMenuItem onSelect={() => onOpenPiece(read.piece_id)}>Detalhes da peça</DropdownMenuItem>
                : read.piece_id && <DropdownMenuItem onSelect={() => onSelect(read)}>Selecionar peça</DropdownMenuItem>}
              {canReportOccurrence && <DropdownMenuItem onSelect={() => onCreateOccurrence(read)}>Registrar ocorrência</DropdownMenuItem>}
              {canRejectReading && <DropdownMenuItem onSelect={() => onReject(read)}>Reprovar peça</DropdownMenuItem>}
              {read.piece_id && onOpenTraceability && <DropdownMenuItem onSelect={() => onOpenTraceability(read)}>Rastreabilidade</DropdownMenuItem>}
            </DropdownMenuContent>
          </DropdownMenu>
        </div></td>
      </tr>
    );
  }

  return (
    <div
      onClick={() => onSelect(read)}
      className={cn(
        'lf-collection-read w-full text-left p-3 rounded-lg border transition-colors cursor-pointer space-y-2 flex flex-col',
        isSelected
          ? 'border-primary bg-primary/5 shadow-sm ring-1 ring-primary/15'
          : isApprovedViaReplacement
            ? 'border-indigo-500/40 bg-indigo-500/5 hover:border-indigo-500/60'
            : 'border-border/50 bg-card hover:border-border/80'
      )}
    >
      {read.collection_team?.members?.length > 1 && <p className="rounded-lg border border-emerald-500/20 bg-emerald-500/10 p-2 text-[11px] text-foreground" data-testid="reading-team">
        <strong>{read.collection_team.members.length === 2 ? 'Dupla' : 'Equipe'} ({read.collection_team.members.length}): </strong>{read.collection_team.members.map(m => m.name).join(' + ')}
        {read.team_source === 'local-session' && <span className="block text-muted-foreground">Participantes da sessão local; aguardando confirmação do histórico.</span>}
      </p>}
      {read.team_unavailable && <p className="text-[11px] text-amber-700 dark:text-amber-300">Participantes da equipe indisponíveis nesta consulta.</p>}
      {/* Topo do card: Horário, Código e Status */}
      <div className="flex flex-wrap justify-between items-center gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <CalendarDays className="w-3.5 h-3.5 text-muted-foreground" />
          <span className="text-[11px] font-bold text-muted-foreground">{formatDate(read.created_at)}</span>
          <Clock className="w-3.5 h-3.5 text-muted-foreground" />
          <span className="text-[11px] font-bold text-muted-foreground">{formatHour(read.created_at)}</span>
          <button type="button" disabled={!read.piece_id} aria-pressed={Boolean(isSelected)} aria-label={`Selecionar peça ${traceabilityCode}`} onClick={event => { event.stopPropagation(); onSelect(read); }} className="font-extrabold text-sm text-foreground font-mono text-left hover:text-primary disabled:cursor-default" title={traceabilityCode}>
            {traceabilityCode}
          </button>
        </div>
        <div className="flex items-center gap-1.5 flex-wrap">
          {isReplacementEntry ? (
            <Badge className="bg-blue-500/10 text-blue-700 dark:text-blue-300 border-blue-500/30 text-[9px] font-bold gap-1">
              ↻ Baixa por reposição
            </Badge>
          ) : read.is_manual || entryType === 'manual_quantitativo' ? (
            <Badge className="bg-amber-500/10 text-amber-600 dark:text-amber-400 border-amber-500/30 text-[9px] font-bold gap-1">
              ✋ Manual
            </Badge>
          ) : (
            <Badge className={cn(
              'text-[9px] font-bold gap-1',
              isApproved
                ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-emerald-500/30'
                : 'bg-slate-500/10 text-slate-600 dark:text-slate-300 border-slate-500/30',
            )}>
              🔍 Coleta Física
            </Badge>
          )}
          {getStatusBadge()}
        </div>
      </div>

      {read.piece_name && <p className="break-words text-xs font-semibold text-foreground">{`Peça: ${read.piece_name}`}</p>}

      {/* Lote / Pedido / Cliente */}
      <div className="space-y-0.5">
        {read.pcp_batch_name && (
          <p className="text-[10px] text-muted-foreground truncate">
            Lote PCP: <strong className="text-foreground">{read.pcp_batch_name}</strong>
          </p>
        )}
        <p className="text-[11px] font-bold text-foreground">
          {read.lot_code || 'Lote não identificado'} <span className="text-muted-foreground font-medium">· Pedido {read.order_number || '—'}</span>
        </p>
        <p className="text-[10px] text-muted-foreground truncate max-w-[200px]">
          {read.client_name || read.customer_name || 'Cliente não informado'}
        </p>
      </div>

      {/* Etapa registrada nesta leitura e operador que a realizou. */}
      <div className="flex justify-between items-center text-[10px] text-muted-foreground pt-1.5 border-t border-border/40 gap-2">
        <span className="truncate">
          Etapa da leitura: <strong className="text-foreground">{readingStage}</strong>
        </span>
        <span className="flex items-center gap-1 shrink-0 font-medium">
          <User className="w-3 h-3 text-muted-foreground/80" /> {read.operator_name || 'Não identificado'}
          {read.registration ? ` · ${read.registration}` : ''}
        </span>
      </div>

      {(pieceReplaced || (currentPieceStage && currentPieceStage !== readingStage)) && (
        <div className="text-[10px] text-muted-foreground flex flex-wrap gap-2">
          {currentPieceStage && currentPieceStage !== readingStage && (
            <span>Etapa atual da peça: <strong>{currentPieceStage}</strong></span>
          )}
          {pieceReplaced && (
            <span className="text-indigo-700 dark:text-indigo-300">Peça atual: resolvida por reposição</span>
          )}
        </div>
      )}

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 text-[10px] text-muted-foreground">
        <span className="flex items-center gap-1 min-w-0">
          <MapPin className="w-3 h-3 shrink-0" />
          <strong className="text-foreground truncate">{read.cell_name || 'Célula não informada'}</strong>
          {read.shift ? ` · ${read.shift}` : ''}
        </span>
        <span className="flex items-center gap-1 min-w-0 sm:justify-end">
          <Monitor className="w-3 h-3 shrink-0" />
          <strong className="text-foreground truncate">{read.machine_name || read.station_name || 'Posto geral'}</strong>
        </span>
      </div>

      {/* Ações rápidas no card */}
      <div className="flex flex-wrap gap-2 pt-1.5" onClick={(e) => e.stopPropagation()}>
        {canReportOccurrence && (
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => onCreateOccurrence(read)}
            className="text-[10px] h-7 px-2.5 rounded-lg border-amber-500/30 text-amber-700 dark:text-amber-400 hover:bg-amber-500/10 font-bold"
          >
            <AlertTriangle className="w-3 h-3 mr-1" /> Ocorrência
          </Button>
        )}
        {canRejectReading && (
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => onReject(read)}
            className="text-[10px] h-7 px-2.5 rounded-lg border-rose-500/30 text-rose-600 hover:bg-rose-500/10 font-bold"
          >
            Reprovar
          </Button>
        )}
        {read.piece_id && onOpenTraceability && (
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => onOpenTraceability(read)}
            className="text-[10px] h-7 px-2.5 rounded-lg border-border/60 hover:bg-secondary/40 text-foreground ml-auto"
          >
            <Layers className="w-3 h-3 mr-1" /> Histórico
          </Button>
        )}
      </div>
    </div>
  );
}
