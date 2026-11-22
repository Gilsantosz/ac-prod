import { useEffect, useRef, useSyncExternalStore } from 'react';
import { useLocation } from 'react-router-dom';
import { useAuth } from '@/lib/AuthContext';
import { useSectorWorkspace } from '@/components/sectors/SectorWorkspace';
import { consumeAuditLogin, flushAuditQueue, getAuditDeliveryState, recordAuditEvent, recordPresence, subscribeAuditDelivery } from '@/lib/auditDelivery';
import { getLastSessionActivity } from '@/lib/sessionActivity';

export default function ActivityTracker() {
  const { user, isAuthenticated } = useAuth();
  const { context: sector } = useSectorWorkspace();
  const location = useLocation();
  const last = useRef('');
  const status = useSyncExternalStore(subscribeAuditDelivery, getAuditDeliveryState);
  // Do not log query strings containing search terms, reset tokens or credentials.
  const tab = new URLSearchParams(location.search).get('tab');
  const page = location.pathname + (tab && /^[a-z_-]{1,40}$/i.test(tab) ? `?tab=${tab}` : '');
  const ready = isAuthenticated && user?.id && sector?.accountId === user.id && !/^\/(login|reset-password|forgot-password)/.test(location.pathname);
  useEffect(() => {
    if (!ready) { last.current = ''; return; }
    void recordAuditEvent(consumeAuditLogin() ? 'login' : 'session_resumed', { entity: 'session', page }, user);
    const update = () => {
      if (document.visibilityState === 'hidden') return;
      void flushAuditQueue(user).then(() => recordPresence(user, window.location.pathname, getLastSessionActivity()));
    };
    update();
    const timer = setInterval(update, 30000);
    window.addEventListener('online', update);
    document.addEventListener('visibilitychange', update);
    return () => { clearInterval(timer); window.removeEventListener('online', update); document.removeEventListener('visibilitychange', update); };
    // A sector/account change starts a separately scoped presence record.
  }, [ready, user?.id, sector?.id, sector?.generation]);
  useEffect(() => {
    if (!ready) return;
    const key = `${user.id}:${sector.id}:${sector.generation}:${page}`;
    if (last.current === key) return;
    last.current = key;
    void recordAuditEvent('page_access', { entity: 'page', entity_label: page, page }, user);
    void recordPresence(user, page, getLastSessionActivity());
  }, [ready, user, sector, page]);
  if (!ready || !status.error) return null;
  return <div role="status" className="border-b border-amber-300 bg-amber-50 p-3 text-sm text-amber-950">
    <strong>Registro de atividade aguardando confirmação.</strong>{' '}
    {status.pending > 0 ? `${status.pending} registro(s) aguardam confirmação e serão reenviados automaticamente. ` : 'A sessão não foi confirmada pelo servidor. '}
    {status.volatile && 'Mantenha esta página aberta para preservar as pendências. '}
    <button type="button" className="font-semibold underline" onClick={() => flushAuditQueue(user)}>Tentar registrar novamente</button>
  </div>;
}
