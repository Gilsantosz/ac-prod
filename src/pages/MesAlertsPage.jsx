import '@/styles/mes-reference.css';
import OperationalAlertsPanel from '@/components/traceability/OperationalAlertsPanel';
import { Link, useLocation } from 'react-router-dom';
import { parseLotFlowAlertContext } from '@/lib/mesAlertContext';
import { BarChart3 } from 'lucide-react';

export default function MesAlertsPage() {
  const { search } = useLocation();
  const contextScope = parseLotFlowAlertContext(search);
  return (
    <div className="mes-reference mes-operational mx-auto max-w-[1700px]">
      <header className="mes-operational-header"><div><h1>Alertas MES Chão de Fábrica</h1><p>Acompanhe e trate as ocorrências das células autorizadas.</p></div><Link to="/alertas-mes/dashboard"><BarChart3 />Dashboard de Alertas</Link></header>
      <div className="min-w-0 space-y-4">
        {contextScope?.invalid ? (
          <p role="alert">O pedido informado no endereço é inválido. Volte à Integridade do Lote e abra o Alerta de Fluxo novamente.</p>
        ) : <OperationalAlertsPanel presentation="reference" key={search} contextScope={contextScope} />}
      </div>
    </div>
  );
}
