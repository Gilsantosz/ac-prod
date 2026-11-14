import { useId, useMemo, useState } from 'react';
import { Activity, Box, CheckCircle2, Percent, Target, AlertTriangle, Info } from 'lucide-react';
import { ResponsiveContainer, ComposedChart, Line, XAxis, YAxis, CartesianGrid, Tooltip } from 'recharts';
import { ReferenceMetric } from '@/components/design/ReferencePage';
import ChartGradientStops from '@/components/ui/ChartGradientStops';

const number = value => Number(value).toLocaleString('pt-BR', { maximumFractionDigits: 3 });
const percent = value => Number(value).toLocaleString('pt-BR', { style: 'percent', maximumFractionDigits: 2 });

export default function QualityControlCharts({ metrics = {}, loading = false, unavailable = false }) {
  const [chart, setChart] = useState('p');
  const observedId = `quality-observed-${useId().replace(/:/g, '')}`;
  const rows = metrics.pChartData || [];
  const sampled = rows.filter(row => Number(row.sampleSize) > 0);
  const inspected = sampled.reduce((sum, row) => sum + Number(row.sampleSize), 0);
  const rejected = sampled.reduce((sum, row) => sum + Number(row.rejected || 0), 0);
  const isP = chart === 'p';
  const chartData = useMemo(() => rows.map(row => ({
    ...row,
    value: isP ? row.p : row.u,
    mean: isP ? row.pBar : row.uBar,
    upper: isP ? row.ucl : row.uclU,
    lower: isP ? row.lcl : row.lclU,
  })), [rows, isP]);
  const measured = chartData.filter(row => Number(row.sampleSize) > 0);
  const exceptions = measured.filter(row => row.value > row.upper || row.value < row.lower).length;
  const formatValue = isP ? percent : number;
  const noValue = loading || unavailable;
  const labelLimit = key => {
    const limits = measured.map(row => Number(row[key])).filter(Number.isFinite);
    if (!limits.length) return '—';
    return limits.every(value => Math.abs(value - limits[0]) < 0.00000001) ? formatValue(limits[0]) : 'variável por amostra';
  };

  return <section className="quality-spc" aria-label="Cartas de controle estatístico">
    <div className="quality-spc-metrics">
      <ReferenceMetric icon={Box} label="Total inspecionado" value={noValue ? '—' : number(inspected)} unit="unidades" caption="Leituras aprovadas e reprovadas no período." tone="blue" />
      <ReferenceMetric icon={AlertTriangle} label="Total rejeitado" value={noValue ? '—' : number(rejected)} unit="unidades" caption="Quantidade reprovada nas leituras." tone="rose" />
      <ReferenceMetric icon={Percent} label="Proporção rejeitada (p)" value={!noValue && inspected ? percent(rejected / inspected) : '—'} caption="Média ponderada pelo tamanho das amostras." tone="purple" />
      <ReferenceMetric icon={Target} label="Meta de rejeição" value="Não definida" caption="Meta não informada na fonte de qualidade." tone="green" />
    </div>
    <div className="quality-chart-panel">
      <div className="quality-chart-heading">
        <div><h2>Carta de Controle {chart}</h2><p>{isP ? 'Proporção de unidades não conformes' : 'Ocorrências de defeitos por unidade avaliada'}</p></div>
      <div className="quality-chart-legend" aria-label="Legenda da carta">
        <span><i data-series="observed" />{isP ? 'Proporção rejeitada (p)' : 'Defeitos por unidade (u)'}</span>
        <span><i data-series="mean" />Média ({isP ? 'p̄' : 'ū'}) = {labelLimit('mean')}</span>
        <span><i data-series="upper" />UCL = {labelLimit('upper')}</span>
        <span><i data-series="lower" />LCL = {labelLimit('lower')}</span>
      </div>
      </div>
      {loading ? <p role="status" className="quality-empty">Calculando as amostras do período...</p>
        : unavailable ? <p className="quality-empty">Corrija os filtros ou tente carregar os indicadores novamente.</p>
        : !sampled.length ? <div className="quality-plot-empty"><div><Activity /><strong>Sem amostras neste período</strong><p>Não há leituras aprovadas ou reprovadas no período para calcular esta carta.</p></div></div>
        : <div className="quality-control-chart" role="img" aria-label={`Carta ${chart} com ${sampled.length} amostras e ${exceptions} pontos fora dos limites`}>
          <ResponsiveContainer width="100%" height="100%">
            <ComposedChart data={chartData} margin={{ top: 20, right: 20, bottom: 8, left: 0 }}>
              <defs><ChartGradientStops id={observedId} color="#008bff" viewport /></defs>
              <CartesianGrid stroke="hsl(var(--border))" strokeDasharray="3 3" vertical />
              <XAxis dataKey="date" tickFormatter={date => date.slice(5).split('-').reverse().join('/')} tick={{ fill: 'hsl(var(--muted-foreground))', fontSize: 11 }} axisLine={false} tickLine={false} minTickGap={24} />
              <YAxis domain={[0, 'auto']} tickFormatter={formatValue} tick={{ fill: 'hsl(var(--muted-foreground))', fontSize: 11 }} width={65} axisLine={false} tickLine={false} />
              <Tooltip labelFormatter={date => String(date).split('-').reverse().join('/')} formatter={(value, name) => [formatValue(value), name]} itemStyle={{ color: 'hsl(var(--foreground))' }} contentStyle={{ background: 'hsl(var(--card))', color: 'hsl(var(--foreground))', border: '1px solid hsl(var(--border))', borderRadius: 10, fontSize: 12 }} />
              <Line type="linear" dataKey="upper" name="Limite superior (UCL)" stroke="#f43f5e" strokeWidth={2} strokeDasharray="8 5" dot={false} isAnimationActive={false} connectNulls={false} />
              <Line type="linear" dataKey="lower" name="Limite inferior (LCL)" stroke="#10b981" strokeWidth={2} strokeDasharray="8 5" dot={false} isAnimationActive={false} connectNulls={false} />
              <Line type="linear" dataKey="mean" name={isP ? 'Média (p̄)' : 'Média (ū)'} stroke="#8a9bb5" strokeWidth={2} strokeDasharray="8 5" dot={false} isAnimationActive={false} connectNulls={false} />
              <Line type="linear" dataKey="value" name={isP ? 'Proporção rejeitada (p)' : 'Defeitos por unidade (u)'} stroke={`url(#${observedId})`} strokeWidth={2.5} dot={{ r: 3.5, fill: 'hsl(var(--card))', stroke: '#008bff', strokeWidth: 2 }} activeDot={{ r: 5, fill: '#008bff' }} isAnimationActive={false} connectNulls={false} />
            </ComposedChart>
          </ResponsiveContainer>
        </div>}
        <div className="quality-chart-switch" role="group" aria-label="Tipo de carta estatística">
          <button type="button" aria-pressed={isP} onClick={() => setChart('p')}>Carta p</button>
          <button type="button" aria-pressed={!isP} onClick={() => setChart('u')}>Carta u</button>
        </div>
      {!noValue && sampled.length > 0 && <div className="quality-chart-footnote"><span className="quality-pill" data-tone={exceptions ? 'amber' : 'green'}>{exceptions ? <AlertTriangle /> : <CheckCircle2 />}{exceptions} ponto(s) fora dos limites</span><p>Limites de 3 desvios padrão, ajustados ao tamanho de cada amostra. Não representam uma meta.</p></div>}
      <details className="quality-sample-details"><summary><Info /> Entender as amostras e consultar os valores</summary>
        <p>As amostras agrupam as quantidades das leituras aprovadas/reprovadas por dia. Uma peça avaliada em várias etapas participa de mais de uma leitura. A carta u relaciona as quantidades das não conformidades com as unidades avaliadas nos mesmos dias e no mesmo recorte. Dias sem leitura não são tratados como rejeição zero. Compare células e condições de inspeção equivalentes.</p>
        <div className="quality-table-scroll"><table><caption>Valores diários usados nas cartas de controle</caption><thead><tr>{['Data', 'Inspecionado', 'Rejeitado', 'Defeitos', 'p', 'u'].map(title => <th key={title}>{title}</th>)}</tr></thead><tbody>{rows.map(row => <tr key={row.date}><td>{row.date.split('-').reverse().join('/')}</td><td>{number(row.sampleSize)}</td><td>{number(row.rejected)}</td><td>{number(row.defects || 0)}</td><td>{row.p == null ? 'Sem amostra' : percent(row.p)}</td><td>{row.u == null ? 'Sem amostra' : number(row.u)}</td></tr>)}</tbody></table></div>
      </details>
    </div>
  </section>;
}
