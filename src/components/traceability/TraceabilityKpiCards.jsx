import { Activity, Ban, CheckCircle2, LockKeyhole, ScanLine, XCircle } from 'lucide-react';

const PIECES = 'peças';
const formatQuantity = (value, unit) => Number(value ?? 0).toLocaleString('pt-BR', {
  maximumFractionDigits: unit && unit !== PIECES ? 1 : 0,
});

/** Station shift: production in the cell's own unit (meters, sheets or pieces)
 * against the shift goal; approved, rejected and blocked are always piece reads. */
export function stationShiftProduction(kpis = {}) {
  const unit = kpis.metric_unit_label || kpis.unitLabel || '';
  const inUnit = unit && unit !== PIECES && kpis.approved_quantity != null && Number.isFinite(Number(kpis.approved_quantity));
  const value = inUnit ? Number(kpis.approved_quantity) : Number(kpis.produced_this_shift ?? kpis.total) || 0;
  const goal = Number(kpis.shift_goal);
  const hasGoal = Number.isFinite(goal) && goal > 0;
  return {
    unit: inUnit ? unit : unit || PIECES,
    inUnit,
    value,
    goal: hasGoal ? goal : null,
    percent: hasGoal ? Math.round((value / goal) * 100) : null,
  };
}

export default function TraceabilityKpiCards({ kpis = {}, compact = false, narrow = false }) {
  const production = stationShiftProduction(kpis);
  const unit = production.unit;
  const showUnit = unit && unit !== PIECES;
  const productionCaption = production.goal != null
    ? `Meta ${formatQuantity(production.goal, unit)} ${unit} · ${production.percent}%`
    : kpis.off_shift ? 'Fora do turno cadastrado'
      : production.inUnit ? 'Aprovado na unidade da célula'
        : compact ? 'Aprovadas + reprovadas' : 'Produção confirmada no turno';
  const items = [
    {
      key: 'produced_this_shift',
      label: narrow ? `Produção${showUnit ? ` (${unit})` : ''}` : compact && !showUnit ? 'Produção no turno' : showUnit ? `Produzido no turno (${unit})` : 'Produzido no turno',
      value: formatQuantity(production.value, production.inUnit ? unit : PIECES),
      caption: productionCaption,
      icon: compact ? Activity : ScanLine,
      color: 'text-sky-600 bg-sky-50 dark:bg-sky-950/25',
    },
    { key: 'approved', label: showUnit && !compact ? 'Aprovadas (peças)' : 'Aprovadas', caption: compact ? 'Neste turno' : 'Nesta estação', icon: CheckCircle2, color: 'text-emerald-600 bg-emerald-50 dark:bg-emerald-950/25' },
    { key: 'rejected', label: showUnit && !compact ? 'Reprovadas (peças)' : 'Reprovadas', caption: compact ? 'Neste turno' : 'NC no turno', icon: XCircle, color: 'text-red-600 bg-red-50 dark:bg-red-950/25' },
    { key: 'blocked', label: 'Bloqueadas', caption: compact ? 'Neste turno' : 'Bloqueios do turno', icon: compact ? LockKeyhole : Ban, color: 'text-amber-600 bg-amber-50 dark:bg-amber-950/25' },
  ];

  return (
    <div className="lf-shift-kpis grid grid-cols-2 gap-3 rounded-xl border border-border/60 bg-card p-3 lg:grid-cols-4">
      {items.map(({ key, label, value, caption, icon: Icon, color }) => (
        <div key={key} data-shift-metric={key} className="lf-shift-kpi flex min-w-0 items-start gap-3 p-2">
          <div className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${color}`}><Icon className="w-5 h-5" /></div>
          <div className="min-w-0">
            <p className="text-xs text-muted-foreground truncate">{label}</p>
            <p className="text-2xl font-bold text-foreground tabular-nums">{value ?? Number(kpis[key] ?? 0).toLocaleString('pt-BR')}</p>
            <p className="mt-1 text-[10px] text-muted-foreground">{caption}</p>
          </div>
        </div>
      ))}
    </div>
  );
}
