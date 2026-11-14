import useChartMotion from '@/hooks/useChartMotion';
import { useId } from 'react';
import BarGradientStops from '@/components/ui/BarGradientStops';
import ChartGradientStops from '@/components/ui/ChartGradientStops';
import GlassChartCard from '@/components/ui/GlassChartCard';
import { Bar, XAxis, YAxis, Tooltip, Line, ComposedChart, CartesianGrid, Legend } from 'recharts';
import ResponsiveContainer from './PanelResponsiveContainer';
import { sortByHour } from '@/lib/productionMetrics';
import { ReferenceHourlyChart } from './ReferenceProductionCharts';

export default function HourlyChart({ grouped, unitLabel = '', subtitle, title = 'Produtividade por Hora', variant, compact = false }) {
  const id = useId().replace(/:/g, '');
  const isAnimated = useChartMotion();
  const data = sortByHour(grouped).map((g) => ({
    hora: g.key,
    Produzido: g.produced,
    Meta: g.target,
    Eficiência: g.efficiency,
  }));
  if (variant === 'reference') return <ReferenceHourlyChart title={title} subtitle={subtitle} grouped={grouped} unitLabel={unitLabel} compact={compact} />;

  return (
    <GlassChartCard
      title={title}
      subtitle={subtitle || `${unitLabel || 'unidades'} · atingimento no eixo direito`}
    >
      <ResponsiveContainer width="100%" height={290}>
        <ComposedChart accessibilityLayer data={data} margin={{ top: 8, right: 12, left: -16, bottom: 0 }}>
          <defs>
            <BarGradientStops id={id} />
            <ChartGradientStops id={`${id}-attainment`} color="var(--dashboard-trend, #b45309)" viewport />
          </defs>
          <CartesianGrid strokeDasharray="2 6" stroke="hsl(var(--border) / 0.5)" vertical={false} />
          <XAxis dataKey="hora" tick={{ fontSize: 12, fill: 'hsl(var(--muted-foreground))' }} axisLine={false} tickLine={false} />
          <YAxis yAxisId="volume" tick={{ fontSize: 12, fill: 'hsl(var(--muted-foreground))' }} axisLine={false} tickLine={false} />
          <YAxis yAxisId="percent" orientation="right" unit="%" domain={[0, 'auto']} tick={{ fontSize: 11, fill: 'hsl(var(--muted-foreground))' }} axisLine={false} tickLine={false} />
          <Tooltip
            formatter={(v, name) => [
              `${Number(v).toLocaleString('pt-BR', { maximumFractionDigits: 1 })}${name === 'Atingimento' ? '%' : ` ${unitLabel}`}`,
              name,
            ]}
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
          <Legend
            verticalAlign="top"
            align="left"
            height={36}
            iconType="circle"
            iconSize={8}
            wrapperStyle={{ fontSize: 12, paddingBottom: 12 }}
            payload={[
              { value: 'Meta', color: '#a78bfa', type: 'circle' },
              { value: title === 'Confirmações por hora' ? 'Volume registrado' : 'Produzido', color: '#22d3ee', type: 'circle' },
              { value: 'Atingimento', color: 'var(--dashboard-trend, #b45309)', type: 'circle' },
            ]}
          />
          <Bar
            yAxisId="volume"
            isAnimationActive={isAnimated}
            animationDuration={500}
            animationEasing="ease-out"
            maxBarSize={26}
            dataKey="Meta"
            fill={`url(#${id}-target)`}
            radius={[7, 7, 1, 1]}
            name="Meta"
          />
          <Bar
            yAxisId="volume"
            isAnimationActive={isAnimated}
            animationDuration={500}
            animationEasing="ease-out"
            dataKey="Produzido"
            fill={`url(#${id}-produced)`}
            maxBarSize={26}
            radius={[7, 7, 1, 1]}
            name={title === 'Confirmações por hora' ? 'Volume registrado' : 'Produzido'}
          />
          <Line
            type="monotone"
            dataKey="Eficiência"
            stroke={`url(#${id}-attainment)`}
            strokeWidth={3}
            dot={{ r: 3, fill: 'var(--dashboard-trend, #b45309)', stroke: 'hsl(var(--card))', strokeWidth: 1.5 }}
            activeDot={{ r: 5 }}
            yAxisId="percent"
            name="Atingimento"
            isAnimationActive={isAnimated}
            animationDuration={500}
            animationEasing="ease-out"
            connectNulls={false}
          />
        </ComposedChart>
      </ResponsiveContainer>
    </GlassChartCard>
  );
}
