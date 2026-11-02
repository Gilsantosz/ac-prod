import { Bar, BarChart, CartesianGrid, Cell, Line, LineChart, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';

const colors = ['#289df2', '#a66af3', '#ffd231', '#19bf99', '#ff963d', '#8996a8', '#aeb8c6'];
const statusColors = { active: '#ff4562', resolved: '#1dc89b' };

function ChartTooltip({ active, payload, label }) {
  if (!active || !payload?.length) return null;
  return <div className="mes-chart-tooltip"><strong>{payload[0]?.payload?.name || label}</strong>{payload.map(item => <p key={item.dataKey || item.name}>{item.name}: {item.value}</p>)}</div>;
}

export function MesSparkline({ data, color }) {
  if (data.length < 2) return null;
  const max = Math.max(1, ...data);
  const points = data.map((value, index) => `${index * 100 / (data.length - 1)},${35 - value / max * 30}`).join(' ');
  return <svg className="mes-kpi-sparkline" viewBox="0 0 100 40" role="img" aria-label={`Registros por dia: ${data.join(', ')}`}><polygon points={`0,40 ${points} 100,40`} fill={color} opacity=".08" /><polyline points={points} fill="none" stroke={color} strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" /></svg>;
}

function RankedChart({ rows, onSelect, label }) {
  if (!rows.length) return <p className="mes-chart-empty">Nenhum alerta ativo neste recorte.</p>;
  return <>
    <div className="mes-ranked-chart">
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={rows} layout="vertical" margin={{ top: 0, right: 23, bottom: 0, left: 0 }} barSize={17}>
          <XAxis type="number" hide />
          <YAxis type="category" dataKey="name" width={108} interval={0} axisLine={false} tickLine={false} tick={({ x, y, payload }) => <text x={x - 3} y={y} dy={3} textAnchor="end" fontSize={10} fill="var(--mes-muted)">{String(payload.value).length > 16 ? `${String(payload.value).slice(0, 15)}…` : payload.value}</text>} />
          <Tooltip cursor={{ fill: 'var(--mes-hover)' }} content={<ChartTooltip />} />
          <Bar dataKey="count" name="Alertas" radius={[0, 3, 3, 0]} onClick={onSelect} label={{ position: 'right', fontSize: 10, fill: 'var(--mes-muted)' }}>
            {rows.map((row, index) => <Cell key={row.key} fill={colors[index % colors.length]} cursor="pointer" />)}
          </Bar>
        </BarChart>
      </ResponsiveContainer>
    </div>
    <div className="mes-chart-keyboard-links" aria-label={label}>{rows.map(row => <button type="button" key={row.key} onClick={() => onSelect(row)}>{row.name}: {row.count}</button>)}</div>
  </>;
}

export default function MesDashboardCharts({ dashboard, onType, onStatus, onCell, onDay }) {
  const total = dashboard.statusData.reduce((sum, row) => sum + row.count, 0);
  return <section className="mes-chart-grid" aria-label="Gráficos dos alertas MES">
    <section className="mes-chart-card" aria-label="Alertas ativos por tipo"><h2>Alertas ativos por tipo</h2><RankedChart rows={dashboard.byType} onSelect={onType} label="Abrir alertas por tipo" /></section>
    <section className="mes-chart-card" aria-label="Situação dos alertas"><h2>Situação dos alertas</h2>
      <div className="mes-status-chart">
        <div className="mes-donut">
          <ResponsiveContainer width="100%" height="100%"><PieChart><Pie data={dashboard.statusData} dataKey="count" nameKey="name" innerRadius="65%" outerRadius="92%" paddingAngle={total ? 2 : 0} onClick={onStatus}>{dashboard.statusData.map(row => <Cell key={row.key} fill={statusColors[row.key]} cursor="pointer" />)}</Pie><Tooltip content={<ChartTooltip />} /></PieChart></ResponsiveContainer>
          <div className="mes-donut-value" aria-hidden="true"><strong>{dashboard.statusData[0].count.toLocaleString('pt-BR')}</strong><span>alertas ativos</span></div>
        </div>
        <div className="mes-status-legend">{dashboard.statusData.map(row => <button type="button" key={row.key} onClick={() => onStatus(row)}><span className="mes-dot" style={{ background: statusColors[row.key] }} /><span>{row.name}</span><strong>{row.count}</strong><small>{total ? (row.count / total * 100).toLocaleString('pt-BR', { maximumFractionDigits: 1 }) : '0'}%</small></button>)}</div>
      </div>
    </section>
    <section className="mes-chart-card" aria-label="Células com mais alertas"><h2>Células com mais alertas</h2><RankedChart rows={dashboard.byCell} onSelect={onCell} label="Abrir alertas por célula" /></section>
    <section className="mes-chart-card mes-trend-card" aria-label="Evolução dos alertas"><h2>Evolução dos alertas</h2>
      <div className="mes-trend-chart"><ResponsiveContainer width="100%" height="100%"><LineChart data={dashboard.trend} margin={{ top: 10, right: 8, bottom: 0, left: -28 }} onClick={onDay}>
        <CartesianGrid strokeDasharray="3 3" stroke="var(--mes-border)" vertical />
        <XAxis dataKey="name" axisLine={false} tickLine={false} minTickGap={8} tick={{ fontSize: 9, fill: 'var(--mes-muted)' }} />
        <YAxis allowDecimals={false} axisLine={false} tickLine={false} tick={{ fontSize: 9, fill: 'var(--mes-muted)' }} />
        <Tooltip content={<ChartTooltip />} />
        <Line type="linear" dataKey="active" name="Ativos" stroke="#ff4562" strokeWidth={2} dot={{ r: 3, fill: '#ff4562', stroke: '#ff4562' }} activeDot={{ r: 5 }} />
        <Line type="linear" dataKey="critical" name="Críticos" stroke="#ffc52c" strokeWidth={2} dot={{ r: 3, fill: '#ffc52c', stroke: '#ffc52c' }} />
        <Line type="linear" dataKey="resolved" name="Resolvidos" stroke="#19c79b" strokeWidth={2} dot={{ r: 3, fill: '#19c79b', stroke: '#19c79b' }} />
      </LineChart></ResponsiveContainer></div>
      <div className="mes-trend-legend"><span><i style={{ background: '#ff4562' }} />Ativos</span><span><i style={{ background: '#ffc52c' }} />Críticos</span><span><i style={{ background: '#19c79b' }} />Resolvidos</span></div>
    </section>
  </section>;
}
