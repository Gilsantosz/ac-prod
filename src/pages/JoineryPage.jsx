import { ReferencePageHeader as PageHeader } from '@/components/design/ReferencePage';
import JoineryWorkbench from '@/components/traceability/JoineryWorkbench';
import { Hammer } from 'lucide-react';
import '@/styles/operations-admin.css';

export default function JoineryPage() {
  return (
    <div className="reference-page reference-joinery p-4 sm:p-6 max-w-[1700px] mx-auto space-y-4">
      <PageHeader
        title="Marcenaria"
        description="Consulta de peças, status e andamento produtivo."
        icon={Hammer}
      />
      <JoineryWorkbench />
    </div>
  );
}
