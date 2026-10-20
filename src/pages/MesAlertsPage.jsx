import PageHeader from '@/components/ui/PageHeader';
import OperationalAlertsPanel from '@/components/traceability/OperationalAlertsPanel';
import { Link, useLocation } from 'react-router-dom';
import { parseLotFlowAlertContext } from '@/lib/mesAlertContext';
import { BarChart3, BellRing } from 'lucide-react';
import { Button } from '@/components/ui/button';

export default function MesAlertsPage() {
  const { search } = useLocation();
  const contextScope = parseLotFlowAlertContext(search);
  return (
    <div className="p-4 sm:p-6 lg:p-8 max-w-[1600px] mx-auto space-y-6">
      <PageHeader
        title="Alertas MES Chão de Fábrica"
        subtitle="Monitore peças retidas, falhas de coleta, lotes atrasados e pendências do chão de fábrica."
        icon={BellRing}
        actions={
          <Button asChild className="gap-2 rounded-xl bg-[#00522d] text-white hover:bg-[#004022]">
            <Link to="/alertas-mes/dashboard"><BarChart3 className="h-4 w-4" /> Dashboard de Alertas</Link>
          </Button>
        }
      />
      <div className="bg-card border border-border/60 rounded-2xl p-4 sm:p-6 shadow-sm">
        {contextScope?.invalid ? (
          <p role="alert">O pedido informado no endereço é inválido. Volte à Integridade do Lote e abra o Alerta de Fluxo novamente.</p>
        ) : <OperationalAlertsPanel key={search} contextScope={contextScope} />}
      </div>
    </div>
  );
}
