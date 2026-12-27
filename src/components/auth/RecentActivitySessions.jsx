import { useQuery } from '@tanstack/react-query';
import { supabase } from '@/lib/supabaseClient';
import { readAuditQuery } from '@/lib/auditLogPageService';

export default function RecentActivitySessions({ scope, enabled }) {
  const query = useQuery({
    queryKey: ['recent-browser-activity', scope], enabled, retry: false, refetchInterval: 30000,
    queryFn: async ({ signal }) => {
      const rows = await readAuditQuery(supabase.rpc('list_recent_browser_activity_v1'), signal);
      if (!Array.isArray(rows)) throw new Error('O servidor não confirmou as sessões.');
      return rows;
    },
  });
  return <section className="mb-4 rounded-xl border bg-card p-4" aria-label="Sessões com atividade recente">
    <h2 className="font-semibold">Sessões com atividade recente</h2>
    <p className="text-xs text-muted-foreground">Conexão confirmada nos últimos 2 minutos neste setor. Fechar o navegador pode levar até 2 minutos para retirar a sessão da lista.</p>
    {query.isPending ? <p role="status">Consultando sessões…</p> : query.isError ? <p role="status">Não foi possível confirmar as sessões. <button className="underline" onClick={() => query.refetch()}>Atualizar sessões</button></p>
      : query.data.length ? <ul className="mt-2 space-y-1 text-sm">{query.data.map((row, index) => <li key={`${row.user_id}:${index}`}><strong>{row.user_name || row.user_email}</strong> · {row.page || 'Página não informada'} · {new Date(row.last_seen_at).toLocaleTimeString('pt-BR')}</li>)}</ul>
      : <p className="mt-2 text-sm">Nenhuma sessão com conexão recente confirmada.</p>}
  </section>;
}
