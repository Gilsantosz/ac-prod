import { ReferenceMetric } from '@/components/design/ReferencePage';
import { flowTotalNote, unitTotalLabel } from '@/lib/flowTotals';
import { Card } from '@/components/ui/card';
import { Target, ArrowUp, ArrowDown, Clock, Package } from 'lucide-react';
const fmt = n => n == null ? '—' : Number(n).toLocaleString('pt-BR', { maximumFractionDigits: 3 });
export default function SummaryKpis({ total, summary, selectedUnit }) {
  const rows = summary?.totalsByUnit || [];
  const unit = selectedUnit || (rows.length === 1 ? rows[0].metric_unit : null);
  const current = rows.find(r => r.metric_unit === unit);
  const cells = (summary?.byCell || []).filter(r => r.metric_unit === unit);
  const above = cells.filter(r => r.comparable && r.entries > 0 && r.realized >= r.target).length;
  const below = cells.filter(r => r.comparable && r.realized < r.target).length;
  const kpis = [
    { label: 'Atingimento', value: current?.efficiencyTarget == null ? '—' : `${fmt(current.efficiencyTarget)}%`, sub: current?.unitLabel || 'Selecione uma unidade', icon: Target },
    { label: 'Células acima da meta', value: above, sub: `em ${current?.unitLabel || 'unidade selecionada'}`, icon: ArrowUp },
    { label: 'Células abaixo da meta', value: below, sub: `em ${current?.unitLabel || 'unidade selecionada'}`, icon: ArrowDown },
    { label: 'Paradas (min)', value: fmt(total?.downtime), sub: 'registradas no período', icon: Clock },
    // Capas fechadas contam em volumes; o cartão de capas só aparece no período que ainda tem registro em capas.
    ...[['volumes', 'volumes'], ...(rows.some(r => r.metric_unit === 'covers') ? [['covers', 'capas']] : []), ['sheets', 'chapas'], ['meters', 'metros'], ['pieces', 'peças']].map(([key, label]) => {
      const row = rows.find(r => r.metric_unit === key);
      return { label: `Realizado em ${label}`, value: fmt(row?.realized || 0), icon: Package,
        sub: row?.totalStage && !row.entries ? `sem apontamento em ${row.totalStage}` : row?.efficiencyTarget != null ? `${fmt(row.efficiencyTarget)}% da meta` : row?.measurementPending ? 'medição pendente' : row?.target === 0 ? 'meta zerada' : 'sem base comparável' };
    }),
  ];
  const primary = [
    { label: 'Produção registrada', value: fmt(current?.realized), caption: unitTotalLabel(current) || 'Selecione uma unidade', icon: Package, tone: 'green' },
    { label: 'Meta vigente do período', value: fmt(current?.target), caption: unitTotalLabel(current) || 'Sem base comparável', icon: Target, tone: 'blue' },
    { label: 'Atingimento', value: current?.efficiencyTarget == null ? '—' : `${fmt(current.efficiencyTarget)}%`, caption: unitTotalLabel(current) || 'Selecione uma unidade', icon: ArrowUp, tone: 'violet' },
    { label: 'Paradas (min)', value: fmt(total?.downtime), caption: 'Registradas no período', icon: Clock, tone: 'amber' },
  ];
  return <section className="space-y-3" aria-label="Resumo de produção e metas"><div className="report-four-metrics">{primary.map(kpi => <ReferenceMetric key={kpi.label} {...kpi} valueProps={{ 'data-kpi': kpi.label }} />)}</div>{current?.totalStage && <p className="text-pretty text-xs text-muted-foreground">{flowTotalNote(current.totalStage)}</p>}<details className="report-support-context"><summary>Produção nas demais unidades e cobertura das células</summary><div className="mt-3 grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">{kpis.filter(kpi => !['Atingimento', 'Paradas (min)'].includes(kpi.label)).map(kpi => {
    const Icon = kpi.icon;
    return <Card key={kpi.label} className="flex flex-col justify-between rounded-2xl border-border/60 bg-card p-3.5 shadow-sm">
      <div className="flex items-center gap-2"><Icon className="h-4 w-4 shrink-0 text-primary" /><span className="text-[11px] font-bold leading-tight text-muted-foreground">{kpi.label}</span></div>
      <div className="mt-3"><p className="text-xl font-extrabold tracking-tight text-foreground" data-kpi={kpi.label}>{kpi.value}</p><p className="mt-0.5 text-[10px] text-muted-foreground">{kpi.sub}</p></div>
    </Card>;
  })}</div></details></section>;
}
