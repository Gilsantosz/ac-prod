import { getWorkspaceContext } from '@/lib/sectorWorkspaceRuntime.mjs';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useCollectionPieceTraceability } from '@/hooks/useCollectionPieceTraceability';
import { useStaggeredQueryPolling } from '@/hooks/useStaggeredQueryPolling';
import { Activity, AlertTriangle, BellRing, CheckCircle2, ClipboardList, Clock3, Factory, LockKeyhole, Maximize2, Monitor, RadioTower, RotateCcw, ScanLine, Users, Wifi, WifiOff, XCircle } from 'lucide-react';
import { toast } from 'sonner';
import PageHeader from '@/components/ui/PageHeader';
import { Button } from '@/components/ui/button';
import '@/styles/collection-workstation.css';
import TraceabilityScannerPanel from '@/components/traceability/TraceabilityScannerPanel';
import RfidReadinessPanel from '@/components/traceability/RfidReadinessPanel';
import OccurrenceQuickDialog from '@/components/entry/OccurrenceQuickDialog';
import CollectionQueuePanel from '@/components/entry/CollectionQueuePanel';
import { useAuth } from '@/lib/AuthContext';
import { canRejectPieces, REJECTION_BLOCKED_HINT } from '@/lib/qualityRejectionAccess';
import { withPieceSpecs } from '@/lib/collectionPieceSpecs';
import { useOperatorSession } from '@/hooks/useOperatorSession';
import { useCollectionQueue } from '@/hooks/useCollectionQueue';
import {
  COLLECTION_QUERY_REFRESH_INTERVAL_MS,
  scheduleCollectionQueryInvalidation,
} from '@/hooks/collectionQueryInvalidation';
import { useCells } from '@/hooks/useCells';
import { getOperatorAllowedCells } from '@/lib/operatorCellRules';
import { fetchProductionMachines } from '@/lib/traceabilityService';
import { registerReadingOccurrence } from '@/lib/productionHistoryService';
import {
  COLLECTION_EVENT_KINDS,
  dispatchCollectionEvent,
} from '@/lib/collectionEventDispatcher';

// Novos componentes operacionais da célula
import CollectionRecentReadsPanel from '@/components/collection/CollectionRecentReadsPanel';
import CollectionPieceDetailPanel from '@/components/collection/CollectionPieceDetailPanel';
import CollectionRejectPieceModal from '@/components/collection/CollectionRejectPieceModal';
import CollectionBlockedPieceModal from '@/components/collection/CollectionBlockedPieceModal';
import { blockedFlowFromFeedback } from '@/lib/collectionBlockedFlow';
import CollectionPieceTraceabilityDrawer from '@/components/collection/CollectionPieceTraceabilityDrawer';
import PieceDetailDialog from '@/components/consultation/PieceDetailDialog';
import CollectionPieceSearch, { CollectionPieceSearchField } from '@/components/collection/CollectionPieceSearch';
import { canUserViewRoute, hasUserPermission } from '@/config/appRoutes';
import TraceabilityKpiCards from '@/components/traceability/TraceabilityKpiCards';
import ActiveDowntimeBanner from '@/components/collection/ActiveDowntimeBanner';
import DowntimeDialog from '@/components/collection/DowntimeDialog';
import CollectionIdlePrompt from '@/components/collection/CollectionIdlePrompt';
import CollectionFullscreenKiosk from '@/components/collection/CollectionFullscreenKiosk';
import CollectionLotBanner from '@/components/collection/CollectionLotBanner';
import CollectionMetric from '@/components/collection/CollectionMetric';
import CollectionTeamBanner from '@/components/collection/CollectionTeamBanner';
import CollectionAbsenceNotice from '@/components/collection/CollectionAbsenceNotice';
import { collectionFeedbackMessage, hasCollectionLotIdentity, mergeCollectionFeedback, normalizeCollectionFeedback, resolveCollectionLotContext, restoreCollectionFeedback } from '@/lib/collectionFeedback';
import CollectionVolumeEntryPanel from '@/components/collection/CollectionVolumeEntryPanel';
import CollectionErrorBoundary from '@/components/ui/CollectionErrorBoundary';
import { getActiveDowntime } from '@/lib/downtimeService';
import { requestSessionActivity } from '@/lib/sessionActivity';
import { useCollectionOrderLoad } from '@/hooks/useCollectionOrderLoad';
import { useCollectionOperatorContext } from '@/hooks/useCollectionOperatorContext';
import { useCollectionActiveContextSync } from '@/hooks/useCollectionActiveContextSync';
import { getConfirmedOperatorContext } from '@/lib/operatorSessionService';
import {
  COLLECTION_STATES,
  collectionStateFromResult,
  isCollectionTerminalState,
} from '@/lib/collectionStateMachine';
import {
  getPieceTraceability,
  rejectPieceFromCollection,
  getCollectionKpis,
  getOperatorShiftKpisV2,
  requestPieceReplacement,
} from '@/lib/collectionService';
import { applyCollectionTerminalResultToCache, collectionSnapshotIsBehindDecision, collectionSnapshotMatchesPendingLot, preserveCollectionSnapshotIdentity } from '@/lib/collectionLocalProjection';
import { resolveCollectionSnapshotAfterLocalUpdates, scheduleCollectionCounterReconciliation } from '@/hooks/collectionCounterReconciliation';
import { useCollectionLotKpiReconciliation } from '@/hooks/useCollectionLotKpiReconciliation';
import { currentShiftName, officialShiftTimes } from '@/lib/shiftClock';
import '@/styles/operations-workspace.css';

const COLLECTION_STATUS_TOAST_ID = 'collection-live-status';
const COLLECTION_SAFETY_RECONCILIATION_MIN_MS = 60_000;
const COLLECTION_SAFETY_RECONCILIATION_JITTER_MS = 30_000;

function getShiftRange(shift, reference = new Date(), startTime = null, endTime = null) {
  // Sem horário no cadastro do operador, vale a jornada oficial do turno.
  if (!startTime || !endTime) {
    const official = officialShiftTimes(shift) || officialShiftTimes('3º Turno');
    startTime = official.start;
    endTime = official.end;
  }
  const start = new Date(reference);
  const end = new Date(reference);
  const [sH, sM] = String(startTime).split(':').map(Number);
  const [eH, eM] = String(endTime).split(':').map(Number);
  start.setHours(sH || 0, sM || 0, 0, 0);
  end.setHours(eH || 0, eM || 0, 0, 0);

  // Turnos que viram a noite (ex.: 21:45 até 06:30): antes da saída, o turno começou ontem.
  if (end <= start) {
    if (reference.getHours() * 60 + reference.getMinutes() < (eH || 0) * 60 + (eM || 0)) {
      start.setDate(start.getDate() - 1);
    } else {
      end.setDate(end.getDate() + 1);
    }
  }
  return { dateFrom: start.toISOString(), dateTo: end.toISOString() };
}


function mergeCanonicalPiece(previous, traceability) {
  const canonical = traceability?.piece || {};
  const lot = canonical.production_lots || {};
  const order = lot.production_orders || {};
  const readings = traceability?.readings || [];

  return {
    ...(previous || {}),
    ...canonical,
    id: canonical.id || previous?.id,
    piece_uid: canonical.piece_uid || canonical.traceability_code || previous?.piece_uid,
    traceability_code: canonical.traceability_code || canonical.piece_uid || previous?.traceability_code,
    piece_name: canonical.piece_name || previous?.piece_name,
    status: canonical.status || previous?.status,
    replacement_status: canonical.replacement_status || previous?.replacement_status,
    lot_id: canonical.lot_id || lot.id || previous?.lot_id,
    lot_code: canonical.lot_code || lot.lot_code || previous?.lot_code,
    order_number: canonical.order_number || order.order_number || order.order_code || previous?.order_number,
    client_name: canonical.customer_name || order.customer_name || lot.customer_name || previous?.client_name,
    current_stage: canonical.current_stage || previous?.current_stage,
    current_stage_name: canonical.current_stage || previous?.current_stage_name,
    route: traceability?.route || previous?.route || [],
    completedSteps: readings.filter((reading) => reading.status === 'approved').map((reading) => reading.step_name),
  };
}


export default function TraceabilityCollection({ embedded = false, onChangeOperator }) {
  const { user } = useAuth();
  // O banco só aceita reprovação de quem gerencia a Qualidade; a tela segue a mesma regra.
  const canRejectPiece = canRejectPieces(user);
  const { session: opSession, setContext: setOpSessionContext } = useOperatorSession();
  const { activeCells, isLoading: cellsLoading } = useCells();
  const queryClient = useQueryClient();
  const [mode, setMode] = useState('scanner');
  
  const [searchParams] = useSearchParams();
  const urlPieceCode = searchParams.get('code') || searchParams.get('piece') || searchParams.get('q') || searchParams.get('openTraceability');

  useEffect(() => {
    if (urlPieceCode) {
      setTraceabilityCodeForDrawer(urlPieceCode);
      setTraceabilityOpen(true);
    }
  }, [urlPieceCode]);

  // Estados para as duas colunas operacionais da célula
  const [selectedPiece, setSelectedPiece] = useState(null);
  const [traceSelectionIntent, setTraceSelectionIntent] = useState({ kind: 'automatic', sequence: 0 });
  const [traceabilityCodeForDrawer, setTraceabilityCodeForDrawer] = useState(null);
  const [traceabilityOpen, setTraceabilityOpen] = useState(false);
  const [detailPieceId, setDetailPieceId] = useState(null);
  const [pieceSearchOpen, setPieceSearchOpen] = useState(false);
  // A mesma autorização da página de Lotes e Pedidos, de onde vem o detalhamento.
  const canConsultPieces = canUserViewRoute(user, '/consulta-pedidos');
  const openPieceSearch = canConsultPieces ? () => setPieceSearchOpen(true) : undefined;
  const detailReturnRef = useRef(null);
  // Aberto de dentro de uma janela (consulta ou histórico), o detalhamento devolve o foco para ela.
  const openPieceDetail = pieceId => {
    const from = document.activeElement;
    detailReturnRef.current = from?.closest?.('[data-ui-layer="modal"]') ? from : null;
    setDetailPieceId(pieceId);
  };
  const [rejectModalOpen, setRejectModalOpen] = useState(false);
  const [pieceToReject, setPieceToReject] = useState(null);
  const [refreshReadsSignal, setRefreshReadsSignal] = useState(0);
  const refreshReadsTimerRef = useRef(null);
  const locallyProjectedEventIdsRef = useRef(new Set());
  const collectionSnapshotGenerationRef = useRef(0);

  // Estado para registro de paradas operacionais e modo kiosk em tela cheia
  const [downtimeDialogOpen, setDowntimeDialogOpen] = useState(false);
  const [downtimePrefill, setDowntimePrefill] = useState(null);
  // Última atividade do posto (leitura capturada, início da sessão, parada). Base do aviso de posto parado.
  const [lastActivityAt, setLastActivityAt] = useState(() => Date.now());
  const [kioskOpen, setKioskOpen] = useState(false);

  const feedbackSessionId = opSession?.session_id || null;
  const activeFeedbackSessionRef = useRef(feedbackSessionId);
  activeFeedbackSessionRef.current = feedbackSessionId;
  useEffect(() => {
    locallyProjectedEventIdsRef.current.clear();
  }, [feedbackSessionId]);
  const [feedbackState, setFeedback] = useState(() => {
    try {
      return restoreCollectionFeedback(localStorage.getItem(`traceability-last-feedback:${getWorkspaceContext()?.id || 'legacy'}`), feedbackSessionId);
    } catch {}
    return null;
  });
  // A troca de sessão oculta o feedback antigo já no primeiro render.
  const feedback = feedbackState?.operator_session_id === feedbackSessionId ? feedbackState : null;
  const latestClientEventIdRef = useRef(feedback?.client_event_id || null);
  // Bloqueio por etapa pulada abre o aviso uma única vez por leitura; o feedback
  // restaurado do armazenamento local (recarga da página) nunca reabre o aviso.
  const [blockedRead, setBlockedRead] = useState(null);
  const blockedSeenRef = useRef(new Set(feedback?.client_event_id ? [feedback.client_event_id] : []));
  useEffect(() => {
    const block = blockedFlowFromFeedback(feedback);
    if (!block?.clientEventId || blockedSeenRef.current.has(block.clientEventId)) return;
    blockedSeenRef.current.add(block.clientEventId);
    setBlockedRead(block);
    navigator.vibrate?.([200, 80, 200]);
  }, [feedback]);
  const feedbackRef = useRef(feedback);
  const activeCollectionScopeRef = useRef(null);
  const feedbackCollectionScopeRef = useRef(null);
  const [lastIdentifiedFeedbackState, setLastIdentifiedFeedback] = useState(() => (
    hasCollectionLotIdentity(feedback) ? feedback : null
  ));
  const lastIdentifiedFeedback = lastIdentifiedFeedbackState?.operator_session_id === feedbackSessionId
    ? lastIdentifiedFeedbackState : null;

  useEffect(() => {
    let restored = null;
    try {
      restored = restoreCollectionFeedback(localStorage.getItem(`traceability-last-feedback:${getWorkspaceContext()?.id || 'legacy'}`), feedbackSessionId);
    } catch {}
    feedbackRef.current = restored;
    // Um feedback restaurado pertence à sessão, mas pode ter sido produzido
    // antes de outra estação trocar o lote ativo. A fotografia atual do banco
    // decide a prioridade assim que o escopo da estação estiver disponível.
    feedbackCollectionScopeRef.current = null;
    latestClientEventIdRef.current = restored?.client_event_id || null;
    setFeedback(restored);
    setLastIdentifiedFeedback(hasCollectionLotIdentity(restored) ? restored : null);
    setSelectedPiece(null);
  }, [feedbackSessionId]);

  const updateFeedback = useCallback((incomingFeedback) => {
    if (!feedbackSessionId || activeFeedbackSessionRef.current !== feedbackSessionId) return null;
    if (incomingFeedback?.client_event_id && latestClientEventIdRef.current
      && incomingFeedback.client_event_id !== latestClientEventIdRef.current) return null;
    const previous = feedbackRef.current?.operator_session_id === feedbackSessionId ? feedbackRef.current : null;
    const newFeedback = mergeCollectionFeedback(previous, incomingFeedback
      ? { ...incomingFeedback, operator_session_id: feedbackSessionId } : null);
    feedbackRef.current = newFeedback;
    feedbackCollectionScopeRef.current = activeCollectionScopeRef.current;
    setFeedback(newFeedback);
    if (hasCollectionLotIdentity(newFeedback)) {
      const lotContext = { operator_session_id: feedbackSessionId, lot: newFeedback.lot, general_lot: newFeedback.general_lot, order: newFeedback.order };
      setLastIdentifiedFeedback(lotContext);
    }
    if (newFeedback) {
      try {
        const toSave = {
          operator_session_id: feedbackSessionId,
          client_event_id: newFeedback.client_event_id,
          captured_at_client: newFeedback.captured_at_client,
          decided_at: newFeedback.decided_at,
          collection_state: newFeedback.collection_state,
          success: newFeedback.success,
          status: newFeedback.status,
          message: newFeedback.message,
          general_lot: newFeedback.general_lot,
          general_lot_code: newFeedback.general_lot_code,
          lot: newFeedback.lot ? {
            id: newFeedback.lot.id,
            lot_code: newFeedback.lot.lot_code,
            general_lot_code: newFeedback.lot.general_lot_code,
            current_status: newFeedback.lot.current_status,
            status: newFeedback.lot.status,
            progress_percent: newFeedback.lot.progress_percent,
            pcp_import_batch_id: newFeedback.lot.pcp_import_batch_id,
          } : null,
          order: newFeedback.order ? {
            id: newFeedback.order.id,
            order_code: newFeedback.order.order_code,
            order_number: newFeedback.order.order_number,
            customer_name: newFeedback.order.customer_name,
          } : null,
          item: newFeedback.item ? {
            id: newFeedback.item.id,
            item_code: newFeedback.item.item_code,
            traceability_code: newFeedback.item.traceability_code,
            piece_uid: newFeedback.item.piece_uid,
            piece_name: newFeedback.item.piece_name || newFeedback.item.name,
            current_step: newFeedback.item.current_step,
            status: newFeedback.item.status,
          } : null,
          route: newFeedback.route ? {
            id: newFeedback.route.id,
            step_name: newFeedback.route.step_name,
            cell_name: newFeedback.route.cell_name,
            step_order: newFeedback.route.step_order,
          } : null,
          reading: newFeedback.reading ? {
            id: newFeedback.reading.id,
            created_at: newFeedback.reading.created_at,
            tag_id: newFeedback.reading.tag_id,
            tag_value: newFeedback.reading.tag_value,
            reader_type: newFeedback.reading.reader_type,
            station_name: newFeedback.reading.station_name,
            cell_name: newFeedback.reading.cell_name,
            operator: newFeedback.reading.operator,
            status: newFeedback.reading.status,
            is_rework: newFeedback.reading.is_rework,
          } : null,
          lot_progress_percent: newFeedback.lot_progress_percent,
        };
        localStorage.setItem(`traceability-last-feedback:${getWorkspaceContext()?.id || 'legacy'}`, JSON.stringify(toSave));
      } catch {}
    } else {
      try { localStorage.removeItem(`traceability-last-feedback:${getWorkspaceContext()?.id || 'legacy'}`); } catch {}
    }
    return newFeedback;
  }, [feedbackSessionId]);

  const [rejecting, setRejecting] = useState(false);

  // Ocorrência por leitura específica
  const [readingOccurrenceOpen, setReadingOccurrenceOpen] = useState(false);
  const [readingOccurrenceSuggestion, setReadingOccurrenceSuggestion] = useState(null);
  const [readingOccurrenceLoading, setReadingOccurrenceLoading] = useState(false);

  // Operador e célula: preferir sessão operacional, fallback para auth
  const operator = opSession?.name || user?.name || user?.email || '';
  const operatorId = opSession?.id || null;
  const confirmedContext = getConfirmedOperatorContext(opSession);

  // Listas de células estritamente autorizadas para este operador
  const displayCells = useMemo(() => {
    return getOperatorAllowedCells({ user, opSession, allCells: activeCells });
  }, [user, opSession, activeCells]);

  const [cellName, setCellName] = useState(() => {
    if (confirmedContext) return confirmedContext.cellName;
    if (opSession?.primary_cell) {
      const pCell = opSession.cells?.find(c => c.id === opSession.primary_cell);
      if (pCell) return pCell.name;
    }
    try { return user?.cell || localStorage.getItem(`traceability-cell:${getWorkspaceContext()?.id || 'legacy'}`) || ''; }
    catch { return user?.cell || ''; }
  });
  const selectedCellId = useMemo(() => (
    displayCells.find((cell) => cell.name === cellName || cell.id === cellName)?.id
    || null
  ), [displayCells, cellName]);

  const [shift, setShift] = useState(() => opSession?.shift || currentShiftName());
  const [machine, setMachine] = useState(() => confirmedContext
    ? { id: confirmedContext.machineId, name: confirmedContext.machineName }
    : null);
  const shiftRange = useMemo(() => {
    return getShiftRange(shift, new Date(), opSession?.shift_start_time, opSession?.shift_end_time);
  }, [shift, opSession?.shift_start_time, opSession?.shift_end_time]);

  // Garantir que a célula selecionada esteja na lista de células permitidas do operador
  useEffect(() => {
    if (confirmedContext) {
      // Preferências antigas não podem mudar o contexto de leituras pendentes.
      const confirmedCell = displayCells.find((cell) => cell.id === confirmedContext.cellId);
      setCellName(confirmedCell?.name || confirmedContext.cellName);
      return;
    }
    if (displayCells.length > 0) {
      const isAllowed = displayCells.some(c => c.name === cellName || c.id === cellName);
      if (!isAllowed) {
        setCellName(displayCells[0].name);
      }
    } else if (opSession || user?.role === 'operator') {
      setCellName('');
    }
  }, [displayCells, cellName, opSession, user, confirmedContext?.cellId, confirmedContext?.cellName]);

  // Sincronizar célula e turno quando a sessão operacional mudar
  useEffect(() => {
    if (!confirmedContext && opSession?.primary_cell) {
      const pCell = opSession.cells?.find(c => c.id === opSession.primary_cell);
      if (pCell) setCellName(pCell.name);
    }
    if (opSession?.shift) setShift(opSession.shift);
  }, [opSession?.token, opSession?.primary_cell, opSession?.shift, confirmedContext?.cellId]);

  useEffect(() => {
    if (!cellName) return;
    try { localStorage.setItem(`traceability-cell:${getWorkspaceContext()?.id || 'legacy'}`, cellName); }
    catch { /* armazenamento indisponível */ }
  }, [cellName]);

  // Carregar máquinas da célula
  const { data: machines = [], isLoading: machinesLoading } = useQuery({
    queryKey: ['production-machines', cellName],
    queryFn: () => fetchProductionMachines(cellName),
    enabled: !!cellName,
    initialData: [],
  });

  // Carregar Parada Ativa se existir
  const { data: activeDowntime, refetch: refetchActiveDowntime } = useQuery({
    queryKey: ['active-downtime', cellName, machine?.id],
    queryFn: ({ signal }) => getActiveDowntime({ machineId: machine?.id || null, cellId: null, signal }),
    enabled: !!cellName,
    refetchInterval: false,
  });
  useStaggeredQueryPolling(queryClient, ['active-downtime', cellName, machine?.id], !!cellName);

  // Filtrar máquinas autorizadas do operador para a célula selecionada
  const displayMachines = useMemo(() => {
    if (!opSession || !opSession.machines?.length) return machines;
    const selectedCellObj = opSession.cells.find(c => c.name === cellName || c.id === cellName);
    if (!selectedCellObj) return [];
    return opSession.machines.filter(m => m.cell_id === selectedCellObj.id);
  }, [opSession, machines, cellName]);
  const selectedMachineId = useMemo(() => (
    machine?.id && displayMachines.some((candidate) => candidate.id === machine.id)
      ? machine.id
      : null
  ), [displayMachines, machine?.id]);
  const activeCollectionScope = [
    feedbackSessionId || '',
    selectedCellId || String(cellName || '').trim().toLowerCase(),
    machine?.id || '',
  ].join(':');
  activeCollectionScopeRef.current = activeCollectionScope;
  const { events: selectedPieceEvents, loading: loadingPieceEvents,
    refresh: refreshSelectedPieceTraceability, installReadings: installCanonicalPieceReadings,
    canonicalPiece: selectedPieceCanonical } = useCollectionPieceTraceability({
    piece: selectedPiece, selectionIntent: traceSelectionIntent, refreshSignal: refreshReadsSignal,
    scope: activeCollectionScope,
  });
  const selectedPieceWithSpecs = useMemo(() => withPieceSpecs(selectedPiece, selectedPieceCanonical), [selectedPiece, selectedPieceCanonical]);
  const selectPieceAutomatically = useCallback((piece, eventId) => {
    const target = piece?.id || piece?.piece_uid || null;
    setSelectedPiece(piece);
    setTraceSelectionIntent(previous => previous.kind === 'automatic' && eventId
      && previous.eventId === eventId && previous.target === target ? previous
      : { kind: 'automatic', eventId, target, sequence: previous.sequence + 1 });
  }, []);
  const selectPieceByUser = useCallback(piece => {
    setSelectedPiece(piece);
    setTraceSelectionIntent(previous => ({ kind: 'manual', sequence: previous.sequence + 1 }));
  }, []);


  // Auto-selecionar ou recuperar máquina
  useEffect(() => {
    if (confirmedContext) {
      const confirmedMachine = displayMachines.find((item) => item.id === confirmedContext.machineId);
      setMachine((previous) => confirmedMachine || (previous?.id === confirmedContext.machineId
        ? previous
        : { id: confirmedContext.machineId, name: confirmedContext.machineName }));
      return;
    }
    // Com mais de uma célula liberada, quem escolhe o posto é o operador: a máquina única não
    // confirma a célula sozinha (a confirmação fixa o posto até "Trocar operador").
    if (displayMachines.length === 1 && displayCells.length <= 1) {
      setMachine(displayMachines[0]);
    } else if (displayMachines.length >= 1) {
      const savedId = sessionStorage.getItem(`selected-machine-id-${getWorkspaceContext()?.id || 'legacy'}-${cellName}`);
      const savedMachine = displayMachines.find(m => m.id === savedId);
      if (savedMachine) {
        setMachine(savedMachine);
      } else {
        setMachine(null);
      }
    } else {
      setMachine(null);
    }
  }, [displayMachines, displayCells.length, cellName, confirmedContext?.machineId, confirmedContext?.machineName]);

  const {
    contextReady: collectionContextReady,
    contextMessage: collectionContextMessage,
    error: contextSyncError,
    retry: retryContextSync,
  } = useCollectionOperatorContext({
    session: opSession,
    cellId: selectedCellId,
    machineId: selectedMachineId,
    setContext: setOpSessionContext,
  });

  // "Trocar operador / equipe": a próxima sessão escolhe o posto de novo. A máquina lembrada
  // reabria o posto já confirmado na última célula, sem dar chance de mudar.
  const handleChangeOperator = () => {
    try {
      const prefix = `selected-machine-id-${getWorkspaceContext()?.id || 'legacy'}-`;
      Object.keys(sessionStorage).filter((key) => key.startsWith(prefix)).forEach((key) => sessionStorage.removeItem(key));
    } catch { /* armazenamento indisponível */ }
    onChangeOperator?.();
  };

  const handleMachineChange = (selected) => {
    if (confirmedContext) return;
    setMachine(selected);
    if (selected) {
      sessionStorage.setItem(`selected-machine-id-${getWorkspaceContext()?.id || 'legacy'}-${cellName}`, selected.id);
    } else {
      sessionStorage.removeItem(`selected-machine-id-${getWorkspaceContext()?.id || 'legacy'}-${cellName}`);
    }
  };

  const {
    activeContext: realtimeActiveContext,
    hasRealtimeUpdate: hasRealtimeActiveContextUpdate,
    resetRealtimeUpdate: resetRealtimeActiveContextUpdate,
  } = useCollectionActiveContextSync({
    cellId: selectedCellId,
    cellName,
    machineId: machine?.id || null,
    queryClient,
    realtimeEnabled: false,
    periodicReconciliationEnabled: false,
  });
  // A fotografia da estação resolve o lote ativo no servidor. Manter a chave
  // sem o lote da última peça evita criar uma query nova a cada ACK terminal;
  // trocas de lote chegam pela reconciliação central da mesma query estável.
  const kpiBatchId = null;

  // KPIs consistentes com a fonte do histórico de coletas
  const { data: kpis = {}, isError: kpisUnavailable, dataUpdatedAt: kpisUpdatedAt } = useQuery({
    queryKey: [
      'collection-kpis',
      cellName,
      machine?.id,
      shift,
      shiftRange.dateFrom,
      shiftRange.dateTo,
      kpiBatchId,
    ],
    queryFn: async ({ queryKey }) => {
      const startedGeneration = collectionSnapshotGenerationRef.current;
      const snapshot = await getCollectionKpis({
        cellName,
        workstationId: machine?.id || null,
        shift: shift || null,
        dateFrom: shiftRange.dateFrom,
        dateTo: shiftRange.dateTo,
        pcpImportBatchId: kpiBatchId,
      });
      if (collectionSnapshotIsBehindDecision(queryClient.getQueryData(queryKey), snapshot)) {
        return { ...queryClient.getQueryData(queryKey), counter_reconciliation_required: true };
      }
      if (startedGeneration !== collectionSnapshotGenerationRef.current) {
        return resolveCollectionSnapshotAfterLocalUpdates({
          queryClient, queryKey, startedGeneration,
          currentGeneration: collectionSnapshotGenerationRef.current, snapshot,
        });
      }
      if (!collectionSnapshotMatchesPendingLot(queryClient.getQueryData(queryKey), snapshot)) {
        throw new Error('Indicadores do novo lote aguardando confirmação do servidor.');
      }
      return {
        ...preserveCollectionSnapshotIdentity(queryClient.getQueryData(queryKey), snapshot),
        _collection_snapshot_completed_at: Date.now(),
      };
    },
    enabled: !!cellName,
    staleTime: 0,
    refetchOnMount: true,
    retry: false,
    refetchInterval: false,
  });

  const { data: shiftKpis = {}, isError: shiftKpisUnavailable, dataUpdatedAt: shiftKpisUpdatedAt } = useQuery({
    queryKey: ['operator-shift-kpis', opSession?.id, shift, shiftRange.dateFrom, shiftRange.dateTo],
    queryFn: async ({ queryKey }) => {
      const startedGeneration = collectionSnapshotGenerationRef.current;
      const snapshot = await getOperatorShiftKpisV2(opSession?.id);
      return resolveCollectionSnapshotAfterLocalUpdates({
        queryClient, queryKey, startedGeneration,
        currentGeneration: collectionSnapshotGenerationRef.current, snapshot,
      });
    },
    enabled: !!opSession?.id,
    retry: false,
    refetchInterval: false,
  });

  const displayCellMetric = (value) => kpis.lot_kpis_stale || value == null || !Number.isFinite(Number(value)) ? '—' : Number(value);
  const scopedCollectionMetrics = kpis.metrics_scope === 'cell_recorded_volume_v1';
  const cellStats = {
    metrics_scope: kpis.metrics_scope,
    expected: displayCellMetric(kpis.expected),
    approved: displayCellMetric(kpis.approved),
    rejected: displayCellMetric(kpis.rejected),
    pending: displayCellMetric(kpis.pending),
    rework: displayCellMetric(kpis.rework),
    replacement: displayCellMetric(kpis.replacement),
    shiftApproved: shiftKpisUpdatedAt ? Number(shiftKpis.approved) || 0 : '—',
    shiftRejected: shiftKpisUpdatedAt ? Number(shiftKpis.rejected) || 0 : '—',
    shiftBlocked: shiftKpisUpdatedAt ? Number(shiftKpis.blocked) || 0 : '—',
    shiftProduced: shiftKpisUpdatedAt
      ? (Number(shiftKpis.approved) || 0) + (Number(shiftKpis.rejected) || 0)
      : '—',
    shiftUnitLabel: shiftKpis.metric_unit_label || kpis.metric_unit_label || null,
    shiftQuantity: shiftKpisUpdatedAt ? shiftKpis.approved_quantity ?? null : null,
    shiftGoal: shiftKpisUpdatedAt ? shiftKpis.shift_goal ?? null : null,
    shiftOffShift: shiftKpis.off_shift === true,
  };
  const activeGeneralLots = Array.isArray(kpis.active_general_lots) ? kpis.active_general_lots : [];
  // O snapshot e a projeção do ACK mantêm este contexto alinhado. Preferi-lo
  // impede que o feedback da peça anterior congele o banner depois de uma
  // reconciliação que já confirmou outro lote ativo.
  const activeContextPreferred = hasRealtimeActiveContextUpdate || kpis.active_context !== undefined;
  const {
    generalLot: currentGeneralLot,
    clientLotCode: currentClientLotCode,
    customerName: currentCustomerName,
    clientLotProgress: currentClientLotProgress,
  } = resolveCollectionLotContext({
    feedback,
    lastIdentifiedFeedback,
    activeGeneralLots,
    activeContext: hasRealtimeActiveContextUpdate ? realtimeActiveContext : kpis.active_context,
    selectedPiece,
    preferActiveContext: activeContextPreferred,
  });
  const currentLoad = useCollectionOrderLoad({
    batchId: currentGeneralLot.id, orderNumber: currentClientLotCode,
    allowed: canConsultPieces || hasUserPermission(user, 'view_traceability'),
  });
  const currentClientLotProgressDisplay = useMemo(() => {
    if (currentClientLotProgress != null) return currentClientLotProgress;
    const expected = Number(cellStats.expected);
    const approved = Number(cellStats.approved);
    if (!Number.isFinite(expected) || expected <= 0 || !Number.isFinite(approved)) return null;
    return Math.max(0, Math.min(100, (approved / expected) * 100));
  }, [cellStats.approved, cellStats.expected, currentClientLotProgress]);
  const displayFeedback = useMemo(() => {
    if (!feedback || currentClientLotProgressDisplay == null) return feedback;
    const feedbackLotCode = String(feedback.lot?.lot_code || '').trim();
    const currentLotCode = String(currentClientLotCode || '').trim();
    if (!feedbackLotCode || feedbackLotCode !== currentLotCode) return feedback;
    if (feedback.lot_progress_percent != null || feedback.lot?.progress_percent != null) return feedback;
    return {
      ...feedback,
      lot_progress_percent: currentClientLotProgressDisplay,
      lot: feedback.lot ? { ...feedback.lot, progress_percent: currentClientLotProgressDisplay } : feedback.lot,
    };
  }, [feedback, currentClientLotCode, currentClientLotProgressDisplay]);

  const refreshKpis = useCallback(() => {
    scheduleCollectionQueryInvalidation(queryClient, {
      predicate: (query) => {
        const key = query.queryKey || [];
        if (key[0] === 'collection-kpis') {
          return (!cellName || key[1] === cellName)
            && (!machine?.id || !key[2] || key[2] === machine.id);
        }
        if (key[0] === 'operator-shift-kpis') {
          return !opSession?.id || key[1] === opSession.id;
        }
        return false;
      },
    }, JSON.stringify(['collection-central-kpis', cellName || null, machine?.id || null, opSession?.id || null]));
  }, [queryClient, cellName, machine?.id, opSession?.id]);

  const refreshData = useCallback(() => {
    refreshKpis();
    if (refreshReadsTimerRef.current !== null) return;
    refreshReadsTimerRef.current = setTimeout(() => {
      refreshReadsTimerRef.current = null;
      setRefreshReadsSignal((value) => value + 1);
    }, COLLECTION_QUERY_REFRESH_INTERVAL_MS);
  }, [refreshKpis]);

  useEffect(() => {
    if (kpis.counter_reconciliation_required) {
      scheduleCollectionCounterReconciliation(queryClient, [
        'collection-kpis', cellName, machine?.id, shift,
        shiftRange.dateFrom, shiftRange.dateTo, kpiBatchId,
      ]);
    }
    if (shiftKpis.counter_reconciliation_required) {
      scheduleCollectionCounterReconciliation(queryClient, [
        'operator-shift-kpis', opSession?.id, shift, shiftRange.dateFrom, shiftRange.dateTo,
      ]);
    }
  }, [cellName, kpis.counter_reconciliation_required, machine?.id, opSession?.id,
    queryClient, shift, shiftKpis.counter_reconciliation_required,
    shiftRange.dateFrom, shiftRange.dateTo, kpiBatchId]);

  useCollectionLotKpiReconciliation({
    queryClient,
    cellName,
    machineId: machine?.id,
    stale: kpis.lot_kpis_stale,
  });

  useEffect(() => () => {
    if (refreshReadsTimerRef.current !== null) clearTimeout(refreshReadsTimerRef.current);
    refreshReadsTimerRef.current = null;
  }, [cellName, machine?.id, opSession?.id]);

  // Decisões e deltas são aplicados localmente no caminho quente. Esta leitura
  // completa existe apenas como reconciliação de segurança; a dispersão evita
  // que milhares de estações consultem histórico/KPIs no mesmo segundo. O
  // state_version retornado pelo snapshot continua sendo a revisão canônica.
  useEffect(() => {
    if (!cellName || !opSession?.id) return undefined;
    let cancelled = false;
    let timeoutId = null;

    const reconcileVisibleOnline = () => {
      if (cancelled || navigator.onLine === false || document.visibilityState === 'hidden') return;
      refreshData();
    };
    const schedule = () => {
      const jitter = Math.floor(Math.random() * COLLECTION_SAFETY_RECONCILIATION_JITTER_MS);
      timeoutId = window.setTimeout(() => {
        timeoutId = null;
        if (cancelled) return;
        reconcileVisibleOnline();
        schedule();
      }, COLLECTION_SAFETY_RECONCILIATION_MIN_MS + jitter);
    };
    const onVisibility = () => {
      if (document.visibilityState === 'visible') reconcileVisibleOnline();
    };

    window.addEventListener('focus', reconcileVisibleOnline);
    window.addEventListener('online', reconcileVisibleOnline);
    document.addEventListener('visibilitychange', onVisibility);
    schedule();
    return () => {
      cancelled = true;
      if (timeoutId !== null) window.clearTimeout(timeoutId);
      window.removeEventListener('focus', reconcileVisibleOnline);
      window.removeEventListener('online', reconcileVisibleOnline);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [cellName, machine?.id, opSession?.id, refreshData]);

  // ─── Função que processa um evento da fila ──────────────────────────────────
  const processEvent = useCallback(async (event) => {
    if (event.event_kind !== COLLECTION_EVENT_KINDS.REPLACEMENT_STAGE && !event.cellName && !cellName) {
      throw new Error('Célula não definida.');
    }
    const result = await dispatchCollectionEvent({
      cellName,
      shift,
      operator,
      operatorId,
      machineId: machine?.id || null,
      machineName: machine?.name || null,
      ...event,
    });
    return result;
  }, [cellName, shift, operator, operatorId, machine]);

  const handleQueueResult = useCallback(({
    event,
    result,
    error,
    state: providedState,
    enrichmentOnly = false,
  }) => {
    const eventSessionId = event?.operator_session_id || event?.operatorSessionId;
    if (eventSessionId && eventSessionId !== feedbackSessionId) return;
    const domainResult = normalizeCollectionFeedback(result || {});
    const state = providedState
      || collectionStateFromResult(result)
      || collectionStateFromResult(domainResult)
      || (error ? COLLECTION_STATES.RETRYING : null);
    const clientEventId = event?.client_event_id
      || result?.client_event_id
      || domainResult?.client_event_id
      || null;
    const isLatest = clientEventId
      && clientEventId === latestClientEventIdRef.current;

    if (isLatest && state) {
      updateFeedback({
        ...domainResult,
        client_event_id: clientEventId,
        collection_state: state,
        status: state.toLowerCase(),
        success: state === COLLECTION_STATES.APPROVED,
        alert_level: state === COLLECTION_STATES.APPROVED
          ? 'green'
          : isCollectionTerminalState(state)
            ? (state === COLLECTION_STATES.BLOCKED
              || state === COLLECTION_STATES.DUPLICATED
              || state === COLLECTION_STATES.PENDING_REVIEW
                ? 'yellow'
                : 'red')
            : 'blue',
        message: collectionFeedbackMessage({ message: domainResult?.message || error?.message }, state),
      });
    }

    if (!isCollectionTerminalState(state)) return;
    collectionSnapshotGenerationRef.current += 1;
    applyCollectionTerminalResultToCache(queryClient, {
      event,
      result: domainResult,
      state,
      enrichmentOnly,
      defaults: {
        cellId: selectedCellId,
        cellName,
        machineId: machine?.id || null,
        machineName: machine?.name || null,
        operatorId,
        operatorName: operator,
        shift,
      },
    }, locallyProjectedEventIdsRef.current);
    if (isLatest && domainResult?.item) {
      selectPieceAutomatically({
        id: domainResult.item.id || domainResult.reading?.piece_id,
        piece_uid: domainResult.item.traceability_code || domainResult.item.piece_uid
          || event?.raw_value || event?.rawValue || domainResult.reading?.tag_value,
        piece_name: domainResult.item.name || domainResult.item.piece_name || 'Peça Lida',
        lot_id: domainResult.lot?.id,
        lot_code: domainResult.lot?.lot_code || 'LOTE-N/A',
        order_number: domainResult.order?.order_number || domainResult.order?.order_code || 'N/A',
        client_name: domainResult.order?.customer_name || 'Cliente não informado',
        current_stage: domainResult.route?.step_name || domainResult.item.current_stage || domainResult.item.current_step,
        current_stage_name: domainResult.route?.step_name || domainResult.item.current_stage || domainResult.item.current_step,
        operator_name: operator,
        status: state.toLowerCase(),
        route: [],
        completedSteps: [],
      }, clientEventId);
    }
    // Dados completos podem chegar depois da decisão: atualiza a tela e o
    // armazenamento do feedback, sem repetir som, aviso ou recarga de consultas.
    if (enrichmentOnly) return;

    const message = collectionFeedbackMessage({ message: domainResult?.message || error?.message }, state);
    if (state === COLLECTION_STATES.APPROVED) {
      toast.success(message || 'Leitura aprovada.', {
        // Atualiza o aviso provisório da mesma esteira visual em vez de deixar
        // "aguardando registro" aberto ao lado de uma decisão já terminal.
        id: COLLECTION_STATUS_TOAST_ID,
      });
      if (isLatest) navigator.vibrate?.([70, 40, 70]);
    } else if (isLatest && blockedFlowFromFeedback(domainResult)) {
      // The route dialog owns this warning. A second toast would cover its
      // title and explanation on narrow screens (including queued results).
      toast.dismiss(COLLECTION_STATUS_TOAST_ID);
    } else if ([
      COLLECTION_STATES.BLOCKED,
      COLLECTION_STATES.DUPLICATED,
      COLLECTION_STATES.PENDING_REVIEW,
    ].includes(state)) {
      toast.warning(message || 'Leitura requer atenção.', {
        id: COLLECTION_STATUS_TOAST_ID,
      });
    } else {
      toast.error(message || 'Leitura não aprovada.', {
        id: COLLECTION_STATUS_TOAST_ID,
      });
    }
  }, [cellName, feedbackSessionId, machine, operator, operatorId, queryClient, selectedCellId, shift, updateFeedback, selectPieceAutomatically]);

  // ─── Fila de coleta com filtros ─────────────────────────────────────────────
  const {
    stats: queueStats,
    flushing,
    enqueue,
    processNow,
    retryQueueErrors,
    pipelineV3Enabled,
    online: collectionOnline,
  } = useCollectionQueue(processEvent, {
    cellName,
    cellId: selectedCellId,
    machineId: machine?.id,
    eventKind: COLLECTION_EVENT_KINDS.PRODUCTION_STAGE,
    operatorId,
    queryClient,
    onResult: handleQueueResult,
    // O plano Free suporta menos conexões Realtime do que o parque fabril.
    // Cada estação confirma a escrita pelo RPC HTTP imediato e reconcilia por
    // consulta com dispersão, sem manter WebSocket por tela.
    enableV3Realtime: false,
  });

  // ─── Handler principal de leitura — enfileira e processa ────────────────────
  const handleRead = useCallback(async (payload) => {
    // Leitores RFID e alguns coletores integrados não disparam eventos de
    // teclado/pointer no navegador; a tentativa de coleta é atividade real.
    // A política de expiração deve autorizar a atividade antes de renovar o
    // prazo. Uma câmera retomada após suspensão não pode ressuscitar sessão.
    if (!requestSessionActivity()) {
      const result = {
        success: false,
        status: 'session_expired',
        alert_level: 'red',
        message: 'Sessão encerrada por inatividade. Faça login novamente antes de coletar.',
      };
      updateFeedback(result);
      toast.error(result.message, { id: 'collection-session-expired' });
      return result;
    }

    if (!collectionContextReady) {
      const result = {
        success: false,
        status: 'invalid_context',
        message: collectionContextMessage,
      };
      updateFeedback(result);
      toast.warning(result.message);
      return result;
    }

    if (activeDowntime) {
      const result = { success: false, status: 'blocked', message: 'Coleta bloqueada! Há uma parada ativa na célula/máquina.' };
      updateFeedback(result);
      toast.error('Sistema de coleta bloqueado devido à parada em andamento.');
      return result;
    }
    if (!cellName) {
      const result = { success: false, status: 'invalid_context', message: 'Selecione a célula antes de processar a leitura.' };
      updateFeedback(result);
      toast.warning(result.message);
      return result;
    }
    if (!operator) {
      const result = { success: false, status: 'invalid_context', message: 'Não foi possível identificar o operador.' };
      updateFeedback(result);
      toast.error(result.message);
      return result;
    }

    // A leitura local passa a ser a informação mais nova até a projeção do
    // banco publicar o contexto ativo correspondente para toda a célula.
    resetRealtimeActiveContextUpdate();

    const eventPayload = {
      ...payload,
      event_kind: COLLECTION_EVENT_KINDS.PRODUCTION_STAGE,
      collection_team: opSession?.team || null,
      raw_value: payload.rawValue ?? payload.raw_value ?? '',
      cellName,
      shift,
      operator,
      operatorId,
      machineId: machine?.id || null,
      machineName: machine?.name || null,
      source_mode: collectionOnline ? 'live' : 'offline_replay',
      quantity: Math.max(1, Number(payload.quantity) || 1),
    };

    const clientEventId = await enqueue(eventPayload, { autoFlush: false });
    latestClientEventIdRef.current = clientEventId;
    setLastActivityAt(Date.now());
    updateFeedback({
      success: false,
      status: 'captured_local',
      collection_state: COLLECTION_STATES.CAPTURED_LOCAL,
      alert_level: 'blue',
      client_event_id: clientEventId,
      message: collectionOnline
        ? 'Leitura capturada.'
        : 'Salva neste equipamento — aguardando sincronização.',
    });

    if (collectionOnline) {
      try {
        const response = await processNow(clientEventId);
        const result = updateFeedback({ ...response, client_event_id: clientEventId }) || response;

        if (result?.pending || result?.status === 'queued') {
          // Pending capture is already visible in the scanner feedback. A
          // transient toast can still cover the blocked-route dialog while
          // its dismissal animates after the server's immediate decision.
          return result;
        }

        if (result?.success) {
          toast.success(result.message || 'Leitura aprovada');
          navigator.vibrate?.([70, 40, 70]);
        } else if (blockedFlowFromFeedback(result)) {
          // O aviso "Coleta bloqueada" explica a etapa pulada; sem toast duplicado.
        } else if (['wrong_step', 'wrong_cell', 'duplicated'].includes(result?.status)) {
          toast.warning(result.message || 'Leitura bloqueada');
        } else {
          toast.error(result?.message || 'Leitura não aprovada');
        }

        // Auto-seleciona a peça recém-lida para exibir o fluxo à direita
        const uid = eventPayload.raw_value;
        const tempPiece = {
          id: result.item?.id || result.reading?.piece_id,
          piece_uid: uid,
          piece_name: result.item?.name || result.item?.piece_name || 'Peça Lida',
          lot_id: result.lot?.id,
          lot_code: result.lot?.lot_code || 'LOTE-N/A',
          order_number: result.order?.order_number || result.order?.order_code || 'N/A',
          client_name: result.order?.customer_name || 'Cliente não informado',
          current_stage: result.route?.step_name || result.item?.current_stage || result.item?.current_step,
          current_stage_name: result.route?.step_name || result.item?.current_stage || result.item?.current_step,
          operator_name: operator,
          status: result.status || 'approved',
          route: [],
          completedSteps: []
        };
        selectPieceAutomatically(tempPiece, clientEventId);

        return result;
      } catch (error) {
        const result = {
          success: false,
          status: 'retrying',
          collection_state: COLLECTION_STATES.RETRYING,
          alert_level: 'blue',
          client_event_id: clientEventId,
          message: error?.message || 'Leitura enfileirada para reenvio.',
        };
        updateFeedback(result);
        toast.warning('Leitura preservada. O reenvio será feito automaticamente.');
        return result;
      }
    } else {
      toast.info('Sem conexão. Leitura salva na fila local.');
      const result = {
        success: false,
        status: 'captured_local',
        collection_state: COLLECTION_STATES.CAPTURED_LOCAL,
        alert_level: 'blue',
        client_event_id: clientEventId,
        message: 'Salva neste equipamento — aguardando sincronização.',
      };
      updateFeedback(result);
      return result;
    }
  }, [cellName, shift, operator, operatorId, machine, collectionOnline, enqueue, processNow, updateFeedback, activeDowntime, collectionContextReady, collectionContextMessage, resetRealtimeActiveContextUpdate, opSession?.team, selectPieceAutomatically]);

  // Aberturas de modais operacionais
  const handleOpenRejectModal = (piece) => {
    if (!piece) return;
    const targetPiece = typeof piece === 'string'
      ? { piece_uid: piece, id: piece, piece_name: 'Peça Lida' }
      : piece;
    setPieceToReject({
      ...targetPiece,
      rejection_client_event_id: targetPiece.rejection_client_event_id || crypto.randomUUID(),
    });
    setRejectModalOpen(true);
  };

  const handleOpenTraceabilityDrawer = useCallback((piece) => {
    if (!piece) return;
    const code = typeof piece === 'string'
      ? piece
      : (piece.piece_uid || piece.traceability_code || piece.piece_code || piece.tag_value || piece.raw_value || piece.id || piece.piece_id);
    if (!code) {
      toast.error('Código ou ID da peça não localizado para rastreabilidade.');
      return;
    }
    setTraceabilityCodeForDrawer(code);
    setTraceabilityOpen(true);
  }, []);

  const handleRejectPieceSubmit = async (formData) => {
    if (!pieceToReject) return;
    setRejecting(true);
    try {
      const code = typeof pieceToReject === 'string'
        ? pieceToReject
        : (pieceToReject.piece_uid || pieceToReject.traceability_code || pieceToReject.piece_code || pieceToReject.tag_value || pieceToReject.raw_value || pieceToReject.id || pieceToReject.piece_id);

      const resolvedPieceId = typeof pieceToReject === 'string'
        ? null
        : (pieceToReject.piece_id || pieceToReject.id);

      const result = await rejectPieceFromCollection({
        pieceId: resolvedPieceId,
        traceabilityCode: code,
        reason: formData.reason,
        notes: formData.notes,
        action: formData.action,
        defectId: formData.defect_id,
        defectCode: formData.defect_code,
        defectName: formData.defect_name,
        sixMCategory: formData.six_m_category,
        severity: formData.severity,
        disposition: formData.disposition,
        requiresReplacement: formData.requires_replacement,
        operatorId,
        operatorName: operator,
        cellName,
        workstationId: machine?.id || null,
        clientEventId: pieceToReject.rejection_client_event_id,
      });

      const canonical = await getPieceTraceability(result?.piece_id || pieceToReject.piece_id || pieceToReject.id || code);
      installCanonicalPieceReadings(canonical.piece || pieceToReject, canonical.readings || []);
      setSelectedPiece((previous) => mergeCanonicalPiece(previous || pieceToReject, canonical));

      toast.success(result?.idempotent ? 'A reprovação já estava registrada.' : 'Reprovação registrada com sucesso.');
      setRejectModalOpen(false);
      setPieceToReject(null);
      setRefreshReadsSignal((value) => value + 1);
      refreshData();
    } catch (error) {
      console.error('Erro ao registrar reprovação:', error);
      toast.error(error?.message || 'Falha ao registrar reprovação.');
    } finally {
      setRejecting(false);
    }
  };

  const handleRequestReplacement = async (piece) => {
    if (!piece) return;
    const reason = prompt('Informe o motivo da reposição (ex: Riscos, Peça Empenada, Erro de furação):', 'Peça danificada no processo');
    if (!reason || reason.trim() === '') return;
    
    try {
      const res = await requestPieceReplacement({
        pieceId: piece.piece_id || piece.id,
        reason: reason.trim(),
        notes: `Solicitado via painel de coleta pelo operador ${operator}`
      });
      
      toast.success(
        `✅ Ordem de Reposição criada! Código: ${res?.replacement_code || 'REP gerada'}. Acompanhe em /reposicao.`
      );
      setRefreshReadsSignal(prev => prev + 1);
      refreshData();
      
      // ⚠️ A peça permanece com status 'rejected' no histórico até que a baixa seja dada em /reposicao.
      // NÃO alterar o status aqui para 'replaced' — só a RPC complete_piece_replacement deve fazer isso.
      if (selectedPiece && selectedPiece.id === piece.id) {
        setSelectedPiece(prev => prev ? {
          ...prev,
          replacement_status: 'requested',
          replacement_code: res?.replacement_code
        } : null);
      }
    } catch (error) {
      toast.error(error?.message || 'Falha ao solicitar reposição da peça.');
    }
  };

  const handleOpenReadingOccurrence = useCallback((reading) => {
    const now = new Date();
    const readingStatus = reading.event_status || reading.status;
    setReadingOccurrenceSuggestion({
      type: readingStatus === 'rejected' ? 'quality' : 'low_efficiency',
      cell: reading.cell_name || cellName,
      cell_name: reading.cell_name || cellName,
      shift: reading.shift || shift,
      date: reading.date || now.toISOString().slice(0, 10),
      operator: reading.operator || operator,
      stage_reading_id: reading.reading_id || null,
      tag_value: reading.traceability_code || reading.raw_value || reading.tag_value,
      lot_id: reading.lot_id || null,
      lot_code: reading.lot_code || null,
      severity: readingStatus === 'rejected' ? 'high' : 'medium',
      reason: readingStatus === 'rejected' ? 'Qualidade / Refugo' : 'Outros',
      notes: '',
      quantity: 0,
      downtime: 0,
      machine_id: machine?.id || null,
      machine_name: machine?.name || null,
    });
    setReadingOccurrenceOpen(true);
  }, [cellName, shift, operator, machine]);

  const handleReadingOccurrenceSubmit = async (form) => {
    setReadingOccurrenceLoading(true);
    try {
      await registerReadingOccurrence({
        ...form,
        cell_name: form.cell || form.cell_name,
      });
      toast.success('Ocorrência registrada com sucesso.');
      setReadingOccurrenceOpen(false);
      refreshData();
    } catch (error) {
      toast.error(error?.message || 'Falha ao registrar ocorrência.');
    } finally {
      setReadingOccurrenceLoading(false);
    }
  };

  const pageClass = embedded ? 'lf-operations lf-collection lf-collection-workstation' : 'lf-operations lf-collection p-4 sm:p-6 lg:p-8 max-w-[1700px] mx-auto space-y-4 sm:space-y-5';

  const [compactReadingOpen, setCompactReadingOpen] = useState(false);
  const isAnyModalOpen = traceabilityOpen || rejectModalOpen || downtimeDialogOpen || readingOccurrenceOpen || kioskOpen || compactReadingOpen || pieceSearchOpen || Boolean(detailPieceId || blockedRead);

  const scanner = useMemo(() => (
    <TraceabilityScannerPanel
      compact={embedded}
      mode={mode}
      onModeChange={setMode}
      onRead={handleRead}
      loading={false}
      feedback={displayFeedback}
      onOpenFeedbackDetails={embedded ? handleOpenTraceabilityDrawer : undefined}
      cellName={cellName}
      shift={shift}
      operator={operator}
      machine={machine}
      contextReady={collectionContextReady}
      contextMessage={collectionContextMessage}
      modalOpen={isAnyModalOpen}
      onOpenDowntime={embedded ? undefined : () => setDowntimeDialogOpen(true)}
      onToggleKiosk={embedded ? undefined : () => setKioskOpen(true)}
      activeDowntime={activeDowntime}
      volumeEntry={(
        <CollectionVolumeEntryPanel
          cellName={cellName}
          shift={shift}
          operator={operator}
          disabled={Boolean(activeDowntime) || !collectionContextReady}
          disabledReason={activeDowntime
            ? `Parada ativa: ${activeDowntime.reason || 'Parada operacional'}. Encerre a parada antes de contabilizar o volume.`
            : !collectionContextReady
              ? collectionContextMessage
              : ''}
          onSuccess={(result) => {
            refreshData();
            updateFeedback({
              success: true,
              status: 'manual_volume',
              alert_level: 'blue',
              message: result.batch_completed
                ? `Lote ${result.general_lot_code} concluído por contabilização de volume.`
                : `${result.quantity} peça(s) contabilizada(s) em ${result.cell_name}. Saldo da etapa: ${result.remaining_after}.`,
            });
          }}
        />
      )}
      readerContext={!embedded && (
        <CollectionLotBanner
          generalLot={currentGeneralLot}
          clientLotCode={currentClientLotCode}
          customerName={currentCustomerName}
          load={currentLoad}
          clientLotProgress={currentClientLotProgressDisplay}
          cellStats={cellStats}
        />
      )}
    />
  ), [
    mode,
    embedded,
    handleRead,
    feedback,
    displayFeedback,
    handleOpenTraceabilityDrawer,
    cellName,
    shift,
    operator,
    machine,
    collectionContextReady,
    collectionContextMessage,
    isAnyModalOpen,
    currentGeneralLot,
    currentClientLotCode,
    currentCustomerName,
    currentLoad,
    currentClientLotProgressDisplay,
    cellStats,
    activeDowntime,
    refreshData,
    updateFeedback,
  ]);

  // Fechou a consulta: o leitor volta a receber sem precisar clicar no campo.
  const returnSearchToScanner = event => {
    const field = [...document.querySelectorAll(kioskOpen ? '.lf-focus-workspace .lf-production-input' : '.lf-collection-workstation .lf-production-input')].at(-1);
    if (!field || mode !== 'scanner') return;
    event.preventDefault();
    requestAnimationFrame(() => { if (field.isConnected && !field.disabled) field.focus({ preventScroll: true }); });
  };

  const isCellLocked = Boolean(confirmedContext || (opSession && opSession.cells?.length <= 1));

  // Troca de operador, célula ou máquina recomeça a contagem do posto parado.
  useEffect(() => { setLastActivityAt(Date.now()); }, [opSession?.session_id, cellName, machine?.id]);
  const idlePrompt = (
    <CollectionIdlePrompt
      lastActivityAt={lastActivityAt}
      blocked={!opSession || !cellName || !collectionContextReady || Boolean(activeDowntime)
        || downtimeDialogOpen || traceabilityOpen || rejectModalOpen || readingOccurrenceOpen || Boolean(blockedRead)}
      onRegister={startIso => {
        setDowntimePrefill({ mode: 'past', startedAt: startIso, endedAt: new Date().toISOString() });
        setDowntimeDialogOpen(true);
      }}
    />
  );

  return (
    <div className={pageClass}>
      {embedded && <header className="lf-collection-header">
        <h1>Coleta / Bipagem</h1>
        {openPieceSearch && <CollectionPieceSearchField onOpen={openPieceSearch} />}
        <div className="lf-collection-actions">
          <span className="lf-collection-connection" data-online={collectionOnline} title={collectionOnline ? 'Conexão ativa' : 'Leituras locais preservadas'}>
            {collectionOnline ? <Wifi size={16} aria-hidden="true" /> : <WifiOff size={16} aria-hidden="true" />}{collectionOnline ? 'Online' : 'Offline'}
          </span>
          {onChangeOperator && <Button type="button" variant="outline" onClick={handleChangeOperator}><Users aria-hidden="true" />Trocar operador / equipe</Button>}
          <Button type="button" variant="outline" className="lf-collection-stop" onClick={() => setDowntimeDialogOpen(true)}><AlertTriangle aria-hidden="true" />Registrar parada</Button>
          <Button type="button" className="lf-open-focus" onClick={() => setKioskOpen(true)}><Maximize2 aria-hidden="true" />Modo Foco</Button>
        </div>
      </header>}
      {!embedded && (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <PageHeader
            title="Coleta / Bipagem"
            subtitle="Controle operacional de peças e leituras da estação."
            icon={ScanLine}
          />
          <span className={`flex items-center gap-2 rounded-lg border px-3 py-2 text-xs font-semibold ${collectionOnline ? 'border-emerald-500/20 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300' : 'border-amber-500/25 bg-amber-500/10 text-amber-700 dark:text-amber-300'}`}>
            {collectionOnline ? <Wifi className="h-4 w-4" /> : <WifiOff className="h-4 w-4" />}
            {collectionOnline ? queueStats.pending + queueStats.processing + queueStats.error > 0 ? 'Online · sincronização pendente' : 'Online · fila sincronizada' : 'Offline · leituras locais preservadas'}
          </span>
        </div>
      )}

      {!embedded && <CollectionTeamBanner team={opSession?.team} operator={operator} cellName={cellName} machineName={machine?.name} />}
      {opSession?.session_id && <CollectionAbsenceNotice session={opSession} />}
      {/* Contexto de coleta (célula, máquina, turno, operador) */}
      <div className="lf-collection-context lf-panel grid gap-3 border border-border/70 bg-card p-4 sm:grid-cols-2 xl:grid-cols-4">
        <div className={`lf-context-field flex-1 ${embedded ? '' : 'space-y-1.5'}`}>
          {embedded && <Factory className="lf-context-icon" aria-hidden="true" />}
          <label htmlFor="traceability-cell" className="text-xs font-semibold text-muted-foreground">Célula da coleta</label>
          <select
            id="traceability-cell"
            value={cellName}
            onChange={(e) => { if (!confirmedContext) setCellName(e.target.value); }}
            disabled={cellsLoading || isCellLocked}
            className="w-full h-10 rounded-xl border border-input bg-background px-3 text-sm disabled:opacity-60 font-medium"
            required
          >
            <option value="">{cellsLoading ? 'Carregando células...' : displayCells.length ? 'Selecione a célula' : 'Nenhuma célula ativa'}</option>
            {confirmedContext && !displayCells.some((cell) => cell.id === confirmedContext.cellId) && (
              <option value={confirmedContext.cellName}>{confirmedContext.cellName}</option>
            )}
            {displayCells.map((cell) => <option key={cell.id} value={cell.name}>{cell.name}</option>)}
          </select>
          {isCellLocked && <p className={embedded ? 'sr-only' : 'text-[11px] text-muted-foreground'}>Célula definida pelo login operacional.</p>}
          {embedded && isCellLocked && <LockKeyhole className="lf-context-lock" aria-hidden="true" />}
        </div>

        <div className={`lf-context-field flex-1 ${embedded ? '' : 'space-y-1.5'}`}>
          {embedded && <Monitor className="lf-context-icon" aria-hidden="true" />}
          <label htmlFor="traceability-machine" className="text-xs font-semibold text-muted-foreground">{embedded ? 'Máquina / posto' : 'Máquina / Posto'}</label>
          <select
            id="traceability-machine"
            value={machine?.id || ''}
            onChange={(e) => {
              const selected = displayMachines.find(m => m.id === e.target.value);
              handleMachineChange(selected || null);
            }}
            disabled={machinesLoading || !cellName || Boolean(confirmedContext)}
            className="w-full h-10 rounded-xl border border-input bg-background px-3 text-sm disabled:opacity-60 font-medium"
          >
            <option value="">{machinesLoading ? 'Carregando máquinas...' : displayMachines.length ? 'Selecione a máquina / posto' : 'Nenhuma máquina cadastrada'}</option>
            {confirmedContext && !displayMachines.some((item) => item.id === confirmedContext.machineId) && (
              <option value={confirmedContext.machineId}>{confirmedContext.machineName}</option>
            )}
            {displayMachines.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
          </select>
          {embedded && confirmedContext && <LockKeyhole className="lf-context-lock" aria-hidden="true" />}
        </div>

        <div className={`lf-context-field flex-1 ${embedded ? '' : 'space-y-1.5'}`}>
          {embedded && <Clock3 className="lf-context-icon" aria-hidden="true" />}
          <label htmlFor="traceability-shift" className="text-xs font-semibold text-muted-foreground">Turno</label>
          <select
            id="traceability-shift"
            value={shift}
            onChange={(e) => setShift(e.target.value)}
            className="w-full h-10 rounded-xl border border-input bg-background px-3 text-sm font-medium"
          >
            {['1º Turno', '2º Turno', '3º Turno'].map((item) => <option key={item}>{item}</option>)}
          </select>
        </div>

        <div className={`lf-context-field flex-1 ${embedded ? '' : 'space-y-1.5'}`}>
          {embedded && <Users className="lf-context-icon" aria-hidden="true" />}
          <label className="text-xs font-semibold text-muted-foreground">{embedded ? 'Operador / equipe' : 'Operador'}</label>
          <div className="lf-context-operator h-10 rounded-xl border border-input bg-secondary/50 px-3 flex items-center text-sm font-medium truncate">
            {embedded && opSession?.team?.members?.length > 1 ? opSession.team.members.map(member => member.name).join(' · ') : operator || 'Não identificado'}
          </div>
          {embedded && opSession && <LockKeyhole className="lf-context-lock" aria-hidden="true" />}
        </div>
      </div>

      {confirmedContext && (
        <p className={embedded ? 'sr-only' : 'text-xs text-muted-foreground'}>Posto fixo nesta sessão. Para mudar, use Trocar Operador.</p>
      )}

      {contextSyncError && (
        <div role="alert" className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-sm">
          <p>{collectionContextMessage}</p>
          <button type="button" onClick={retryContextSync} className="mt-2 font-semibold underline">
            Tentar confirmar o posto novamente
          </button>
        </div>
      )}

      {/* Painel de status da fila */}
      {embedded && <CollectionLotBanner
        generalLot={currentGeneralLot}
        clientLotCode={currentClientLotCode}
        customerName={currentCustomerName}
        load={currentLoad}
        clientLotProgress={currentClientLotProgressDisplay}
        cellStats={cellStats}
        compact
      />}

      {(!embedded || !collectionOnline || queueStats.pending > 0 || queueStats.processing > 0 || queueStats.error > 0 || queueStats.hasStalePending || queueStats.hasSlowEnqueue) && <CollectionQueuePanel
        stats={queueStats}
        flushing={flushing}
        onRetry={retryQueueErrors}
        online={collectionOnline}
      />}

      {/* O leitor permanece próximo do contexto fixado da estação. */}
      {activeDowntime && (
        <ActiveDowntimeBanner activeDowntime={activeDowntime} onDowntimeFinished={() => { setLastActivityAt(Date.now()); refetchActiveDowntime(); refreshData(); }} />
      )}
      {!kioskOpen && idlePrompt}
      <div className={embedded ? 'lf-collection-reader-grid' : undefined}>
        {scanner}
        {embedded && <CollectionRecentReadsPanel
          compact
          cellId={selectedCellId}
          cellName={cellName}
          workstationId={machine?.id}
          operatorId={operatorId}
          shift={shift}
          selectedPiece={selectedPiece}
          onSelectPiece={selectPieceByUser}
          onRejectPiece={handleOpenRejectModal}
          onCreateOccurrence={handleOpenReadingOccurrence}
          onOpenTraceability={handleOpenTraceabilityDrawer}
          refreshSignal={refreshReadsSignal}
          canReject={canRejectPiece}
          realtimeEnabled={false}
          periodicReconciliationEnabled={false}
          localResultGenerationRef={collectionSnapshotGenerationRef}
          onReadingDetailsOpenChange={setCompactReadingOpen}
        />}
      </div>

      {/* Detalhamento de Peças da Estação / Célula */}
      {cellName && (
        <div className={embedded ? 'lf-collection-metrics' : 'space-y-4'}>
          {(kpisUnavailable || shiftKpisUnavailable || kpis.lot_kpis_stale) && (
            <div role="status" className="lf-collection-global-note rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-sm text-amber-700 dark:text-amber-300">
              {kpis.lot_kpis_stale
                ? 'Novo lote identificado. Atualizando seus indicadores; a captura das leituras continua disponível.'
                : 'Indicadores temporariamente indisponíveis. Os últimos valores confirmados são preservados; isso não significa produção zerada. A captura das leituras continua independente.'}
            </div>
          )}
          {/* Painel de Integridade da Estação */}
          <div data-testid="collection-integrity-panel" className={`lf-panel bg-card border border-border/60 p-4 shadow-sm ${embedded ? '' : 'space-y-4'}`}>
            <div className="lf-collection-metric-header flex flex-wrap justify-between items-center gap-3 pb-2">
              <h4 className={embedded ? 'lf-collection-metric-heading' : 'text-xs font-bold text-muted-foreground uppercase tracking-wider'}>
                {embedded ? 'Lote em coleta' : `Lote em coleta · ${cellName}`}
              </h4>
              {embedded && currentGeneralLot?.general_lot_code && <span>Lote {currentGeneralLot.general_lot_code}</span>}
              <div className={embedded ? 'sr-only' : 'flex items-center gap-2'}>
                <span className={`h-2 w-2 rounded-full ${
                  collectionOnline && !kpisUnavailable && !shiftKpisUnavailable
                    ? 'bg-emerald-500 animate-pulse'
                    : 'bg-slate-400'
                }`} />
                <span className="text-xs text-muted-foreground font-medium">
                  {kpisUnavailable || shiftKpisUnavailable
                    ? 'Indicadores aguardando reconciliação HTTP'
                    : !collectionOnline
                    ? 'Offline — leituras preservadas localmente'
                    : pipelineV3Enabled
                      ? 'Confirmação imediata · indicadores a cada 60–90 s'
                      : 'Coleta ativa · indicadores a cada 60–90 s'}
                </span>
              </div>
            </div>

            <div className="lf-lot-kpis grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-6">
              <CollectionMetric icon={ClipboardList} label="Previsto" value={kpisUpdatedAt ? cellStats.expected : '—'} caption="Peças no lote" tone="text-primary" />
              <CollectionMetric icon={CheckCircle2} label={scopedCollectionMetrics ? 'Volume aprovado' : 'Aprovado'} value={kpisUpdatedAt ? cellStats.approved : '—'} caption="Peças aprovadas" tone="text-emerald-600 dark:text-emerald-400" />
              <CollectionMetric icon={XCircle} label={scopedCollectionMetrics ? 'Volume reprovado' : 'Reprovado'} value={kpisUpdatedAt ? cellStats.rejected : '—'} caption="Não conformes" tone="text-rose-600 dark:text-rose-400" />
              <CollectionMetric icon={Clock3} label="Pendente" value={kpisUpdatedAt ? cellStats.pending : '—'} caption="Aguardando bipagem" tone="text-amber-600 dark:text-amber-400" />
              <CollectionMetric icon={RotateCcw} label="Retrabalho" value={kpisUpdatedAt ? cellStats.rework : '—'} caption="Na célula" tone="text-primary" />
              <CollectionMetric icon={BellRing} label="Reposição" value={kpisUpdatedAt ? cellStats.replacement : '—'} caption="Na célula" tone="text-amber-600 dark:text-amber-400" />
            </div>
          </div>

          {scopedCollectionMetrics && !embedded && <p className="lf-collection-global-note text-xs text-muted-foreground">Volumes registrados nesta célula e posto. Previsto, pendente, retrabalho e reposição aguardam programação própria por célula.</p>}
          {/* Segunda linha: Leituras do Turno, Aprovadas, Reprovadas, Bloqueadas */}
          <section className={embedded ? 'lf-collection-shift-panel' : undefined}>
          <div className="lf-collection-metric-header flex items-center justify-between gap-2">
            <h3 className="flex items-center gap-2 text-sm font-bold">{!embedded && <Activity className="h-4 w-4 text-primary" />}Turno da estação</h3>
            {embedded && <span>{shift}</span>}
          </div>
          {shiftKpisUpdatedAt ? <TraceabilityKpiCards compact={embedded} kpis={{
            ...kpis,
            ...shiftKpis,
            // The shift reports the unit of the cell it collected; before the
            // first read of the shift, the station's own unit is used.
            metric_unit: shiftKpis.metric_unit || kpis.metric_unit,
            metric_unit_label: shiftKpis.metric_unit_label || kpis.metric_unit_label,
            total: (shiftKpis.approved || 0) + (shiftKpis.rejected || 0),
            produced_this_shift: (shiftKpis.approved || 0) + (shiftKpis.rejected || 0),
          }} /> : <p className="text-sm text-muted-foreground">Indicadores do turno aguardando confirmação do servidor.</p>}
          </section>
        </div>
      )}

      {/* 2 Colunas: Últimas leituras da célula e Detalhe da peça selecionada */}
      <div className={embedded ? 'lf-collection-piece' : 'grid md:grid-cols-2 gap-6 items-stretch'}>
        {!embedded && <div className="h-full">
          <CollectionRecentReadsPanel
            cellId={selectedCellId}
            cellName={cellName}
            workstationId={machine?.id}
            operatorId={operatorId}
            shift={shift}
            selectedPiece={selectedPiece}
            onSelectPiece={selectPieceByUser}
            onRejectPiece={handleOpenRejectModal}
            onCreateOccurrence={handleOpenReadingOccurrence}
            onOpenTraceability={handleOpenTraceabilityDrawer}
            refreshSignal={refreshReadsSignal}
            canReject={canRejectPiece}
            realtimeEnabled={false}
            periodicReconciliationEnabled={false}
            localResultGenerationRef={collectionSnapshotGenerationRef}
          />
        </div>}

        <div className="h-full">
          <CollectionPieceDetailPanel
            compact={embedded}
            piece={selectedPieceWithSpecs}
            events={selectedPieceEvents}
            loading={loadingPieceEvents}
            onReject={handleOpenRejectModal}
            onOpenTraceability={handleOpenTraceabilityDrawer}
            onOpenDetails={canConsultPieces ? piece => openPieceDetail(piece.id) : undefined}
            onRefresh={() => { refreshSelectedPieceTraceability({ refreshSignalWillChange: true }); setRefreshReadsSignal(prev => prev + 1); }}
            onReplacement={handleRequestReplacement}
            canReject={canRejectPiece}
            rejectBlockedHint={canRejectPiece ? '' : REJECTION_BLOCKED_HINT}
          />
        </div>
      </div>

      {embedded ? <details className="lf-collection-reader-info">
        <summary><RadioTower aria-hidden="true" />Informações do leitor</summary>
        <RfidReadinessPanel />
        <p>Câmeras exigem HTTPS em produção. Scanner físico e modo manual continuam disponíveis sem câmera.</p>
        {scopedCollectionMetrics && <p>Os indicadores mostram o volume registrado nesta célula e posto. O planejamento por célula aparece quando estiver disponível.</p>}
      </details> : <>
      <div className="flex flex-col sm:flex-row gap-3 sm:items-center sm:justify-between pt-2">
        <RfidReadinessPanel />
      </div>

      <div className="text-xs text-muted-foreground flex items-center gap-2">
        <RadioTower className="w-4 h-4" />
        Câmeras exigem HTTPS em produção. Scanner físico e modo manual continuam disponíveis sem câmera.
      </div>
      </>}

      {/* Modais e Dialogs */}
      <CollectionBlockedPieceModal
        block={blockedRead}
        onClose={() => setBlockedRead(null)}
        onOpenHistory={code => { setBlockedRead(null); handleOpenTraceabilityDrawer(code); }}
      />
      <CollectionRejectPieceModal
        open={rejectModalOpen}
        onOpenChange={(open) => {
          setRejectModalOpen(open);
          if (!open && !rejecting) setPieceToReject(null);
        }}
        piece={pieceToReject}
        onSubmit={handleRejectPieceSubmit}
        loading={rejecting}
      />

      <CollectionPieceTraceabilityDrawer
        open={traceabilityOpen}
        onOpenChange={setTraceabilityOpen}
        pieceCode={traceabilityCodeForDrawer}
        canReject={canRejectPiece}
        onReject={handleOpenRejectModal}
      />

      <CollectionPieceSearch
        open={pieceSearchOpen}
        onOpenChange={setPieceSearchOpen}
        onOpenPiece={openPieceDetail}
        onReturnToScanner={returnSearchToScanner}
        lotCode={currentGeneralLot?.general_lot_code}
      />
      <PieceDetailDialog pieceId={detailPieceId} returnFocus={detailReturnRef.current} onClose={() => setDetailPieceId(null)} />

      <OccurrenceQuickDialog
        open={readingOccurrenceOpen}
        onOpenChange={setReadingOccurrenceOpen}
        suggestion={readingOccurrenceSuggestion}
        onSubmit={handleReadingOccurrenceSubmit}
        loading={readingOccurrenceLoading}
      />

      <DowntimeDialog
        open={downtimeDialogOpen}
        onOpenChange={next => { setDowntimeDialogOpen(next); if (!next) setDowntimePrefill(null); }}
        prefill={downtimePrefill}
        cellId={displayCells.find(c => c.name === cellName)?.id || null}
        cellName={cellName}
        machineId={machine?.id || null}
        operatorId={operatorId}
        operatorName={operator}
        shift={shift}
        onDowntimeStarted={() => {
          setLastActivityAt(Date.now());
          refetchActiveDowntime();
          refreshData();
        }}
      />

      <CollectionErrorBoundary onReset={() => setKioskOpen(false)}>
        <CollectionFullscreenKiosk
          team={opSession?.team}
          open={kioskOpen}
          modalOpen={traceabilityOpen || rejectModalOpen || downtimeDialogOpen || readingOccurrenceOpen || pieceSearchOpen || Boolean(detailPieceId || blockedRead)}
          volumeEntry={scanner.props.volumeEntry}
          onClose={() => setKioskOpen(false)}
          cellName={cellName}
          cellId={selectedCellId}
          machine={machine}
          shift={shift}
          operator={operator}
          operatorId={operatorId}
          mode={mode}
          setMode={setMode}
          handleRead={handleRead}
          feedback={displayFeedback}
          online={collectionOnline}
          cellStats={cellStats}
          currentGeneralLot={currentGeneralLot}
          currentClientLotCode={currentClientLotCode}
          currentCustomerName={currentCustomerName}
          currentLoad={currentLoad}
          currentClientLotProgress={currentClientLotProgressDisplay}
          activeDowntime={activeDowntime}
          refetchActiveDowntime={refetchActiveDowntime}
          refreshData={refreshData}
          onOpenDowntime={() => setDowntimeDialogOpen(true)}
          onOpenPieceSearch={openPieceSearch}
          onOpenPiece={canConsultPieces ? openPieceDetail : undefined}
          idlePrompt={idlePrompt}
          selectedPiece={selectedPiece}
          onSelectPiece={selectPieceByUser}
          canReject={canRejectPiece}
          handleOpenRejectModal={handleOpenRejectModal}
          handleOpenReadingOccurrence={handleOpenReadingOccurrence}
          handleOpenTraceabilityDrawer={handleOpenTraceabilityDrawer}
          refreshReadsSignal={refreshReadsSignal}
          contextReady={collectionContextReady}
          contextMessage={collectionContextMessage}
          realtimeEnabled={false}
          periodicReconciliationEnabled={false}
          localResultGenerationRef={collectionSnapshotGenerationRef}
        />
      </CollectionErrorBoundary>
    </div>
  );
}
