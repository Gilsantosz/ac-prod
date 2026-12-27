import { useQuery } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { Bell, BellRing } from 'lucide-react';
import { useAuth } from '@/lib/AuthContext';
import { useSectorWorkspace } from '@/components/sectors/SectorWorkspace';
import { fetchActiveAlertCount } from '@/lib/mesAlertsDashboard';
import { MES_ALERT_QUERY_OPTIONS } from '@/lib/mesAlertQueryPolicy';
import { ACTIVE_ALERTS_QUERY_KEY } from '@/lib/operationalAlertService';
import { supabase } from '@/lib/supabaseClient';
import { useOperationalAlertDiagnostics } from '@/hooks/useOperationalAlertDiagnostics';
import { canUserViewRoute } from '@/config/appRoutes';
import { cn } from '@/lib/utils';

// O selo aparece em toda página e em toda estação aberta. Resolver um alerta e o
// tempo real de alert_logs já invalidam esta contagem; o intervalo é só a reserva.
// Antes: consulta a cada 30 s por aba (média 210 ms no banco, 2.300 alertas ativos).
export const BADGE_QUERY_OPTIONS = {
  ...MES_ALERT_QUERY_OPTIONS,
  staleTime: 120_000,
  refetchInterval: query => query.state.status === 'error' ? false : 300_000,
  meta: { ...MES_ALERT_QUERY_OPTIONS.meta, minRefreshIntervalMs: 120_000 },
};

export default function NotificationCenter({ variant = 'icon', expanded = false, onNavigate } = {}) {
  const { user } = useAuth();
  const { context } = useSectorWorkspace() || {};
  const navigate = useNavigate();
  const sidebar = variant === 'sidebar';
  const canView = !sidebar || canUserViewRoute(user, '/alertas-mes');
  // The shell only reads alerts already recorded. A full production diagnostic
  // belongs to the MES page; mounting every tab must not rescan all pieces.
  // Keep the scoped observer so a failure from the MES page remains visible.
  const diagnostic = useOperationalAlertDiagnostics({ enabled: false });
  const { data, isError, isPending } = useQuery({
    queryKey: [...ACTIVE_ALERTS_QUERY_KEY, user?.id, user?.permission_version, context?.id, context?.generation],
    queryFn: ({ signal }) => fetchActiveAlertCount(supabase, signal),
    enabled: !!user && !!context && canView,
    ...BADGE_QUERY_OPTIONS,
  });
  const count = isError || !canView ? undefined : data;
  const countLabel = count > 0 ? `Abrir Alertas MES: ${count} pendente${count !== 1 ? 's' : ''}` : 'Abrir Alertas MES';
  const label = isError ? 'Abrir Alertas MES: falha ao consultar pendências' : isPending ? 'Abrir Alertas MES: consultando pendências' : diagnostic.error ? `${countLabel} · diagnóstico desatualizado` : countLabel;
  const accessibleLabel = !canView ? 'Notificações: acesso indisponível'
    : sidebar && expanded ? `Notificações. ${label}` : label;
  const badge = !canView ? null : isError || diagnostic.error ? '!' : isPending ? '…'
    : typeof count === 'number' ? count > 99 ? '99+' : count : null;

  return (
    <button
      type="button"
      className={cn('relative flex h-10 shrink-0 items-center rounded-xl text-muted-foreground transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-default disabled:opacity-50',
        sidebar ? 'w-full gap-3 px-3 hover:bg-secondary hover:text-foreground' : 'w-10 justify-center border border-border/80 bg-card hover:text-foreground active:scale-95',
        sidebar && !expanded && 'justify-center px-0')}
      title={accessibleLabel}
      aria-label={accessibleLabel}
      disabled={!canView}
      onClick={() => { if (canView) { navigate('/alertas-mes'); onNavigate?.(); } }}
    >
      {sidebar ? <>
        {count > 0 ? <BellRing aria-hidden="true" className="h-5 w-5 shrink-0 text-rose-500" /> : <Bell aria-hidden="true" className="h-5 w-5 shrink-0" />}
        {expanded && <span className="min-w-0 flex-1 text-left text-sm">Notificações</span>}
        {badge !== null && <span aria-hidden="true" className={cn('flex h-5 min-w-5 items-center justify-center rounded-full px-1.5 text-[10px] font-bold tabular-nums', expanded ? 'shrink-0' : 'absolute right-0 top-0', badge === '!' ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300' : count > 0 ? 'bg-rose-500/15 text-rose-700 dark:text-rose-300' : 'bg-muted text-muted-foreground')}>{badge}</span>}
      </> : <>
      {(isError || diagnostic.error) && <span className="absolute -left-1 -top-1 rounded-full bg-amber-500 px-1 text-xs text-white" aria-hidden="true">!</span>}
      {count > 0 ? (
        <>
          <BellRing className="h-4.5 w-4.5 animate-pulse text-rose-500" />
          <span className="absolute -right-1 -top-1 flex h-5 w-5 items-center justify-center rounded-full bg-rose-500 text-[10px] font-bold text-white shadow-sm ring-2 ring-background tabular-nums">
            {count > 999 ? '999+' : count}
          </span>
        </>
      ) : (
        <Bell className="h-4.5 w-4.5" />
      )}
      </>}
    </button>
  );
}
