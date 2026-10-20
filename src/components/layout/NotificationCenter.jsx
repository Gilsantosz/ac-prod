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

export default function NotificationCenter() {
  const { user } = useAuth();
  const { context } = useSectorWorkspace() || {};
  const navigate = useNavigate();
  // The shell only reads alerts already recorded. A full production diagnostic
  // belongs to the MES page; mounting every tab must not rescan all pieces.
  // Keep the scoped observer so a failure from the MES page remains visible.
  const diagnostic = useOperationalAlertDiagnostics({ enabled: false });
  const { data, isError, isPending } = useQuery({
    queryKey: [...ACTIVE_ALERTS_QUERY_KEY, user?.id, user?.permission_version, context?.id, context?.generation],
    queryFn: ({ signal }) => fetchActiveAlertCount(supabase, signal),
    enabled: !!user && !!context,
    ...MES_ALERT_QUERY_OPTIONS,
  });
  const count = isError ? undefined : data;
  const countLabel = count > 0 ? `Abrir Alertas MES: ${count} pendente${count !== 1 ? 's' : ''}` : 'Abrir Alertas MES';
  const label = isError ? 'Abrir Alertas MES: falha ao consultar pendências' : isPending ? 'Abrir Alertas MES: consultando pendências' : diagnostic.error ? `${countLabel} · diagnóstico desatualizado` : countLabel;

  return (
    <button
      type="button"
      className="relative flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-border/80 bg-card text-muted-foreground transition-all hover:text-foreground active:scale-95 focus:outline-none"
      title={label}
      aria-label={label}
      onClick={() => navigate('/alertas-mes')}
    >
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
    </button>
  );
}
