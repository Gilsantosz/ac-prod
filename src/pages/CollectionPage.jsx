import { useEffect } from 'react';
import { PlusCircle, LogOut } from 'lucide-react';
import { useOperatorSession } from '@/hooks/useOperatorSession';
import { Button } from '@/components/ui/button';
import { ReferencePageHeader as PageHeader } from '@/components/design/ReferencePage';
import TraceabilityCollection from '@/pages/TraceabilityCollection';
import OperationalLoginGate from '@/components/entry/OperationalLoginGate';

export default function CollectionPage() {
  const { isLoggedIn, logout } = useOperatorSession();

  // Ao sair da página (desmontar o componente), o login deve ser pedido novamente
  useEffect(() => {
    return () => {
      logout();
    };
  }, [logout]);

  if (!isLoggedIn) {
    return (
      <div className="p-3 sm:p-5 max-w-[1600px] mx-auto">
        <OperationalLoginGate
          allowTeam
          pageTitle="Coleta / Bipagem"
          pageSubtitle="ESTAÇÃO DE CONTROLE OPERACIONAL"
          pageDescription="Identificação do operador para início do turno de produção."
          icon={PlusCircle}
        />
      </div>
    );
  }

  return (
    <div className="lf-operations p-3 sm:p-5 max-w-[1700px] mx-auto space-y-4 sm:space-y-5">
      <PageHeader
        title="Coleta / Bipagem"
        subtitle="Controle operacional de peças e leituras da estação."
        icon={PlusCircle}
        actions={
          <div className="flex items-center gap-3">
            <Button
              variant="outline"
              size="sm"
              onClick={logout}
              className="rounded-xl border-emerald-500/30 hover:bg-emerald-500/10 text-foreground gap-2 h-9"
            >
              <LogOut className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
              <span>Trocar operador / equipe</span>
            </Button>
          </div>
        }
      />
      <div className="space-y-4">
        <TraceabilityCollection embedded={true} />
      </div>
    </div>
  );
}
