import { formatMetric } from '@/lib/operationalAnalysis';
const COLORS = ['#168df8', '#b456f0', '#ed52bc', '#13b77c', '#f28b28', '#b99c0e', '#17adc6'];
export default function ReportCellMetrics({ byCell = [] }) {
  return <section aria-label="Indicadores por célula" className="report-cell-metrics">{byCell.map(({ cell, series }, index) => {
    const produced = series.reduce((sum, item) => sum + (Number(item.produced) || 0), 0);
    const recent = series.filter(item => Number.isFinite(item.oee)).at(-1);
    return <article key={cell} style={{ '--cell-color': COLORS[index % COLORS.length] }}><h2><i aria-hidden="true" />{cell}</h2><div><strong>{formatMetric(produced)}</strong><span>OEE<strong>{recent ? `${formatMetric(recent.oee)}%` : '—'}</strong></span></div><p>Unidade selecionada · OEE mais recente com base</p></article>;
  })}</section>;
}
