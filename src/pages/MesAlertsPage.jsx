import '@/styles/mes-reference.css';
import OperationalAlertsPanel from '@/components/traceability/OperationalAlertsPanel';
import { Link, useLocation } from 'react-router-dom';
import { parseLotFlowAlertContext } from '@/lib/mesAlertContext';
import { BarChart3 } from 'lucide-react';

export default function MesAlertsPage() {
  const { search } = useLocation();
  const contextScope = parseLotFlowAlertContext(search);
  const heading = <><h1>Alertas MES Chão de Fábrica</h1><p>Acompanhe e trate as ocorrências das células autorizadas.</p></>;
  const dashboardLink = <Link className="mes-operational-dashboard-link" to="/alertas-mes/dashboard"><BarChart3 />Dashboard de Alertas</Link>;
  return (
    <div className="mes-reference mes-operational mx-auto max-w-[1700px]">
      <div className="min-w-0 space-y-4">
        {contextScope?.invalid ? (
          <><header className="mes-operational-header"><div>{heading}</div>{dashboardLink}</header><p role="alert">O pedido informado no endereço é inválido. Volte à Integridade do Lote e abra o Alerta de Fluxo novamente.</p></>
        ) : <OperationalAlertsPanel heading={heading} headerActions={dashboardLink} presentation="reference" key={search} contextScope={contextScope} />}
      </div>
    </div>
  );
}
