import { Loader2 } from 'lucide-react';

/** Shows confirmed work only. An unknown total remains indeterminate. */
export default function UploadProgress({ title, description, completed, total, children }) {
  const measurable = Number.isFinite(completed) && Number.isFinite(total) && total > 0;
  const percent = measurable ? Math.min(100, Math.max(0, Math.round(completed / total * 100))) : undefined;
  return <div className="space-y-3 rounded-2xl border border-emerald-600/30 bg-emerald-500/5 p-4 dark:border-emerald-400/30">
    <div className="flex items-start gap-3">
      <span className="rounded-xl bg-emerald-500/10 p-2 text-emerald-700 dark:text-emerald-400"><Loader2 className="size-5 animate-spin motion-reduce:animate-none" aria-hidden="true" /></span>
      <div className="min-w-0 flex-1" role="status" aria-live="polite"><p className="text-sm font-semibold">{title}</p>
        {description && <p className="mt-1 break-words text-xs text-muted-foreground">{description}</p>}
      </div>
      {measurable && <span className="text-sm font-bold tabular-nums text-emerald-700 dark:text-emerald-400">{percent}%</span>}
    </div>
    <div role="progressbar" aria-label={title} aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent} className="h-1.5 overflow-hidden rounded-full bg-emerald-600/10">
      <div className={`h-full rounded-full bg-emerald-600 ${measurable ? 'transition-[width]' : 'w-1/3 animate-pulse motion-reduce:animate-none'}`} style={measurable ? { width: `${percent}%` } : undefined} />
    </div>
    {children}
  </div>;
}
