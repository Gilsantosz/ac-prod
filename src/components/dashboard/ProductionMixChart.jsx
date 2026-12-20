import { useId } from 'react';
import { Cell, Pie, PieChart, Tooltip } from 'recharts';
import ChartGradientStops from '@/components/ui/ChartGradientStops';
import ResponsiveContainer from './PanelResponsiveContainer';
import GlassChartCard from '@/components/ui/GlassChartCard';
import useChartMotion from '@/hooks/useChartMotion';
import { formatMetric } from '@/lib/operationalAnalysis';
import { PRODUCTION_CHART_COLORS } from './ReferenceProductionCharts';

export default function ProductionMixChart({ grouped = [], unitLabel = '', percentLegend = false }) {
  const id = useId().replace(/:/g, '');
  const isAnimated = useChartMotion();
  const data = grouped.filter(group => Number.isFinite(group.produced) && group.produced > 0)
    .sort((a, b) => b.produced - a.produced)
    .map((group, index) => ({ name: group.key, value: group.produced, color: PRODUCTION_CHART_COLORS[index % PRODUCTION_CHART_COLORS.length] }));
  const total = data.reduce((sum, item) => sum + item.value, 0);

  return <GlassChartCard title="Participação na produção" subtitle="Distribuição entre as células" className="reference-mix-card">
    {total > 0 ? <div className="production-mix-layout">
      <div className="production-mix-visual">
        <ResponsiveContainer width="100%" height={280}>
          <PieChart accessibilityLayer>
            <defs>{data.map((item, index) => <ChartGradientStops key={item.name} id={`${id}-slice-${index}`} color={item.color} direction="diagonal" />)}</defs>
            <Pie data={data} dataKey="value" nameKey="name" innerRadius="66%" outerRadius="97%" startAngle={90} endAngle={-270} paddingAngle={0} cornerRadius={0}
              stroke="var(--production-card, hsl(var(--card)))" strokeWidth={2.5} isAnimationActive={isAnimated} animationDuration={500}>
              {data.map((item, index) => <Cell key={item.name} fill={`url(#${id}-slice-${index})`} aria-label={`${item.name}: ${formatMetric(item.value)} ${unitLabel}`} />)}
            </Pie>
            <Tooltip formatter={(value, name) => [`${formatMetric(value)} ${unitLabel} · ${formatMetric(value / total * 100)}%`, name]} contentStyle={{ background: 'hsl(var(--card))', border: '1px solid hsl(var(--border))', borderRadius: 14, color: 'hsl(var(--foreground))' }} />
          </PieChart>
        </ResponsiveContainer>
        <div className="production-mix-total" aria-hidden="true"><span>Total produzido</span><strong>{formatMetric(total)}</strong><span>{unitLabel}</span></div>
      </div>
      <ul className={`production-mix-legend${percentLegend ? ' is-percent-only' : ''}`}  aria-label={`Distribuição de ${formatMetric(total)} ${unitLabel} por célula`}>
        {data.map((item) => <li key={item.name}><span className="production-mix-dot" style={{ background: item.color }} /><span className="min-w-0 flex-1 break-words">{item.name}</span><span className="text-right tabular-nums">{!percentLegend && <strong>{formatMetric(item.value)} <small>{unitLabel}</small></strong>}<span>{formatMetric(item.value / total * 100)}%</span></span></li>)}
      </ul>
    </div> : <div className="dashboard-chart-empty">Sem volume medido no recorte selecionado.</div>}
  </GlassChartCard>;
}
