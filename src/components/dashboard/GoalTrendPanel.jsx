import { formatMetric } from '@/lib/operationalAnalysis';
import './goalTrendPanel.css';

const WEEKDAYS = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb'];
const weekday = (date) => WEEKDAYS[new Date(`${date}T12:00:00`).getDay()];

/**
 * Produção × meta dos últimos 7 dias, a partir da mesma série dos minigráficos
 * (metas vigentes de cada dia). A meta de cada dia aparece como um traço
 * tracejado sobre a barra; dia sem meta não ganha meta inventada. O aviso de
 * meta ausente já está no card de meta, então aqui fica só na legenda.
 */
export default function GoalTrendPanel({ days = [], unitLabel = '', loading = false, error = false }) {
  const known = days.filter(day => Number.isFinite(day.produced) || Number.isFinite(day.target));
  const top = Math.max(1, ...days.map(day => Math.max(day.produced || 0, day.target || 0)));
  const step = top <= 4 ? 1 : Math.ceil(top / 4);
  const max = Math.max(step * Math.ceil(top / step), 1);
  const ticks = Array.from({ length: Math.round(max / step) + 1 }, (_, index) => max - index * step);
  const hasTargets = days.some(day => Number.isFinite(day.target) && day.target > 0);
  const last = days.length - 1;
  const unit = unitLabel ? `${unitLabel} por dia` : 'volume por dia';
  const summary = days.map(day => `${day.label}: ${Number.isFinite(day.produced) ? formatMetric(day.produced) : 'sem registro'}${Number.isFinite(day.target) ? ` de ${formatMetric(day.target)}` : ''}`).join('; ');
  return <section className="goal-trend-panel" aria-label="Produção e meta dos últimos 7 dias" data-testid="goal-trend-panel">
    <header className="goal-trend-header">
      <div><h3>Produção × meta · 7 dias</h3><p>{unit}</p></div>
      <ul className="goal-trend-legend"><li><span className="goal-trend-swatch" aria-hidden="true" />Produzido</li><li data-missing={!hasTargets}><span className="goal-trend-dash" aria-hidden="true" />{hasTargets ? 'Meta' : 'Meta não cadastrada'}</li></ul>
    </header>
    {error ? <p className="goal-trend-empty" role="status">Não foi possível carregar os últimos 7 dias.</p>
      : loading && !known.length ? <p className="goal-trend-empty" role="status">Carregando os últimos 7 dias…</p> : <div className="goal-trend-body">
      <div className="goal-trend-chart" role="img" aria-label={`Produção por dia: ${summary}`}>
        <div className="goal-trend-axis" aria-hidden="true">{ticks.map(tick => <span key={tick}>{formatMetric(tick)}</span>)}</div>
        <div className="goal-trend-plot" style={{ '--goal-trend-rows': ticks.length - 1 }}>
          {days.map((day, index) => {
            const produced = Number.isFinite(day.produced) ? day.produced : null;
            const target = Number.isFinite(day.target) && day.target > 0 ? day.target : null;
            const met = produced != null && target != null && produced >= target;
            const label = produced && (index === last || target != null)
              ? target != null ? `${formatMetric(Math.round(produced / target * 100))}%` : formatMetric(produced) : null;
            return <div key={day.date} className="goal-trend-column" data-today={index === last} data-met={met}
              title={`${day.label}: ${produced == null ? 'sem registro' : formatMetric(produced)}${target ? ` de ${formatMetric(target)}` : ' · sem meta'}`}>
              {produced ? <div className="goal-trend-bar" style={{ height: `${Math.max(2, produced / max * 100)}%` }}>{label && <strong>{label}</strong>}</div> : <div className="goal-trend-bar goal-trend-bar-empty" />}
              {target != null && <span className="goal-trend-target" style={{ bottom: `${Math.min(100, target / max * 100)}%` }} />}
            </div>;
          })}
        </div>
      </div>
      <div className="goal-trend-days" aria-hidden="true">{days.map((day, index) => index === last ? <strong key={day.date}>hoje</strong> : <span key={day.date}>{weekday(day.date)} {day.label.slice(0, 2)}</span>)}</div>
    </div>}
  </section>;
}
