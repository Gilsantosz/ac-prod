import { useEffect } from 'react';
import { PlusCircle } from 'lucide-react';
import { useOperatorSession } from '@/hooks/useOperatorSession';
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

  return <TraceabilityCollection embedded onChangeOperator={logout} />;
}
