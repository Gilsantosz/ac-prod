import { CheckCircle2, Clock, Hourglass, Layers, Lock, Package } from 'lucide-react';
import { cn } from '@/lib/utils';
import { IDLE_ALERT_HOURS, share } from './kanbanModel';

const fmt = (value) => Number(value || 0).toLocaleString('pt-BR');
const lotsUnit = (value) => (value === 1 ? 'lote' : 'lotes');

const TONES = {
  blue: { chip: 'bg-blue-50 text-blue-700 dark:bg-blue-950/50 dark:text-blue-300', bar: 'bg-blue-600 dark:bg-blue-400', value: 'text-foreground' },
  slate: { chip: 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-200', bar: 'bg-slate-500 dark:bg-slate-400', value: 'text-foreground' },
  red: { chip: 'bg-red-50 text-red-700 dark:bg-red-950/50 dark:text-red-300', bar: 'bg-red-600 dark:bg-red-400', value: 'text-red-700 dark:text-red-300' },
  amber: { chip: 'bg-amber-50 text-amber-700 dark:bg-amber-950/50 dark:text-amber-300', bar: 'bg-amber-500 dark:bg-amber-400', value: 'text-amber-700 dark:text-amber-300' },
  orange: { chip: 'bg-orange-50 text-orange-700 dark:bg-orange-950/50 dark:text-orange-300', bar: 'bg-orange-500 dark:bg-orange-400', value: 'text-orange-700 dark:text-orange-300' },
  green: { chip: 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300', bar: 'bg-emerald-600 dark:bg-emerald-400', value: 'text-emerald-700 dark:text-emerald-300' },
};

/**
 * Indicadores do Kanban com ícone, número, proporção e legenda.
 * Bloqueados, Atrasados e Parados também filtram o quadro.
 */
export default function KanbanKpiCards({ kpis, ready = true, unavailableCaption = 'Aguardando consulta', filter = 'all', onFilter }) {
  const value = (number) => (ready ? fmt(number) : '—');
  const items = [
    { key: 'active', label: 'Lotes em produção', icon: Layers, tone: 'blue', value: kpis.active, unit: lotsUnit(kpis.active), width: share(kpis.active, kpis.total), caption: `de ${fmt(kpis.total)} no quadro · ${share(kpis.active, kpis.total)}%` },
    { key: 'pieces', label: 'Peças pendentes', icon: Package, tone: 'slate', value: kpis.pendingPieces, unit: 'peças', width: share(kpis.pendingPieces, kpis.activePieces), caption: `de ${fmt(kpis.activePieces)} previstas · ${kpis.activePieces ? 100 - share(kpis.pendingPieces, kpis.activePieces) : 0}% feito` },
    { key: 'blocked', filterKey: 'blocked', label: 'Bloqueados', icon: Lock, tone: 'red', value: kpis.blocked, unit: lotsUnit(kpis.blocked), width: share(kpis.blocked, kpis.active), caption: `${share(kpis.blocked, kpis.active)}% dos lotes em produção` },
    { key: 'late', filterKey: 'late', label: 'Atrasados', icon: Clock, tone: 'amber', value: kpis.late, unit: lotsUnit(kpis.late), width: share(kpis.late, kpis.active), caption: 'passaram da data de entrega' },
    { key: 'idle', filterKey: 'idle', label: `Parados há +${IDLE_ALERT_HOURS}h`, icon: Hourglass, tone: 'orange', value: kpis.idle, unit: lotsUnit(kpis.idle), width: share(kpis.idle, kpis.active), caption: `última coleta há mais de ${IDLE_ALERT_HOURS}h` },
    { key: 'completed', label: 'Finalizados', icon: CheckCircle2, tone: 'green', value: kpis.completed, unit: lotsUnit(kpis.completed), width: share(kpis.completed, kpis.total), caption: `${share(kpis.completed, kpis.total)}% do quadro concluído` },
  ];

  return (
    <div className="lf-kanban-kpis grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
      {items.map((item) => {
        const tone = TONES[item.tone];
        const Icon = item.icon;
        const clickable = Boolean(item.filterKey && onFilter);
        const active = clickable && filter === item.filterKey;
        const Tag = clickable ? 'button' : 'div';
        return (
          <Tag
            key={item.key}
            data-kpi={item.key}
            {...(clickable ? { type: 'button', 'aria-pressed': active, onClick: () => onFilter(active ? 'all' : item.filterKey), 'aria-label': `${item.label}: ${value(item.value)} ${item.unit}. ${active ? 'Remover filtro' : 'Filtrar o quadro'}` } : {})}
            className={cn(
              'flex min-w-0 flex-col gap-2.5 rounded-2xl border bg-card p-4 text-left transition-shadow',
              active ? 'border-blue-600 ring-4 ring-blue-100 dark:border-blue-400 dark:ring-blue-950' : 'border-border/60',
              clickable && 'hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
            )}
          >
            <span className="flex w-full items-center gap-2.5">
              <span className={cn('flex h-10 w-10 shrink-0 items-center justify-center rounded-xl', tone.chip)}>
                <Icon className="h-5 w-5" aria-hidden="true" />
              </span>
              <span className="min-w-0 flex-1 text-[13px] font-semibold leading-tight text-foreground/80">{item.label}</span>
              {clickable && (
                <span className={cn('hidden shrink-0 rounded-full px-2 py-0.5 text-[11px] font-bold sm:inline', active ? 'bg-blue-600 text-white dark:bg-blue-400 dark:text-slate-950' : 'bg-blue-50 text-blue-700 dark:bg-blue-950/60 dark:text-blue-300')}>
                  {active ? 'Filtrando' : 'Filtrar'}
                </span>
              )}
            </span>
            <span className="flex items-baseline gap-1.5">
              <span className={cn('text-[28px] font-extrabold leading-none tracking-tight tabular-nums', tone.value)}>{value(item.value)}</span>
              <span className="text-xs font-medium text-muted-foreground">{item.unit}</span>
            </span>
            <span className="block h-1.5 w-full overflow-hidden rounded-full bg-secondary" aria-hidden="true">
              <span className={cn('block h-full rounded-full', tone.bar)} style={{ width: ready ? `${item.value ? Math.max(4, item.width) : 0}%` : '0%' }} />
            </span>
            <span className="text-xs leading-snug text-muted-foreground">{ready ? item.caption : unavailableCaption}</span>
          </Tag>
        );
      })}
    </div>
  );
}
