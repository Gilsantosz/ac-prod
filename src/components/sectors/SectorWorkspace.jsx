import { usePeopleDataSync } from '@/hooks/usePeopleDataSync';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Outlet, useLocation, useNavigate } from 'react-router-dom';
import { QueryClient, QueryClientProvider, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Building2, ChevronDown, RefreshCw, Star } from 'lucide-react';
import { useAuth } from '@/lib/AuthContext';
import { supabase } from '@/lib/supabaseClient';
import { refreshSystemSettingsCatalog } from '@/lib/systemSettingsService';
import { getSectors, setMyDefaultSector } from '@/lib/sectorService';
import { consumeSectorFreshLogin, pickInitialSector, readSavedSector, writeSavedSector } from '@/lib/savedSector';
import { sectorRuntime, pendingBelongsToSector } from '@/lib/sectorWorkspaceRuntime.mjs';
import { getEventsByStatus } from '@/lib/collectionEventQueue';
import { getQueue } from '@/lib/offlineQueue';
import { clearOperatorSession } from '@/lib/operatorSessionService';
import { useProductionRealtimeSync } from '@/hooks/useProductionRealtimeSync';
import { useShiftClockSync } from '@/hooks/useShiftClockSync';
import { shouldEnableGlobalProductionRealtime } from '@/lib/realtimeRoutePolicy';
import SectorSelectionScreen from './SectorSelectionScreen';
import { settingsWorkspaceSearch } from '@/lib/settingsNavigation.mjs';

import { SectorWorkspaceContext as Context, useSectorWorkspace } from './sectorWorkspaceContext';
export { useSectorWorkspace };
// Falhas de rede ao acordar o aparelho não são revogação: tenta de novo antes
// de ocultar os dados, e restaura sozinho o mesmo setor quando o servidor confirma.
const TRANSIENT_FAILURES_BEFORE_LOCK = 3;
const TRANSIENT_RETRY_MS = 5000;
// Tempo máximo que a troca de setor espera um registro já enviado terminar.
// O bastante para o lote de leituras em envio terminar (limite do transporte: 10 s).
const SWITCH_WRITE_WAIT_MS = 10000;
// Leitura sem envio não prende ninguém num setor: ela fica no aparelho, com o setor dela, e só é enviada nele.
async function noticeStoredReadings(next, sectors) {
  try {
    const stored = (await Promise.all(['pending', 'error'].map(getEventsByStatus))).flat().concat(getQueue())
      .filter(event => !pendingBelongsToSector(event, next));
    if (!stored.length) return;
    const ids = new Set(stored.map(event => event.sector_id));
    const name = (ids.size === 1 && sectors.find(sector => ids.has(sector.id))?.name) || '';
    toast.info(stored.length === 1 ? '1 leitura ainda não enviada' : `${stored.length} leituras ainda não enviadas`, {
      // Embaixo: em cima, no celular, o aviso cobria justamente o seletor de setor.
      id: 'sector-stored-readings', duration: 9000, position: 'bottom-center',
      description: `${stored.length === 1 ? 'Continua guardada' : 'Continuam guardadas'} neste aparelho. Para enviar, abra a Coleta ${name ? `no setor ${name}` : 'no setor em que foi feita'}.`,
    });
  } catch { /* o aviso nunca impede a troca */ }
}
export function SectorWorkspaceProvider({ children }) {
  const { user } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();
  const rootClient = useQueryClient();
  const [sectors, setSectors] = useState([]);
  const sectorsRef = useRef(sectors);
  sectorsRef.current = sectors;
  const [context, setContext] = useState(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [switching, setSwitching] = useState(false);
  const [defaultSectorId, setDefaultSectorId] = useState(user?.default_sector_id || null);
  const busy = useRef(false);
  const restoreRef = useRef(null);
  const identity = useRef(user?.id);
  const clientRef = useRef(null);
  const activeRef = useRef(null);
  const turnRef = useRef(0);
  const client = useMemo(() => new QueryClient({ defaultOptions: { queries: { retry: 1, refetchOnWindowFocus: false } } }), [context?.generation]);
  clientRef.current = client;
  const changeSector = useCallback(async (id, { initial = false } = {}) => {
    if (busy.current || activeRef.current?.id === id) return;
    busy.current = true; setSwitching(true); setError('');
    const identityAtStart = identity.current;
    const turn = ++turnRef.current;
    try {
      if (clientRef.current.isMutating()) throw new Error('Conclua o salvamento em andamento antes de trocar de setor.');
      // Background records (activity log, presence) finish on their own: wait briefly instead of refusing the switch.
      sectorRuntime.leave();
      for (const until = Date.now() + SWITCH_WRITE_WAIT_MS; sectorRuntime.snapshot().writes && Date.now() < until;) await new Promise(done => setTimeout(done, 50));
      if (identity.current !== identityAtStart || turn !== turnRef.current) return;
      if (clientRef.current.isMutating()) throw new Error('Conclua o salvamento em andamento antes de trocar de setor.');
      sectorRuntime.freeze(); // synchronous barrier, before IndexedDB or any network await
      const { data: release, error: releaseError } = await supabase.rpc('get_workspace_release_v1');
      if (releaseError || release?.version !== 1) throw new Error('O isolamento global ainda não foi confirmado pelo servidor.');
      const { data: next, error: verifyError } = await supabase.rpc('get_active_sector_context_v1', { p_sector_id: id });
      if (verifyError || next?.id !== id || next.active !== true) throw new Error('Não foi possível confirmar sua autorização para esse setor.');
      if (identity.current !== identityAtStart || turn !== turnRef.current) return;
      // Freeze scanner transport and tear down subscriptions before changing identity.
      await clientRef.current.cancelQueries();
      if (!initial) await clearOperatorSession();
      await supabase.removeAllChannels();
      if (identity.current !== identityAtStart || turn !== turnRef.current) return;
      const ready = sectorRuntime.activate({ ...next, accountId: identityAtStart });
      refreshSystemSettingsCatalog();
      activeRef.current = ready;
      clientRef.current.clear();
      rootClient.removeQueries({ predicate: q => !['me', 'auth'].includes(q.queryKey[0]) });
      setContext(ready);
      writeSavedSector(identityAtStart, ready.id);
      restoreRef.current = null;
      // Keep only the configuration tab; operational filters and old record IDs are discarded.
      const search = location.pathname === '/configuracoes' ? settingsWorkspaceSearch(location.search) : '';
      if (!initial) navigate({ pathname: location.pathname, search, hash: '' }, { replace: true });
      window.dispatchEvent(new CustomEvent('sector-workspace-changed', { detail: { sectorId: ready.id, generation: ready.generation } }));
      if (!initial) void noticeStoredReadings(ready, sectorsRef.current);
    } catch (e) {
      if (identity.current === identityAtStart && turn === turnRef.current) {
        sectorRuntime.thaw(); setError(e.message || 'Falha ao trocar de setor.');
        if (!initial) toast.error('O setor não foi trocado', { id: 'sector-switch-error', description: e.message });
      }
    } finally {
      if (identity.current === identityAtStart && turn === turnRef.current) { busy.current = false; setSwitching(false); }
    }
  }, [location.pathname, location.search, navigate, rootClient]);
  const changeRef = useRef(changeSector); changeRef.current = changeSector;
  useEffect(() => {
    let alive = true;
    identity.current = user?.id; ++turnRef.current;
    busy.current = false; activeRef.current = null;
    sectorRuntime.reset(); refreshSystemSettingsCatalog(); setContext(null); setSectors([]); setLoading(true); setError(''); setSwitching(false);
    if (!user?.id) { setLoading(false); return () => { alive = false; }; }
    sectorRuntime.enable();
    let retryTimer;
    let attempts = 0;
    const load = async () => {
      try {
        const available = (await getSectors()).filter(s => s.active === true);
        if (!alive) return;
        setSectors(available); setError('');
        const preferred = pickInitialSector({ available, saved: readSavedSector(user.id),
          defaultSectorId: user.default_sector_id, freshLogin: consumeSectorFreshLogin() });
        if (preferred) void changeRef.current(preferred, { initial: true });
        if (alive) setLoading(false);
      } catch (e) {
        if (!alive) return;
        // Rede ainda acordando: tenta de novo sozinho antes de pedir ação.
        attempts += 1;
        if (attempts < TRANSIENT_FAILURES_BEFORE_LOCK) { retryTimer = setTimeout(load, TRANSIENT_RETRY_MS); return; }
        setError(e.message || 'Falha ao validar os setores.'); setLoading(false);
      }
    };
    void load();
    const onOnline = () => { if (alive && !activeRef.current && attempts >= TRANSIENT_FAILURES_BEFORE_LOCK) { attempts = 0; setLoading(true); void load(); } };
    window.addEventListener('online', onOnline);
    return () => { alive = false; clearTimeout(retryTimer); window.removeEventListener('online', onOnline); ++turnRef.current; sectorRuntime.reset(); refreshSystemSettingsCatalog(); activeRef.current = null; };
  }, [user?.id, user?.permission_version]);
  useEffect(() => { setDefaultSectorId(user?.default_sector_id || null); }, [user?.id, user?.default_sector_id]);
  useEffect(() => {
    if (!user?.id) return undefined;
    let disposed = false, validating = false, failures = 0, retryTimer;
    const hide = async (message, restoreId) => {
      sectorRuntime.lock(); refreshSystemSettingsCatalog(); activeRef.current = null; setContext(null);
      restoreRef.current = restoreId || null;
      await clientRef.current.cancelQueries(); clientRef.current.clear();
      setError(message);
    };
    const revalidate = async () => {
      if (validating || busy.current) return;
      validating = true;
      try {
        const available = (await getSectors()).filter(s => s.active === true);
        if (disposed) return;
        failures = 0; clearTimeout(retryTimer);
        setSectors(available);
        const active = activeRef.current;
        const current = available.find(s => s.id === active?.id);
        if (active && !current) {
          // Revocation immediately removes every operational view.
          await hide('Seu acesso a este setor foi removido. Selecione outro setor.');
        } else if (active && current.updated_at !== active.updated_at) {
          // Cadastro do setor mudou (células, vínculos): oculta e revalida o mesmo setor no servidor.
          await hide('O cadastro do setor mudou. Validando o acesso novamente…', active.id);
          if (!disposed) void changeRef.current(active.id, { initial: true });
        } else if (!active && restoreRef.current && available.some(s => s.id === restoreRef.current)) {
          // A conexão voltou: reabre o setor que estava aberto, com nova validação no servidor.
          const restoreId = restoreRef.current;
          restoreRef.current = null;
          void changeRef.current(restoreId, { initial: true });
        }
      } catch {
        if (disposed) return;
        failures += 1;
        if (activeRef.current && failures >= TRANSIENT_FAILURES_BEFORE_LOCK) {
          await hide('A conexão não confirmou o acesso ao setor. Os dados foram ocultados e o setor será reaberto quando a conexão voltar.', activeRef.current.id);
        } else if (failures < TRANSIENT_FAILURES_BEFORE_LOCK) {
          clearTimeout(retryTimer); retryTimer = setTimeout(() => { void revalidate(); }, TRANSIENT_RETRY_MS);
        }
      } finally { validating = false; }
    };
    const timer = setInterval(revalidate, 30000);
    window.addEventListener('focus', revalidate);
    window.addEventListener('online', revalidate);
    window.addEventListener('sector-grants-changed', revalidate);
    return () => { disposed = true; clearInterval(timer); clearTimeout(retryTimer); window.removeEventListener('focus', revalidate); window.removeEventListener('online', revalidate); window.removeEventListener('sector-grants-changed', revalidate); };
  }, [user?.id]);
  const setDefaultSector = useCallback(async (id) => {
    const saved = await setMyDefaultSector(id || null);
    setDefaultSectorId(saved);
    return saved;
  }, []);
  const value = { context, sectors, error, loading, switching, defaultSectorId, setDefaultSector,
    changeSector: (id) => changeSector(id, { initial: !activeRef.current }),
    retry: async () => { try { setSectors((await getSectors()).filter(s => s.active === true)); setError(''); } catch (e) { setError(e.message); } } };
  return <Context.Provider value={value}><QueryClientProvider client={client}>{children}</QueryClientProvider></Context.Provider>;
}
export function SectorSwitcher({ floating = false, compact = false, iconOnly = false, sidebar = false, ariaLabel = 'Trocar setor' }) {
  const state = useSectorWorkspace();
  if (!state) return null;
  const currentName = state.context?.name || 'Setor';
  if (sidebar && !state.sectors.length && !state.loading) return <button type="button" data-testid="sector-switcher" aria-label="Atualizar setores" title={state.error || 'Atualizar setores disponíveis'} onClick={state.retry} className={`flex h-14 w-full items-center rounded-xl border border-border/70 bg-secondary/35 text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${iconOnly ? 'justify-center' : 'gap-3 px-3'}`}><RefreshCw aria-hidden="true" className="h-5 w-5 shrink-0" />{!iconOnly && <span className="text-xs font-semibold">Atualizar setores</span>}{state.error && <span role="alert" className="sr-only">{state.error}</span>}</button>;
  if (sidebar) return <div className="min-w-0 w-full text-foreground" data-testid="sector-switcher">
    <label title={`${state.error ? `${state.error}. ` : ''}Setor atual: ${currentName}. Trocar setor`} className={`relative flex h-14 w-full items-center rounded-xl border ${state.error ? 'border-destructive/60' : 'border-border/70'} bg-secondary/35 focus-within:ring-2 focus-within:ring-ring ${iconOnly ? 'justify-center' : 'gap-3 px-3'}`}>
      <Building2 aria-hidden="true" className={`h-5 w-5 shrink-0 ${state.error ? 'text-destructive' : 'text-muted-foreground'}`} />
      {!iconOnly && <span className="min-w-0 flex-1"><span className={`block text-[9px] font-bold uppercase tracking-wider ${state.error ? 'text-destructive' : 'text-muted-foreground'}`}>{state.error ? 'Falha ao trocar setor' : 'Setor'}</span><span className="block truncate text-sm font-semibold">{state.switching ? 'Validando…' : currentName}</span></span>}
      {!iconOnly && <ChevronDown aria-hidden="true" className="h-4 w-4 shrink-0 text-muted-foreground" />}
      <select aria-label={ariaLabel} value={state.context?.id || ''} disabled={state.loading || state.switching} onChange={e => state.changeSector(e.target.value)} className="absolute inset-0 h-full w-full cursor-pointer rounded-xl opacity-0 disabled:cursor-wait">
        <option value="" disabled>{state.switching ? 'Validando…' : 'Selecione o setor'}</option>
        {state.sectors.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
      </select>
    </label>
    {state.error && <p role="alert" className="sr-only">{state.error}</p>}
    {!iconOnly && <DefaultSectorToggle state={state} />}
  </div>;
  return <div className={floating ? 'fixed bottom-3 left-3 z-30 max-w-[calc(100vw-24px)] rounded-xl border border-border bg-card p-2 shadow-sm' : compact ? 'min-w-0 text-foreground' : 'flex flex-wrap items-center gap-3 border-b border-border bg-card px-4 py-2'} data-testid="sector-switcher">
    <label title={`Setor atual: ${currentName}. Trocar setor`} className={iconOnly ? 'relative flex h-12 w-12 flex-col items-center justify-center gap-1 rounded-xl text-muted-foreground hover:bg-secondary focus-within:ring-2 focus-within:ring-ring' : 'flex min-w-0 items-center gap-2 text-sm'}><Building2 className="h-4 w-4 shrink-0 text-primary" /><span className={compact || iconOnly ? 'sr-only' : 'whitespace-nowrap'}>Setor atual</span>
      {iconOnly && <span aria-hidden="true" className="max-w-11 truncate text-[10px] font-semibold">{currentName}</span>}
      <select aria-label={ariaLabel} value={state.context?.id || ''} disabled={state.loading || state.switching} onChange={e => state.changeSector(e.target.value)} className={iconOnly ? 'absolute inset-0 h-full w-full cursor-pointer opacity-0' : compact ? 'h-9 min-w-0 max-w-32 flex-1 rounded-lg border border-input bg-secondary/50 px-2 text-xs font-semibold text-foreground focus:outline-none focus:ring-2 focus:ring-ring' : 'max-w-44 rounded-lg border border-input bg-background px-3 py-2 font-semibold text-foreground'}>
        <option value="" disabled>{state.switching ? 'Validando…' : 'Selecione o setor'}</option>
        {state.sectors.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
      </select>
    </label>
    {state.error && <p role="alert" className={iconOnly || compact ? 'sr-only' : 'max-w-44 text-xs text-destructive'}>{state.error}</p>}
    {!state.sectors.length && !state.loading && <button type="button" aria-label="Atualizar setores" onClick={state.retry} className="p-2"><RefreshCw className="h-4 w-4" /></button>}
  </div>;
}
function DefaultSectorToggle({ state }) {
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState('');
  const currentId = state.context?.id;
  if (!currentId || !state.setDefaultSector || state.sectors.length < 2) return null;
  const isDefault = state.defaultSectorId === currentId;
  const toggle = async () => {
    setSaving(true); setMessage('');
    try {
      await state.setDefaultSector(isDefault ? null : currentId);
      setMessage(isDefault ? 'Setor padrão removido.' : 'Este setor abre ao entrar.');
    } catch (error) { setMessage(error.message || 'Não foi possível salvar o setor padrão.'); }
    finally { setSaving(false); }
  };
  return <div className="mt-1 flex items-center justify-between gap-2 px-1">
    <button type="button" onClick={toggle} disabled={saving} aria-pressed={isDefault}
      className="inline-flex min-h-8 items-center gap-1.5 rounded-lg px-2 text-[11px] font-semibold text-muted-foreground hover:bg-secondary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60">
      <Star aria-hidden="true" className={`size-3.5 ${isDefault ? 'fill-amber-400 text-amber-500' : ''}`} />
      {isDefault ? 'Setor padrão' : 'Definir como padrão'}
    </button>
    {message && <span role="status" className="truncate text-[11px] text-muted-foreground">{message}</span>}
  </div>;
}
function ScopedRealtime() {
  const location = useLocation();
  useShiftClockSync();
  usePeopleDataSync({ realtimeEnabled: shouldEnableGlobalProductionRealtime(location.pathname, location.search) });
  useProductionRealtimeSync({ enabled: shouldEnableGlobalProductionRealtime(location.pathname, location.search) });
  return null;
}
export function SectorWorkspaceRoute() {
  const state = useSectorWorkspace();
  const location = useLocation();
  const { user } = useAuth();
  if (!state) return <Outlet />;
  // Configuration is not operational data: an admin must be able to repair an empty grant setup.
  const setupRoute = user?.role === 'admin' && ['/setores', '/usuarios', '/configuracoes'].includes(location.pathname);
  if (!state.context && !setupRoute) return <SectorSelectionScreen state={state} canConfigure={user?.role === 'admin'} />;
  return <div key={`${user?.id}:${state.context?.generation || 'setup'}`} className="h-full min-h-0">{state.context && <ScopedRealtime />}<Outlet /></div>;
}
