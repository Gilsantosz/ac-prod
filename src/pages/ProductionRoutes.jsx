import { ReferencePageHeader as PageHeader } from '@/components/design/ReferencePage';
import RouteTemplatesManager from '@/components/routing/RouteTemplatesManager';
import { GitFork } from 'lucide-react';
import '@/styles/operations-admin.css';

export default function ProductionRoutes() {
  return (
    <div className="reference-page reference-production-routes mx-auto max-w-[1700px] p-4 sm:p-6 space-y-4">
      <PageHeader
        title="Rotas Produtivas MES"
        description="Gerenciamento de roteiros de fabricação, fluxos sequenciais e vinculação de etapas produtivas."
        icon={GitFork}
      />
        <RouteTemplatesManager />
    </div>
  );
}
