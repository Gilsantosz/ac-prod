import { Fragment, useMemo, useRef } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Check, ChevronRight, Clock3, History, Info, Lock, MinusCircle, TriangleAlert } from 'lucide-react';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import VisualIcon from '@/components/ui/VisualIcon';
import { supabase } from '@/lib/supabaseClient';
import { cn } from '@/lib/utils';
import { blockedGuidance, blockedSubtitle, buildBlockedRoute } from '@/lib/collectionBlockedFlow';
import { stripReplacementSuffix } from '@/lib/pieceTraceability.mjs';

const STATE = {
  done: { card: 'border-emerald-500/40 bg-emerald-500/[0.06]', badge: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300', badgeText: 'Concluída', icon: Check, caption: 'Concluída', captionClass: 'text-emerald-700 dark:text-emerald-300' },
  skipped: { card: 'border-amber-500/70 bg-amber-500/[0.08] shadow-[0_0_0_1px_rgba(245,158,11,0.25)]', badge: 'bg-amber-500/20 text-amber-700 dark:text-amber-300', badgeText: 'Etapa pulada', icon: TriangleAlert, caption: 'Sem registro', captionClass: 'text-amber-700 dark:text-amber-300' },
  current: { card: 'border-blue-500/70 bg-blue-500/[0.08] shadow-[0_0_0_1px_rgba(59,130,246,0.25)]', badge: 'bg-blue-500/20 text-blue-700 dark:text-blue-300', badgeText: 'Você está aqui', icon: Lock, caption: 'Entrada bloqueada', captionClass: 'text-blue-700 dark:text-blue-300' },
  optional: { card: 'border-dashed border-border/70 bg-secondary/20', badge: '', badgeText: '', icon: MinusCircle, caption: 'Coleta não obrigatória', captionClass: 'text-muted-foreground' },
  waiting: { card: 'border-border/60 bg-secondary/20', badge: '', badgeText: '', icon: Clock3, caption: 'Aguardando', captionClass: 'text-muted-foreground' },
};

async function fetchBlockedPiece(pieceId, signal) {
  const query = supabase.rpc('get_collection_piece_details_v1', { p_piece_id: pieceId });
  const { data, error } = await (signal && query.abortSignal ? query.abortSignal(signal) : query);
  if (error) throw error;
  return data && typeof data === 'object' ? data : null;
}

function InfoCell({ label, value, mono = false }) {
  return <div className="min-w-0">
    <p className="text-[10px] font-bold uppercase tracking-[0.12em] text-muted-foreground">{label}</p>
    <p className={cn('mt-1 break-words text-sm font-bold text-foreground [overflow-wrap:anywhere]', mono && 'font-mono')} title={value || undefined}>{value || '—'}</p>
  </div>;
}

function RouteStep({ step }) {
  const look = STATE[step.state] || STATE.waiting;
  const CaptionIcon = look.icon;
  return <li data-state={step.state} aria-current={step.state === 'current' ? 'step' : undefined}
    className={cn('grid w-full min-w-0 grid-cols-[2.25rem_minmax(0,1fr)] gap-x-3 gap-y-1 rounded-xl border p-3 sm:flex sm:w-[150px] sm:shrink-0 sm:flex-col sm:gap-2', look.card)}>
    <div className="col-start-2 flex flex-wrap items-center justify-between gap-2">
      <span className="font-mono text-[11px] font-bold text-muted-foreground">{String(step.order).padStart(2, '0')}</span>
      {look.badgeText && <span className={cn('rounded-md px-1.5 py-0.5 text-[9px] font-extrabold uppercase tracking-wide', look.badge)}>{look.badgeText}</span>}
    </div>
    <VisualIcon name={step.label} category="cell" className="col-start-1 row-span-3 row-start-1 size-9 self-center rounded-xl sm:self-start" iconClassName="size-5" />
    <p className="col-start-2 break-words text-sm font-bold text-foreground" title={step.label}>{step.label}</p>
    <p className={cn('col-start-2 flex items-center gap-1 text-xs font-semibold', look.captionClass)}>
      <CaptionIcon aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />{look.caption}
    </p>
  </li>;
}

/**
 * Aviso de coleta bloqueada por etapa pulada: mostra onde a peça está no
 * roteiro, o que faltou registrar e como regularizar. Abre com o foco no próprio
 * aviso para que o "Enter" de um leitor físico não feche a janela sem leitura.
 */
export default function CollectionBlockedPieceModal({ block, fallbackPiece, onClose, onOpenHistory }) {
  const contentRef = useRef(null);
  const open = Boolean(block);
  const piece = useQuery({
    queryKey: ['collection-blocked-piece', block?.pieceId, block?.clientEventId],
    enabled: open && Boolean(block?.pieceId), retry: 1, retryDelay: 400, staleTime: 15_000, refetchOnWindowFocus: false,
    queryFn: ({ signal }) => fetchBlockedPiece(block.pieceId, signal),
  });
  const data = piece.data || fallbackPiece || {};
  const route = useMemo(() => buildBlockedRoute({
    routeSteps: data.route_steps, completedSteps: data.completed_steps,
    stepCode: block?.stepCode, pendingCodes: block?.pendingCodes,
  }), [data.route_steps, data.completed_steps, block?.stepCode, block?.pendingCodes]);
  const skipped = route.filter(step => step.state === 'skipped').length;
  const code = stripReplacementSuffix(data.piece_uid || data.traceability_code || block?.rawValue) || '';
  const description = [data.piece_name || data.description, data.color || data.material].filter(Boolean).join(' • ');

  return <Dialog open={open} onOpenChange={next => { if (!next) onClose?.(); }}>
    <DialogContent ref={contentRef} data-testid="collection-blocked-modal"
      onOpenAutoFocus={event => { event.preventDefault(); contentRef.current?.focus(); }}
      style={{ animation: 'none' }}
      className="flex max-h-[calc(100dvh-1rem)] w-[calc(100%-1rem)] max-w-3xl flex-col gap-0 overflow-hidden border-amber-500/30 p-0 data-[state=open]:animate-none data-[state=closed]:animate-none sm:max-h-[calc(100dvh-2rem)] sm:w-[calc(100%-2rem)] sm:p-0 [&>button]:right-1 [&>button]:top-1 [&>button]:flex [&>button]:size-11 [&>button]:items-center [&>button]:justify-center">
      <div data-testid="collection-blocked-body" className="min-h-0 min-w-0 flex-1 space-y-4 overflow-y-auto overscroll-contain p-4 sm:space-y-5 sm:p-6">
        <div className="flex items-start gap-3.5 pr-8">
          <span aria-hidden="true" className="flex size-11 shrink-0 items-center justify-center rounded-xl bg-amber-500/15 text-amber-600 ring-1 ring-amber-500/30 dark:text-amber-400">
            <TriangleAlert className="size-6" />
          </span>
          <div className="min-w-0 space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <DialogTitle className="text-lg font-extrabold leading-tight tracking-tight sm:text-xl">Coleta bloqueada</DialogTitle>
              {skipped > 0 && <span className="rounded-full border border-amber-500/40 bg-amber-500/10 px-2.5 py-0.5 text-[11px] font-bold text-amber-700 dark:text-amber-300">
                {skipped} {skipped === 1 ? 'etapa pendente' : 'etapas pendentes'}
              </span>}
            </div>
            <DialogDescription className="text-sm text-muted-foreground">{blockedSubtitle(route)}</DialogDescription>
          </div>
        </div>

        <div className="rounded-xl border border-border/60 bg-secondary/30 p-4">
          <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
            <InfoCell label="Peça" value={code} mono />
            <InfoCell label="Lote" value={data.lot_code || data.general_lot_code} mono />
            <InfoCell label="Pedido" value={data.order_number} mono />
            <InfoCell label="Cliente" value={data.customer_name} />
          </div>
          {(description || piece.isLoading) && <p className="mt-3 break-words border-t border-border/50 pt-3 text-xs text-muted-foreground [overflow-wrap:anywhere]" title={description}>
            {piece.isLoading && !description ? 'Carregando dados da peça…' : description}
          </p>}
        </div>

        <section aria-label="Roteiro da peça" className="space-y-2.5">
          <p className="text-[11px] font-bold uppercase tracking-[0.12em] text-muted-foreground">Roteiro da peça</p>
          <ol className="flex min-w-0 flex-col gap-2 sm:flex-row sm:items-stretch sm:gap-1.5 sm:overflow-x-auto sm:pb-1">
            {route.map((step, index) => <Fragment key={step.code}>
              <RouteStep step={step} />
              {index < route.length - 1 && <li aria-hidden="true" className="hidden shrink-0 items-center text-muted-foreground/50 sm:flex"><ChevronRight className="h-4 w-4" /></li>}
            </Fragment>)}
          </ol>
          {piece.isError && <p role="status" className="text-[11px] text-muted-foreground">Roteiro completo indisponível agora; exibindo as etapas informadas pela validação.</p>}
        </section>

        <div className="flex gap-3 rounded-xl border border-amber-500/35 bg-amber-500/[0.07] p-4">
          <Info aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
          <div className="space-y-1">
            <p className="text-sm font-bold text-amber-800 dark:text-amber-200">Como regularizar</p>
            <p className="text-xs leading-relaxed text-foreground/80">{blockedGuidance(route)}</p>
          </div>
        </div>
      </div>

      <div className="flex shrink-0 flex-col gap-3 border-t border-border/60 bg-card px-4 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:flex-row sm:flex-wrap sm:items-center sm:justify-between sm:px-6 sm:py-4">
        <p className="flex items-center gap-2 text-xs text-muted-foreground"><Lock aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />Esta leitura não foi registrada como produção.</p>
        <div className="flex flex-col gap-2 sm:flex-row">
          {onOpenHistory && code && <Button type="button" variant="outline" className="min-h-11 whitespace-normal gap-2" onClick={() => onOpenHistory(code)}>
            <History aria-hidden="true" className="h-4 w-4" />Ver histórico da peça
          </Button>}
          <Button type="button" className="min-h-11 whitespace-normal gap-2 bg-emerald-600 text-white hover:bg-emerald-700" onClick={() => onClose?.()}>
            Entendi, voltar à coleta
          </Button>
        </div>
      </div>
    </DialogContent>
  </Dialog>;
}
