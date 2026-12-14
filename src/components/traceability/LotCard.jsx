import { Clock } from 'lucide-react';
import { cn } from '@/lib/utils';
import { summarizeLot } from './kanbanModel';

export const STEP_COLORS = {
  done: 'bg-[#2d9c4a]',
  partial: 'bg-amber-500',
  pending: 'bg-slate-300 dark:bg-slate-600',
};

const STEP_TEXT = {
  done: 'text-[#1f7a3a] dark:text-emerald-300',
  partial: 'text-amber-700 dark:text-amber-300',
  pending: 'text-muted-foreground',
};

function StatusBadge({ tone, children }) {
  return (
    <span className={cn(
      'rounded px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide',
      tone === 'red' ? 'bg-red-100 text-red-800 dark:bg-red-950/60 dark:text-red-200' : 'bg-amber-100 text-amber-900 dark:bg-amber-950/60 dark:text-amber-200',
    )}>
      {children}
    </span>
  );
}

/** Cartão compacto do lote: código, alertas, tempo sem movimento e rota em segmentos. */
export default function LotCard({
  lot,
  summary: providedSummary,
  selected = false,
  detailed = false,
  showCustomer = true,
  draggable = false,
  onOpen,
  onDragStart,
  onDragEnd,
}) {
  const summary = providedSummary || summarizeLot(lot);
  const steps = summary.steps;
  return (
    <article
      data-lot-card={summary.code}
      draggable={draggable}
      onDragStart={onDragStart}
      onDragEnd={onDragEnd}
      className={cn(
        'rounded-xl border bg-card shadow-xs transition-shadow hover:shadow-md',
        summary.isBlocked ? 'border-red-400 bg-red-50/60 dark:border-red-700 dark:bg-red-950/20'
          : summary.isLate ? 'border-amber-400 dark:border-amber-700' : 'border-border/70',
        selected && 'ring-2 ring-blue-600 dark:ring-blue-400',
        draggable && 'cursor-grab active:cursor-grabbing',
      )}
    >
      <button
        type="button"
        onClick={onOpen}
        aria-label={`Abrir lote ${summary.code}`}
        className="flex w-full flex-col gap-2 rounded-xl px-3 py-2.5 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <span className="flex w-full items-center gap-1.5">
          <strong className="text-sm font-bold tabular-nums text-foreground">{summary.code}</strong>
          {summary.isBlocked && <StatusBadge tone="red">Bloqueado</StatusBadge>}
          {summary.isLate && !summary.isBlocked && <StatusBadge tone="amber">Atrasado</StatusBadge>}
          {summary.hasReading && <span
            title="Tempo desde a última leitura"
            className={cn('ml-auto inline-flex shrink-0 items-center gap-1 text-[11px] font-semibold tabular-nums', summary.isIdle ? 'text-orange-700 dark:text-orange-300' : 'text-muted-foreground')}
          >
            <Clock className="h-3 w-3" aria-hidden="true" />
            <span className="sr-only">Sem leitura há </span>{summary.idleLabel}
          </span>}
        </span>
        {showCustomer && <span className="w-full truncate text-xs text-foreground/80">{summary.customer}</span>}
        {steps.length > 0 && (
          <span className="flex w-full gap-0.5" role="img" aria-label={`Rota: ${steps.map((step) => `${step.label} ${step.done} de ${step.total}`).join(', ')}`}>
            {steps.map((step) => (
              <span key={step.key} title={`${step.label}: ${step.done}/${step.total}`} className={cn('h-1.5 flex-1 rounded-full', STEP_COLORS[step.state])} />
            ))}
          </span>
        )}
        <span className="flex w-full flex-wrap items-center gap-x-1.5 gap-y-1 text-[11px] text-muted-foreground">
          <strong className="tabular-nums text-foreground">{summary.percent}%</strong>
          <span>· {summary.pieces.toLocaleString('pt-BR')} pç</span>
          {summary.loadCode && <span>· Carga <strong className="text-foreground">{summary.loadCode}</strong></span>}
          {summary.hasCnc && <span className="rounded bg-purple-100 px-1 text-[10px] font-bold text-purple-800 dark:bg-purple-950/60 dark:text-purple-200">CNC</span>}
          {summary.hasJoinery && <span className="rounded bg-amber-100 px-1 text-[10px] font-bold text-amber-900 dark:bg-amber-950/60 dark:text-amber-200">MARC</span>}
        </span>
        {detailed && steps.length > 0 && (
          <span className="flex w-full flex-col gap-0.5 border-t border-border/60 pt-2">
            {steps.map((step) => (
              <span key={step.key} className="flex justify-between gap-2 text-[11px]">
                <span className="truncate text-muted-foreground">{step.label}</span>
                <strong className={cn('shrink-0 tabular-nums', STEP_TEXT[step.state])}>{step.done}/{step.total}</strong>
              </span>
            ))}
          </span>
        )}
      </button>
    </article>
  );
}
