import { useId, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ResponsiveContainer, BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, PieChart, Pie, Cell, LineChart, Line, Legend, LabelList } from 'recharts';
import { buildPeopleVisualizations } from '@/lib/peopleVisualizations';
import ChartGradientStops from '@/components/ui/ChartGradientStops';
import VisualIcon from '@/components/ui/VisualIcon';
import { CellIcon } from '@/components/daily/DailyTableElements';
import { PeoplePanel } from './PeopleShared';

const COLORS = ['#1686ff','#7be6b7','#ffb11b','#a36be4','#dc58bc','#56b9c4','#9da9b5'];
const tooltipText = { color: 'hsl(var(--foreground))' };
const tooltipSurface = { backgroundColor: 'hsl(var(--card))', borderColor: 'hsl(var(--border))', borderRadius: 8, ...tooltipText };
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
      const color = row.color || '#2563eb';
      const content = <>
        <span className="people-bar-label">{cells && <CellIcon cell={row.label} className="size-6 rounded-md" iconClassName="size-3.5" />}<span title={row.label}>{row.label}</span></span>
        <span className="people-bar-track" aria-hidden="true"><span style={{ width: `${row.value / max * 100}%`, backgroundColor: color,
          backgroundImage: `linear-gradient(90deg, color-mix(in srgb, ${color} 80%, white), color-mix(in srgb, ${color} 83%, black))` }} /></span>
        <strong>{row.value}</strong>
      </>;
      return destination ? <Link key={row.id || row.label} className="people-bar-row" to={destination} aria-label={`${row.label}: ${row.value}`}>{content}</Link>
        : <div key={row.id || row.label} className="people-bar-row" title="Cadastro de RH, sem vínculo a uma célula produtiva">{content}</div>;
    })}
  </div>;
}
export default function PeopleCharts({ data, filters, buildOriginUrl, dashboard = false, reference = false }) {
  const navigate = useNavigate();
  const id = `people-${useId().replace(/:/g, '')}`;
  const [cellMode, setCellMode] = useState(dashboard ? 'bars' : 'pie');
  const [monthMode, setMonthMode] = useState(dashboard ? 'bars' : 'line');
  const charts = useMemo(() => buildPeopleVisualizations(data, filters, { reference }), [data, filters.from, filters.to, filters.employee, filters.operator, filters.cells, filters.shifts, reference]);
  const cellRows = useMemo(() => charts.cells.map((row,index)=>({...row,color:COLORS[index % COLORS.length]})).sort((a, b) => b.value - a.value || a.label.localeCompare(b.label, 'pt-BR')), [charts.cells]);
  if (!data.permissions?.manage_hr_records) return null;
  const statusLink = row => buildOriginUrl('/ferias', { detail: '', tab: row.id === 'draft' ? 'planning' : row.id === 'requested' ? 'requests' : row.id === 'completed' ? 'history' : 'approved' });
  const donutStatus = reference ? charts.referenceStatus : charts.status;
  const donutComplete = donutStatus.every(row => typeof row.value === 'number');
  const donutTotal = donutComplete ? donutStatus.reduce((sum, row) => sum + row.value, 0) : null;
  const donutLink = row => reference ? buildOriginUrl('/pessoas-analise', { detail: 'outside', tab: '', view: '' }) : statusLink(row);
  const cellLink = row => row.cellId ? buildOriginUrl('/pessoas-analise', { cell: row.cellId, detail: 'registered_people' }) : null;
  const monthLink = row => buildOriginUrl('/pessoas-analise', { detail: 'outside', window: '', from: row.from, to: row.to });
  const heading = (text, kind) => dashboard ? <><VisualIcon kind={kind} className="people-chart-title-icon" iconClassName="size-4" /><span>{text}</span></> : text;
  const MonthlyChart = monthMode === 'line' ? LineChart : BarChart;
  const monthlyRows = reference ? charts.referenceMonths : charts.months;
  const monthlySeries = reference ? charts.referenceStatus : [{ id: 'planned', label: 'Planejadas / em análise', color: '#f59e0b' }, { id: 'confirmed', label: 'Confirmadas / histórico', color: '#2563eb' }];
  const isMonthlyLine = monthMode === 'line';
  return <section className="people-charts-grid" aria-label="Gráficos de pessoas e férias">
    <PeoplePanel title={heading('Férias por situação', 'vacation_status')} description="Registros do período · medição de cadastro">
      {dashboard ? <><div className="people-status-donut">
        <div className="people-status-donut-chart" role="img" aria-label="Gráfico de rosca das situações de férias">
          <ResponsiveContainer width="100%" height={160}><PieChart>
            <defs>{donutStatus.map(row => <ChartGradientStops key={row.id} id={`${id}-status-${row.id}`} color={row.color} direction="diagonal" />)}</defs>
            <Pie isAnimationActive={!dashboard} data={donutComplete ? donutStatus : []} dataKey="value" nameKey="label" innerRadius={49} outerRadius={72} paddingAngle={2} onClick={row => navigate(donutLink(row))}>
              {donutStatus.map(row => <Cell key={row.id} fill={`url(#${id}-status-${row.id})`} aria-label={`${row.label}: ${row.value}`} />)}
            </Pie>
            <Tooltip itemStyle={tooltipText} contentStyle={tooltipSurface} />
          </PieChart></ResponsiveContainer>
          <div className="people-donut-total" aria-hidden="true"><strong>{donutTotal ?? '—'}</strong><span>{donutComplete ? 'registros' : 'base pendente'}</span></div>
        </div>
        <div className="people-status-legend">{donutStatus.map(row => <Link key={row.id} to={donutLink(row)} aria-label={`${row.label}: ${row.value ?? 'pendente'}`} title={row.description}><i style={{ background: row.color }} aria-hidden="true" /><span>{row.label}</span><strong>{row.value ?? '—'}</strong>{reference && donutComplete && <small>{donutTotal ? (row.value / donutTotal * 100).toLocaleString('pt-BR', { maximumFractionDigits: 1 }) : '0'}%</small>}</Link>)}</div>
      </div>{reference && <details className="people-reference-status-origins"><summary>Conferir origem e situações</summary><p>Registros de férias e ausências no período civil. Os grupos abrem a evidência completa do recorte. Rascunhos e solicitações permanecem em análise; não são confirmações.</p><div>{charts.referenceVacationDetails.map(row => <Link key={row.id} to={statusLink(row)}>{row.label}: <b>{row.value ?? '—'}</b></Link>)}<Link to={buildOriginUrl('/ausencias', { detail: '', tab: '' })}>Consultar ausências confirmadas e sua origem</Link></div></details>}</> : <>
        <div className="people-chart" role="img" aria-label="Gráfico de barras das situações de férias">
          <ResponsiveContainer width="100%" height={235}><BarChart data={charts.status} margin={{ left: -20, right: 10 }}>
            <defs>{charts.status.map(row => <ChartGradientStops key={row.id} id={`${id}-status-${row.id}`} color={row.color} direction="vertical" />)}</defs>
            <CartesianGrid strokeDasharray="3 3" vertical={false} /><XAxis dataKey="label" tick={{ fontSize: 11 }} interval={0} /><YAxis allowDecimals={false} /><Tooltip itemStyle={tooltipText} contentStyle={tooltipSurface} />
            <Bar isAnimationActive={!dashboard} dataKey="value" name="Registros" radius={[7, 7, 0, 0]} onClick={row => navigate(statusLink(row))}>{charts.status.map(row => <Cell key={row.id} fill={`url(#${id}-status-${row.id})`} />)}</Bar>
          </BarChart></ResponsiveContainer>
        </div>
        <div className="people-chart-links">{charts.status.map(row => <Link key={row.id} to={statusLink(row)}>{row.label}: <b>{row.value}</b></Link>)}</div>
      </>}
    </PeoplePanel>
    <PeoplePanel title={heading('Equipe por célula', 'team_cells')} description="Lotação no cadastro atual" actions={dashboard && <ChartModes label="Visual da equipe por célula" value={cellMode} onChange={setCellMode} options={[["bars", "Barras"], ["pie", "Pizza"]]} />}>
      {cellMode === 'bars' ? <HorizontalBars rows={cellRows} href={cellLink} cells label="Gráfico de barras da equipe por célula" /> : <>
        <div className="people-chart" role="img" aria-label="Gráfico de pizza da equipe por célula">
          {!charts.cells.length ? <p className="p-5">Sem colaboradores ativos neste recorte.</p> : <ResponsiveContainer width="100%" height={dashboard ? 195 : 235}><PieChart>
            <defs>{charts.cells.map((row, i) => <ChartGradientStops key={row.label} id={`${id}-cell-${i}`} color={COLORS[i % COLORS.length]} direction="diagonal" />)}</defs>
            <Pie isAnimationActive={!dashboard} data={charts.cells} dataKey="value" nameKey="label" innerRadius={dashboard ? 44 : 54} outerRadius={dashboard ? 68 : 85} paddingAngle={3} onClick={row => cellLink(row) && navigate(cellLink(row))}>
              {charts.cells.map((row, i) => <Cell key={row.label} fill={`url(#${id}-cell-${i})`} aria-label={`${row.label}: ${row.value}`} />)}
            </Pie><Tooltip itemStyle={tooltipText} contentStyle={tooltipSurface} /><Legend iconType="circle" wrapperStyle={{ fontSize: 11 }} payload={charts.cells.map((row, i) => ({ id: row.label, value: row.label, type: 'circle', color: COLORS[i % COLORS.length] }))} />
          </PieChart></ResponsiveContainer>}
        </div>
        <div className="people-chart-links">{charts.cells.map(row => cellLink(row) ? <Link key={row.label} to={cellLink(row)}>{row.label}: <b>{row.value}</b></Link> : <span key={row.label}>{row.label}: <b>{row.value}</b> · cadastro de RH</span>)}</div>
      </>}
    </PeoplePanel>
    <PeoplePanel title={heading('Férias ao longo dos meses', 'vacation_months')} description={reference ? 'Registros por mês · mesmos critérios do resumo e da rosca' : 'Pessoas por mês · planejamento e registros confirmados'} actions={dashboard && <ChartModes label="Visual das férias por mês" value={monthMode} onChange={setMonthMode} options={[["bars", "Colunas"], ["line", "Linha"]]} />}>
      {reference && monthlyRows.some(row => monthlySeries.some(series => row[series.id] == null)) && <p role="status" className="px-3 text-xs text-muted-foreground">Série mensal com origem pendente; lacunas não significam zero.</p>}
      <div className="people-chart" role="img" aria-label={monthMode === 'line' ? 'Gráfico de linha de férias por mês' : 'Gráfico de colunas de férias por mês'}>
        <ResponsiveContainer width="100%" height={dashboard ? 160 : 235}><MonthlyChart data={monthlyRows} margin={{ top: 18, left: -25, right: 12 }} onClick={event => event?.activePayload?.[0]?.payload && navigate(monthLink(event.activePayload[0].payload))}>
          <defs>{monthlySeries.map(series => <ChartGradientStops key={series.id} id={`${id}-month-${series.id}`} color={series.color} direction={isMonthlyLine ? 'horizontal' : 'vertical'} viewport={isMonthlyLine} />)}</defs>
          <CartesianGrid strokeDasharray="3 3" vertical={false} /><XAxis dataKey="label" tick={{ fontSize: 10 }} tickLine={false} /><YAxis allowDecimals={false} tick={{ fontSize: 10 }} axisLine={false} tickLine={false} /><Tooltip itemStyle={tooltipText} contentStyle={tooltipSurface} /><Legend verticalAlign={dashboard ? "top" : "bottom"} wrapperStyle={{ fontSize: 10 }} iconType="square" payload={monthlySeries.map(series => ({ id: series.id, value: series.label, type: 'square', color: series.color }))} />
          {monthlySeries.map(series => isMonthlyLine
            ? <Line key={series.id} isAnimationActive={!dashboard} type="monotone" dataKey={series.id} name={series.label} stroke={`url(#${id}-month-${series.id})`} strokeWidth={2.5} dot={{ r: 3, stroke: series.color }} />
            : <Bar key={series.id} isAnimationActive={!dashboard} stackId={dashboard ? 'vacations' : undefined} dataKey={series.id} name={series.label} fill={`url(#${id}-month-${series.id})`} radius={[4, 4, 0, 0]} maxBarSize={24}><LabelList dataKey={series.id} position="top" fill={series.color} fontSize={10} /></Bar>)}
        </MonthlyChart></ResponsiveContainer>
      </div>
      <div className="people-chart-links">{monthlyRows.map(row => <Link key={row.from} to={monthLink(row)}>{row.label}: {reference ? <><b>{row.confirmed ?? '—'}</b> confirmadas · <b>{row.review ?? '—'}</b> em análise · <b>{row.unavailable ?? '—'}</b> indisponíveis</> : <><b>{row.planned}</b> planejadas · <b>{row.confirmed}</b> confirmadas</>}</Link>)}</div>
      {reference && <details className="people-reference-status-origins"><summary>Conferir contagem mensal e origem</summary><p>Mesmos grupos e registros do resumo e da rosca. Um registro que atravessa meses aparece em cada mês intersectado; os meses não devem ser somados para obter o total do período. Origem desconhecida fica pendente.</p><p>Série detalhada anterior, por pessoas distintas em cada mês:</p><div>{charts.months.map(row=><Link key={row.from} to={monthLink(row)}>{row.label}: {row.planned} planejadas / em análise · {row.confirmed} confirmadas / histórico</Link>)}</div></details>}
    </PeoplePanel>
  </section>;
}
