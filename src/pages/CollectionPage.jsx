import { useEffect } from 'react';
import { toast } from 'sonner';
import { Link } from 'react-router-dom';
import { Eye, PlusCircle } from 'lucide-react';
import { useOperatorSession } from '@/hooks/useOperatorSession';
import { useOperatorSessionExit } from '@/hooks/useOperatorSessionExit';
import { useAuth } from '@/lib/AuthContext';
import { canUserViewRoute, hasUserPermission } from '@/config/appRoutes';
import { ReferencePage, ReferencePageHeader, ReferencePanel } from '@/components/design/ReferencePage';
import { Button } from '@/components/ui/button';
import TraceabilityCollection from '@/pages/TraceabilityCollection';
import OperationalLoginGate from '@/components/entry/OperationalLoginGate';

// Para onde vai quem só consulta: as páginas que mostram o que foi coletado.
const CONSULTATION_LINKS = [
  ['/rastreabilidade', 'Rastreabilidade das peças'],
  ['/consulta-pedidos', 'Consulta de pedidos e lotes'],
];

export default function CollectionPage() {
  const resumed = useOperatorSessionExit();
  const { isLoggedIn, logout } = useOperatorSession();
  const { user } = useAuth();
  const canCollect = hasUserPermission(user, 'traceability_collect');

  // Posto compartilhado: quem volta confere em nome de quem a coleta continua.
  useEffect(() => {
    if (resumed) toast.success(`Coleta retomada com ${resumed.name}`, {
      id: 'collection-resumed', description: 'Para outra pessoa coletar, use Trocar operador / equipe.',
    });
  }, [resumed]);

  // Quem vê a coleta mas não registra leituras não deve receber a identificação do posto.
  if (!canCollect && !isLoggedIn) {
    const links = CONSULTATION_LINKS.filter(([path]) => canUserViewRoute(user, path));
    return (
      <div className="p-3 sm:p-5 max-w-[1600px] mx-auto">
        <ReferencePage data-reference-page="collection-read-only">
          <ReferencePageHeader eyebrow="Coleta / Bipagem" title="Coleta / Bipagem" description="Acesso de consulta" icon={Eye} />
          <ReferencePanel title="Seu perfil consulta a coleta, mas não registra leituras" icon={Eye}
            description="A identificação do posto fica disponível para quem tem a permissão Realizar Coleta / Bipagem. Se você precisa coletar, peça a liberação ao administrador.">
            {links.length > 0 && (
              <div className="flex flex-wrap gap-2">
                {links.map(([path, label]) => <Button key={path} asChild variant="outline"><Link to={path}>{label}</Link></Button>)}
              </div>
            )}
          </ReferencePanel>
        </ReferencePage>
      </div>
    );
  }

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
