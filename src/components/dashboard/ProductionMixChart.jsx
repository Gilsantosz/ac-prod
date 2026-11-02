import { useId } from 'react';
import { ChartPie } from 'lucide-react';
import { Cell, Pie, PieChart, Tooltip } from 'recharts';
import ResponsiveContainer from './PanelResponsiveContainer';
import GlassChartCard from '@/components/ui/GlassChartCard';
import useChartMotion from '@/hooks/useChartMotion';
import { formatMetric } from '@/lib/operationalAnalysis';

const COLORS = ['#00afe3', '#39d4f4', '#a486fa', '#a744f5', '#10b995', '#427ff1', '#66778c', '#db4b98'];

export default function ProductionMixChart({ grouped = [], unitLabel = '', percentLegend = false }) {
  const id = useId().replace(/:/g, '');
  const isAnimated = useChartMotion();
  const data = grouped.filter((group) => Number.isFinite(group.produced) && group.produced > 0).map((group, index) => ({ name: group.key, value: group.produced, color: COLORS[index % COLORS.length] }));
  const total = data.reduce((sum, item) => sum + item.value, 0);

  return <GlassChartCard title="Participação na produção" subtitle={`Volume por célula · ${unitLabel || 'selecione uma unidade'}`} icon={ChartPie}>
    {total > 0 ? <div className="production-mix-layout">
      <div className="production-mix-visual">
        <ResponsiveContainer width="100%" height={280}>
          <PieChart accessibilityLayer>
            <defs>{data.map((item, index) => <linearGradient key={item.name} id={`${id}-slice-${index}`} x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stopColor={item.color} /><stop offset="100%" stopColor={item.color} stopOpacity={0.66} /></linearGradient>)}</defs>
            <Pie data={data} dataKey="value" nameKey="name" innerRadius="67%" outerRadius="90%" startAngle={90} endAngle={-270} paddingAngle={0} cornerRadius={0} stroke="hsl(var(--card))" strokeWidth={2} isAnimationActive={isAnimated} animationDuration={500}>
              {data.map((item, index) => <Cell key={item.name} fill={`url(#${id}-slice-${index})`} />)}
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
