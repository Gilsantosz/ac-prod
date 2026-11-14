import useChartMotion from '@/hooks/useChartMotion';
import { useId } from 'react';
import ChartGradientStops from '@/components/ui/ChartGradientStops';
import GlassChartCard from '@/components/ui/GlassChartCard';
import {
  AreaChart, Area, XAxis, YAxis, CartesianGrid, Tooltip, ReferenceLine,
} from 'recharts';
import ResponsiveContainer from './PanelResponsiveContainer';
import { TrendingUp } from 'lucide-react';

export default function WeeklyEfficiencyChart({ data, cellLabel }) {
  const id = useId().replace(/:/g, '');
  const isAnimated = useChartMotion();

  return (
    <GlassChartCard
      title="Evolução da Eficiência (7 dias)"
      subtitle={cellLabel}
      icon={TrendingUp}
    >
      <ResponsiveContainer width="100%" height={290}>
        <AreaChart accessibilityLayer data={data} margin={{ top: 8, right: 12, left: -16, bottom: 0 }}>
          <defs>
            <ChartGradientStops id={`${id}-area-grad`} color="#2563eb" direction="vertical" fade />
            <ChartGradientStops id={`${id}-line-grad`} color="#2563eb" viewport />
          </defs>
          <CartesianGrid strokeDasharray="2 6" stroke="hsl(var(--border) / 0.5)" vertical={false} />
          <XAxis dataKey="label" fontSize={12} tick={{ fill: 'hsl(var(--muted-foreground))' }} axisLine={false} tickLine={false} />
          <YAxis fontSize={12} domain={[0, 'auto']} unit="%" tick={{ fill: 'hsl(var(--muted-foreground))' }} axisLine={false} tickLine={false} />
          <Tooltip
            formatter={(v) => [`${v}%`, 'Eficiência']}
            labelFormatter={(l) => `Dia ${l}`}
            contentStyle={{
              background: 'hsl(var(--card))',
              backdropFilter: 'blur(8px)',
              border: '1px solid hsl(var(--border) / 0.7)',
              borderRadius: 14,
              fontSize: 13,
              boxShadow: '0 8px 24px rgba(0, 0, 0, 0.12)',
            }}
            itemStyle={{ color: 'hsl(var(--foreground))' }}
            labelStyle={{ color: 'hsl(var(--foreground))', fontWeight: 'bold' }}
          />
          <ReferenceLine y={100} stroke="#10b981" strokeDasharray="4 4" strokeWidth={1.5} />
          <ReferenceLine y={70} stroke="#f59e0b" strokeDasharray="4 4" strokeWidth={1.5} />
          <Area
            type="monotone"
            dataKey="efficiency"
            stroke={`url(#${id}-line-grad)`}
            strokeWidth={3}
            fill={`url(#${id}-area-grad)`}
            dot={{ r: 3.5, fill: '#2563eb', stroke: 'hsl(var(--card))', strokeWidth: 1.5 }}
            activeDot={{ r: 6, fill: '#1d4ed8', stroke: 'hsl(var(--card))', strokeWidth: 2 }}
            isAnimationActive={isAnimated}
            animationDuration={500}
            animationEasing="ease-out"
          />
        </AreaChart>
      </ResponsiveContainer>
    </GlassChartCard>
  );
}
