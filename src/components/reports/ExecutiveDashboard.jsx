import { isAuditedCompletionEntry } from '@/lib/productionMetrics';
import { Package, Target, Gauge, Clock, CheckCircle2, Info } from 'lucide-react';
import { formatMetric } from '@/lib/operationalAnalysis';
import { flowTotalNote } from '@/lib/flowTotals';
import { useId } from 'react';
import { Link } from 'react-router-dom';
import './referenceReports.css';

const styles = {
  produced: { icon: Package, tone: 'green' }, target: { icon: Target, tone: 'blue' },
  attainment: { icon: Gauge, tone: 'violet' }, downtime: { icon: Clock, tone: 'amber' },
};

/** The same coverage disclosure can sit beside the dashboard controls. */
export function ExecutiveGoalCoverage({ analysis }) {
  if (!analysis?.goalCoverage) return null;
  const unavailable = analysis.status !== 'ready';
  const hasExternal = analysis.entries?.some(isAuditedCompletionEntry);
  return <details className="report-support-context executive-kpi-coverage"><summary>{unavailable || analysis.goalCoverage.linked < analysis.goalCoverage.groups ? <Info aria-hidden="true" /> : <CheckCircle2 aria-hidden="true" />}{unavailable ? 'Base aguardando confirmação' : `${analysis.goalCoverage.linked}/${analysis.goalCoverage.groups} grupos com meta compatível`}</summary><div className="space-y-2 pt-3 text-xs text-muted-foreground"><p>{analysis.goalCoverage.inherited} meta(s) herdadas do cadastro vigente. Confira os vínculos no cadastro de metas.</p>{analysis.units.map(unit => <p key={unit.key}>{unit.unitLabel}: {unit.attainment == null ? 'Sem base comparável completa.' : unit.attainment >= 100 ? `${formatMetric(Math.max(0, unit.produced - unit.target))} acima da meta.` : `Restam ${formatMetric(unit.gap)} para a meta.`}</p>)}{hasExternal && <p>Somente as paradas dos apontamentos. Baixas confirmadas não informam paradas.</p>}</div></details>;
}

// Keeps the sparkline slot visible while the seven-day history is still loading.
function TrendPlaceholder({ label }) {
  return <svg className="production-kpi-sparkline production-kpi-sparkline-loading" viewBox="0 0 100 38" role="img"
    aria-label={`${label}: carregando os últimos 7 dias`} data-testid="kpi-sparkline-loading">
    <path d="M2 27 L18 22 L34 25 L50 17 L66 21 L82 14 L98 18" fill="none" stroke="currentColor" strokeWidth={2.1}
      strokeLinecap="round" strokeLinejoin="round" strokeDasharray="4 5" />
  </svg>;
}

function ProductionTrend({ values, label }) {
  const gradient = useId();
  if (!values || values.filter(Number.isFinite).length < 2) return null;
  const known = values.filter(Number.isFinite);
  const min = Math.min(...known), max = Math.max(...known);
  const width = 100, height = 38;
  const points = values.map((value, index) => Number.isFinite(value)
    ? [2 + index * 96 / (values.length - 1), max === min ? 21 : 32 - (value - min) * 26 / (max - min)]
    : null);
  const path = points.map((point, index) => point ? `${points[index - 1] ? 'L' : 'M'}${point.join(' ')}` : '').join(' ');
  const area = points.map((point, index) => {
    if (!point) return '';
    const start = !points[index - 1] ? `M${point[0]} 37` : '';
    return `${start}L${point.join(' ')}${!points[index + 1] ? `L${point[0]} 37Z` : ''}`;
  }).join(' ');
  return <svg className="production-kpi-sparkline" viewBox={`0 0 ${width} ${height}`} role="img"
    aria-label={`${label}, últimos ${values.length} dias: ${values.map(value => Number.isFinite(value) ? formatMetric(value) : 'sem base').join(', ')}`}>
    <defs>
      <linearGradient id={`${gradient}-area`} x1="0" x2="0" y1="0" y2="1">
        <stop offset="0" stopColor="currentColor" stopOpacity=".24" />
        <stop offset="1" stopColor="currentColor" stopOpacity=".08" />
      </linearGradient>
      <linearGradient id={`${gradient}-line`} gradientUnits="userSpaceOnUse" x1="0" x2="100">
        <stop offset="0" stopColor="currentColor" stopOpacity=".72" />
        <stop offset="1" stopColor="currentColor" />
      </linearGradient>
    </defs>
    <path d={area} fill={`url(#${gradient}-area)`} />
    <path d={path} fill="none" stroke={`url(#${gradient}-line)`} strokeWidth={2.1} strokeLinecap="round" strokeLinejoin="round" />
    {points.map((point, index) => point && !points[index - 1] && !points[index + 1]
      ? <circle key={index} cx={point[0]} cy={point[1]} r="2" fill="currentColor" /> : null)}
  </svg>;
}

export default function ExecutiveDashboard({ analysis, showCoverage = true, compact = false, trend, trendLoading = false, periodMode, goalHref }) {
  if (!analysis) return null;
  const linked = Boolean(analysis.goalCoverage);
  const unavailable = linked && analysis.status !== 'ready';
  const hasExternal = analysis.entries?.some(isAuditedCompletionEntry);
  const unit = analysis.units[0];
  const totalStage = analysis.units.find(row => row.totalStage)?.totalStage;
  const unitLabel = unit?.unitLabel ? unit.unitLabel[0].toUpperCase() + unit.unitLabel.slice(1) : '';
  const periodLabel = periodMode === 'day' ? 'no dia' : 'no período';
  const targetLabel = { sheets: 'Chapas planejadas', pieces: 'Peças planejadas', covers: 'Capas planejadas', volumes: 'Volumes planejados', meters: 'Metros planejados' }[unit?.key];
  const gapNote = unit?.gap == null ? '' : unit.gap > 0
    ? `${formatMetric(unit.gap)} ${unit.unitLabel} para a meta`
    : 'Meta alcançada';
  const compactNotes = {
    produced: hasExternal ? 'Apontamentos e baixas confirmadas' : unitLabel && `${unitLabel} ${periodLabel}`,
    target: targetLabel,
    attainment: gapNote,
    downtime: `${formatMetric(analysis.recordCount)} ${analysis.recordCount === 1 ? 'apontamento' : 'apontamentos'} ${periodLabel}`,
  };
  const cards = [
    { label: hasExternal ? 'Volume registrado' : 'Produção registrada', field: 'produced', note: hasExternal ? 'Apontamentos e baixas confirmadas. Operações por célula; a mesma peça pode concluir várias etapas.' : linked ? 'Somente a unidade medida; sem conversões presumidas.' : 'Volume de operações por unidade.' },
    { label: linked ? 'Meta vigente do período' : 'Meta do recorte', field: 'target', note: linked ? 'Uma meta por dia, célula e turno. Cadastro vigente.' : 'Soma das metas lançadas.' },
    { label: 'Atingimento da meta', field: 'attainment', note: 'Avanço sobre a meta integral do período. Não é OEE.' },
    { label: 'Paradas registradas', field: 'downtime', note: 'Minutos apontados; não é tempo de máquina disponível.' },
  ];
  return <section aria-label="Indicadores de produção e metas" className={`executive-kpis report-executive${compact ? ' production-kpis-compact' : ''}`} data-testid="executive-kpis">
    <div className="report-four-metrics">
      {cards.map(({ label, field, note }) => {
        const { icon: Icon, tone } = styles[field];
        return <article key={field} className="executive-kpi report-executive-card" data-kpi={field} data-tone={tone}>
          <div className="report-executive-title"><h2 className="executive-kpi-label">{label}</h2><span className="report-metric-icon"><Icon aria-hidden="true" /></span></div>
          {field === 'downtime' ? <div><p className="executive-kpi-value" data-empty={analysis.downtime == null}>{analysis.downtime == null ? '—' : formatMetric(analysis.downtime)}<span>min</span></p><p className="report-metric-unit">{analysis.downtime == null && analysis.recordCount > 0 ? 'Duração não informada' : `${analysis.recordCount.toLocaleString('pt-BR')} apontamento(s) válidos`}</p></div>
          : analysis.units.length ? <div className="report-executive-values">{analysis.units.map(unit => {
            const waiting = unavailable && field !== 'produced';
            const value = waiting ? null : unit[field];
            const missingMeasurement = field === 'produced' && unit.measurementPending > 0 && !unit.count;
            const empty = !waiting && !missingMeasurement && value == null;
            const caption = waiting ? analysis.status === 'loading' ? 'Carregando' : 'Indisponível' : missingMeasurement ? 'A medir' : empty ? '—' : formatMetric(value);
            const noGoal = empty && unit.target == null;
            const met = field === 'attainment' && value != null && value >= 100;
            return <div key={unit.key}>
              <p className="executive-kpi-value" data-unavailable={waiting || missingMeasurement} data-empty={empty}>{caption}{field === 'attainment' && value != null && <span>%</span>}</p>
              <p className="report-metric-unit">{unit.unitLabel}{unit.totalStage && ` · última etapa: ${unit.totalStage}`}{met && ' · Meta alcançada'}</p>
              {field === 'attainment' && value != null && <div role="progressbar" aria-label={`Avanço da meta em ${unit.unitLabel}`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.max(0, Math.min(100, value))} aria-valuetext={`${formatMetric(value)}% da meta`} className="report-metric-progress"><span style={{ width: `${Math.max(0, Math.min(100, value))}%` }} /></div>}
              {field === 'attainment' && value == null && <p className="report-metric-warning">{waiting ? '' : unit.measurementPending ? 'Medição parcial: falta conferir a base completa' : unit.unassignedShiftCount ? 'Baixa sem turno informado: volume exibido, atingimento sem base' : noGoal ? 'Sem meta para comparar' : !unit.count ? 'Aguardando apontamentos' : 'Confira o vínculo com as metas'}</p>}
              {field === 'target' && noGoal && <p className="report-metric-warning report-metric-action">Meta não cadastrada{goalHref && <> · <Link to={goalHref}>Cadastrar meta</Link></>}</p>}
            </div>;
          })}</div> : <p className="report-metric-warning">{unavailable ? analysis.status === 'loading' ? 'Carregando base' : 'Base indisponível' : 'Sem registros'}</p>}
          <p className="executive-kpi-note">{compact ? compactNotes[field] || (field === 'attainment' ? '' : note) : note}</p>
          {compact && (trendLoading && !trend ? <TrendPlaceholder label={label} /> : <ProductionTrend values={trend?.[field]} label={label} />)}
        </article>;
      })}
    </div>
    {totalStage && <p className="mt-2 text-pretty text-xs text-muted-foreground">{flowTotalNote(totalStage)}</p>}
    {showCoverage && <ExecutiveGoalCoverage analysis={analysis} />}
  </section>;
}
