import { useMemo } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ResponsiveContainer, BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, PieChart, Pie, Cell, LineChart, Line, Legend } from 'recharts';
import { buildPeopleVisualizations } from '@/lib/peopleVisualizations';
import { PeoplePanel } from './PeopleShared';

const COLORS = ['#2563eb', '#10b981', '#f59e0b', '#8b5cf6', '#06b6d4', '#64748b'];
export default function PeopleCharts({ data, filters, buildOriginUrl }) {
  const navigate = useNavigate();
  const charts = useMemo(() => buildPeopleVisualizations(data, filters), [data, filters.from, filters.to, filters.employee, filters.cells, filters.shifts]);
  if (!data.permissions?.manage_hr_records) return null;
  const statusLink = (row) => buildOriginUrl('/ferias', { detail: '', tab: row.id === 'draft' ? 'planning' : row.id === 'requested' ? 'requests' : row.id === 'completed' ? 'history' : 'approved' });
  const monthLink = row => buildOriginUrl('/pessoas-capacidade', { detail: 'outside', window: '', from: row.from, to: row.to });
  return <section className="people-charts-grid" aria-label="Gráficos de pessoas e férias">
    <PeoplePanel title="Férias por situação" description="Registros no período selecionado · medição de cadastro">
      <div className="people-chart" role="img" aria-label="Gráfico de barras das situações de férias">
        <ResponsiveContainer width="100%" height={235}><BarChart data={charts.status} margin={{ left: -20, right: 10 }}>
          <CartesianGrid strokeDasharray="3 3" vertical={false} /><XAxis dataKey="label" tick={{ fontSize: 11 }} interval={0} /><YAxis allowDecimals={false} /><Tooltip />
          <Bar dataKey="value" name="Registros" radius={[7, 7, 0, 0]} onClick={r => navigate(statusLink(r))}>{charts.status.map(r => <Cell key={r.id} fill={r.color} />)}</Bar>
        </BarChart></ResponsiveContainer>
      </div>
      <div className="people-chart-links">{charts.status.map(r => <Link key={r.id} to={statusLink(r)}>{r.label}: <b>{r.value}</b></Link>)}</div>
    </PeoplePanel>
    <PeoplePanel title="Equipe por célula" description="Colaboradores ativos e sua lotação no cadastro atual">
      <div className="people-chart" role="img" aria-label="Gráfico de pizza da equipe por célula">
        {!charts.cells.length ? <p className="p-5">Sem colaboradores ativos neste recorte.</p> : <ResponsiveContainer width="100%" height={235}><PieChart>
          <Pie data={charts.cells} dataKey="value" nameKey="label" innerRadius={54} outerRadius={85} paddingAngle={3} onClick={r => r.cellId && navigate(buildOriginUrl('/pessoas-capacidade', { cell: r.cellId, detail: 'registered_people' }))}>
            {charts.cells.map((r, i) => <Cell key={r.label} fill={COLORS[i % COLORS.length]} />)}
          </Pie><Tooltip /><Legend iconType="circle" wrapperStyle={{ fontSize: 11 }} />
        </PieChart></ResponsiveContainer>}
      </div>
      <div className="people-chart-links">{charts.cells.map(r => r.cellId ? <Link key={r.label} to={buildOriginUrl('/pessoas-capacidade', { cell: r.cellId, detail: 'registered_people' })}>{r.label}: <b>{r.value}</b></Link> : <span key={r.label}>{r.label}: <b>{r.value}</b> · cadastro de RH</span>)}</div>
    </PeoplePanel>
    <PeoplePanel title="Férias ao longo dos meses" description="Pessoas distintas por mês · planejamento e registros confirmados">
      <div className="people-chart" role="img" aria-label="Gráfico de linha de férias por mês">
        <ResponsiveContainer width="100%" height={235}><LineChart data={charts.months} margin={{ left: -20, right: 15 }} onClick={e => e?.activePayload?.[0]?.payload && navigate(monthLink(e.activePayload[0].payload))}>
          <CartesianGrid strokeDasharray="3 3" vertical={false} /><XAxis dataKey="label" tick={{ fontSize: 11 }} /><YAxis allowDecimals={false} /><Tooltip /><Legend wrapperStyle={{ fontSize: 11 }} />
          <Line type="monotone" dataKey="planned" name="Planejamento / análise" stroke="#f59e0b" strokeWidth={3} dot={{ r: 4 }} />
          <Line type="monotone" dataKey="confirmed" name="Confirmadas / histórico" stroke="#2563eb" strokeWidth={3} dot={{ r: 4 }} />
        </LineChart></ResponsiveContainer>
      </div>
      <div className="people-chart-links">{charts.months.map(r => <Link key={r.from} to={monthLink(r)}>{r.label}: <b>{r.planned}</b> planejadas · <b>{r.confirmed}</b> confirmadas</Link>)}</div>
    </PeoplePanel>
  </section>;
}
