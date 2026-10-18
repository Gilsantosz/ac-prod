import { Link, useLocation } from 'react-router-dom';
import { usePcpImportSession } from '@/hooks/usePcpImportSession';
import { useAuth } from '@/lib/AuthContext';
import { canUserViewRoute } from '@/config/appRoutes';

export default function PcpImportStatus() {
  const { user } = useAuth();
  if (!user?.id || !canUserViewRoute(user, '/pcp')) return null;
  return <ImportStatusContent />;
}
function ImportStatusContent() {
  const { state } = usePcpImportSession();
  const location = useLocation();
  if (!['running', 'paused', 'failed'].includes(state.status)
    || (location.pathname === '/pcp' && !new URLSearchParams(location.search).get('tab'))) return null;
  const progress = state.importProgress;
  return <aside aria-label="Importação PCP em andamento" className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-primary/20 bg-primary/5 px-4 py-2 text-xs">
    <span><strong>{state.importing ? 'Importação PCP em andamento' : 'Importação PCP aguardando retomada'}</strong>
      {' · '}{progress.currentFileName} · {progress.processed} / {progress.total} peças</span>
    <Link to="/pcp" className="font-semibold underline underline-offset-2">{state.importing ? 'Acompanhar importação' : 'Ver importação e retomar'}</Link>
  </aside>;
}
