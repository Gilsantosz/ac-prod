import { Activity, Ban, CheckCircle2, LockKeyhole, ScanLine, XCircle } from 'lucide-react';

export default function TraceabilityKpiCards({ kpis = {}, compact = false }) {
  const unit = kpis.metric_unit_label || kpis.unitLabel || '';
  const producedInShift = Number(kpis.produced_this_shift ?? kpis.total) || 0;
  const items = [
    {
      key: 'produced_this_shift',
      label: compact && (!unit || unit === 'peças') ? 'Produção no turno' : unit ? `Produzido no turno (${unit})` : 'Produzido no turno',
      value: producedInShift,
      icon: compact ? Activity : ScanLine,
      color: 'text-sky-600 bg-sky-50 dark:bg-sky-950/25',
    },
    { key: 'approved', label: unit && (!compact || unit !== 'peças') ? `Aprovadas (${unit})` : 'Aprovadas', icon: CheckCircle2, color: 'text-emerald-600 bg-emerald-50 dark:bg-emerald-950/25' },
    { key: 'rejected', label: unit && (!compact || unit !== 'peças') ? `Reprovadas (${unit})` : 'Reprovadas', icon: XCircle, color: 'text-red-600 bg-red-50 dark:bg-red-950/25' },
    { key: 'blocked', label: 'Bloqueadas', icon: compact ? LockKeyhole : Ban, color: 'text-amber-600 bg-amber-50 dark:bg-amber-950/25' },
  ];

  return (
    <div className="lf-shift-kpis grid grid-cols-2 gap-3 rounded-xl border border-border/60 bg-card p-3 lg:grid-cols-4">
      {items.map(({ key, label, value, icon: Icon, color }) => (
        <div key={key} data-shift-metric={key} className="lf-shift-kpi flex min-w-0 items-start gap-3 p-2">
          <div className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${color}`}><Icon className="w-5 h-5" /></div>
          <div className="min-w-0">
            <p className="text-xs text-muted-foreground truncate">{label}</p>
            <p className="text-2xl font-bold text-foreground tabular-nums">{Number(value ?? kpis[key] ?? 0).toLocaleString('pt-BR')}</p>
            <p className="mt-1 text-[10px] text-muted-foreground">{compact ? key === 'produced_this_shift' ? 'Aprovadas + reprovadas' : 'Neste turno' : key === 'produced_this_shift' ? 'Produção confirmada no turno' : key === 'approved' ? 'Nesta estação' : key === 'rejected' ? 'NC no turno' : 'Bloqueios do turno'}</p>
          </div>
        </div>
      ))}
    </div>
  );
}
