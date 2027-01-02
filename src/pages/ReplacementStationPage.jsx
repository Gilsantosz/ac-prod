import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  ArrowLeft,
  BellRing,
  CheckCircle2,
  Factory,
  LogOut,
  MapPin,
  PackageCheck,
  RefreshCw,
  RotateCcw,
  Route,
  ScanLine,
  Settings2,
  ShieldAlert,
  Truck,
  UserRound,
  Wifi,
  WifiOff,
} from 'lucide-react';
import { toast } from 'sonner';
import ReplacementQueueWorkspace from '@/components/replacement/ReplacementQueueWorkspace';
import StationPrinterButton from '@/components/labelPrinting/StationPrinterButton';
import { NO_LOT, defaultReplacementGroup } from '@/lib/replacementQueueLots';
import { replacementDisplayPiece } from '@/lib/replacementPieceModel';
import OperationalLoginGate from '@/components/entry/OperationalLoginGate';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useOperatorSession } from '@/hooks/useOperatorSession';
import { useCollectionQueue } from '@/hooks/useCollectionQueue';
import { useAuth } from '@/lib/AuthContext';
import { useSectorWorkspace } from '@/components/sectors/SectorWorkspace';
import {
  clearOperatorSession,
  detachOperatorSession,
  getDeviceId,
} from '@/lib/operatorSessionService';
import {
  STATION_PENDING_ALL_LIMIT,
  getReplacementStationQueue,
  subscribeToReplacementCell,
  unsubscribeFromReplacementCell,
} from '@/lib/replacementService';
import {
  COLLECTION_EVENT_KINDS,
  dispatchCollectionEvent,
} from '@/lib/collectionEventDispatcher';
import { stationFailureMessage, stationText } from '@/lib/replacementStationText';
import '@/styles/operations-workspace.css';

const EMPTY_QUEUE = { available: [], awaiting_release: [], on_way: [], completed: [], summary: {} };
const QUEUE_REFRESH_MS = 60_000;
const QUEUE_TIMEOUT_MS = 15_000;
const QUEUE_ALL_TIMEOUT_MS = 45_000;
const PENDING_PAGE_SIZE = 50;
// O posto não pergunta o motivo da 2ª via; o servidor registra este texto em cada reimpressão.
const STATION_REPRINT_REASON = 'Reimpressão no Posto de Reposição';
// Campos que recebem digitação ou escolha mantêm o foco; o resto devolve o foco ao leitor.
const KEEP_FOCUS_SELECTOR = 'input, select, textarea, [contenteditable="true"], [role="dialog"], [role="listbox"], [role="menu"]';

function ContextSelector({ session, onConfirm, loading }) {
  const cells = session?.cells || [];
  const autoSubmittedRef = useRef(false);
  const [cellId, setCellId] = useState(cells.length === 1 ? cells[0].id : '');
  const machines = useMemo(
    () => (session?.machines || []).filter((machine) => machine.cell_id === cellId && machine.allows_replacement !== false),
    [session?.machines, cellId],
  );
  const [machineId, setMachineId] = useState('');

  useEffect(() => {
    setMachineId(machines.length === 1 ? machines[0].id : '');
  }, [machines]);

  useEffect(() => {
    if (cells.length !== 1 || machines.length > 1 || autoSubmittedRef.current) return;
    autoSubmittedRef.current = true;
    onConfirm(cells[0].id, machines[0]?.id || null);
  }, [cells, machines, onConfirm]);

  return (
    <section className="mx-auto max-w-4xl overflow-hidden rounded-3xl border border-border/70 bg-card shadow-xl">
      <div className="border-b border-border/60 bg-amber-500/5 p-5 md:p-7">
        <div className="flex items-start gap-3">
          <div className="rounded-2xl bg-amber-500/10 p-3 text-amber-600"><Settings2 className="h-6 w-6" /></div>
          <div>
            <h2 className="text-lg font-black">Identifique a célula e o posto</h2>
            <p className="mt-1 max-w-xl text-pretty text-sm text-muted-foreground">Escolha onde as peças substitutas serão produzidas e bipadas. A seleção vale somente para esta sessão operacional.</p>
          </div>
        </div>
      </div>
      <div className="grid border-b border-border/60 sm:grid-cols-3">
        <ContextDetail icon={ShieldAlert} title="Acesso validado" text="Colaborador liberado para reposição" />
        <ContextDetail icon={Factory} title={`${cells.length} célula(s)`} text="Somente vínculos ativos do cadastro" />
        <ContextDetail icon={Settings2} title={`${(session?.machines || []).filter((machine) => machine.allows_replacement !== false).length} posto(s)`} text="Máquinas habilitadas para baixa" />
      </div>
      <div className="p-5 md:p-7">
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-2">
            <Label htmlFor="replacement-cell">Célula autorizada</Label>
            <select id="replacement-cell" value={cellId} onChange={(event) => setCellId(event.target.value)} className="h-11 w-full rounded-xl border border-input bg-background px-3 text-sm">
              <option value="">Selecione...</option>
              {cells.map((cell) => <option key={cell.id} value={cell.id}>{cell.name}</option>)}
            </select>
          </div>
          <div className="space-y-2">
            <Label htmlFor="replacement-machine">Máquina / posto</Label>
            <select id="replacement-machine" value={machineId} onChange={(event) => setMachineId(event.target.value)} disabled={!cellId || machines.length === 0} className="h-11 w-full rounded-xl border border-input bg-background px-3 text-sm disabled:opacity-60">
              <option value="">{machines.length ? 'Selecione...' : 'Sem máquina obrigatória'}</option>
              {machines.map((machine) => <option key={machine.id} value={machine.id}>{machine.name}</option>)}
            </select>
          </div>
        </div>
        <Button className="mt-6 h-11 w-full rounded-xl bg-amber-500 font-bold text-white hover:bg-amber-600" disabled={!cellId || loading || (machines.length > 0 && !machineId)} onClick={() => onConfirm(cellId, machineId || null)}>
          {loading ? <RefreshCw className="mr-2 h-4 w-4 animate-spin" /> : <MapPin className="mr-2 h-4 w-4" />}
          Iniciar posto de reposição
        </Button>
        <p className="mt-3 text-center text-xs text-muted-foreground">Todas as baixas serão vinculadas ao colaborador, célula, posto, dispositivo e horário desta sessão.</p>
      </div>
    </section>
  );
}

function ReplacementStation() {
  const navigate = useNavigate();
  const { user } = useAuth();
  const workspace = useSectorWorkspace();
  const {
    session, token, operatorName, registration, shift, cells, machines,
    selectedCellId, selectedCellName, selectedMachineId, selectedMachineName,
    loading: sessionLoading, logout, setContext,
  } = useOperatorSession();
  const queueScope = JSON.stringify([token, selectedCellId, selectedMachineId, user?.id,
    user?.permission_version, workspace?.context?.id, workspace?.context?.generation]);
  const [pendingOffset, setPendingOffset] = useState(0);
  const [pendingSearch, setPendingSearch] = useState({ search: '', searchMode: 'all' });
  const [pendingQuery, setPendingQuery] = useState({ search: '', searchMode: 'all' });
  const [pendingShowAll, setPendingShowAll] = useState(false);
  const [pendingLot, setPendingLot] = useState(null);
  const [group, setGroup] = useState(null);
  const [scannerFocused, setScannerFocused] = useState(false);
  const pendingLimit = pendingShowAll ? STATION_PENDING_ALL_LIMIT : PENDING_PAGE_SIZE;
  // A selected lot replaces the text search on the server (search mode "lot");
  // the workspace applies the typed text locally inside that lot.
  const lotSearch = pendingLot && pendingLot !== NO_LOT ? pendingLot : null;
  const queueRequestScope = JSON.stringify([queueScope, pendingOffset, pendingQuery.search, pendingQuery.searchMode, pendingLimit, lotSearch]);
  const [queueState, setQueueState] = useState({ scope: null, data: EMPTY_QUEUE });
  const [queueError, setQueueError] = useState(null);
  const queueKnown = queueState.scope === queueScope;
  const queue = queueKnown ? queueState.data : EMPTY_QUEUE;
  const [loadingQueue, setLoadingQueue] = useState(false);
  const [barcode, setBarcode] = useState('');
  const [processing, setProcessing] = useState(false);
  const [lastResult, setLastResult] = useState(null);
  const [online, setOnline] = useState(() => navigator.onLine);
  const [realtimeStatus, setRealtimeStatus] = useState('CLOSED');
  const inputRef = useRef(null);
  const focusTimerRef = useRef(null);
  const scanTimerRef = useRef(null);
  const requestRef = useRef(0);
  const queueRequestRef = useRef(null);
  const queueScopeRef = useRef(queueScope);
  queueScopeRef.current = queueScope;
  const queueRequestScopeRef = useRef(queueRequestScope);
  queueRequestScopeRef.current = queueRequestScope;
  const mountedRef = useRef(true);
  const audioContextRef = useRef(null);
  const cleanupRef = useRef({ flush: null, unsyncedCount: 0 });

  const processQueuedEvent = useCallback(async (event) => dispatchCollectionEvent(event), []);
  const { stats, flushing, enqueue, flush, processNow, retryQueueErrors } = useCollectionQueue(processQueuedEvent, {
    cellName: selectedCellName,
    machineId: selectedMachineId,
    eventKind: COLLECTION_EVENT_KINDS.REPLACEMENT_STAGE,
  });
  const unsyncedCount = stats.pending + stats.processing + stats.error;

  useEffect(() => {
    if (pendingSearch.search === pendingQuery.search && pendingSearch.searchMode === pendingQuery.searchMode) return undefined;
    const timer = window.setTimeout(() => {
      setPendingQuery(pendingSearch);
      setPendingOffset(0);
    }, 300);
    return () => window.clearTimeout(timer);
  }, [pendingSearch, pendingQuery.search, pendingQuery.searchMode]);

  const handlePendingSearch = useCallback(({ search, searchMode }) => {
    setPendingSearch({ search, searchMode });
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      requestRef.current += 1;
      queueRequestRef.current?.controller.abort();
      queueRequestRef.current = null;
      window.clearTimeout(focusTimerRef.current);
      window.clearTimeout(scanTimerRef.current);
      const { flush: flushLatest, unsyncedCount: pendingLatest } = cleanupRef.current;
      if (navigator.onLine && pendingLatest > 0) flushLatest?.();
      if (pendingLatest === 0) clearOperatorSession({ notifyServer: true, keepSuspended: true });
      else detachOperatorSession();
      audioContextRef.current?.close?.();
      audioContextRef.current = null;
    };
  }, []);

  useEffect(() => {
    cleanupRef.current = { flush, unsyncedCount };
  }, [flush, unsyncedCount]);

  const playFeedback = useCallback((success) => {
    try {
      const AudioContext = window.AudioContext || window.webkitAudioContext;
      if (!AudioContext) return;
      if (!audioContextRef.current) audioContextRef.current = new AudioContext();
      const context = audioContextRef.current;
      const oscillator = context.createOscillator();
      const gain = context.createGain();
      oscillator.frequency.value = success ? 880 : 220;
      gain.gain.setValueAtTime(0.08, context.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, context.currentTime + 0.16);
      oscillator.connect(gain).connect(context.destination);
      oscillator.start();
      oscillator.stop(context.currentTime + 0.17);
    } catch { /* feedback sonoro é complementar */ }
  }, []);

  const loadQueue = useCallback(async ({ silent = false } = {}) => {
    if (!mountedRef.current || queueRequestScopeRef.current !== queueRequestScope) return;
    if (!token || !selectedCellId || !navigator.onLine) return;
    if (silent && document.visibilityState === 'hidden') return;
    if (queueRequestRef.current?.scope === queueRequestScope) return queueRequestRef.current.promise;
    queueRequestRef.current?.controller.abort();
    const requestId = ++requestRef.current;
    const operation = { scope: queueRequestScope, controller: new AbortController(), promise: null };
    queueRequestRef.current = operation;
    const isCurrent = () => mountedRef.current && requestRef.current === requestId
      && queueRequestScopeRef.current === queueRequestScope && queueRequestRef.current === operation;
    if (!silent) setLoadingQueue(true);
    let timeout;
    let timedOut = false;
    operation.promise = (async () => {
      try {
        const data = await Promise.race([
          getReplacementStationQueue(token, { signal: operation.controller.signal, pendingLimit,
            pendingOffset: pendingShowAll ? 0 : pendingOffset,
            search: lotSearch || pendingQuery.search || null, searchMode: lotSearch ? 'lot' : pendingQuery.searchMode }),
          new Promise((_, reject) => {
            timeout = window.setTimeout(() => {
              timedOut = true;
              operation.controller.abort();
              reject(new Error('Tempo limite ao carregar a fila. Tente novamente.'));
            }, pendingShowAll ? QUEUE_ALL_TIMEOUT_MS : QUEUE_TIMEOUT_MS);
          }),
        ]);
        if (isCurrent()) {
          setQueueState({ scope: queueScope, requestScope: queueRequestScope, data });
          setQueueError(null);
        }
      } catch (error) {
        if (isCurrent() && (timedOut || !operation.controller.signal.aborted)) {
          const message = error.message || 'Falha ao carregar a fila do posto.';
          setQueueError({ scope: queueScope, message });
          if (!silent) toast.error(message);
        }
      } finally {
        window.clearTimeout(timeout);
        if (isCurrent()) {
          setLoadingQueue(false);
          queueRequestRef.current = null;
        }
      }
    })();
    return operation.promise;
  }, [token, selectedCellId, queueScope, queueRequestScope, pendingOffset, pendingQuery.search, pendingQuery.searchMode, pendingLimit, pendingShowAll, lotSearch]);

  useEffect(() => {
    setQueueError(null);
    setLastResult(null);
    setBarcode('');
    setProcessing(false);
    setPendingOffset(0);
    setPendingSearch({ search: '', searchMode: 'all' });
    setPendingQuery({ search: '', searchMode: 'all' });
    setPendingShowAll(false);
    setPendingLot(null);
    setGroup(null);
  }, [queueScope]);

  useEffect(() => {
    if (selectedCellId) loadQueue();
    return () => {
      requestRef.current += 1;
      queueRequestRef.current?.controller.abort();
      queueRequestRef.current = null;
    };
  }, [selectedCellId, loadQueue]);

  useEffect(() => {
    if (!selectedCellId) return undefined;
    const channel = subscribeToReplacementCell({
      cellId: selectedCellId,
      onStatus: setRealtimeStatus,
      onMessage: (message) => {
        if (!mountedRef.current || queueScopeRef.current !== queueScope) return;
        loadQueue({ silent: true });
        // Baixa feita nesta mesma célula: quem bipou já ouviu e leu a confirmação. Repetir
        // pareceria leitura em dobro; som e mensagem ficam para a peça que acabou de chegar.
        const notification = message?.event !== 'replacement_queue_updated' && message?.payload?.message;
        if (notification) {
          playFeedback(true);
          toast.info(stationText(notification));
        }
      },
    });
    return () => { unsubscribeFromReplacementCell(channel); };
  }, [selectedCellId, loadQueue, playFeedback, queueScope]);

  useEffect(() => {
    const handleOnline = () => { setOnline(true); flush(); loadQueue({ silent: true }); };
    const handleOffline = () => setOnline(false);
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, [flush, loadQueue]);

  useEffect(() => {
    if (!selectedCellId) return undefined;
    // Realtime may disconnect or miss a broadcast. Refresh only this visible,
    // online station; overlapping triggers share the in-flight request.
    const refresh = () => {
      if (navigator.onLine && document.visibilityState !== 'hidden') loadQueue({ silent: true });
    };
    const timer = window.setInterval(refresh, QUEUE_REFRESH_MS);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [selectedCellId, loadQueue]);

  useEffect(() => {
    // The field is disabled while a reading is processed; focus it again once it is free.
    if (!selectedCellId || processing) return undefined;
    focusTimerRef.current = window.setTimeout(() => inputRef.current?.focus({ preventScroll: true }), 80);
    return () => window.clearTimeout(focusTimerRef.current);
  }, [selectedCellId, lastResult, processing]);

  const submitScan = useCallback(async (rawBarcode) => {
    const code = String(rawBarcode || '').replace(/[\r\n]/g, '').trim();
    if (!code || processing || !selectedCellId) return;
    const scanScope = queueScope;
    const isCurrentScan = () => mountedRef.current && queueScopeRef.current === scanScope;
    setProcessing(true);
    setBarcode('');
    const createdAtClient = new Date().toISOString();
    const clientEventId = crypto.randomUUID();
    try {
      await enqueue({
        event_kind: COLLECTION_EVENT_KINDS.REPLACEMENT_STAGE,
        client_event_id: clientEventId,
        raw_value: code,
        session_token: token,
        device_id: getDeviceId(),
        created_at_client: createdAtClient,
        queued_offline: !navigator.onLine,
        cellName: selectedCellName,
        cell_id: selectedCellId,
        machineId: selectedMachineId,
        machineName: selectedMachineName,
        operator_name: operatorName,
        shift,
      }, { autoFlush: false });

      if (!navigator.onLine) {
        if (!isCurrentScan()) return;
        setLastResult({ success: false, result_status: 'offline_queued', message: 'Leitura salva, aguardando sincronização.', barcode: code });
        toast.info('Leitura salva, aguardando sincronização.');
        return;
      }

      const result = await processNow(clientEventId);
      if (!isCurrentScan()) return;
      const confirmed = { ...result, message: stationText(result.message) || 'Baixa confirmada pelo servidor.' };
      setLastResult({ ...confirmed, barcode: code });
      playFeedback(true);
      toast.success(confirmed.message);
      // A baixa já está gravada: o leitor volta na hora e a fila se atualiza em seguida. Uma
      // consulta iniciada antes desta baixa ainda mostraria a peça; espera ela e pede outra.
      Promise.resolve(queueRequestRef.current?.promise).then(() => loadQueue({ silent: true }));
    } catch (error) {
      if (!isCurrentScan()) return;
      const result = error.result ? { ...error.result, message: stationText(error.result.message) } : {
        success: false,
        result_status: 'error',
        reason_code: 'SYNC_PENDING',
        message: stationFailureMessage(error),
      };
      setLastResult({ ...result, barcode: code });
      playFeedback(false);
      toast.error(result.message);
    } finally {
      if (isCurrentScan()) setProcessing(false);
    }
  }, [
    enqueue, loadQueue, operatorName, playFeedback, processNow, processing,
    selectedCellId, selectedCellName, selectedMachineId, selectedMachineName,
    shift, token, queueScope,
  ]);

  const handleBarcodeChange = (event) => {
    const value = event.target.value;
    setBarcode(value);
    window.clearTimeout(scanTimerRef.current);
    if (/\r|\n/.test(value)) submitScan(value);
    else if (value.trim().length >= 6) scanTimerRef.current = window.setTimeout(() => submitScan(value), 220);
  };

  const handleContext = useCallback(async (cellId, machineId) => {
    try {
      await setContext(cellId, machineId, 'Posto de Reposição');
      toast.success('Posto operacional registrado no servidor.');
    } catch (error) {
      toast.error(error.message || 'Não foi possível registrar o posto.');
    }
  }, [setContext]);

  // O leitor fica sempre pronto: um clique em botão, lista ou área vazia devolve o foco
  // ao campo da coleta. Campos de digitação, seletores e janelas abertas ficam com o foco;
  // só cliques contam, então a navegação pelo teclado continua livre.
  const keepScannerFocus = useCallback((event) => {
    const target = event.target;
    if (!(target instanceof Element) || target.closest(KEEP_FOCUS_SELECTOR)) return;
    window.clearTimeout(focusTimerRef.current);
    focusTimerRef.current = window.setTimeout(() => {
      if (document.querySelector('[role="dialog"]')) return;
      if (document.activeElement?.matches?.(KEEP_FOCUS_SELECTOR)) return;
      inputRef.current?.focus({ preventScroll: true });
    }, 120);
  }, []);

  // Rendered by the queue at the top of the piece detail, so reading and checking stay together.
  const renderScanBar = ({ selected, rank, groupLabel }) => <StationScanBar
    inputRef={inputRef} barcode={barcode} processing={processing} lastResult={lastResult}
    focused={scannerFocused} onFocusChange={setScannerFocused}
    onResume={() => inputRef.current?.focus({ preventScroll: true })}
    onChange={handleBarcodeChange}
    onSubmit={() => { window.clearTimeout(scanTimerRef.current); submitScan(barcode); }}
    selected={selected} rank={rank} groupLabel={groupLabel} />;

  if (!selectedCellId) {
    return (
      <div className="lf-operations min-h-full p-4 md:p-8">
        <div className="mx-auto mb-5 flex max-w-2xl items-center justify-between">
          <Button variant="ghost" onClick={() => navigate('/reposicao')}><ArrowLeft className="mr-2 h-4 w-4" /> Gestão</Button>
          <Button variant="outline" onClick={logout}><LogOut className="mr-2 h-4 w-4" /> Trocar operador</Button>
        </div>
        <ContextSelector session={{ ...session, cells, machines }} onConfirm={handleContext} loading={sessionLoading} />
      </div>
    );
  }

  const kpiValue = (key) => queueKnown ? queue.summary?.[key] ?? queue[key]?.length ?? 0 : '—';
  const activeGroup = group || defaultReplacementGroup(queue);
  const groupCard = (key) => ({ active: activeGroup === key, onClick: () => setGroup(key) });

  return (
    <div className="lf-operations lf-replacement-station mx-auto max-w-[1760px] space-y-3 p-3 md:p-4" onPointerDown={keepScannerFocus}>
      <header className="lf-panel overflow-hidden border border-border/70 bg-card shadow-sm">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 px-3 py-2.5 md:px-4">
          <Button size="icon" variant="outline" className="h-10 w-10 shrink-0 rounded-xl" onClick={() => navigate('/reposicao')} aria-label="Voltar para gestão"><ArrowLeft className="h-4 w-4" /></Button>
          <div className="min-w-0 flex-1 basis-64">
            <p className="text-[10px] font-bold uppercase tracking-[0.14em] text-primary">Produção de peça substituta</p>
            <h1 className="text-balance text-lg font-black leading-tight md:text-xl" title="Visualize o que produzir, confira os dados técnicos e realize a baixa sequencial pela etiqueta da peça substituta.">Posto de Reposição — {selectedCellName}</h1>
            <p className="sr-only">Visualize o que produzir, confira os dados técnicos e realize a baixa sequencial pela etiqueta da peça substituta.</p>
          </div>
          <div className="flex flex-wrap items-center justify-end gap-1.5 text-xs">
            <Badge variant="outline" className="h-9 gap-1.5 px-2.5"><UserRound className="h-3.5 w-3.5" /> {operatorName} · {registration || 'matrícula validada'}</Badge>
            <Badge variant="outline" className="h-9 gap-1.5 border-amber-500/25 bg-amber-500/5 px-2.5 text-amber-700 dark:text-amber-300"><Factory className="h-3.5 w-3.5" /> {selectedCellName}</Badge>
            <Badge variant="outline" className="h-9 gap-1.5 px-2.5"><Settings2 className="h-3.5 w-3.5" /> {selectedMachineName || 'Posto da célula'}</Badge>
            <Badge variant="outline" className={`h-9 gap-1.5 px-2.5 ${online ? 'text-emerald-600' : 'text-rose-600'}`}>{online ? <Wifi className="h-3.5 w-3.5" /> : <WifiOff className="h-3.5 w-3.5" />}{online ? 'Online' : 'Offline'}</Badge>
            <StationPrinterButton />
            {stats.error > 0 && <Button size="sm" variant="outline" className="h-9 rounded-xl" onClick={retryQueueErrors}>Reprocessar {stats.error}</Button>}
            <Button size="sm" variant="outline" className="h-9 rounded-xl" onClick={() => loadQueue()} disabled={loadingQueue}><RefreshCw className={`mr-2 h-4 w-4 ${loadingQueue ? 'animate-spin' : ''}`} /> Atualizar fila</Button>
            <Button size="sm" variant="outline" className="h-9 rounded-xl" onClick={logout}><LogOut className="mr-2 h-4 w-4" /> Trocar operador</Button>
          </div>
        </div>
        <div className="flex flex-wrap gap-x-5 gap-y-1 border-t border-border/50 bg-secondary/15 px-3 py-1.5 md:px-4">
          <HeaderDetail icon={PackageCheck} title="Produza somente o disponível" text="Itens a caminho não aceitam baixa antecipada." />
          <HeaderDetail icon={ScanLine} title="Bipe a peça substituta" text="A etiqueta original permanece reprovada." />
          <HeaderDetail icon={Route} title="Siga a sequência da rota" text="O servidor libera uma etapa por vez." />
        </div>
      </header>

      <section aria-label="Indicadores do posto" className="grid grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-6">
        <StatusCard icon={PackageCheck} label="Disponíveis agora" value={kpiValue('available')} caption="Prontas nesta célula" tone="emerald" {...groupCard('available')} />
        <StatusCard icon={RotateCcw} label="Solicitadas" value={queueKnown ? queue.summary?.awaiting_release ?? queue.awaiting_release?.length ?? 0 : '—'} caption="Aguardando aprovação/liberação" tone="amber" {...groupCard('awaiting_release')} />
        <StatusCard icon={Truck} label="A caminho" value={kpiValue('on_way')} caption="Etapas anteriores pendentes" tone="blue" {...groupCard('on_way')} />
        <StatusCard icon={CheckCircle2} label="Concluídas no turno" value={kpiValue('completed')} caption="Baixas confirmadas" tone="violet" {...groupCard('completed')} />
        <StatusCard icon={RefreshCw} label="Fila local pendente" value={unsyncedCount} caption={unsyncedCount ? 'Aguardando sincronização' : 'Tudo sincronizado'} tone={unsyncedCount ? 'amber' : 'slate'} spin={flushing} />
        <StatusCard icon={BellRing} label="Realtime da célula" value={!online ? 'Offline' : realtimeStatus === 'SUBSCRIBED' ? 'Ativo' : ['CHANNEL_ERROR', 'TIMED_OUT'].includes(realtimeStatus) ? 'Indisponível' : 'Conectando'} caption="Atualização da fila" tone={online && realtimeStatus === 'SUBSCRIBED' ? 'emerald' : 'amber'} />
      </section>

      {queueError?.scope === queueScope && <section role="alert" className="rounded-2xl border border-rose-500/30 bg-rose-500/5 p-4">
        <p className="font-semibold text-rose-700 dark:text-rose-300">Não foi possível atualizar as peças do posto</p>
        <p className="mt-1 text-sm text-muted-foreground">{queueError.message} A fila pode estar desatualizada.</p>
        <Button variant="outline" className="mt-3" disabled={loadingQueue} onClick={() => loadQueue()}>Tentar carregar fila novamente</Button>
      </section>}
      {(queueError?.scope !== queueScope || queueKnown) && <ReplacementQueueWorkspace key={queueScope} queue={queue} loading={loadingQueue}
        detailScope={JSON.stringify([user?.id, user?.permission_version, workspace?.context?.id,
          workspace?.context?.generation, session?.session_id, selectedCellId, selectedMachineId])}
        pendingOffset={pendingShowAll ? 0 : pendingOffset} pendingLimit={pendingLimit}
        pendingShowAll={pendingShowAll} pendingLot={pendingLot}
        pendingLoading={loadingQueue || queueState.requestScope !== queueRequestScope}
        onSearchChange={handlePendingSearch} onPendingPageChange={setPendingOffset}
        onPendingShowAllChange={showAll => { setPendingShowAll(showAll); setPendingOffset(0); }}
        onPendingLotChange={lot => { setPendingLot(lot); setPendingOffset(0); }}
        stationLayout group={activeGroup} renderScanBar={renderScanBar} autoReprintReason={STATION_REPRINT_REASON} />}

    </div>
  );
}

/**
 * Coleta compacta no topo do detalhe: peça selecionada, leitura e resultado em
 * duas linhas, fixas enquanto o operador rola o desenho e as informações de corte.
 */
function StationScanBar({ inputRef, barcode, processing, lastResult, focused, onFocusChange, onResume, onChange, onSubmit, selected, rank, groupLabel }) {
  const piece = selected ? replacementDisplayPiece(selected) : null;
  const tone = !lastResult ? 'bg-secondary/40 text-foreground'
    : lastResult.success ? 'bg-emerald-500/10 text-emerald-800 dark:text-emerald-200'
    : lastResult.result_status === 'offline_queued' ? 'bg-amber-500/10 text-amber-800 dark:text-amber-200'
    : 'bg-rose-500/10 text-rose-800 dark:text-rose-200';
  return (
    <section aria-label="Coleta da peça substituta" className="lf-station-scanbar sticky top-2 z-20 space-y-2 rounded-2xl border border-primary/25 bg-card p-2.5 shadow-md">
      <form className="flex flex-wrap items-center gap-2" onSubmit={(event) => { event.preventDefault(); onSubmit(); }}>
        <div className="min-w-0 flex-1 basis-52">
          {selected ? <>
            <p className="font-mono text-sm font-bold">{selected.replacement_code}</p>
            <p className="flex flex-wrap gap-x-1.5 text-[11px] text-muted-foreground">
              {rank && <span className="rounded bg-secondary px-1.5 font-semibold tabular-nums text-foreground">{rank}º</span>}
              <span>Lote {piece.general_lot_code || '—'}</span><span>· {groupLabel}</span>
            </p>
          </> : <p className="text-xs font-semibold text-muted-foreground">Bipe a etiqueta de qualquer peça disponível nesta célula.</p>}
        </div>
        <div className="relative min-w-0 flex-[2_1_17rem]">
          <ScanLine className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-amber-600" aria-hidden="true" />
          <Label htmlFor="replacement-barcode" className="sr-only">Código de barras da peça substituta</Label>
          <Input
            id="replacement-barcode"
            ref={inputRef}
            value={barcode}
            onChange={onChange}
            onFocus={() => onFocusChange(true)}
            onBlur={() => onFocusChange(false)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') { event.preventDefault(); onSubmit(); }
            }}
            disabled={processing}
            autoComplete="off"
            aria-label="Código de barras da peça substituta"
            placeholder="Bipe a etiqueta da peça substituta"
            className="h-11 rounded-xl border-2 border-primary/50 pl-9 font-mono text-base font-semibold focus-visible:ring-primary/30"
          />
        </div>
        <Button type="submit" className="h-11 rounded-xl px-4" disabled={processing || !barcode.trim()}>{processing ? 'Validando…' : 'Validar'}</Button>
        {focused || processing
          ? <span className="inline-flex h-8 items-center gap-1.5 rounded-full bg-emerald-500/10 px-3 text-[11px] font-bold text-emerald-700 dark:text-emerald-300"><span className="h-2 w-2 animate-pulse rounded-full bg-emerald-500" aria-hidden="true" />Leitor ativo</span>
          : <Button type="button" variant="outline" className="h-8 rounded-full border-amber-500/40 bg-amber-500/10 px-3 text-[11px] font-bold text-amber-800 hover:bg-amber-500/20 dark:text-amber-200" onClick={onResume}>Leitor pausado · retomar</Button>}
      </form>
      <div role="status" aria-live="polite" className={`flex flex-wrap items-center gap-x-3 gap-y-0.5 rounded-xl px-3 py-1.5 text-xs ${tone}`}>
        {lastResult ? <>
          {lastResult.success ? <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" /> : <ShieldAlert className="h-4 w-4 shrink-0" aria-hidden="true" />}
          <strong>{lastResult.message}</strong>
          <span className="break-all font-mono">{lastResult.barcode}</span>
          {!lastResult.success && (lastResult.reason_code || lastResult.result_status) && (
            <details className="text-[11px] opacity-80"><summary className="cursor-pointer">Detalhe técnico</summary><span className="break-all font-mono">{lastResult.reason_code || lastResult.result_status}</span></details>
          )}
          {lastResult.expected_stage && <span>Etapa esperada: <strong>{lastResult.expected_stage}</strong></span>}
        </> : <>
          <strong>Aguardando leitura.</strong>
          <span className="text-muted-foreground">O sistema valida célula, operador, máquina e sequência produtiva. Somente peças disponíveis nesta célula recebem baixa; uma bipagem antecipada é bloqueada sem alterar a produção.</span>
        </>}
      </div>
    </section>
  );
}

function HeaderDetail({ icon: Icon, title, text }) {
  return <p className="flex items-center gap-1.5 text-[11px] text-muted-foreground" title={text}><Icon className="h-3.5 w-3.5 shrink-0 text-primary" aria-hidden="true" /><strong className="font-bold text-foreground">{title}</strong><span className="hidden 2xl:inline">· {text}</span></p>;
}

function StatusCard({ icon: Icon, label, value, caption, tone, spin = false, active = false, onClick }) {
  const tones = {
    emerald: 'text-emerald-600 bg-emerald-500/10 border-emerald-500/15',
    blue: 'text-blue-600 bg-blue-500/10 border-blue-500/15',
    violet: 'text-violet-600 bg-violet-500/10 border-violet-500/15',
    amber: 'text-amber-600 bg-amber-500/10 border-amber-500/15',
    slate: 'text-slate-500 bg-slate-500/10 border-slate-500/15',
  };
  const Tag = onClick ? 'button' : 'div';
  // Label and value stay siblings: the caption is read by screen readers and shown on hover.
  return (
    <Tag {...(onClick ? { type: 'button', onClick, 'aria-pressed': active } : {})} title={caption}
      className={`lf-operation-kpi flex min-h-14 min-w-0 items-center gap-2.5 rounded-xl border bg-card px-3 py-2 text-left shadow-sm transition-colors ${active ? 'border-primary ring-2 ring-primary/20' : 'border-border/70'} ${onClick ? 'hover:bg-secondary/30' : ''}`}>
      <span className={`inline-flex shrink-0 rounded-lg border p-1.5 ${tones[tone] || tones.slate}`}><Icon className={`h-4 w-4 ${spin ? 'animate-spin' : ''}`} /></span>
      <span className="min-w-0 flex-1 text-xs font-semibold leading-tight">{label}</span>
      <span className="sr-only">{caption}</span>
      <span className={`font-black tabular-nums text-foreground ${String(value).length > 8 ? 'text-sm' : 'text-xl'}`}>{value}</span>
    </Tag>
  );
}

function FreshReplacementStation() {
  const [ready, setReady] = useState(false);

  useEffect(() => {
    let active = true;
    clearOperatorSession({ notifyServer: true, keepSuspended: true }).finally(() => {
      if (active) setReady(true);
    });
    return () => { active = false; };
  }, []);

  if (!ready) {
    return <div className="flex min-h-[70vh] items-center justify-center"><RefreshCw className="h-7 w-7 animate-spin text-amber-500" /></div>;
  }

  return (
    <OperationalLoginGate
      sessionPurpose="replacement"
      pageTitle="Posto de Reposição"
      pageSubtitle="BAIXA PRODUTIVA POR CÉLULA"
      pageDescription="Acesso exclusivo para colaboradores liberados no cadastro de operadores."
      submitLabel="Entrar no Posto de Reposição"
      accessTitle="Acesso autorizado à reposição"
      accessDescription="Informe seu login e matrícula. O servidor verificará sua liberação antes de abrir as células."
      icon={RotateCcw}
    >
      <ReplacementStation />
    </OperationalLoginGate>
  );
}

function ContextDetail({ icon: Icon, title, text }) {
  return (
    <div className="flex items-start gap-3 border-border/60 p-4 sm:border-r sm:last:border-r-0">
      <Icon className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
      <div><p className="text-xs font-bold">{title}</p><p className="mt-0.5 text-[11px] text-muted-foreground">{text}</p></div>
    </div>
  );
}

export default FreshReplacementStation;

