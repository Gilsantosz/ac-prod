import { useId } from 'react';
import { Area, Bar, BarChart, CartesianGrid, ComposedChart, Line, Tooltip, XAxis, YAxis, LabelList, Cell } from 'recharts';
import ChartGradientStops from '@/components/ui/ChartGradientStops';
import GlassChartCard from '@/components/ui/GlassChartCard';
import ResponsiveContainer from './PanelResponsiveContainer';
import useChartMotion from '@/hooks/useChartMotion';
import './referenceProductionCharts.css';

const tooltip = { background: 'hsl(var(--card))', border: '1px solid hsl(var(--border))', borderRadius: 10, color: 'hsl(var(--foreground))', fontSize: 12 };
const number = value => Number(value).toLocaleString('pt-BR', { maximumFractionDigits: 1 });
const maxCategoryCharacters = 18;
const categoryLabel = name => name.length > maxCategoryCharacters ? `${name.slice(0, maxCategoryCharacters - 1)}…` : name;
export const PRODUCTION_CHART_COLORS = ['#249bed', '#a463ef', '#ffc125', '#17bf97', '#8193a7', '#ec8649', '#60a4ae'];

function ChartTick({ x, y, textAnchor, verticalAnchor, payload, tickFormatter = String, index }) {
  const label = tickFormatter(payload.value, index);
  return <text className="reference-chart-tick" x={x} y={y} textAnchor={textAnchor}
    dominantBaseline={verticalAnchor === 'middle' ? 'central' : 'hanging'}>
    {label}
    {label !== String(payload.value) && <title>{payload.value}</title>}
  </text>;
}

function ProductionChartLegend({ children }) {
  return <ul className="reference-chart-legend" aria-label="Legenda do gráfico">{children}</ul>;
}

function ProductionLegendItem({ children, goal = false, color = PRODUCTION_CHART_COLORS[0] }) {
  return <li><span aria-hidden="true" className={goal ? 'reference-chart-goal' : 'reference-chart-dot'}
    style={goal ? undefined : { background: color }} />{children}</li>;
}

function VolumeTooltip({ active, payload, unitLabel }) {
  const row = payload?.[0]?.payload;
  if (!active || !row) return null;
  return <div className="reference-chart-tooltip" style={tooltip}>
    <strong>{row.name}</strong>
    <p>Produzido · {number(row.Produzido)} {unitLabel}</p>
    {row.Meta != null && <p>Meta · {number(row.Meta)} {unitLabel}</p>}
  </div>;
}

function VolumeBar({ x, y, width, height, fill, payload, background, domainMax, valueWidth }) {
  if (![x, y, width, height, background?.width].every(Number.isFinite)) return null;
  const goalX = x + (background.width * payload.Meta) / domainMax;
  return <g aria-hidden="true">
    <rect className="reference-chart-track" x={x} y={y} width={background.width} height={height} rx={3} />
    {width > 0 && <rect x={x} y={y} width={width} height={height} rx={3} fill={fill} />}
    {payload.Meta != null && <rect className="reference-chart-goal" data-goal-marker={payload.Meta}
      x={goalX - 1.25} y={y - 2} width={2.5} height={height + 4} rx={1.25} />}
    <text className="reference-chart-value" x={x + background.width + valueWidth - 1} y={y + height / 2} textAnchor="end"
      dominantBaseline="central">{number(payload.Produzido)}</text>
  </g>;
}

/** The target marker and volume share a single scale while each row keeps its full track. */
export function ReferenceVolumeChart({ title, subtitle, grouped, unitLabel = '', columns = false }) {
  const id = useId().replace(/:/g, '');
  const animated = useChartMotion();
  const data = grouped.map(group => ({ name: String(group.key ?? 'Sem identificação'), Produzido: group.produced, Meta: group.target }))
    .sort((a, b) => b.Produzido - a.Produzido);
  const domainMax = Math.max(1, ...data.flatMap(row => [row.Produzido, row.Meta])) * 1.04;
  const labelWidth = Math.max(110, ...data.map(row => categoryLabel(row.name).length * 8 + 20));
  const valueWidth = Math.max(46, ...data.map(row => number(row.Produzido).length * 8 + 14));
  const chartHeight = Math.max(130, data.length * 32);
  const shape = props => <VolumeBar {...props} domainMax={domainMax} valueWidth={valueWidth} />;

  return <GlassChartCard title={title} subtitle={subtitle} contentClassName="reference-chart-content">
    {data.length > 0 ? <div className="reference-chart-viewport">
      <div className="reference-chart-plot" style={{ minHeight: chartHeight }}>
        <ResponsiveContainer width="100%" height={Math.max(190, chartHeight)}>
          <BarChart accessibilityLayer data={data} layout={columns ? 'horizontal' : 'vertical'}
            barSize={columns ? 34 : 20} margin={{ top: 5, right: columns ? 18 : valueWidth, left: 0, bottom: 5 }}>
            <defs>
              <ChartGradientStops id={`${id}-production`} color={PRODUCTION_CHART_COLORS[0]} direction={columns ? 'vertical' : 'horizontal'} />
              {data.map((row, index) => <ChartGradientStops key={row.name} id={`${id}-bar-${index}`}
                color={PRODUCTION_CHART_COLORS[index % PRODUCTION_CHART_COLORS.length]} direction={columns ? 'vertical' : 'horizontal'} />)}
            </defs>
            {columns && <CartesianGrid className="reference-chart-grid" strokeDasharray="3 4" vertical={false} />}
            <XAxis hide={!columns} type={columns ? 'category' : 'number'} dataKey={columns ? 'name' : undefined}
              domain={columns ? undefined : [0, domainMax]} tick={<ChartTick />} axisLine={false} tickLine={false} />
            <YAxis type={columns ? 'number' : 'category'} dataKey={columns ? undefined : 'name'}
              tickFormatter={columns ? number : categoryLabel}
              width={columns ? 44 : labelWidth} tick={<ChartTick />} tickMargin={9} axisLine={false} tickLine={false} />
            <Tooltip content={<VolumeTooltip unitLabel={unitLabel} />} cursor={{ fill: 'var(--reference-chart-hover)' }} />
            <Bar dataKey="Produzido" fill={`url(#${id}-production)`} shape={columns ? undefined : shape}
              activeBar={columns ? undefined : shape} radius={columns ? [4, 4, 0, 0] : undefined} isAnimationActive={animated} animationDuration={450}>
              {data.map((row, index) => <Cell key={row.name} fill={`url(#${id}-bar-${index})`} />)}
              {columns && <LabelList dataKey="Produzido" position="top" formatter={number} className="reference-chart-value" />}
            </Bar>
            {columns && <Bar dataKey="Meta" className="reference-chart-target" isAnimationActive={false} />}
          </BarChart>
        </ResponsiveContainer>
      </div>
    </div> : <div className="dashboard-chart-empty">Sem volume medido no recorte selecionado.</div>}
    <div className="reference-chart-footer">
      <ProductionChartLegend>
        <ProductionLegendItem>Produzido</ProductionLegendItem>
        <ProductionLegendItem goal>Meta</ProductionLegendItem>
      </ProductionChartLegend>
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
  const id = useId().replace(/:/g, '');
  const animated = useChartMotion();
  const data = buildReferenceHourlySeries(grouped);
  const formatHour = value => /^\d{1,2}:00$/.test(value) ? `${value.split(':')[0].padStart(2, '0')}h` : value;
  const measuredUnit = unitLabel.trim();
  const volumeLabel = measuredUnit.toLowerCase() === 'peças' ? 'Peças confirmadas' : 'Volume confirmado';
  return <GlassChartCard title={title} subtitle={subtitle} contentClassName="reference-chart-content">
    {data.length > 0 ? <div className="reference-chart-viewport">
      <div className="reference-chart-plot">
        <ResponsiveContainer width="100%" height={220}>
          <ComposedChart accessibilityLayer data={data} margin={{ top: 12, right: 12, left: 0, bottom: 0 }}>
            <defs>
              <ChartGradientStops id={`${id}-hourly`} color={PRODUCTION_CHART_COLORS[0]} viewport />
              <ChartGradientStops id={`${id}-hourly-fill`} color={PRODUCTION_CHART_COLORS[0]} direction="vertical" fade />
              {!compact && <ChartGradientStops id={`${id}-accumulated`} color={PRODUCTION_CHART_COLORS[1]} viewport />}
              {!compact && <ChartGradientStops id={`${id}-accumulated-fill`} color={PRODUCTION_CHART_COLORS[1]} direction="vertical" fade />}
            </defs>
            <CartesianGrid className="reference-chart-grid" strokeDasharray="3 4" vertical={compact} />
            <XAxis dataKey="hour" tick={<ChartTick />} tickFormatter={formatHour} minTickGap={14} axisLine={false} tickLine={false} />
            <YAxis tick={<ChartTick />} width={38} tickFormatter={number} allowDecimals={false} axisLine={false} tickLine={false} />
            <Tooltip formatter={(value, name) => [`${number(value)} ${measuredUnit}`, name]} contentStyle={tooltip} />
            {/* Degradê sob a linha: só preenchimento, sem item próprio na legenda ou na dica. */}
            {!compact && <Area className="reference-line-fill" type="monotone" dataKey="accumulated" fill={`url(#${id}-accumulated-fill)`} stroke="none"
              tooltipType="none" legendType="none" activeDot={false} isAnimationActive={animated} connectNulls={false} />}
            <Area className="reference-line-fill" type={compact ? 'linear' : 'monotone'} dataKey="volume" fill={`url(#${id}-hourly-fill)`} stroke="none"
              tooltipType="none" legendType="none" activeDot={false} isAnimationActive={animated} connectNulls={false} />
            <Line name={volumeLabel} type={compact ? 'linear' : 'monotone'} dataKey="volume" stroke={`url(#${id}-hourly)`} strokeWidth={2.5}
              dot={{ r: 3.2, fill: PRODUCTION_CHART_COLORS[0], stroke: 'none' }} isAnimationActive={animated} connectNulls={false} />
            {!compact && <Line name="Acumulado com hora" type="monotone" dataKey="accumulated" stroke={`url(#${id}-accumulated)`} strokeWidth={2.5}
              dot={{ r: 3.2, fill: PRODUCTION_CHART_COLORS[1], stroke: 'none' }} isAnimationActive={animated} connectNulls={false} />}
          </ComposedChart>
        </ResponsiveContainer>
      </div>
    </div> : <div className="dashboard-chart-empty">Sem confirmações no recorte selecionado.</div>}
    <div className="reference-chart-footer">
      <ProductionChartLegend>
        <ProductionLegendItem>{volumeLabel}</ProductionLegendItem>
        {!compact && <ProductionLegendItem color={PRODUCTION_CHART_COLORS[1]}>Acumulado com hora</ProductionLegendItem>}
      </ProductionChartLegend>
    </div>
  </GlassChartCard>;
}
