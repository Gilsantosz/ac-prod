import { Link } from 'react-router-dom';
import { UsersRound, ArrowUpRight } from 'lucide-react';
import { useAuth } from '@/lib/AuthContext';
import { getWorkspaceContext } from '@/lib/sectorWorkspaceRuntime.mjs';
import { hasUserPermission } from '@/config/appRoutes';

const today = () => new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/Sao_Paulo' }).format(new Date());

/** Navigation only. Capacity is fetched on its own page, never on every MES page. */
export default function PeopleCoverageSummary({ from = today(), to = from, cells = [], shifts = [], operatorId = null }) {
  const { user } = useAuth();
  const scope = getWorkspaceContext();
  if (!scope?.id || user?.active === false || !hasUserPermission(user, 'view_people_capacity', 'view_dashboards')) return null;
  const params = new URLSearchParams({ from, to, sector: scope.id });
  for (const cell of cells) params.append('cell', cell);
  for (const shift of shifts) params.append('shift', shift);
  if (operatorId) params.set('operator', operatorId);
  return <div className="flex justify-end">
    <Link aria-label="Cobertura de pessoas" className="inline-flex min-h-8 items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium text-muted-foreground transition-colors hover:bg-secondary/60 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" to={`${operatorId ? '/pessoas-capacidade' : '/capacidade-pessoas'}?${params}`}>
      <UsersRound aria-hidden="true" className="h-3.5 w-3.5" />Cobertura de pessoas<ArrowUpRight aria-hidden="true" className="h-3 w-3" />
    </Link>
  </div>;
}
