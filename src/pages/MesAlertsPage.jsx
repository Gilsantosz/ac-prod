import PageHeader from '@/components/ui/PageHeader';
import OperationalAlertsPanel from '@/components/traceability/OperationalAlertsPanel';
import { Link } from 'react-router-dom';
import { BarChart3, BellRing } from 'lucide-react';
import { Button } from '@/components/ui/button';

export default function MesAlertsPage() {
  return (
    <div className="p-4 sm:p-6 lg:p-8 max-w-[1600px] mx-auto space-y-6">
      <PageHeader
        title="Alertas MES Chão de Fábrica"
        subtitle="Monitore atrasos, paradas de postos e anomalias físicas na produção de móveis em tempo real."
        icon={BellRing}
        actions={
          <Button asChild className="gap-2 rounded-xl bg-[#00522d] text-white hover:bg-[#004022]">
            <Link to="/alertas-mes/dashboard"><BarChart3 className="h-4 w-4" /> Dashboard de Alertas</Link>
          </Button>
        }
      />
      <div className="bg-card border border-border/60 rounded-2xl p-4 sm:p-6 shadow-sm">
        <OperationalAlertsPanel />
      </div>
    </div>
  );
}
