import { usePeopleDataSync } from '@/hooks/usePeopleDataSync';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { Outlet, useLocation, useNavigate } from 'react-router-dom';
import { QueryClient, QueryClientProvider, useQueryClient } from '@tanstack/react-query';
import { Building2, ChevronDown, RefreshCw } from 'lucide-react';
import { useAuth } from '@/lib/AuthContext';
import { supabase, supabaseProjectRef } from '@/lib/supabaseClient';
import { refreshSystemSettingsCatalog } from '@/lib/systemSettingsService';
import { getSectors } from '@/lib/sectorService';
import { sectorRuntime, pendingBelongsToSector } from '@/lib/sectorWorkspaceRuntime.mjs';
import { getEventsByStatus } from '@/lib/collectionEventQueue';
import { getQueue } from '@/lib/offlineQueue';
import { clearOperatorSession } from '@/lib/operatorSessionService';
import { useProductionRealtimeSync } from '@/hooks/useProductionRealtimeSync';
import { shouldEnableGlobalProductionRealtime } from '@/lib/realtimeRoutePolicy';
import SectorSelectionScreen from './SectorSelectionScreen';
import { settingsWorkspaceSearch } from '@/lib/settingsNavigation.mjs';

const Context = createContext(null);
export const useSectorWorkspace = () => useContext(Context);
const savedKey = (id) => `acprod:active-sector:${supabaseProjectRef}:${id}`;
export function SectorWorkspaceProvider({ children }) {
  const { user } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();
  const rootClient = useQueryClient();
  const [sectors, setSectors] = useState([]);
  const [context, setContext] = useState(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [switching, setSwitching] = useState(false);
  const busy = useRef(false);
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
      sectorRuntime.freeze(); // synchronous barrier, before IndexedDB or any network await
      const { data: release, error: releaseError } = await supabase.rpc('get_workspace_release_v1');
      if (releaseError || release?.version !== 1) throw new Error('O isolamento global ainda não foi confirmado pelo servidor.');
      const { data: next, error: verifyError } = await supabase.rpc('get_active_sector_context_v1', { p_sector_id: id });
      if (verifyError || next?.id !== id || next.active !== true) throw new Error('Não foi possível confirmar sua autorização para esse setor.');
      const pending = (await Promise.all(['pending','processing','error'].map(getEventsByStatus))).flat().concat(getQueue({ strict: true }));
      if (pending.length && (!initial || !pending.every(event => pendingBelongsToSector(event, next)))) {
        throw new Error('Sincronize as coletas pendentes antes de trocar de setor. Nenhum registro foi apagado.');
      }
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
      try { sessionStorage.setItem(savedKey(identityAtStart), ready.id); } catch { /* per-tab memory remains authoritative */ }
      // Keep only the configuration tab; operational filters and old record IDs are discarded.
      const search = location.pathname === '/configuracoes' ? settingsWorkspaceSearch(location.search) : '';
      if (!initial) navigate({ pathname: location.pathname, search, hash: '' }, { replace: true });
      window.dispatchEvent(new CustomEvent('sector-workspace-changed', { detail: { sectorId: ready.id, generation: ready.generation } }));
    } catch (e) {
      if (identity.current === identityAtStart && turn === turnRef.current) { sectorRuntime.thaw(); setError(e.message || 'Falha ao trocar de setor.'); }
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
    const load = async () => {
      try {
        const available = (await getSectors()).filter(s => s.active === true);
        if (!alive) return;
        setSectors(available);
        let saved; try { saved = sessionStorage.getItem(savedKey(user.id)); } catch { /* noop */ }
        if (available.some(s => s.id === saved)) void changeRef.current(saved, { initial: true });
        else if (available.length === 1) void changeRef.current(available[0].id, { initial: true });
      } catch (e) { if (alive) setError(e.message || 'Falha ao validar os setores.'); }
      finally { if (alive) setLoading(false); }
    };
    void load();
    return () => { alive = false; ++turnRef.current; sectorRuntime.reset(); refreshSystemSettingsCatalog(); activeRef.current = null; };
  }, [user?.id, user?.permission_version]);
  useEffect(() => {
    if (!user?.id) return undefined;
    let disposed = false, validating = false;
    const revalidate = async () => {
      if (validating || busy.current) return;
      validating = true;
      try {
        const available = (await getSectors()).filter(s => s.active === true);
        if (disposed) return;
        setSectors(available);
        const active = activeRef.current;
        const current = available.find(s => s.id === active?.id);
        if (active && (!current || current.updated_at !== active.updated_at)) {
          // Revocation/changed cell membership immediately removes every operational view.
          sectorRuntime.lock(); refreshSystemSettingsCatalog(); activeRef.current = null; setContext(null);
          await clientRef.current.cancelQueries(); clientRef.current.clear();
          setError('As permissões do setor mudaram. Selecione e valide novamente.');
        }
      } catch {
        if (!disposed && activeRef.current) {
          sectorRuntime.lock(); refreshSystemSettingsCatalog(); activeRef.current = null; setContext(null);
          await clientRef.current.cancelQueries(); clientRef.current.clear();
          setError('A conexão não confirmou o acesso ao setor. Os dados foram ocultados até nova validação.');
        }
      } finally { validating = false; }
    };
    const timer = setInterval(revalidate, 30000);
    window.addEventListener('focus', revalidate);
    window.addEventListener('sector-grants-changed', revalidate);
    return () => { disposed = true; clearInterval(timer); window.removeEventListener('focus', revalidate); window.removeEventListener('sector-grants-changed', revalidate); };
  }, [user?.id]);
  const value = { context, sectors, error, loading, switching,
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
  </div>;
  return <div className={floating ? 'fixed bottom-3 left-3 z-30 max-w-[calc(100vw-24px)] rounded-xl border border-border bg-card p-2 shadow-sm' : compact ? 'min-w-0 text-foreground' : 'flex flex-wrap items-center gap-3 border-b border-border bg-card px-4 py-2'} data-testid="sector-switcher">
    <label title={`Setor atual: ${currentName}. Trocar setor`} className={iconOnly ? 'relative flex h-12 w-12 flex-col items-center justify-center gap-1 rounded-xl text-muted-foreground hover:bg-secondary focus-within:ring-2 focus-within:ring-ring' : 'flex min-w-0 items-center gap-2 text-sm'}><Building2 className="h-4 w-4 shrink-0 text-primary" /><span className={compact || iconOnly ? 'sr-only' : 'whitespace-nowrap'}>Setor atual</span>
      {iconOnly && <span aria-hidden="true" className="max-w-11 truncate text-[10px] font-semibold">{currentName}</span>}
      <select aria-label={ariaLabel} value={state.context?.id || ''} disabled={state.loading || state.switching} onChange={e => state.changeSector(e.target.value)} className={iconOnly ? 'absolute inset-0 h-full w-full cursor-pointer opacity-0' : compact ? 'h-9 min-w-0 max-w-32 flex-1 rounded-lg border border-input bg-secondary/50 px-2 text-xs font-semibold text-foreground focus:outline-none focus:ring-2 focus:ring-ring' : 'max-w-44 rounded-lg border border-input bg-background px-3 py-2 font-semibold text-foreground'}>
        <option value="" disabled>{state.switching ? 'Validando…' : 'Selecione o setor'}</option>
        {state.sectors.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
      </select>
    </label>
    {state.error && <p role="alert" className={iconOnly ? 'sr-only' : 'max-w-44 text-xs text-destructive'}>{state.error}</p>}
    {!state.sectors.length && !state.loading && <button type="button" aria-label="Atualizar setores" onClick={state.retry} className="p-2"><RefreshCw className="h-4 w-4" /></button>}
  </div>;
}
function ScopedRealtime() {
  const location = useLocation();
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
