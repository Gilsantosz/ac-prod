import { useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ResponsiveContainer, BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, PieChart, Pie, Cell, LineChart, Line, Legend, LabelList } from 'recharts';
import { buildPeopleVisualizations } from '@/lib/peopleVisualizations';
import VisualIcon from '@/components/ui/VisualIcon';
import { CellIcon } from '@/components/daily/DailyTableElements';
import { PeoplePanel } from './PeopleShared';

const COLORS = ['#2563eb', '#10b981', '#f59e0b', '#8b5cf6', '#06b6d4', '#64748b'];
function ChartModes({ label, value, onChange, options }) {
  return <div className="people-chart-modes" role="group" aria-label={label}>
    {options.map(([id, text]) => <button key={id} type="button" aria-pressed={value === id} onClick={() => onChange(id)}>{text}</button>)}
  </div>;
}
function HorizontalBars({ rows, href, cells = false, label }) {
  const max = Math.max(1, ...rows.map(row => row.value));
  return <div className="people-horizontal-bars" role="group" aria-label={label}>
    {!rows.length && <p className="p-4 text-xs text-muted-foreground">Sem colaboradores ativos neste recorte.</p>}
    {rows.map(row => {
      const destination = href(row);
      const content = <>
        <span className="people-bar-label">{cells && <CellIcon cell={row.label} className="size-6 rounded-md" iconClassName="size-3.5" />}<span title={row.label}>{row.label}</span></span>
        <span className="people-bar-track" aria-hidden="true"><span style={{ width: `${row.value / max * 100}%`, backgroundColor: row.color || '#2563eb' }} /></span>
        <strong>{row.value}</strong>
      </>;
      return destination ? <Link key={row.id || row.label} className="people-bar-row" to={destination} aria-label={`${row.label}: ${row.value}`}>{content}</Link>
        : <div key={row.id || row.label} className="people-bar-row" title="Cadastro de RH, sem vínculo a uma célula produtiva">{content}</div>;
    })}
  </div>;
}
export default function PeopleCharts({ data, filters, buildOriginUrl, dashboard = false }) {
  const navigate = useNavigate();
  const [cellMode, setCellMode] = useState(dashboard ? 'bars' : 'pie');
  const [monthMode, setMonthMode] = useState(dashboard ? 'bars' : 'line');
  const charts = useMemo(() => buildPeopleVisualizations(data, filters), [data, filters.from, filters.to, filters.employee, filters.cells, filters.shifts]);
  const cellRows = useMemo(() => [...charts.cells].sort((a, b) => b.value - a.value || a.label.localeCompare(b.label, 'pt-BR')), [charts.cells]);
  if (!data.permissions?.manage_hr_records) return null;
  const statusLink = row => buildOriginUrl('/ferias', { detail: '', tab: row.id === 'draft' ? 'planning' : row.id === 'requested' ? 'requests' : row.id === 'completed' ? 'history' : 'approved' });
  const cellLink = row => row.cellId ? buildOriginUrl('/pessoas-capacidade', { cell: row.cellId, detail: 'registered_people' }) : null;
  const monthLink = row => buildOriginUrl('/pessoas-capacidade', { detail: 'outside', window: '', from: row.from, to: row.to });
  const heading = (text, kind) => dashboard ? <><VisualIcon kind={kind} className="people-chart-title-icon" iconClassName="size-4" /><span>{text}</span></> : text;
  const MonthlyChart = monthMode === 'line' ? LineChart : BarChart;
  return <section className="people-charts-grid" aria-label="Gráficos de pessoas e férias">
    <PeoplePanel title={heading('Férias por situação', 'vacation_status')} description="Registros do período · medição de cadastro">
      {dashboard ? <div className="people-status-donut">
        <div className="people-status-donut-chart" role="img" aria-label="Gráfico de rosca das situações de férias">
          <ResponsiveContainer width="100%" height={174}><PieChart><Pie data={charts.status} dataKey="value" nameKey="label" innerRadius={49} outerRadius={72} paddingAngle={2} onClick={row => navigate(statusLink(row))}>{charts.status.map(row => <Cell key={row.id} fill={row.color} />)}</Pie><Tooltip /></PieChart></ResponsiveContainer>
          <div className="people-donut-total" aria-hidden="true"><strong>{charts.status.reduce((sum, row) => sum + row.value, 0)}</strong><span>registros</span></div>
        </div>
        <div className="people-status-legend">{charts.status.map(row => <Link key={row.id} to={statusLink(row)} aria-label={`${row.label}: ${row.value}`}><i style={{ background: row.color }} aria-hidden="true" /><span>{row.label}</span><strong>{row.value}</strong></Link>)}</div>
      </div> : <>
        <div className="people-chart" role="img" aria-label="Gráfico de barras das situações de férias">
          <ResponsiveContainer width="100%" height={235}><BarChart data={charts.status} margin={{ left: -20, right: 10 }}>
            <CartesianGrid strokeDasharray="3 3" vertical={false} /><XAxis dataKey="label" tick={{ fontSize: 11 }} interval={0} /><YAxis allowDecimals={false} /><Tooltip />
            <Bar dataKey="value" name="Registros" radius={[7, 7, 0, 0]} onClick={row => navigate(statusLink(row))}>{charts.status.map(row => <Cell key={row.id} fill={row.color} />)}</Bar>
          </BarChart></ResponsiveContainer>
        </div>
        <div className="people-chart-links">{charts.status.map(row => <Link key={row.id} to={statusLink(row)}>{row.label}: <b>{row.value}</b></Link>)}</div>
      </>}
    </PeoplePanel>
    <PeoplePanel title={heading('Equipe por célula', 'team_cells')} description="Lotação no cadastro atual" actions={dashboard && <ChartModes label="Visual da equipe por célula" value={cellMode} onChange={setCellMode} options={[["bars", "Barras"], ["pie", "Pizza"]]} />}>
      {cellMode === 'bars' ? <HorizontalBars rows={cellRows} href={cellLink} cells label="Gráfico de barras da equipe por célula" /> : <>
        <div className="people-chart" role="img" aria-label="Gráfico de pizza da equipe por célula">
          {!charts.cells.length ? <p className="p-5">Sem colaboradores ativos neste recorte.</p> : <ResponsiveContainer width="100%" height={dashboard ? 195 : 235}><PieChart>
            <Pie data={charts.cells} dataKey="value" nameKey="label" innerRadius={dashboard ? 44 : 54} outerRadius={dashboard ? 68 : 85} paddingAngle={3} onClick={row => cellLink(row) && navigate(cellLink(row))}>
              {charts.cells.map((row, i) => <Cell key={row.label} fill={COLORS[i % COLORS.length]} />)}
            </Pie><Tooltip /><Legend iconType="circle" wrapperStyle={{ fontSize: 11 }} />
          </PieChart></ResponsiveContainer>}
        </div>
        <div className="people-chart-links">{charts.cells.map(row => cellLink(row) ? <Link key={row.label} to={cellLink(row)}>{row.label}: <b>{row.value}</b></Link> : <span key={row.label}>{row.label}: <b>{row.value}</b> · cadastro de RH</span>)}</div>
      </>}
    </PeoplePanel>
    <PeoplePanel title={heading('Férias ao longo dos meses', 'vacation_months')} description="Pessoas por mês · planejamento e registros confirmados" actions={dashboard && <ChartModes label="Visual das férias por mês" value={monthMode} onChange={setMonthMode} options={[["bars", "Colunas"], ["line", "Linha"]]} />}>
      <div className="people-chart" role="img" aria-label={monthMode === 'line' ? 'Gráfico de linha de férias por mês' : 'Gráfico de colunas de férias por mês'}>
        <ResponsiveContainer width="100%" height={dashboard ? 185 : 235}><MonthlyChart data={charts.months} margin={{ top: 18, left: -25, right: 12 }} onClick={event => event?.activePayload?.[0]?.payload && navigate(monthLink(event.activePayload[0].payload))}>
          <CartesianGrid strokeDasharray="3 3" vertical={false} /><XAxis dataKey="label" tick={{ fontSize: 10 }} tickLine={false} /><YAxis allowDecimals={false} tick={{ fontSize: 10 }} axisLine={false} tickLine={false} /><Tooltip /><Legend wrapperStyle={{ fontSize: 10 }} iconType="square" />
          {monthMode === 'line' ? <>
            <Line type="monotone" dataKey="planned" name="Planejadas / em análise" stroke="#f59e0b" strokeWidth={2.5} dot={{ r: 3 }} />
            <Line type="monotone" dataKey="confirmed" name="Confirmadas / histórico" stroke="#2563eb" strokeWidth={2.5} dot={{ r: 3 }} />
          </> : <>
            <Bar dataKey="planned" name="Planejadas / em análise" fill="#f59e0b" radius={[4, 4, 0, 0]} maxBarSize={24}><LabelList dataKey="planned" position="top" fill="#b45309" fontSize={10} /></Bar>
            <Bar dataKey="confirmed" name="Confirmadas / histórico" fill="#2563eb" radius={[4, 4, 0, 0]} maxBarSize={24}><LabelList dataKey="confirmed" position="top" fill="#1d4ed8" fontSize={10} /></Bar>
          </>}
        </MonthlyChart></ResponsiveContainer>
      </div>
      <div className="people-chart-links">{charts.months.map(row => <Link key={row.from} to={monthLink(row)}>{row.label}: <b>{row.planned}</b> planejadas · <b>{row.confirmed}</b> confirmadas</Link>)}</div>
    </PeoplePanel>
  </section>;
}
