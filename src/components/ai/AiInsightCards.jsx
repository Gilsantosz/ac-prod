import { AlertTriangle, Ban, Gauge, PackageCheck, Timer, TrendingUp } from 'lucide-react';
import { ReferenceMetric } from '@/components/design/ReferencePage';
import { IndustrialKpiCard } from '@/components/industrial';

export default function AiInsightCards({ analysis, loading = false }) {
  const kpis = analysis?.kpis || {};
  const items = [
    { label: 'Eficiência', value: `${Number(kpis.efficiency || 0).toFixed(1)}%`, helper: `${Number(kpis.produced || 0).toLocaleString('pt-BR')} / ${Number(kpis.target || 0).toLocaleString('pt-BR')}`, icon: Gauge, status: kpis.efficiency >= 95 ? 'success' : kpis.efficiency >= 80 ? 'warning' : 'danger' },
    { label: 'Produzido', value: Number(kpis.produced || 0).toLocaleString('pt-BR'), helper: `${kpis.records || 0} apontamentos`, icon: TrendingUp, status: 'info' },
    { label: 'Paradas', value: `${Number(kpis.downtime || 0).toLocaleString('pt-BR')} min`, helper: `${kpis.occurrences || 0} ocorrências`, icon: Timer, status: kpis.downtime > 120 ? 'warning' : 'neutral' },
    { label: 'Refugo', value: `${Number(kpis.scrapRate || 0).toFixed(1)}%`, helper: `${Number(kpis.scrap || 0).toLocaleString('pt-BR')} peças`, icon: AlertTriangle, status: kpis.scrapRate > 3 ? 'danger' : 'success' },
    { label: 'Lotes concluídos', value: Number(kpis.completedLots || 0).toLocaleString('pt-BR'), helper: `${kpis.lots || 0} lotes analisados`, icon: PackageCheck, status: 'success' },
    { label: 'Lotes bloqueados', value: Number(kpis.blockedLots || 0).toLocaleString('pt-BR'), helper: `${kpis.lateLots || 0} em atraso`, icon: Ban, status: kpis.blockedLots ? 'danger' : 'neutral' },
  ];

  return (
    <section className="space-y-3" aria-label="Indicadores do relatório operacional"><div className="report-four-metrics">
      <ReferenceMetric label="Produção realizada" value={loading ? 'Carregando' : Number(kpis.produced || 0).toLocaleString('pt-BR')} caption={`${kpis.records || 0} apontamentos`} icon={TrendingUp} tone="green" />
      <ReferenceMetric label="Eficiência média" value={loading ? 'Carregando' : `${Number(kpis.efficiency || 0).toFixed(1)}%`} caption="No período e escopo selecionados" icon={Gauge} tone="blue" />
      <ReferenceMetric label="Lotes no escopo" value={loading ? 'Carregando' : Number(kpis.lots || 0).toLocaleString('pt-BR')} caption={`${kpis.completedLots || 0} concluídos`} icon={PackageCheck} tone="violet" />
      <ReferenceMetric label="Paradas registradas" value={loading ? 'Carregando' : Number(kpis.downtime || 0).toLocaleString('pt-BR')} unit="min" caption={`${kpis.occurrences || 0} ocorrências`} icon={Timer} tone="amber" />
    </div><details className="report-support-context"><summary>Qualidade e situação dos lotes</summary><div className="mt-3 grid grid-cols-2 lg:grid-cols-3 gap-3">{items.filter(item => ['Refugo', 'Lotes concluídos', 'Lotes bloqueados'].includes(item.label)).map(item => <IndustrialKpiCard key={item.label} {...item} loading={loading} />)}</div></details></section>
  );
}

