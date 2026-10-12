import { BarChart3, Clock3, Factory } from 'lucide-react';
import { cn } from '@/lib/utils';
import VisualIcon from '@/components/ui/VisualIcon';

const shiftTones = {
  '1º Turno':
    'border-amber-200 bg-amber-50 text-amber-950 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-100',
  '2º Turno':
    'border-sky-200 bg-sky-100 text-sky-950 dark:border-sky-800 dark:bg-sky-950 dark:text-sky-100',
  '3º Turno':
    'border-violet-200 bg-violet-100 text-violet-950 dark:border-violet-800 dark:bg-violet-950 dark:text-violet-100',
};

export function ShiftLabel({ shift, header = false, clock = false }) {
  return (
    <span
      className={cn(
        'inline-flex items-center justify-center gap-2 whitespace-nowrap font-bold',
        header ? 'text-sm' : 'rounded-lg px-2.5 py-1 text-xs',
        !header && (shiftTones[shift] || 'bg-secondary text-foreground'),
      )}
    >
      {(header || clock) && (
        <Clock3 aria-hidden="true" className={header ? 'size-5' : 'size-4'} />
      )}
      {shift}
    </span>
  );
}

export function ShiftHeading({ shift, children, className, ...props }) {
  return (
    <th
      className={cn(
        'h-11 border-l px-2 text-center align-middle',
        shiftTones[shift] || 'border-border bg-secondary text-foreground',
        className,
      )}
      {...props}
    >
      {children || <ShiftLabel shift={shift} header />}
    </th>
  );
}

export function CellIcon({ cell, className, iconClassName }) {
  return <VisualIcon name={cell} category="cell" className={cn('size-7 rounded-lg', className)} iconClassName={cn('size-4', iconClassName)} />;
}

export function CellLabel({ cell }) {
  return (
    <span className="flex items-center gap-2 font-bold text-foreground">
      <CellIcon cell={cell} />
      <span className="break-words">{cell}</span>
    </span>
  );
}

export function UnitBadge({ children }) {
  return (
    <span className="inline-flex whitespace-nowrap rounded-lg bg-slate-100 px-2 py-1 text-xs font-medium text-slate-600 dark:bg-slate-800 dark:text-slate-300">
      {children}
    </span>
  );
}

export function DailyTableTitle({ id, children, type = 'matrix' }) {
  const Icon =
    type === 'shift' ? Clock3 : type === 'cell' ? Factory : BarChart3;
  return (
    <h2
      id={id}
      className="flex items-center gap-3 text-balance text-lg font-extrabold leading-snug text-slate-950 dark:text-slate-100 sm:text-xl"
    >
      <span className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-blue-100 text-blue-700 dark:bg-blue-950 dark:text-blue-300">
        <Icon aria-hidden="true" className="size-6" />
      </span>
      {children}
    </h2>
  );
}
