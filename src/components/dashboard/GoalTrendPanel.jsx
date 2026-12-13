import { Link } from 'react-router-dom';
import { formatMetric } from '@/lib/operationalAnalysis';
import './goalTrendPanel.css';

const WEEKDAYS = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb'];
const weekday = (date) => WEEKDAYS[new Date(`${date}T12:00:00`).getDay()];

/**
 * Produção × meta dos últimos 7 dias, a partir da mesma série dos minigráficos
 * (metas vigentes de cada dia). A meta de cada dia aparece como um traço
 * tracejado sobre a barra; dia sem meta não ganha meta inventada.
 */
export default function GoalTrendPanel({ days = [], unitLabel = '', loading = false, goalHref }) {
  const known = days.filter(day => Number.isFinite(day.produced) || Number.isFinite(day.target));
  const top = Math.max(1, ...days.map(day => Math.max(day.produced || 0, day.target || 0)));
  const step = top <= 4 ? 1 : Math.ceil(top / 4);
  const max = Math.max(step * Math.ceil(top / step), 1);
  const ticks = Array.from({ length: Math.round(max / step) + 1 }, (_, index) => max - index * step);
  const hasTargets = days.some(day => Number.isFinite(day.target) && day.target > 0);
  const last = days.length - 1;
  const summary = days.map(day => `${day.label}: ${Number.isFinite(day.produced) ? formatMetric(day.produced) : 'sem registro'}${Number.isFinite(day.target) ? ` de ${formatMetric(day.target)}` : ''}`).join('; ');
  return <section className="goal-trend-panel" aria-label="Produção e meta dos últimos 7 dias" data-testid="goal-trend-panel">
    <header className="goal-trend-header">
      <div><h2>Produção × meta · últimos 7 dias</h2><p>{unitLabel ? `${unitLabel[0].toUpperCase()}${unitLabel.slice(1)} confirmadas por dia` : 'Volume confirmado por dia'} · metas vigentes de cada dia</p></div>
      <ul className="goal-trend-legend" aria-hidden="true"><li><span className="goal-trend-swatch" />Produzido</li><li><span className="goal-trend-dash" />Meta</li></ul>
    </header>
    {loading && !known.length ? <p className="goal-trend-empty" role="status">Carregando os últimos 7 dias…</p> : <>
      <div className="goal-trend-chart" role="img" aria-label={`Produção por dia: ${summary}`}>
        <div className="goal-trend-axis" aria-hidden="true">{ticks.map(tick => <span key={tick}>{formatMetric(tick)}</span>)}</div>
        <div className="goal-trend-plot" style={{ '--goal-trend-rows': ticks.length - 1 }}>
          {days.map((day, index) => {
            const produced = Number.isFinite(day.produced) ? day.produced : null;
            const target = Number.isFinite(day.target) && day.target > 0 ? day.target : null;
            const met = produced != null && target != null && produced >= target;
            return <div key={day.date} className="goal-trend-column" data-today={index === last} data-met={met} title={`${day.label}: ${produced == null ? 'sem registro' : formatMetric(produced)}${target ? ` de ${formatMetric(target)}` : ' · sem meta'}`}>
              {produced ? <div className="goal-trend-bar" style={{ height: `${Math.max(2, produced / max * 100)}%` }}>{index === last && <strong>{formatMetric(produced)}</strong>}</div> : <div className="goal-trend-bar goal-trend-bar-empty" />}
              {target != null && <span className="goal-trend-target" style={{ bottom: `${Math.min(100, target / max * 100)}%` }} />}
            </div>;
          })}
        </div>
      </div>
      <div className="goal-trend-days" aria-hidden="true">{days.map((day, index) => index === last ? <strong key={day.date}>hoje</strong> : <span key={day.date}>{weekday(day.date)} {day.label.slice(0, 2)}</span>)}</div>
      {!hasTargets && <p className="goal-trend-callout"><span><strong>Nenhuma meta {unitLabel ? `de ${unitLabel} ` : ''}na semana.</strong> Com meta cadastrada, o traço tracejado aparece e o atingimento é calculado.</span>{goalHref && <Link to={goalHref}>Cadastrar metas</Link>}</p>}
    </>}
  </section>;
}
