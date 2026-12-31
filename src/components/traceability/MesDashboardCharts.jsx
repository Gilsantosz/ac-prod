import { shownCellText } from '@/lib/cellNames';
import { useId } from 'react';
import { Bar, BarChart, CartesianGrid, Cell, Line, LineChart, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import ChartGradientStops from '@/components/ui/ChartGradientStops';

const colors = ['#289df2', '#a66af3', '#ffd231', '#19bf99', '#ff963d', '#8996a8', '#aeb8c6'];
const statusColors = { active: '#ff4562', resolved: '#1dc89b' };


const shortName = (value) => String(value).length > 16 ? `${String(value).slice(0, 15)}…` : value;

function ChartTooltip({ active, payload, label }) {
  if (!active || !payload?.length) return null;
  const row = payload[0]?.payload;
  return <div className="mes-chart-tooltip"><strong>{row?.name || label}</strong>{payload.map(item => <p key={item.dataKey || item.name}>{item.name}: {Number(item.value).toLocaleString('pt-BR')}{item.unit || ''}</p>)}{row?.detail && <p>{row.detail}</p>}</div>;
}

export function MesSparkline({ data, color, label = 'Registros por dia' }) {
  const id = `mes-spark-${useId().replace(/:/g, '')}`;
  if (data.length < 2) return null;
  const max = Math.max(1, ...data);
  const points = data.map((value, index) => `${index * 100 / (data.length - 1)},${35 - value / max * 30}`).join(' ');
  return <svg className="mes-kpi-sparkline" viewBox="0 0 100 40" role="img" aria-label={`${label}: ${data.join(', ')}`}>
    <defs>
      <ChartGradientStops id={id} color={color} viewport />
      <ChartGradientStops id={`${id}-area`} color={color} direction="vertical" fade />
    </defs>
    <polygon points={`0,40 ${points} 100,40`} fill={`url(#${id}-area)`} />
    <polyline points={points} fill="none" stroke={`url(#${id})`} strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />
  </svg>;
}

/**
 * Barras horizontais no padrão do Dashboard de Alertas MES. Também usado pela
 * Central do Turno: `valueName`/`unit` rotulam o valor, `max` fixa a escala
 * (ex.: 100 para percentuais) e `colorFor` troca a cor por linha.
 */
export function MesRankedChart({ rows, onSelect, label, emptyText = 'Nenhum alerta ativo neste recorte.', valueName = 'Alertas', unit = '', max, colorFor }) {
  const id = `mes-bar-${useId().replace(/:/g, '')}`;
  if (!rows.length) return <p className="mes-chart-empty">{emptyText}</p>;
  const format = value => `${Number(value).toLocaleString('pt-BR')}${unit}`;
  return <>
    <div className="mes-ranked-chart">
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={rows} layout="vertical" margin={{ top: 0, right: unit ? 38 : 23, bottom: 0, left: 0 }} barSize={17}>
          <defs>{rows.map((row, index) => <ChartGradientStops key={row.key} id={`${id}-${index}`} color={colorFor?.(row, index) || colors[index % colors.length]} />)}</defs>
          <XAxis type="number" hide domain={max ? [0, max] : undefined} />
          <YAxis type="category" dataKey="name" width={108} interval={0} axisLine={false} tickLine={false} tick={({ x, y, payload }) => <text x={x - 3} y={y} dy={3} textAnchor="end" fontSize={10} fill="var(--mes-muted)">{shortName(shownCellText(payload.value))}</text>} />
          <Tooltip cursor={{ fill: 'var(--mes-hover)' }} content={<ChartTooltip />} />
          <Bar dataKey="count" name={valueName} unit={unit} radius={[0, 6, 6, 0]} onClick={onSelect} label={{ position: 'right', fontSize: 10, fill: 'var(--mes-muted)', formatter: unit ? format : undefined }}>
            {rows.map((row, index) => <Cell key={row.key} fill={`url(#${id}-${index})`} cursor={onSelect ? 'pointer' : undefined} />)}
          </Bar>
        </BarChart>
      </ResponsiveContainer>
    </div>
    <div className="mes-chart-keyboard-links" aria-label={label}>{rows.map(row => <button type="button" key={row.key} onClick={() => onSelect?.(row)}>{row.name}: {format(row.count)}{row.detail ? ` · ${row.detail}` : ''}</button>)}</div>
  </>;
}

/** Rosca com total no centro e legenda com quantidade e percentual. */
export function MesStatusDonut({ rows, colorOf, centerValue, centerLabel, onSelect }) {
  const id = `mes-donut-${useId().replace(/:/g, '')}`;
  const total = rows.reduce((sum, row) => sum + row.count, 0);
  return <div className="mes-status-chart">
    <div className="mes-donut">
      <ResponsiveContainer width="100%" height="100%"><PieChart>
        <defs>{rows.map((row, index) => <ChartGradientStops key={row.key} id={`${id}-${index}`} color={colorOf(row)} direction="diagonal" />)}</defs>
        <Pie data={rows} dataKey="count" nameKey="name" innerRadius="65%" outerRadius="92%" paddingAngle={total ? 2 : 0} onClick={onSelect}>
          {rows.map((row, index) => <Cell key={row.key} fill={`url(#${id}-${index})`} cursor={onSelect ? 'pointer' : undefined} aria-label={`${row.name}: ${row.count}`} />)}
        </Pie>
        <Tooltip content={<ChartTooltip />} />
      </PieChart></ResponsiveContainer>
      <div className="mes-donut-value" aria-hidden="true"><strong>{centerValue}</strong><span>{centerLabel}</span></div>
    </div>
    <div className="mes-status-legend">{rows.map(row => <button type="button" key={row.key} onClick={() => onSelect?.(row)}><span className="mes-dot" style={{ background: colorOf(row) }} /><span>{row.name}</span><strong>{row.count.toLocaleString('pt-BR')}</strong><small>{total ? (row.count / total * 100).toLocaleString('pt-BR', { maximumFractionDigits: 1 }) : '0'}%</small></button>)}</div>
  </div>;
}

/** Linhas de evolução com legenda; `series` = [{ key, name, color }]. */
export function MesTrendChart({ data, series, onSelect, allowDecimals = false }) {
  const id = `mes-line-${useId().replace(/:/g, '')}`;
  return <>
    <div className="mes-trend-chart"><ResponsiveContainer width="100%" height="100%"><LineChart data={data} margin={{ top: 10, right: 8, bottom: 0, left: -28 }} onClick={onSelect}>
      <defs>{series.map((item, index) => <ChartGradientStops key={item.key} id={`${id}-${index}`} color={item.color} viewport />)}</defs>
      <CartesianGrid strokeDasharray="3 3" stroke="var(--mes-border)" vertical />
      <XAxis dataKey="name" axisLine={false} tickLine={false} minTickGap={8} tick={{ fontSize: 9, fill: 'var(--mes-muted)' }} />
      <YAxis allowDecimals={allowDecimals} axisLine={false} tickLine={false} tick={{ fontSize: 9, fill: 'var(--mes-muted)' }} />
      <Tooltip content={<ChartTooltip />} />
      {series.map((item, index) => <Line key={item.key} type="linear" dataKey={item.key} name={item.name} stroke={`url(#${id}-${index})`} strokeWidth={2} dot={{ r: 3, fill: item.color, stroke: item.color }} activeDot={index === 0 ? { r: 5, fill: item.color } : undefined} />)}
    </LineChart></ResponsiveContainer></div>
    <div className="mes-trend-legend">{series.map(item => <span key={item.key}><i style={{ background: item.color }} />{item.name}</span>)}</div>
  </>;
}

/** Cartão de indicador com ícone redondo, número grande e minigráfico. Vira link, botão ou bloco conforme `as`. */
export function MesKpi({ as: Tag = 'div', label, value, caption = 'Registros por dia no período', helper, icon: Icon, tone, color, sparkline = [], sparklineLabel, ...props }) {
  return <Tag className="mes-kpi" data-tone={tone} title={helper} {...props}>
    <span className="mes-kpi-icon" aria-hidden="true"><Icon /></span>
    <span className="mes-kpi-content"><span className="mes-kpi-label">{label}</span><strong>{value}</strong></span>
    <MesSparkline data={sparkline} color={color} label={sparklineLabel} />
    <span className="mes-kpi-caption">{caption}</span>
    {helper && <span className="sr-only">{helper}</span>}
  </Tag>;
}

const TREND_SERIES = [{ key: 'active', name: 'Ativos', color: '#ff4562' }, { key: 'critical', name: 'Críticos', color: '#ffc52c' }, { key: 'resolved', name: 'Resolvidos', color: '#19c79b' }];

export default function MesDashboardCharts({ dashboard, onType, onStatus, onCell, onDay }) {
  return <section className="mes-chart-grid" aria-label="Gráficos dos alertas MES">
    <section className="mes-chart-card" aria-label="Alertas ativos por tipo"><h2>Alertas ativos por tipo</h2><MesRankedChart rows={dashboard.byType} onSelect={onType} label="Abrir alertas por tipo" /></section>
    <section className="mes-chart-card" aria-label="Situação dos alertas"><h2>Situação dos alertas</h2>
      <MesStatusDonut rows={dashboard.statusData} colorOf={row => statusColors[row.key]} centerValue={dashboard.statusData[0].count.toLocaleString('pt-BR')} centerLabel="alertas ativos" onSelect={onStatus} />
    </section>
    <section className="mes-chart-card" aria-label="Células com mais alertas"><h2>Células com mais alertas</h2><MesRankedChart rows={dashboard.byCell} onSelect={onCell} label="Abrir alertas por célula" /></section>
    <section className="mes-chart-card mes-trend-card" aria-label="Evolução dos alertas"><h2>Evolução dos alertas</h2>
      <MesTrendChart data={dashboard.trend} series={TREND_SERIES} onSelect={onDay} />
    </section>
  </section>;
}
