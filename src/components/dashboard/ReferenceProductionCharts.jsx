import { useId } from 'react';
import { Bar, BarChart, CartesianGrid, Legend, Line, LineChart, Tooltip, XAxis, YAxis, LabelList, Cell } from 'recharts';
import GlassChartCard from '@/components/ui/GlassChartCard';
import ResponsiveContainer from './PanelResponsiveContainer';
import useChartMotion from '@/hooks/useChartMotion';

const tick = { fontSize: 11, fill: 'hsl(var(--muted-foreground))' };
const tooltip = { background: 'hsl(var(--card))', border: '1px solid hsl(var(--border))', borderRadius: 10, color: 'hsl(var(--foreground))', fontSize: 12 };
const number = value => Number(value).toLocaleString('pt-BR', { maximumFractionDigits: 1 });
export const PRODUCTION_CHART_COLORS = ['#289df2', '#a66af3', '#ffc52c', '#19bf99', '#8996a8', '#ff963d', '#aeb8c6'];

/** The target is a marker at the real registered value, sharing the volume axis. */
export function ReferenceVolumeChart({ title, subtitle, grouped, unitLabel = '', columns = false }) {
  const id = useId().replace(/:/g, '');
  const animated = useChartMotion();
  const data = grouped.map(group => ({ name: group.key, Produzido: group.produced, Meta: group.target }));
  const marker = ({ x, y, width, height, payload }) => columns || payload.Meta == null ? null : <rect data-goal-marker={payload.Meta}
    x={columns ? x - 2 : x + width - 2} y={columns ? y - 1 : y - 2}
    width={columns ? width + 4 : 3} height={columns ? 3 : height + 4} rx={1} fill="#a43cff" />;
  return <GlassChartCard title={title} subtitle={subtitle}>
    <div className="productivity-comparison-chart">
      <ResponsiveContainer width="100%" height={250}><BarChart accessibilityLayer data={data} layout={columns ? 'horizontal' : 'vertical'}
        barSize={columns ? 42 : 16} barGap={columns ? -42 : -16} margin={{ top: 8, right: columns ? 10 : 37, left: 0, bottom: 0 }}>
        <defs><linearGradient id={`${id}-produced`} x1="0" y1="0" x2={columns ? '0' : '1'} y2={columns ? '1' : '0'}><stop offset="0%" stopColor="#38daef" /><stop offset="100%" stopColor="#00a4df" /></linearGradient></defs>
        {columns && <CartesianGrid strokeDasharray="2 5" stroke="hsl(var(--border))" horizontal vertical={false} />}
        <XAxis hide={!columns} type={columns ? 'category' : 'number'} dataKey={columns ? 'name' : undefined} tick={tick} axisLine={false} tickLine={false} />
        <YAxis type={columns ? 'number' : 'category'} dataKey={columns ? undefined : 'name'} tickFormatter={columns ? number : undefined} width={columns ? 48 : 86} tick={tick} axisLine={false} tickLine={false} />
        <Tooltip formatter={(value, name) => [`${number(value)} ${unitLabel}`, name]} contentStyle={tooltip} />
        {!columns && <Legend verticalAlign="bottom" align="center" height={24} iconType="circle" iconSize={8} wrapperStyle={{ fontSize: 10 }} />}
        <Bar dataKey="Produzido" fill={`url(#${id}-produced)`} radius={columns ? [3, 3, 0, 0] : [0, 1, 1, 0]} isAnimationActive={animated}>
          {!columns && data.map((row, index) => <Cell key={row.name} fill={PRODUCTION_CHART_COLORS[index % PRODUCTION_CHART_COLORS.length]} />)}
          <LabelList dataKey="Produzido" position={columns ? 'top' : 'right'} formatter={number} className={columns ? '' : 'productivity-chart-value'} fill="hsl(var(--foreground))" fontSize={12} />
        </Bar>
        <Bar dataKey="Meta" fill="#a43cff" shape={marker} isAnimationActive={false} />
      </BarChart></ResponsiveContainer>
    </div>
  </GlassChartCard>;
}

/** Both lines are measured volumes; no hourly goal or manufacturing time is inferred. */
export function buildReferenceHourlySeries(grouped) {
  let accumulated = 0;
  const hasHour = group => /^\d{1,2}:\d{2}$/.test(group.key);
  const minutes = group => group.key.split(':').reduce((hour, value, index) => hour + Number(value) * (index === 0 ? 60 : 1), 0);
  const dated = [...grouped.filter(hasHour)].sort((a, b) => minutes(a) - minutes(b)).map(group => {
    accumulated += Number(group.produced) || 0;
    return { hour: group.key, volume: group.produced, accumulated };
  });
  return [...dated, ...grouped.filter(group => !hasHour(group)).map(group => ({ hour: group.key, volume: group.produced, accumulated: null }))];
}
export function ReferenceHourlyChart({ title, subtitle, grouped, unitLabel = '', compact = false }) {
  const animated = useChartMotion();
  const data = buildReferenceHourlySeries(grouped);
  return <GlassChartCard title={title} subtitle={subtitle}>
    <div className="productivity-comparison-chart"><ResponsiveContainer width="100%" height={250}><LineChart accessibilityLayer data={data} margin={{ top: 8, right: 12, left: -16, bottom: 0 }}>
      <CartesianGrid strokeDasharray="3 4" vertical={compact} stroke="hsl(var(--border))" />
      <XAxis dataKey="hour" tick={tick} axisLine={false} tickLine={false} /><YAxis tick={tick} axisLine={false} tickLine={false} />
      <Tooltip formatter={(value, name) => [`${number(value)} ${unitLabel}`, name]} contentStyle={tooltip} />
      <Legend verticalAlign={compact ? 'bottom' : 'top'} align={compact ? 'center' : 'left'} height={24} iconType="circle" iconSize={8} wrapperStyle={{ fontSize: 10 }} />
      <Line name="Volume confirmado" type={compact ? 'linear' : 'monotone'} dataKey="volume" stroke={compact ? '#289df2' : '#00ace1'} strokeWidth={2.5} dot={{ r: 3 }} isAnimationActive={animated} connectNulls={false} />
      {!compact && <Line name="Acumulado com hora" type="monotone" dataKey="accumulated" stroke="#a448ef" strokeWidth={2.5} dot={{ r: 3 }} isAnimationActive={animated} connectNulls={false} />}
    </LineChart></ResponsiveContainer></div>
  </GlassChartCard>;
}
