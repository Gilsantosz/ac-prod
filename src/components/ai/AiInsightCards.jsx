import { Box, Gauge, Files, Timer, AlertTriangle, CheckCircle2, Ban } from 'lucide-react';
import { ReferenceMetric } from '@/components/design/ReferencePage';
import '@/styles/ai-operational-preview-v3.css';

const number = value => value == null || !Number.isFinite(Number(value)) ? '—' : Number(value).toLocaleString('pt-BR', { maximumFractionDigits: 1 });

export default function AiInsightCards({ analysis, loading = false }) {
  const kpis = analysis?.kpis || {};
  const value = key => loading ? '—' : number(kpis[key]);
  const efficiency = !loading && Number(kpis.target) > 0 && kpis.efficiency != null ? `${number(kpis.efficiency)}%` : '—';
  return <section className="ai-operational-kpis" aria-label="Indicadores do relatório operacional" aria-busy={loading}>
    <div className="ai-operational-four-metrics">
      <ReferenceMetric label="Produção realizada" value={value('produced')} caption={loading ? 'Carregando indicadores...' : `${number(kpis.records)} apontamentos no período`} icon={Box} tone="green" />
      <ReferenceMetric label="Eficiência média" value={efficiency} caption={Number(kpis.target) > 0 ? `Meta consolidada: ${number(kpis.target)}` : 'Sem meta informada para calcular a eficiência'} icon={Gauge} tone="blue" />
      <ReferenceMetric label="Lotes no escopo" value={value('lots')} unit="lotes" caption={`${number(kpis.completedLots)} concluídos no recorte`} icon={Files} tone="purple" />
      <ReferenceMetric label="Paradas registradas" value={value('downtime')} unit="minutos" caption={`${number(kpis.occurrences)} ocorrências no período`} icon={Timer} tone="amber" />
    </div>
    <details className="ai-operational-support"><summary>Qualidade e situação dos lotes</summary><div>
      <p><AlertTriangle /><span>Refugo<strong>{value('scrap')} · {kpis.scrapRate == null ? '—' : `${number(kpis.scrapRate)}%`}</strong></span></p>
      <p><CheckCircle2 /><span>Lotes concluídos<strong>{value('completedLots')}</strong></span></p>
      <p><Ban /><span>Lotes bloqueados<strong>{value('blockedLots')} <small>· {number(kpis.lateLots)} em atraso</small></strong></span></p>
    </div></details>
  </section>;
}
