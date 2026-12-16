import { Component, useEffect, useMemo, useRef, useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { canonicalStep } from '@/lib/orderConsultationModel.mjs';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { supabase } from '@/lib/supabaseClient';
import { useAuth } from '@/lib/AuthContext';
import CompletedLotNotice from '@/components/lot-tracking/CompletedLotNotice';
import { useSectorWorkspace } from '@/components/sectors/SectorWorkspace';
import { fetchGeneralLotTracking, fetchLotTrackingPage, findTrackingBatch, calculateLotBalance } from '@/lib/lotTrackingService';
import {
  ClientLotHierarchy,
  GeneralLotSummaryCard,
  ProductionRouteFlow,
} from '@/components/lot-tracking/LotTrackingCards';
import OrderPieceIdentifiers from '@/components/lot-tracking/OrderPieceIdentifiers';
import SeparationForecastDialog from '@/components/lot-tracking/SeparationForecastDialog';
import LotOrderStageSummary from '@/components/lot-tracking/LotOrderStageSummary';
import { isMissingInProgress } from '@/lib/lotOrderStage';
import LotSpecialPiecesCard from '@/components/lot-tracking/LotSpecialPiecesCard';
import LotMissingPieces, { enrichMissingPieces } from '@/components/lot-tracking/LotMissingPieces';
import LotClosingBlockers from '@/components/lot-tracking/LotClosingBlockers';
import {
  isUuid, pieceReplacementStatusLabel, pieceStatusLabel, readerTypeLabel, readingResultLabel, reworkStatusLabel, stageLabel,
} from '@/lib/lotIntegrityLabels';
import PieceDetailDialog from '@/components/consultation/PieceDetailDialog';
import PieceCodeCameraDialog from '@/components/consultation/PieceCodeCameraDialog';
import { canUserViewRoute } from '@/config/appRoutes';
import { buildLotFlowAlertUrl } from '@/lib/mesAlertContext';
import { ReferencePageHeader as PageHeader, ReferenceMetric } from '@/components/design/ReferencePage';
import '@/styles/operations-admin.css';
import '@/components/lot-tracking/lotIntegrityOrders.css';
import { lotPickerProgress } from '@/lib/lotProgress';
import LotProgress from '@/components/lots/LotProgress';
import { Card } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { toast } from 'sonner';
import { 
  ShieldCheck, AlertTriangle, RefreshCw, CheckCircle2, ShieldAlert, FileText, UserCheck,
  XOctagon, Loader2, Search, ChartNoAxesCombined, Factory, PackageCheck, ExternalLink, FileDown, Eye,
  Check, ArrowRight, ChevronLeft, ChevronRight, ListChecks, X, Clock, Layers, Ban, RotateCcw, Repeat2, ScanBarcode, Camera
} from 'lucide-react';
import { stripReplacementSuffix, physicalTraceabilityCode } from '@/lib/pieceTraceability.mjs';

const FALLBACK_STAGE_CATALOG = [
  { stage_code: 'cut', stage_label: 'Corte', stage_order: 1 },
  { stage_code: 'edge', stage_label: 'Borda', stage_order: 2 },
  { stage_code: 'drill', stage_label: 'Furação', stage_order: 3 },
  { stage_code: 'cnc', stage_label: 'Usinagem CNC', stage_order: 4 },
  { stage_code: 'joinery', stage_label: 'Marcenaria', stage_order: 5 },
  {
    stage_code: 'separation',
    stage_label: 'Separação',
    stage_order: 6,
    traceable_collection_required: false,
    manual_quantity_allowed: true,
  },
  {
    stage_code: 'packaging',
    stage_label: 'Embalagem',
    stage_order: 7,
    traceable_collection_required: false,
    manual_quantity_allowed: true,
  },
];

const LOT_DETAIL_QUERY_TIMEOUT_MS = 15_000;
const LOT_QUERY_OPTIONS = {
  staleTime: 60_000,
  retry: false,
  retryOnMount: false,
  refetchOnWindowFocus: false,
  refetchOnReconnect: false,
  meta: { manualRecoveryOnError: true, minRefreshIntervalMs: 60_000 },
};
// Peças e leituras do pedido aberto: a assinatura global de produção renova
// estas consultas quando há bipe; o orçamento evita releituras em rajada.
const LOT_LIVE_QUERY_OPTIONS = {
  ...LOT_QUERY_OPTIONS,
  meta: { manualRecoveryOnError: true, minRefreshIntervalMs: 15_000, recoveryStaleTimeMs: 5 * 60_000 },
};
const LOT_READINGS_LIMIT = 20_000;
const LOT_READINGS_PAGE = 1000;

// Lê o histórico do pedido em páginas, do mais recente para o mais antigo.
// Acima do limite, devolve as leituras mais recentes e avisa que o histórico é parcial.
export async function fetchLotPieceReadings(lotId, signal) {
  const rows = [];
  for (let offset = 0; offset < LOT_READINGS_LIMIT; offset += LOT_READINGS_PAGE) {
    if (signal?.aborted) throw new DOMException('Consulta cancelada.', 'AbortError');
    const { data, error } = await runLotDetailQuery(supabase
      .from('production_stage_readings')
      .select('id, piece_id, step_name, cell_name, station_name, machine_name, operator, operator_name_snapshot, status, notes, created_at')
      .eq('lot_id', lotId)
      .order('created_at', { ascending: false })
      .order('id', { ascending: false })
      .range(offset, offset + LOT_READINGS_PAGE - 1), 'o histórico de leituras', signal);
    if (error) throw error;
    rows.push(...(data || []));
    if (!data || data.length < LOT_READINGS_PAGE) return { rows, truncated: false };
  }
  return { rows, truncated: true };
}

async function runLotDetailQuery(request, label, signal) {
  let timeoutId;
  const controller = new AbortController();
  const abort = () => controller.abort();
  if (signal?.aborted) abort();
  signal?.addEventListener('abort', abort, { once: true });
  const timeout = new Promise((_, reject) => {
    timeoutId = window.setTimeout(() => {
      abort();
      reject(new Error(`Tempo limite excedido ao carregar ${label}.`));
    }, LOT_DETAIL_QUERY_TIMEOUT_MS);
  });

  try {
    return await Promise.race([request.abortSignal(controller.signal), timeout]);
  } finally {
    window.clearTimeout(timeoutId);
    signal?.removeEventListener('abort', abort);
  }
}

export async function fetchLotSpecialPieces(batchId, signal) {
  const { data, error } = await runLotDetailQuery(supabase.rpc('get_lot_special_pieces_v1', { p_batch_id: batchId }), 'peças especiais', signal);
  if (error) throw error;
  if (!data || data.version !== 1 || typeof data.lots !== 'object' || Array.isArray(data.lots)) throw new Error('Resposta inválida das peças especiais.');
  return data;
}

// Leitor de código de barras no catálogo: encontra a peça e o lote/pedido dela.
export async function findPieceByCode(code, signal) {
  const value = String(code || '').trim();
  if (!value) return [];
  const { data, error } = await runLotDetailQuery(supabase.from('production_pieces')
    .select('id, traceability_code, lot_id, pcp_import_batch_id, general_lot_code, status')
    .eq('traceability_code', value).neq('status', 'cancelled').order('id').range(0, 4), 'a peça bipada', signal);
  if (error) throw error;
  return (data || []).filter(piece => piece.lot_id && piece.pcp_import_batch_id);
}

export async function fetchLotIntegrityPieces(lotId, signal) {
  const rows = [];
  const pageSize = 500;
  for (let offset = 0; offset <= 20000; offset += pageSize) {
    if (signal?.aborted) throw new DOMException('Consulta cancelada.', 'AbortError');
    const { data, error } = await runLotDetailQuery(supabase.from('production_pieces')
      .select('id, piece_uid, piece_name, traceability_code, piece_code, machining_code, machining_side_a, machining_side_b, machining_source, status, current_stage, is_blocked, rework_status, replacement_status, is_replacement, original_piece_id, route_steps, completed_steps, block_reason, updated_at')
      .eq('lot_id', lotId).neq('status', 'cancelled').order('id').range(offset, offset + pageSize - 1), 'as peças', signal);
    if (error) throw error;
    if (signal?.aborted) throw new DOMException('Consulta cancelada.', 'AbortError');
    rows.push(...(data || []));
    if (rows.length > 20000) throw new Error('Este pedido excede o limite de 20.000 peças para consulta. Consulte um pedido menor.');
    if (!data || data.length < pageSize) return rows;
  }
  return rows;
}

function LotDetailLoadError({ title, error, onRetry }) {
  return (
    <Card className="lot-integrity-error p-5" data-tone="rose">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-start gap-3">
          <ShieldAlert className="lot-integrity-tone-icon mt-0.5 h-5 w-5 shrink-0" data-tone="rose" />
          <div>
            <p className="text-sm font-extrabold text-foreground">{title}</p>
            <p className="mt-1 text-xs text-muted-foreground">
              {error?.message || 'Não foi possível consultar os dados deste lote.'}
            </p>
          </div>
        </div>
        <Button type="button" variant="outline" size="sm" onClick={onRetry} className="gap-2 rounded-xl">
          <RefreshCw className="h-4 w-4" />
          Tentar novamente
        </Button>
      </div>
    </Card>
  );
}

class LotDetailErrorBoundary extends Component {
  constructor(props) {
    super(props);
    this.state = { hasError: false };
  }

  static getDerivedStateFromError() {
    return { hasError: true };
  }

  render() {
    if (this.state.hasError) {
      return (
        <LotDetailLoadError
          title="Os detalhes deste lote não puderam ser exibidos"
          error={new Error('O problema ficou isolado neste painel; os outros lotes continuam disponíveis.')}
          onRetry={() => this.setState({ hasError: false })}
        />
      );
    }

    return this.props.children;
  }
}

const pieceCount = (value) => (typeof value === 'number' || typeof value === 'string' && /^\d+$/.test(value))
  && Number.isSafeInteger(Number(value)) && Number(value) >= 0 ? Number(value) : null;
const displayIntegrityCount = (value) => value == null ? 'A confirmar' : value;
export const LOT_PROBLEMATIC_FILTER = 'is_blocked.eq.true,status.in.(rejected,rework,rework_pending,rework_in_progress,rework_approved,replacement_requested,replacement_in_production),rework_status.in.(pending,in_progress),replacement_status.in.(requested,in_production)';

function confirmedCanonicalIntegrity(data, lotId) {
  if (data?.success !== true || data.lot_id !== lotId || typeof data.can_close !== 'boolean'
    || typeof data.has_open_replacements !== 'boolean' || typeof data.has_open_reworks !== 'boolean') return null;
  const counts = Object.fromEntries(['total_pieces', 'approved_pieces', 'pending_pieces', 'blocked_pieces', 'rejected_pieces', 'rework_pieces', 'replacement_pieces']
    .map((key) => [key, pieceCount(data[key])]));
  if (Object.values(counts).some((value) => value === null)
    || Object.entries(counts).some(([key, value]) => key !== 'total_pieces' && value > counts.total_pieces)
    || counts.approved_pieces + counts.pending_pieces !== counts.total_pieces) return null;
  const percent = typeof data.integrity_percent === 'number' || typeof data.integrity_percent === 'string' && /^\d+(\.\d+)?$/.test(data.integrity_percent)
    ? Number(data.integrity_percent) : NaN;
  const expected = counts.total_pieces ? counts.approved_pieces * 100 / counts.total_pieces : 100;
  if (!Number.isFinite(percent) || percent < 0 || percent > 100 || Math.abs(percent - expected) > 0.02) return null;
  if (data.can_close && (counts.pending_pieces || counts.blocked_pieces || counts.rejected_pieces
    || counts.rework_pieces || counts.replacement_pieces || data.has_open_replacements || data.has_open_reworks)) return null;
  return { ...data, ...counts, integrity_percent: percent };
}

export function buildEffectiveLotIntegrity({ clientLot, lotPieces = [], integrityData = null }) {
  if (!clientLot?.lot_id) return null;

  const originalPieces = lotPieces.filter((piece) => !piece.is_replacement);
  const canonical = confirmedCanonicalIntegrity(integrityData, clientLot.lot_id);
  const totalPieces = canonical?.total_pieces ?? pieceCount(clientLot.total_pieces) ?? originalPieces.length;
  const stages = clientLot.stages?.length
    ? [...clientLot.stages].sort((a, b) => Number(a.stage_order || 0) - Number(b.stage_order || 0))
    : FALLBACK_STAGE_CATALOG.map((stage) => ({
        ...stage,
        completed_pieces: 0,
        required_pieces: ['drill'].includes(stage.stage_code) ? 0 : totalPieces,
        progress_percent: ['drill'].includes(stage.stage_code) ? 100 : 0,
        remaining_pieces: ['drill'].includes(stage.stage_code) ? 0 : totalPieces,
      }));

  const activeStages = stages.filter((stage) =>
    Number(stage.required_pieces || 0) > 0
    && stage.traceable_collection_required !== false
  );

  // The bundle counts completed logical roots. Stage totals describe different
  // route populations and cannot establish how many individual pieces are ready.
  const readyRoots = pieceCount(clientLot.ready_for_separation_pieces);
  const approvedPieces = canonical?.approved_pieces
    ?? (readyRoots !== null && readyRoots <= totalPieces ? readyRoots : null);
  const pendingPieces = canonical?.pending_pieces ?? (approvedPieces === null ? null : totalPieces - approvedPieces);
  const blockedPieces = canonical?.blocked_pieces ?? pieceCount(clientLot.blocked_pieces);
  const reworkPieces = canonical?.rework_pieces ?? pieceCount(clientLot.rework_pieces);
  const replacementPieces = canonical?.replacement_pieces
    ?? pieceCount(clientLot.replacement_pending_pieces ?? clientLot.replacement_pieces);
  const integrityPercent = canonical?.integrity_percent
    ?? (approvedPieces === null ? null : totalPieces ? Math.round(approvedPieces * 10000 / totalPieces) / 100 : 100);

  const bottleneckStage = activeStages
    .map((stage) => ({
      ...stage,
      remaining: Number(
        stage.remaining_pieces
        ?? Math.max(0, Number(stage.required_pieces || 0) - Number(stage.completed_pieces || 0))
      ),
    }))
    .sort((a, b) => b.remaining - a.remaining)[0];

  return {
    total_pieces: totalPieces,
    approved_pieces: approvedPieces,
    pending_pieces: pendingPieces,
    blocked_pieces: blockedPieces,
    rework_pieces: reworkPieces,
    replacement_pieces: replacementPieces,
    integrity_percent: integrityPercent,
    summary_confirmed: Boolean(canonical),
    bottleneck: canonical?.bottleneck ?? (bottleneckStage?.remaining > 0
      ? `${bottleneckStage.stage_label} (${bottleneckStage.remaining} peças pendentes)`
      : clientLot.stages?.length ? 'Nenhum' : 'A confirmar'),
    can_close: Boolean(canonical?.can_close && totalPieces > 0),
    has_open_replacements: canonical?.has_open_replacements === true,
    has_open_reworks: canonical?.has_open_reworks === true,
    stages,
  };
}

export function toggleExpandedLotIds(currentIds = [], lotId) {
  if (!lotId) return [...currentIds];
  return currentIds.includes(lotId)
    ? currentIds.filter((id) => id !== lotId)
    : [...currentIds, lotId];
}

// Situação de produção registrada pelo servidor em cada importação do PCP.
export { lotPickerProgress };

function LotIntegrityPanelData({ lot, cacheScope, children }) {
  const lotId = lot.lot_id;
  const [activeTab, setActiveTab] = useState('integrity');
  const [missingFilterRequest, setMissingFilterRequest] = useState(null);
  const sharedQueryOptions = {
    enabled: Boolean(lotId),
    ...LOT_QUERY_OPTIONS,
  };

  const integrityQuery = useQuery({
    queryKey: ['lotIntegrityData', lotId, ...cacheScope],
    queryFn: async ({ signal }) => {
      const { data, error } = await runLotDetailQuery(
        supabase.rpc('calcular_integridade_do_lote', { p_lot_id: lotId }),
        'a integridade', signal
      );
      if (error) throw error;
      return data;
    },
    ...sharedQueryOptions,
  });

  const piecesQuery = useQuery({
    queryKey: ['lotPiecesFull', lotId, ...cacheScope],
    queryFn: ({ signal }) => fetchLotIntegrityPieces(lotId, signal),
    ...sharedQueryOptions,
    ...LOT_LIVE_QUERY_OPTIONS,
  });

  // Histórico de leituras do pedido: quando, onde e quem registrou cada etapa de cada peça.
  const readingsQuery = useQuery({
    queryKey: ['lot-piece-readings', lotId, ...cacheScope],
    queryFn: ({ signal }) => fetchLotPieceReadings(lotId, signal),
    ...sharedQueryOptions,
    ...LOT_LIVE_QUERY_OPTIONS,
    enabled: Boolean(lotId) && activeTab === 'integrity',
  });

  // Ordens de reposição do pedido, para ligar a peça reprovada à peça que a substitui.
  const replacementsQuery = useQuery({
    queryKey: ['lot-piece-replacements', lotId, ...cacheScope],
    queryFn: async ({ signal }) => {
      const { data, error } = await runLotDetailQuery(
        supabase
          .from('replacement_orders')
          .select('id, replacement_code, original_piece_id, replacement_piece_id, status, reason, created_at')
          .eq('lot_id', lotId)
          .order('created_at', { ascending: false })
          .range(0, 999),
        'as reposições', signal
      );
      if (error) throw error;
      return data || [];
    },
    ...sharedQueryOptions,
    ...LOT_LIVE_QUERY_OPTIONS,
    enabled: Boolean(lotId) && activeTab === 'integrity',
  });

  const problematicQuery = useQuery({
    queryKey: ['problematicPieces', lotId, ...cacheScope],
    queryFn: async ({ signal }) => {
      const { data, error } = await runLotDetailQuery(
        supabase
          .from('production_pieces')
          .select('*')
          .eq('lot_id', lotId)
          .or(LOT_PROBLEMATIC_FILTER)
          .neq('status', 'cancelled')
          .neq('status', 'replaced'),
        'as peças com anomalias', signal
      );
      if (error) throw error;
      return data || [];
    },
    ...sharedQueryOptions,
    enabled: Boolean(lotId) && activeTab === 'integrity',
  });

  const outOfFlowQuery = useQuery({
    queryKey: ['outOfFlowReadings', lotId, ...cacheScope],
    queryFn: async ({ signal }) => {
      const { data, error } = await runLotDetailQuery(
        supabase
          .from('production_events')
          .select(`
            id,
            traceability_code,
            event_type,
            from_stage,
            to_stage,
            cell_name,
            event_status,
            notes,
            created_at,
            piece_id,
            operators (name)
          `)
          .eq('event_type', 'block')
          .eq('lot_id', lotId)
          .order('created_at', { ascending: false })
          .limit(50),
        'as peças fora de fluxo', signal
      );
      if (error) throw error;
      return data || [];
    },
    ...sharedQueryOptions,
    enabled: Boolean(lotId) && activeTab === 'out-of-flow',
  });

  const logsQuery = useQuery({
    queryKey: ['integrityAuditLogs', lotId, ...cacheScope],
    queryFn: async ({ signal }) => {
      const { data, error } = await runLotDetailQuery(
        supabase
          .from('production_collection_events')
          .select('*')
          .eq('lot_id', lotId)
          .order('processed_at', { ascending: false })
          .limit(100),
        'os logs de auditoria', signal
      );
      if (error) throw error;
      return data || [];
    },
    ...sharedQueryOptions,
    enabled: Boolean(lotId) && activeTab === 'logs',
  });

  const effectiveIntegrity = useMemo(() => buildEffectiveLotIntegrity({
    clientLot: lot,
    lotPieces: piecesQuery.data || [],
    integrityData: integrityQuery.data || null,
  }), [integrityQuery.data, lot, piecesQuery.data]);

  return children({
    activeTab,
    setActiveTab,
    effectiveIntegrity,
    loadingIntegrity: integrityQuery.isLoading || piecesQuery.isLoading,
    integrityError: integrityQuery.error || piecesQuery.error,
    retryIntegrity: () => Promise.all([integrityQuery.refetch(), piecesQuery.refetch()]),
    identifierPieces: piecesQuery.data || [],
    pieceReadings: readingsQuery.data?.rows || [],
    readingsTruncated: readingsQuery.data?.truncated === true,
    loadingReadings: readingsQuery.isLoading,
    readingsError: readingsQuery.error,
    pieceReplacements: replacementsQuery.data || [],
    loadingReplacements: replacementsQuery.isLoading,
    replacementsError: replacementsQuery.error,
    piecesUpdatedAt: Math.max(piecesQuery.dataUpdatedAt || 0, readingsQuery.dataUpdatedAt || 0),
    missingFilterRequest,
    setMissingFilterRequest,
    loadingIdentifiers: piecesQuery.isLoading,
    identifiersError: piecesQuery.error,
    retryIdentifiers: piecesQuery.refetch,
    problematicPieces: problematicQuery.data || [],
    loadingPieces: problematicQuery.isLoading,
    problematicError: problematicQuery.error,
    retryProblematic: problematicQuery.refetch,
    outOfFlowReadings: outOfFlowQuery.data || [],
    loadingOutOfFlow: outOfFlowQuery.isLoading,
    outOfFlowError: outOfFlowQuery.error,
    refetchOutOfFlow: outOfFlowQuery.refetch,
    integrityLogs: logsQuery.data || [],
    loadingLogs: logsQuery.isLoading,
    logsError: logsQuery.error,
    refetchLogs: logsQuery.refetch,
  });
}

export default function LotIntegrity() {
  const { user } = useAuth();
  const workspace = useSectorWorkspace();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const qc = useQueryClient();
  const [expandedLotIds, setExpandedLotIds] = useState([]);
  const [focusedLotId, setFocusedLotId] = useState('');
  const appliedClientLotParamRef = useRef('');
  const [generalLotSearch, setGeneralLotSearch] = useState('');
  const [pieceScan, setPieceScan] = useState('');
  const [pieceScanState, setPieceScanState] = useState({ status: 'idle', message: '' });
  const pieceScanAbort = useRef(null);
  const [pieceCameraOpen, setPieceCameraOpen] = useState(false);
  const [catalogSearch, setCatalogSearch] = useState('');
  const [catalogOpen, setCatalogOpen] = useState(false);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [page, setPage] = useState(0);
  const canOpenPiece = canUserViewRoute(user, '/consulta-pedidos');
  // ?peca=<id> abre os detalhes da peça: o endereço pode ser compartilhado ou impresso.
  const requestedPieceId = searchParams.get('peca') || '';
  const detailPieceId = canOpenPiece && isUuid(requestedPieceId) ? requestedPieceId : null;
  const setPieceParam = (pieceId) => {
    const next = new URLSearchParams(searchParams);
    if (pieceId) next.set('peca', pieceId); else next.delete('peca');
    setSearchParams(next, { replace: true });
  };
  const openPiece = canOpenPiece ? (pieceId) => { if (isUuid(pieceId)) setPieceParam(pieceId); } : null;
  const pieceLink = (pieceId, clientLotId) => {
    const url = new URL(window.location.href);
    if (clientLotId) url.searchParams.set('clientLot', clientLotId);
    url.searchParams.set('peca', pieceId);
    return url.toString();
  };
  const copyPieceLink = canOpenPiece ? async (pieceId, clientLotId) => {
    const link = pieceLink(pieceId, clientLotId);
    if (navigator.clipboard?.writeText) await navigator.clipboard.writeText(link);
    else throw new Error('Área de transferência indisponível.');
    toast.success('Link da peça copiado.');
  } : null;
  const cacheScope = [user?.id, user?.permission_version, workspace?.context?.id];
  const requestedCode = searchParams.get('generalLot') || '';
  const requestedBatchId = searchParams.get('batchId') || '';

  useEffect(() => {
    const timer = window.setTimeout(() => { setCatalogSearch(generalLotSearch); setPage(0); }, 300);
    return () => window.clearTimeout(timer);
  }, [generalLotSearch]);

  // Filtros dos pedidos
  const [clientLotSearch, setClientLotSearch] = useState('');
  const [filterStatus, setFilterStatus] = useState('all'); // all, started, not_started, completed
  const [filterCell, setFilterCell] = useState('all');
  const [filterBalance, setFilterBalance] = useState('all'); // all, balanced, unbalanced
  // Botões rápidos: só pedidos com peças faltando já em andamento, e o resumo por etapa.
  const [onlyMissingInProgress, setOnlyMissingInProgress] = useState(false);
  const [stageSummaryView, setStageSummaryView] = useState(false);
  const [loadsRequested, setLoadsRequested] = useState(false);
  const [exportingPdf, setExportingPdf] = useState(false);
  const [exportError, setExportError] = useState('');
  const exportOperationRef = useRef(null);
  const [pdfPreview, setPdfPreview] = useState(null);
  const previewUrlRef = useRef(null);

  // Liberação Especial Modal State
  const [releaseModalOpen, setReleaseModalOpen] = useState(false);
  const [selectedPieceForRelease, setSelectedPieceForRelease] = useState(null);
  const [releaseForm, setReleaseForm] = useState({
    reason: 'Etapa executada manualmente offline',
    justification: '',
    impact: 'Nenhum impacto na montagem'
  });

  // O primeiro nível é sempre o lote geral importado pelo PCP.
  const { data: generalTracking, isLoading: loadingGeneralLots, isFetching: fetchingGeneralLots,
    error: catalogError, refetch: refetchCatalog, dataUpdatedAt: catalogUpdatedAt } = useQuery({
    queryKey: ['general-lot-tracking', 'overview', ...cacheScope, page, catalogSearch],
    queryFn: ({ signal }) => fetchLotTrackingPage({ page, search: catalogSearch, signal }),
    ...LOT_QUERY_OPTIONS,
    refetchInterval: query => query.state.error ? false : 60_000,
  });

  const generalLots = generalTracking?.general_lots || [];
  const catalogTotal = generalTracking?.totalBatches ?? generalLots.length;
  const catalogUpdatedLabel = catalogUpdatedAt
    ? `${new Date(catalogUpdatedAt).toLocaleDateString('pt-BR')} às ${new Date(catalogUpdatedAt).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}`
    : '';
  const { data: linkedBatch, error: linkError, isPending: linking, refetch: refetchLink } = useQuery({
    queryKey: ['general-lot-tracking', 'link', ...cacheScope, requestedCode, requestedBatchId],
    queryFn: ({ signal }) => findTrackingBatch(requestedCode, requestedBatchId, signal),
    enabled: Boolean(requestedCode || requestedBatchId),
    ...LOT_QUERY_OPTIONS,
  });

  const selectedBatchId = requestedCode || requestedBatchId
    ? (!linkError && linkedBatch) || ''
    : !catalogSearch && !generalLotSearch && page === 0 && generalLots.length === 1
      && (generalTracking?.totalBatches ?? 1) === 1 ? generalLots[0].batch_id : '';

  // Resetar filtros ao trocar o lote geral validado.
  useEffect(() => {
    setClientLotSearch('');
    setFilterStatus('all');
    setFilterCell('all');
    setFilterBalance('all');
    appliedClientLotParamRef.current = '';
    setExpandedLotIds([]);
    setFocusedLotId('');
  }, [selectedBatchId]);

  const { data: selectedTracking, dataUpdatedAt: selectedDataUpdatedAt, isLoading: loadingSelectedBatch, isFetching: fetchingSelectedBatch,
    error: selectedError, refetch: refetchSelected } = useQuery({
    queryKey: ['general-lot-tracking', 'batch', selectedBatchId, ...cacheScope],
    queryFn: ({ signal }) => fetchGeneralLotTracking({ batchId: selectedBatchId, limit: 1, signal }),
    enabled: Boolean(selectedBatchId),
    ...LOT_QUERY_OPTIONS,
    refetchInterval: query => query.state.error ? false : 60_000,
  });

  const selectedGeneralLot = selectedError ? null
    : selectedTracking?.general_lots?.find(lot => lot.batch_id === selectedBatchId) || null;

  // Peças especiais por pedido (mesma classificação da Consulta), para a integridade e a previsão de separação.
  const { data: specialPieces, error: specialPiecesError, isLoading: loadingSpecialPieces } = useQuery({
    queryKey: ['general-lot-tracking', 'special-pieces', selectedBatchId, ...cacheScope],
    queryFn: ({ signal }) => fetchLotSpecialPieces(selectedBatchId, signal),
    enabled: Boolean(selectedBatchId),
    ...LOT_QUERY_OPTIONS,
    refetchInterval: query => query.state.error ? false : 60_000,
  });

  const originalClientLots = useMemo(() => {
    return selectedGeneralLot?.client_lots || [];
  }, [selectedGeneralLot]);

  useEffect(() => {
    const requestedClientLot = String(searchParams.get('clientLot') || '').trim().toUpperCase();
    if (!requestedClientLot) {
      appliedClientLotParamRef.current = '';
      return;
    }
    if (!originalClientLots.length) return;

    const requestKey = `${selectedBatchId}:${requestedClientLot}`;
    if (appliedClientLotParamRef.current === requestKey) return;

    const requested = originalClientLots.find((lot) =>
      String(lot.lot_id || '').trim().toUpperCase() === requestedClientLot
      || String(lot.lot_code || '').trim().toUpperCase() === requestedClientLot
    );
    if (requested) {
      appliedClientLotParamRef.current = requestKey;
      setExpandedLotIds((current) =>
        current.includes(requested.lot_id) ? current : [...current, requested.lot_id]
      );
      setFocusedLotId(requested.lot_id);
    }
  }, [originalClientLots, searchParams, selectedBatchId]);

  // Carga de cada pedido (planilha de cargas do PCP), para o resumo e a previsão por carga.
  const wantLoads = Boolean(selectedBatchId) && originalClientLots.length > 0 && (stageSummaryView || loadsRequested);
  const { data: loadsByLot, error: loadsError, isLoading: loadingLoads, refetch: refetchLoads } = useQuery({
    queryKey: ['general-lot-tracking', 'order-loads', selectedBatchId, originalClientLots.map(lot => lot.lot_id).join(','), ...cacheScope],
    queryFn: async ({ signal }) => {
      const { fetchLotIntegrityReportLoads } = await import('@/lib/lotIntegrityReportData');
      return fetchLotIntegrityReportLoads({ batchId: selectedBatchId, clientLots: originalClientLots, signal });
    },
    enabled: wantLoads,
    ...LOT_QUERY_OPTIONS,
  });

  const missingInProgressCount = useMemo(() => originalClientLots.filter(isMissingInProgress).length, [originalClientLots]);

  const filteredClientLots = useMemo(() => {
    let lots = originalClientLots;

    // 0. Botão rápido: só pedidos com peças faltando que já estão em andamento
    if (onlyMissingInProgress) lots = lots.filter(isMissingInProgress);

    // 1. Busca por texto (Código ou Cliente)
    if (clientLotSearch.trim()) {
      const term = clientLotSearch.trim().toLocaleLowerCase('pt-BR');
      lots = lots.filter(lot => 
        String(lot.lot_code || '').toLocaleLowerCase('pt-BR').includes(term) ||
        String(lot.customer_name || '').toLocaleLowerCase('pt-BR').includes(term)
      );
    }

    // 2. Filtro de Status / Andamento
    if (filterStatus === 'started') {
      lots = lots.filter(lot => (lot.progress_percent || 0) > 0 && (lot.progress_percent || 0) < 100);
    } else if (filterStatus === 'not_started') {
      lots = lots.filter(lot => (lot.progress_percent || 0) === 0);
    } else if (filterStatus === 'completed') {
      lots = lots.filter(lot => (lot.progress_percent || 0) === 100);
    }

    // 3. Filtro de Célula Concluída
    if (filterCell !== 'all') {
      lots = lots.filter(lot => {
        const stage = lot.stages?.find(s => s.stage_code === filterCell);
        return stage && Number(stage.required_pieces ?? 1) > 0 && Number(stage.progress_percent) === 100;
      });
    }

    // 4. Filtro de Equilíbrio
    if (filterBalance !== 'all') {
      lots = lots.filter(lot => {
        const score = calculateLotBalance(lot);
        if (filterBalance === 'balanced') {
          return score >= 75;
        } else if (filterBalance === 'unbalanced') {
          return score < 75;
        }
        return true;
      });
    }

    return lots;
  }, [originalClientLots, onlyMissingInProgress, clientLotSearch, filterStatus, filterCell, filterBalance]);

  const anyOrderFilter = onlyMissingInProgress || Boolean(clientLotSearch) || filterStatus !== 'all' || filterCell !== 'all' || filterBalance !== 'all';
  const clearOrderFilters = () => {
    setOnlyMissingInProgress(false); setClientLotSearch(''); setFilterStatus('all'); setFilterCell('all'); setFilterBalance('all');
  };

  const exportScope = JSON.stringify([...cacheScope, selectedBatchId, clientLotSearch, filterStatus, filterCell, filterBalance, onlyMissingInProgress, stageSummaryView]);
  const currentExportScopeRef = useRef(exportScope);
  currentExportScopeRef.current = exportScope;

  const closePdfPreview = () => {
    if (previewUrlRef.current) URL.revokeObjectURL(previewUrlRef.current);
    previewUrlRef.current = null;
    setPdfPreview(null);
  };

  useEffect(() => {
    setExportError('');
    setExportingPdf(false);
    setPdfPreview(null);
    return () => {
      exportOperationRef.current?.controller.abort();
      exportOperationRef.current = null;
      if (previewUrlRef.current) URL.revokeObjectURL(previewUrlRef.current);
      previewUrlRef.current = null;
    };
  }, [exportScope]);

  const handleExportPdf = async (preview = false) => {
    if (exportOperationRef.current || !selectedGeneralLot || !filteredClientLots.length
      || fetchingSelectedBatch || selectedError) return;
    const operation = { controller: new AbortController(), scope: exportScope };
    exportOperationRef.current = operation;
    setExportingPdf(true);
    setExportError('');
    const assertCurrent = () => {
      if (operation.controller.signal.aborted || exportOperationRef.current !== operation
        || currentExportScopeRef.current !== operation.scope) {
        throw new DOMException('Geração do relatório cancelada.', 'AbortError');
      }
    };
    // Capture the filtered list before loading the PDF code or color data.
    const input = {
      generalLot: selectedGeneralLot,
      clientLots: [...filteredClientLots],
      filters: { clientLotSearch, filterStatus, filterCell, filterBalance, onlyMissingInProgress },
      stageSummary: stageSummaryView,
      sector: workspace?.context,
      generatedAt: new Date(),
      dataUpdatedAt: selectedDataUpdatedAt,
    };
    try {
      const [{ fetchLotIntegrityReportColors, fetchLotIntegrityReportLoads }, { exportLotIntegrityPdf, prepareLotIntegrityPdf }] = await Promise.all([
        import('@/lib/lotIntegrityReportData'),
        import('@/lib/exportLotIntegrity'),
      ]);
      assertCurrent();
      const readInput = {
        batchId: input.generalLot.batch_id, clientLots: input.clientLots,
        signal: operation.controller.signal,
      };
      const [colorsByLot, loadsByLot] = await Promise.all([
        fetchLotIntegrityReportColors(readInput),
        fetchLotIntegrityReportLoads(readInput),
      ]);
      assertCurrent();
      if (preview) {
        const result = await prepareLotIntegrityPdf({ ...input, colorsByLot, loadsByLot }, { assertCurrent });
        assertCurrent();
        closePdfPreview();
        const url = URL.createObjectURL(result.blob);
        previewUrlRef.current = url;
        setPdfPreview({ url, filename: result.filename, scope: operation.scope });
      } else {
        await exportLotIntegrityPdf({ ...input, colorsByLot, loadsByLot }, { assertCurrent });
      }
      assertCurrent();
      if (!preview) toast.success('Relatório PDF gerado com os pedidos filtrados, cargas e cores.');
    } catch (error) {
      if (exportOperationRef.current === operation && error?.name !== 'AbortError') {
        setExportError(error?.message || 'Não foi possível gerar o PDF. Tente novamente.');
      }
    } finally {
      operation.controller.abort();
      if (exportOperationRef.current === operation) {
        exportOperationRef.current = null;
        setExportingPdf(false);
      }
    }
  };

  const selectBatch = (lot) => {
    if (lot.batch_id !== selectedBatchId) {
      appliedClientLotParamRef.current = '';
      setExpandedLotIds([]);
      setFocusedLotId('');
    }
    const next = new URLSearchParams(searchParams);
    next.set('generalLot', lot.general_lot_code);
    next.set('batchId', lot.batch_id);
    if (lot.batch_id !== selectedBatchId) {
      next.delete('clientLot');
      next.delete('separacao');
      next.delete('peca');
    }
    setSearchParams(next, { replace: true });
    setCatalogOpen(false);
  };

  // Bipe de peça no catálogo: abre o lote, o pedido e os detalhes da peça.
  const locatePieceByScan = async (rawCode) => {
    const code = String(rawCode ?? '').trim();
    if (!code) return;
    pieceScanAbort.current?.abort();
    const controller = new AbortController();
    pieceScanAbort.current = controller;
    setPieceScanState({ status: 'searching', message: `Procurando a peça ${code}…` });
    try {
      const matches = await findPieceByCode(code, controller.signal);
      if (controller.signal.aborted) return;
      const lots = new Set(matches.map(piece => piece.lot_id));
      if (!matches.length) { setPieceScanState({ status: 'error', message: `Nenhuma peça ativa com o código ${code} neste setor.` }); return; }
      if (lots.size > 1) { setPieceScanState({ status: 'error', message: `O código ${code} aparece em mais de um pedido. Abra o lote pela lista.` }); return; }
      const piece = matches[0];
      const next = new URLSearchParams(searchParams);
      if (piece.general_lot_code) next.set('generalLot', piece.general_lot_code); else next.delete('generalLot');
      next.set('batchId', piece.pcp_import_batch_id);
      next.set('clientLot', piece.lot_id);
      next.delete('separacao');
      if (canOpenPiece && isUuid(piece.id)) next.set('peca', piece.id); else next.delete('peca');
      if (piece.pcp_import_batch_id !== selectedBatchId) { appliedClientLotParamRef.current = ''; setExpandedLotIds([]); setFocusedLotId(''); }
      else appliedClientLotParamRef.current = '';
      setSearchParams(next, { replace: true });
      setCatalogOpen(false);
      setPieceScan('');
      setPieceScanState({ status: 'idle', message: '' });
    } catch (error) {
      if (controller.signal.aborted) return;
      setPieceScanState({ status: 'error', message: error?.message || 'Não foi possível localizar a peça agora.' });
    }
  };

  // Leitor/teclado: Enter envia o código digitado ou bipado.
  const handlePieceScan = (event) => {
    if (event.key !== 'Enter') return;
    event.preventDefault();
    void locatePieceByScan(pieceScan);
  };

  // Câmera do celular: o código lido segue exatamente o mesmo caminho do bipe.
  const handlePieceCameraRead = (code) => {
    setPieceScan(code);
    void locatePieceByScan(code);
  };

  const toggleCatalog = () => {
    // Keep the automatically selected single batch when the picker is searched.
    if (!catalogOpen && selectedGeneralLot && !requestedCode && !requestedBatchId) {
      selectBatch(selectedGeneralLot);
    }
    setCatalogOpen(!catalogOpen);
  };
  const showCatalog = catalogOpen || !selectedGeneralLot;

  // Rolagem suave até o pedido clicado
  useEffect(() => {
    if (!focusedLotId) return undefined;

    const timeoutId = window.setTimeout(() => {
      const el = document.getElementById(`client-lot-detail-${focusedLotId}`);
      el?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }, 100);

    return () => window.clearTimeout(timeoutId);
  }, [focusedLotId]);

  const handleOpenForecastLot = (lotId) => {
    const lot = originalClientLots.find(item => item.lot_id === lotId);
    if (!lot) return;
    clearOrderFilters();
    setStageSummaryView(false);
    if (expandedLotIds.includes(lotId)) setFocusedLotId(lotId);
    else handleToggleClientLot(lot);
  };

  // Do resumo por etapa para o card do pedido: o pedido está na lista filtrada.
  const handleOpenSummaryLot = (lot) => {
    setStageSummaryView(false);
    if (expandedLotIds.includes(lot.lot_id)) setFocusedLotId(lot.lot_id);
    else handleToggleClientLot(lot);
  };

  const handleToggleClientLot = (lot) => {
    const lotId = lot?.lot_id;
    if (!lotId) return;

    const wasExpanded = expandedLotIds.includes(lotId);
    const nextExpandedIds = toggleExpandedLotIds(expandedLotIds, lotId);
    setExpandedLotIds(nextExpandedIds);

    const next = new URLSearchParams(searchParams);
    if (selectedGeneralLot?.general_lot_code) {
      next.set('generalLot', selectedGeneralLot.general_lot_code);
    }

    if (wasExpanded) {
      setFocusedLotId((current) => (
        current === lotId
          ? nextExpandedIds[nextExpandedIds.length - 1] || ''
          : current
      ));
      if (
        String(next.get('clientLot') || '').trim().toUpperCase()
        === String(lot.lot_code || '').trim().toUpperCase()
      ) {
        next.delete('clientLot');
      }
      appliedClientLotParamRef.current = '';
    } else {
      setFocusedLotId(lotId);
      const clientLotCode = String(lot.lot_code || '').trim().toUpperCase();
      if (clientLotCode) {
        next.set('clientLot', clientLotCode);
        appliedClientLotParamRef.current = `${selectedBatchId}:${clientLotCode}`;
      }
    }

    if (next.toString() !== searchParams.toString()) {
      setSearchParams(next, { replace: true });
    }
  };

  // Mutation - Encerramento de Lote
  const closeLotMutation = useMutation({
    mutationFn: async (lotId) => {
      const { data, error } = await supabase
        .from('production_lots')
        .update({ status: 'closed', current_status: 'completed', updated_at: new Date() })
        .eq('id', lotId)
        .select()
        .single();
      if (error) throw error;
      return data;
    },
    onSuccess: (_data, lotId) => {
      toast.success('Lote encerrado com sucesso!');
      appliedClientLotParamRef.current = '';
      const remainingExpandedIds = expandedLotIds.filter((id) => id !== lotId);
      setExpandedLotIds(remainingExpandedIds);
      setFocusedLotId((focused) => (
        focused === lotId
          ? remainingExpandedIds[remainingExpandedIds.length - 1] || ''
          : focused
      ));
      const next = new URLSearchParams(searchParams);
      next.delete('clientLot');
      setSearchParams(next, { replace: true });
      qc.invalidateQueries({ queryKey: ['general-lot-tracking'] });
      qc.invalidateQueries({ queryKey: ['lot-tracking-dashboard'] });
    },
    onError: (err) => {
      toast.error(err.message || 'Falha ao encerrar o lote.');
    }
  });

  // Mutation - Liberação Especial
  const specialReleaseMutation = useMutation({
    mutationFn: async (payload) => {
      const { data, error } = await supabase.rpc('authorize_special_release', {
        p_piece_id: payload.pieceId,
        p_stage: payload.stage,
        p_reason: payload.reason,
        p_justification: payload.justification,
        p_impact: payload.impact
      });
      if (error) throw error;
      return data;
    },
    onSuccess: (_data, payload) => {
      const lotId = payload.lotId;
      toast.success('Liberação Especial autorizada com sucesso!');
      setReleaseModalOpen(false);
      qc.invalidateQueries({ queryKey: ['lotIntegrityData', lotId] });
      qc.invalidateQueries({ queryKey: ['lotPiecesFull', lotId] });
      qc.invalidateQueries({ queryKey: ['problematicPieces', lotId] });
      qc.invalidateQueries({ queryKey: ['outOfFlowReadings', lotId] });
      qc.invalidateQueries({ queryKey: ['integrityAuditLogs', lotId] });
      qc.invalidateQueries({ queryKey: ['general-lot-tracking'] });
      qc.invalidateQueries({ queryKey: ['lot-tracking-dashboard'] });
    },
    onError: (err) => {
      toast.error(err.message || 'Falha ao autorizar liberação especial.');
    }
  });

  const handleOpenReleaseModal = (piece, targetStage, lotId) => {
    setSelectedPieceForRelease({ piece, targetStage, lotId });
    setReleaseForm({
      reason: 'Etapa executada manualmente offline',
      justification: '',
      impact: 'Nenhum impacto na montagem'
    });
    setReleaseModalOpen(true);
  };

  const handleReleaseSubmit = (e) => {
    e.preventDefault();
    if (!selectedPieceForRelease) return;
    specialReleaseMutation.mutate({
      pieceId: selectedPieceForRelease.piece.piece_id || selectedPieceForRelease.piece.id,
      lotId: selectedPieceForRelease.lotId,
      stage: selectedPieceForRelease.targetStage,
      reason: releaseForm.reason,
      justification: releaseForm.justification,
      impact: releaseForm.impact
    });
  };

  const handleRefreshAll = async () => {
    try {
      await Promise.all([
        refetchCatalog({ throwOnError: true }),
        ...(requestedCode || requestedBatchId ? [refetchLink({ throwOnError: true })] : []),
        ...(selectedBatchId ? [refetchSelected({ throwOnError: true })] : []),
        ...expandedLotIds.flatMap(lotId => ['lotIntegrityData', 'lotPiecesFull', 'problematicPieces', 'outOfFlowReadings', 'integrityAuditLogs', 'lot-piece-readings', 'lot-piece-replacements']
          .map(key => qc.refetchQueries({ queryKey: [key, lotId], type: 'active' }, { throwOnError: true }))),
      ]);
      toast.success('Dados atualizados!');
    } catch {
      toast.error('Não foi possível atualizar todos os dados. Tente novamente.');
    }
  };

  return (
    <div className="reference-page reference-lot-integrity p-4 sm:p-6 max-w-[1700px] mx-auto space-y-4">
        <PageHeader
          title="Painel de Integridade de Lote"
          icon={ShieldCheck}
          actions={<>
            {selectedGeneralLot && <Button variant="outline" onClick={toggleCatalog} aria-expanded={showCatalog} aria-controls="integrity-batch-picker">
              {catalogOpen ? 'Fechar seleção' : 'Trocar lote'}
            </Button>}
            <Button variant="outline" onClick={handleRefreshAll} disabled={fetchingGeneralLots || fetchingSelectedBatch} className="gap-2">
              <RefreshCw className="h-4 w-4" /> Atualizar
            </Button>
            <Button asChild variant="outline" className="gap-2"><Link to="/acompanhamento-lotes">
              <ChartNoAxesCombined className="h-4 w-4" /> Acompanhamento
            </Link></Button>
          </>}
        />

      <PieceDetailDialog pieceId={detailPieceId} onClose={() => setPieceParam(null)} />

      {(requestedCode || requestedBatchId) && !linking && (linkError || !linkedBatch) && (
        linkError?.code === 'BATCH_PRODUCTION_COMPLETED'
          ? <CompletedLotNotice code={linkError.generalLotCode || requestedCode} />
          : <LotDetailLoadError title="Lote indisponível neste setor" error={linkError} onRetry={handleRefreshAll} />
      )}

      {showCatalog && <section id="integrity-batch-picker" className="lf-reference-panel lot-picker" aria-labelledby="integrity-catalog-title">
        <div className="lot-picker-header">
          <div className="lot-picker-title">
            <span className="lot-picker-title-icon" aria-hidden="true"><ListChecks /></span>
            <div className="min-w-0">
              <h2 id="integrity-catalog-title">Lotes do PCP</h2>
              <p>Selecione um lote para consultar a integridade.</p>
            </div>
          </div>
          <div className="lot-picker-tools">
            {!loadingGeneralLots && !catalogError && (
              <span className="lot-picker-count" role="status">
                {catalogTotal} {catalogTotal === 1 ? 'lote encontrado' : 'lotes encontrados'}
              </span>
            )}
            <div className="lot-picker-search lot-picker-scan">
              <ScanBarcode aria-hidden="true" className="lot-picker-search-icon" />
              <Input
                aria-label="Bipar código de rastreio da peça"
                value={pieceScan}
                onChange={(event) => { setPieceScan(event.target.value); if (pieceScanState.status === 'error') setPieceScanState({ status: 'idle', message: '' }); }}
                onKeyDown={handlePieceScan}
                placeholder="Bipar peça..."
                aria-describedby={pieceScanState.message ? 'lot-picker-scan-status' : undefined}
              />
              {pieceScanState.status === 'searching' && <Loader2 aria-hidden="true" className="lot-picker-scan-spinner animate-spin" />}
              <button type="button" className="lot-picker-search-clear" aria-label="Ler peça pela câmera" title="Ler peça pela câmera"
                disabled={pieceScanState.status === 'searching'} onClick={() => setPieceCameraOpen(true)}>
                <Camera aria-hidden="true" />
              </button>
            </div>
            <div className="lot-picker-search">
              <Search aria-hidden="true" className="lot-picker-search-icon" />
              <Input
                aria-label="Buscar lote para integridade"
                value={generalLotSearch}
                onChange={(event) => setGeneralLotSearch(event.target.value)}
                placeholder="Buscar lote..."
              />
              {generalLotSearch && (
                <button type="button" className="lot-picker-search-clear" aria-label="Limpar busca de lote" onClick={() => setGeneralLotSearch('')}>
                  <X aria-hidden="true" />
                </button>
              )}
            </div>
          </div>
        </div>

        <PieceCodeCameraDialog open={pieceCameraOpen} onOpenChange={setPieceCameraOpen} onDetected={handlePieceCameraRead} />
        {pieceScanState.message && <p id="lot-picker-scan-status" role={pieceScanState.status === 'error' ? 'alert' : 'status'}
          className="lot-picker-scan-status" data-state={pieceScanState.status}>{pieceScanState.message}</p>}
        <div className="lot-picker-body">
          {loadingGeneralLots ? (
            <div className="lot-picker-grid" aria-busy="true" aria-label="Carregando lotes">
              {Array.from({ length: 10 }, (_, index) => <span key={index} className="lot-picker-skeleton animate-pulse" />)}
            </div>
          ) : catalogError ? (
            <LotDetailLoadError title="Falha ao carregar os lotes" error={catalogError} onRetry={handleRefreshAll} />
          ) : generalLots.length === 0 ? (
            <p className="lot-picker-empty">
              {catalogSearch ? 'Nenhum lote corresponde à busca.' : 'Nenhum lote ativo foi encontrado.'}
            </p>
          ) : (
            <div className="lot-picker-grid">
              {generalLots.map(lot => {
                const selected = lot.batch_id === selectedBatchId;
                const opening = selected && (loadingSelectedBatch || fetchingSelectedBatch && selectedGeneralLot?.batch_id !== lot.batch_id);
                return (
                  <button key={lot.batch_id} type="button" className="lot-picker-card"
                    aria-label={lot.general_lot_code || 'Sem código'} aria-describedby={`lot-picker-desc-${lot.batch_id}`}
                    aria-pressed={selected} aria-busy={opening || undefined} data-selected={selected ? 'true' : undefined}
                    data-opening={opening ? 'true' : undefined} onClick={() => selectBatch(lot)}>
                    <span className="lot-picker-code">{lot.general_lot_code || 'Sem código'}</span>
                    <span id={`lot-picker-desc-${lot.batch_id}`} className="contents"><LotProgress lot={lot} />
                    <span className="lot-picker-action">
                      <span>{opening ? 'Abrindo lote…' : selected ? 'Em consulta' : 'Consultar integridade'}</span>
                      <span className="lot-picker-action-icon" aria-hidden="true">{opening ? <Loader2 className="animate-spin" /> : selected ? <Check /> : <ArrowRight />}</span>
                    </span></span>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {!catalogError && !loadingGeneralLots && (
          <div className="lot-picker-footer">
            <div className="lot-picker-meta">
              {catalogTotal > 10 && <span>Página {page + 1} de {Math.ceil(catalogTotal / 10)} · {catalogTotal} lotes</span>}
              {catalogUpdatedLabel && <span className="lot-picker-updated"><Clock aria-hidden="true" />Atualizado em {catalogUpdatedLabel}</span>}
            </div>
            {catalogTotal > 10 && (
              <div className="lot-picker-pagination">
                <Button variant="outline" size="sm" className="gap-1" disabled={page === 0 || fetchingGeneralLots} onClick={() => setPage(value => value - 1)}>
                  <ChevronLeft aria-hidden="true" className="h-4 w-4" />Anterior
                </Button>
                <Button size="sm" className="gap-1" disabled={(page + 1) * 10 >= catalogTotal || fetchingGeneralLots} onClick={() => setPage(value => value + 1)}>
                  Próxima<ChevronRight aria-hidden="true" className="h-4 w-4" />
                </Button>
              </div>
            )}
          </div>
        )}
      </section>}

      {selectedGeneralLot && <GeneralLotSummaryCard lot={selectedGeneralLot} summaryOnly />}

      {selectedError && <LotDetailLoadError title="Falha ao carregar os detalhes do lote" error={selectedError} onRetry={handleRefreshAll} />}

      {selectedBatchId && !selectedError && (
        <section className="space-y-4">
          <div className="flex flex-wrap items-center gap-2">
            <div className="w-full min-w-0 sm:mr-auto sm:w-auto">
              <h2 className="text-xl font-bold">Pedidos por cliente</h2>
              <p className="text-xs text-muted-foreground">Pedidos do lote {selectedGeneralLot?.general_lot_code}</p>
            </div>
            <div className="relative min-w-0 flex-1 basis-36 sm:max-w-xs">
              <Search aria-hidden="true" className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
              <Input aria-label="Buscar cliente ou pedido na integridade" value={clientLotSearch}
                onChange={event => setClientLotSearch(event.target.value)} placeholder="Buscar cliente ou pedido"
                className="h-11 rounded-xl pl-9 text-sm" />
            </div>
            <Button variant="outline" className="h-11" aria-expanded={filtersOpen} aria-controls="integrity-order-filters"
              onClick={() => setFiltersOpen(open => !open)}>
              Filtros{[filterStatus, filterCell, filterBalance].some(value => value !== 'all') ? ' ativos' : ''}
            </Button>
            <SeparationForecastDialog
              clientLots={originalClientLots}
              specials={specialPieces}
              specialsError={specialPiecesError}
              generalLotCode={selectedGeneralLot?.general_lot_code || ''}
              onOpenLot={handleOpenForecastLot}
              loadsByLot={loadsByLot || null}
              loadsLoading={wantLoads && loadingLoads}
              loadsError={loadsError}
              onRequestLoads={() => setLoadsRequested(true)}
              onRetryLoads={() => refetchLoads()}
              disabled={loadingSelectedBatch || !selectedGeneralLot}
              defaultOpen={searchParams.get('separacao') === '1'}
              onClose={() => {
                if (searchParams.get('separacao') !== '1') return;
                const next = new URLSearchParams(searchParams); next.delete('separacao'); setSearchParams(next, { replace: true });
              }}
            />
            <Button variant="outline" onClick={() => handleExportPdf(true)}
              disabled={exportingPdf || fetchingSelectedBatch || loadingSelectedBatch || !selectedGeneralLot || !filteredClientLots.length}
              className="rounded-xl gap-2 shrink-0">
              {exportingPdf ? <Loader2 className="h-4 w-4 animate-spin" /> : <Eye className="h-4 w-4" />}
              Visualizar PDF
            </Button>
            <Button variant="outline" onClick={() => handleExportPdf(false)}
              disabled={exportingPdf || fetchingSelectedBatch || loadingSelectedBatch || !selectedGeneralLot || !filteredClientLots.length}
              aria-label={exportingPdf ? 'Gerando relatório...' : 'Baixar relatório PDF'} title="Baixar relatório PDF" className="rounded-xl gap-2 shrink-0">
              {exportingPdf ? <Loader2 className="h-4 w-4 animate-spin" /> : <FileDown className="h-4 w-4" />}
              <span className="sr-only 2xl:not-sr-only">{exportingPdf ? 'Gerando relatório...' : 'Baixar relatório PDF'}</span>
            </Button>
          </div>
          <div className="lot-orders-quickbar" role="group" aria-label="Visões rápidas dos pedidos">
            <Button variant="outline" size="sm" className="lot-orders-toggle h-9 gap-2 rounded-xl" aria-pressed={onlyMissingInProgress}
              disabled={!originalClientLots.length} onClick={() => setOnlyMissingInProgress(value => !value)}
              title="Mostra só os pedidos com peças faltando que já começaram a produção">
              <Clock className="h-4 w-4" aria-hidden="true" />Só faltantes em andamento
              <span className="lot-orders-toggle-count">{missingInProgressCount}</span>
            </Button>
            <Button variant="outline" size="sm" className="lot-orders-toggle h-9 gap-2 rounded-xl" aria-pressed={stageSummaryView}
              disabled={!originalClientLots.length} onClick={() => setStageSummaryView(value => !value)}
              title="Mostra em que etapa produtiva cada pedido está">
              <ListChecks className="h-4 w-4" aria-hidden="true" />Resumo por etapa
            </Button>
            {anyOrderFilter && (
              <p role="status" className="lot-orders-quickbar-status">
                {filteredClientLots.length} de {originalClientLots.length} pedidos nos filtros{onlyMissingInProgress ? ' · só faltantes em andamento' : ''}.
                {stageSummaryView ? ' O resumo e o PDF mostram só esses pedidos.' : ' O PDF mostra só esses pedidos.'}
              </p>
            )}
            {!anyOrderFilter && stageSummaryView && <p className="lot-orders-quickbar-status">O PDF sai com o resumo por etapa.</p>}
          </div>
          {filtersOpen && <Card id="integrity-order-filters" className="grid grid-cols-1 gap-3 p-3 sm:grid-cols-3">
            {/* Status / Andamento */}
            <div className="space-y-1.5">
              <Label className="text-xs font-bold text-muted-foreground">Andamento / Status</Label>
              <select
                aria-label="Andamento dos pedidos"
                value={filterStatus}
                onChange={(e) => setFilterStatus(e.target.value)}
                className="w-full h-9 rounded-xl border border-input bg-background px-3 text-xs font-semibold focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-primary"
              >
                <option value="all">Todos os andamentos</option>
                <option value="started">Pedidos iniciados (em andamento)</option>
                <option value="not_started">Pedidos não iniciados (0%)</option>
                <option value="completed">Pedidos concluídos (100%)</option>
              </select>
            </div>

            {/* Células Concluídas */}
            <div className="space-y-1.5">
              <Label className="text-xs font-bold text-muted-foreground">Célula Concluída</Label>
              <select
                aria-label="Célula concluída"
                value={filterCell}
                onChange={(e) => setFilterCell(e.target.value)}
                className="w-full h-9 rounded-xl border border-input bg-background px-3 text-xs font-semibold focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-primary"
              >
                <option value="all">Todas as células</option>
                <option value="cut">Corte Concluído (100%)</option>
                <option value="edge">Borda Concluída (100%)</option>
                <option value="drill">Furação Concluída (100%)</option>
                <option value="cnc">Usinagem CNC Concluída (100%)</option>
                <option value="joinery">Marcenaria Concluída (100%)</option>
                <option value="separation">Separação Concluída (100%)</option>
                <option value="packaging">Embalagem Concluída (100%)</option>
              </select>
            </div>

            {/* Equilíbrio de Etapas */}
            <div className="space-y-1.5">
              <Label className="text-xs font-bold text-muted-foreground">Equilíbrio de Etapas</Label>
              <select
                aria-label="Equilíbrio das etapas"
                value={filterBalance}
                onChange={(e) => setFilterBalance(e.target.value)}
                className="w-full h-9 rounded-xl border border-input bg-background px-3 text-xs font-semibold focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-primary"
              >
                <option value="all">Todos os níveis de equilíbrio</option>
                <option value="balanced">{"Mais Equilibrados (Var. < 25%)"}</option>
                <option value="unbalanced">{"Menos Equilibrados (Var. >= 25%)"}</option>
              </select>
            </div>
            <Button variant="outline" disabled={!anyOrderFilter} onClick={clearOrderFilters}>Limpar filtros</Button>
          </Card>}
          {exportError && <p role="alert" className="lot-integrity-tone-text text-sm" data-tone="rose">{exportError}</p>}

          {loadingSelectedBatch ? (
            <Card className="flex justify-center py-12 border-border/60"><Loader2 className="w-7 h-7 animate-spin text-primary" /></Card>
          ) : originalClientLots.length > 0 && filteredClientLots.length === 0 ? (
            <Card className="p-8 border-dashed text-center text-sm text-muted-foreground">
              Nenhum pedido corresponde aos filtros selecionados. Experimente limpar ou ajustar os filtros.
            </Card>
          ) : stageSummaryView ? (
            <>
              {loadsError && <p role="status" className="text-xs text-muted-foreground">Não foi possível carregar as cargas agora; o resumo mostra as etapas sem a carga.</p>}
              <LotOrderStageSummary clientLots={filteredClientLots} loadsByLot={loadsByLot || null}
                loadsLoading={wantLoads && loadingLoads} onOpenOrder={handleOpenSummaryLot} />
            </>
          ) : (
            <ClientLotHierarchy
              clientLots={filteredClientLots}
              generalLotCode={selectedGeneralLot?.general_lot_code}
              specialsByLot={specialPieces?.lots || null}
              selectedLotIds={expandedLotIds}
              onSelect={(lot) => {
                handleToggleClientLot(lot);
              }}
              renderDetailPanel={(lot) => (
                <LotDetailErrorBoundary lotId={lot.lot_id}>
                  <LotIntegrityPanelData lot={lot} cacheScope={cacheScope}>
                  {({
                    activeTab,
                    setActiveTab,
                    effectiveIntegrity,
                    loadingIntegrity,
                    integrityError,
                    retryIntegrity,
                    identifierPieces,
                    loadingIdentifiers,
                    identifiersError,
                    retryIdentifiers,
                    problematicPieces,
                    loadingPieces,
                    problematicError,
                    retryProblematic,
                    outOfFlowReadings,
                    loadingOutOfFlow,
                    outOfFlowError,
                    refetchOutOfFlow,
                    integrityLogs,
                    loadingLogs,
                    logsError,
                    refetchLogs,
                    pieceReadings,
                    readingsTruncated,
                    loadingReadings,
                    readingsError,
                    pieceReplacements,
                    loadingReplacements,
                    replacementsError,
                    piecesUpdatedAt,
                    missingFilterRequest,
                    setMissingFilterRequest,
                  }) => {
                  const stageNames = Object.fromEntries((effectiveIntegrity?.stages || []).filter(stage => stage?.stage_code)
                    .map(stage => [canonicalStep(stage.stage_code), stage.stage_label]));
                  const replacementsKnown = !loadingReplacements && !replacementsError;
                  const missingItems = loadingIdentifiers || identifiersError ? [] : enrichMissingPieces({
                    pieces: identifierPieces, readings: pieceReadings, replacements: pieceReplacements,
                  });
                  return (
                <Tabs value={activeTab} onValueChange={setActiveTab} className="lot-integrity-detail">
                  <TabsList className="lf-reference-tabs">
                    <TabsTrigger value="integrity" className="font-bold">Integridade do Lote</TabsTrigger>
                    <TabsTrigger value="out-of-flow" className="font-bold">Peças Fora de Fluxo</TabsTrigger>
                    <TabsTrigger value="logs" className="font-bold">Auditoria de Logs</TabsTrigger>
                  </TabsList>

                  {/* ABA 1: INTEGRIDADE DO LOTE */}
                  <TabsContent value="integrity" className="lot-integrity-tab focus-visible:outline-none">
                    {integrityError ? (
                      <LotDetailLoadError
                        title="Falha ao carregar a integridade deste lote"
                        error={integrityError}
                        onRetry={retryIntegrity}
                      />
                    ) : loadingIntegrity && !effectiveIntegrity ? (
                      <div className="flex justify-center py-20"><Loader2 className="w-8 h-8 animate-spin text-primary" /></div>
                    ) : (
                      effectiveIntegrity && (
                        <>
                          <section className="lot-integrity-section" aria-label="Resumo do pedido">
                            <p className="lot-integrity-section-label">Resumo</p>
                          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">

                            {/* Gauge de Integridade */}
                            <Card className="lot-integrity-gauge lg:col-span-1 p-5 flex flex-col items-center justify-center text-center gap-4">
                              <h4 className="font-bold text-xs text-muted-foreground uppercase tracking-wider">Integridade do Lote</h4>

                              <div className="relative w-36 h-36 flex items-center justify-center">
                                {/* Círculo de fundo */}
                                <svg className="w-full h-full transform -rotate-90" viewBox="0 0 160 160" aria-hidden="true">
                                  <circle cx="80" cy="80" r="70" className="lot-integrity-gauge-track" strokeWidth="10" fill="transparent" />
                                  <circle
                                    cx="80"
                                    cy="80"
                                    r="70"
                                    className="lot-integrity-gauge-value"
                                    data-tone={effectiveIntegrity.integrity_percent === 100 ? 'green' : 'amber'}
                                    strokeWidth="10"
                                    fill="transparent"
                                    strokeDasharray={440}
                                    strokeDashoffset={440 - (440 * (effectiveIntegrity.integrity_percent || 0)) / 100}
                                    strokeLinecap="round"
                                  />
                                </svg>
                                <div className="absolute text-center">
                                  <p className="text-3xl font-extrabold tabular-nums text-foreground">{effectiveIntegrity.integrity_percent == null ? '—' : `${effectiveIntegrity.integrity_percent}%`}</p>
                                  <p className="text-[10px] text-muted-foreground mt-0.5 uppercase tracking-wide">De Integridade</p>
                                </div>
                              </div>

                              <div className="w-full text-center space-y-2">
                                {effectiveIntegrity.can_close ? (
                                  <div className="lot-integrity-status" data-tone="green">
                                    <CheckCircle2 className="w-4 h-4 shrink-0" />
                                    <span>Lote liberado para fechamento</span>
                                  </div>
                                ) : (
                                  <div className="lot-integrity-status" data-tone="amber">
                                    <AlertTriangle className="w-4 h-4 shrink-0" />
                                    <span>{effectiveIntegrity.summary_confirmed ? 'Lote não pode ser fechado' : 'Aguardando confirmação para fechamento'}</span>
                                  </div>
                                )}
                                <p className="text-[11px] text-muted-foreground">O fechamento exige 100% de peças aprovadas e nenhuma reposição/retrabalho aberto.</p>
                                {!loadingIdentifiers && !identifiersError && <LotClosingBlockers integrity={effectiveIntegrity} items={missingItems} labels={stageNames} replacementsKnown={replacementsKnown}
                                  onFilter={setMissingFilterRequest} />}
                              </div>

                              {effectiveIntegrity.can_close ? (
                                <Button
                                  onClick={() => {
                                    if (confirm('Deseja realmente encerrar este lote de produção?')) {
                                      closeLotMutation.mutate(lot.lot_id);
                                    }
                                  }}
                                  disabled={closeLotMutation.isPending}
                                  className="w-full font-bold"
                                >
                                  {closeLotMutation.isPending && <Loader2 className="w-4 h-4 animate-spin mr-1" />}
                                  Encerrar Lote Produtivo
                                </Button>
                              ) : (
                                <Button disabled variant="outline" className="w-full">
                                  Aguardando Resoluções
                                </Button>
                              )}
                            </Card>

                            {/* Estatísticas e Gargalo */}
                            <div className="lg:col-span-2 flex flex-col gap-4">
                              {/* Contadores */}
                              <div className="lot-integrity-metrics">
                                <ReferenceMetric tone="slate" icon={Layers} label="Peças Totais" value={effectiveIntegrity.total_pieces} />
                                <ReferenceMetric tone="green" icon={CheckCircle2} label="Aprovadas" value={displayIntegrityCount(effectiveIntegrity.approved_pieces)} />
                                <ReferenceMetric tone="amber" icon={Clock} label="Pendentes de Etapa" value={displayIntegrityCount(effectiveIntegrity.pending_pieces)} />
                                <ReferenceMetric tone="rose" icon={Ban} label="Bloqueadas" value={displayIntegrityCount(effectiveIntegrity.blocked_pieces)} />
                                <ReferenceMetric tone="violet" icon={RotateCcw} label="Em Retrabalho" value={displayIntegrityCount(effectiveIntegrity.rework_pieces)} />
                                <ReferenceMetric tone="cyan" icon={Repeat2} label="Em Reposição" value={displayIntegrityCount(effectiveIntegrity.replacement_pieces)} />
                              </div>

                              {/* Gargalo */}
                              <Button
                                type="button"
                                variant="outline"
                                data-tone="amber"
                                className="lot-integrity-bottleneck w-full h-auto p-4 flex items-center justify-between gap-3 transition-colors group text-left whitespace-normal"
                                onClick={() => navigate(buildLotFlowAlertUrl({
                                  generalLot: selectedGeneralLot?.general_lot_code || '',
                                  batchId: selectedBatchId,
                                  clientLot: lot.lot_id,
                                  order: lot.order_number || lot.lot_code || '',
                                }))}
                                title="Ver os alertas de fluxo deste pedido"
                              >
                                <div className="flex min-w-0 items-center gap-3">
                                  <div className="lot-integrity-bottleneck-icon">
                                    <AlertTriangle className="w-5 h-5" />
                                  </div>
                                  <div className="min-w-0">
                                    <p className="text-xs text-muted-foreground font-semibold">Gargalo Crítico do Lote</p>
                                    <p className="font-extrabold text-foreground text-sm mt-0.5">{effectiveIntegrity.bottleneck || 'Nenhum'}</p>
                                  </div>
                                </div>
                                <Badge
                                  variant="outline"
                                  data-tone="amber"
                                  className="lot-integrity-chip shrink-0 flex items-center gap-1 cursor-pointer"
                                >
                                  <span>Alerta de Fluxo</span>
                                  <ExternalLink className="w-3 h-3 ml-0.5" />
                                </Badge>
                              </Button>
                            </div>

                          </div>
                          </section>

                          <section className="lot-integrity-section" aria-label="Peças faltantes do pedido">
                            <p className="lot-integrity-section-label">Peças faltantes</p>
                            <LotMissingPieces
                              key={`missing-${lot.lot_id}`}
                              pieces={identifierPieces}
                              loading={loadingIdentifiers}
                              error={identifiersError}
                              onRetry={retryIdentifiers}
                              onOpenPiece={openPiece}
                              stages={effectiveIntegrity.stages}
                              readings={pieceReadings}
                              readingsLoading={loadingReadings}
                              readingsError={readingsError}
                              replacements={pieceReplacements}
                              replacementsKnown={replacementsKnown}
                              replacementsError={replacementsError}
                              readingsTruncated={readingsTruncated}
                              onCopyLink={copyPieceLink ? pieceId => copyPieceLink(pieceId, lot.lot_id) : null}
                              consultationHref={canOpenPiece && isUuid(lot.lot_id) ? `/consulta-pedidos?kind=lot&id=${encodeURIComponent(lot.lot_id)}` : null}
                              exportTitle={`Peças faltantes · Lote ${selectedGeneralLot?.general_lot_code || ''} · Pedido ${lot.order_number || lot.lot_code || ''}`}
                              filterRequest={missingFilterRequest}
                            />
                            {piecesUpdatedAt > 0 && <p className="lot-live-note" role="status">
                              <span className="lot-live-dot" aria-hidden="true" />Atualização automática a cada bipe · última leitura às {new Date(piecesUpdatedAt).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit', second: '2-digit' })}
                            </p>}
                          </section>

                          {/* DETALHAMENTO DE CADA ESTAÇÃO E TOTAL GERAL PARA FECHAMENTO */}
                          <section className="lot-integrity-section" aria-label="Etapas da rota">
                            <p className="lot-integrity-section-label">Etapas</p>
                          <Card className="p-5 space-y-4">
                            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                              <div>
                                <h5 className="font-extrabold text-sm text-foreground flex items-center gap-2">
                                  <Factory className="w-4 h-4 text-primary" />
                                  Detalhamento por Estação Produtiva
                                </h5>
                                <p className="text-xs text-muted-foreground mt-0.5">
                                  Conclusões por etapa da rota, incluindo baixas externas confirmadas; volume manual identificado quando permitido
                                </p>
                              </div>
                              <Badge variant="outline" className="w-fit text-[10px] font-bold border-primary/20 text-primary bg-primary/5">
                                Etapas obrigatórias: {effectiveIntegrity.stages.filter(s => (s.required_pieces || 0) > 0 && s.traceable_collection_required !== false).length}
                              </Badge>
                            </div>

                            <ProductionRouteFlow stages={effectiveIntegrity.stages} />

                            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 2xl:grid-cols-7 gap-3">
                              {effectiveIntegrity.stages.map((stg) => {
                                const completed = Number(stg.completed_pieces || 0);
                                const required = Number(stg.required_pieces || 0);
                                const hasOrder = required > 0;
                                const isComplete = hasOrder && completed >= required;
                                const toneByStage = {
                                  cut: 'bg-emerald-500',
                                  edge: 'bg-sky-500',
                                  drill: 'bg-cyan-500',
                                  cnc: 'bg-violet-500',
                                  joinery: 'bg-amber-500',
                                  separation: 'bg-orange-500',
                                  packaging: 'bg-fuchsia-500',
                                };
                                const remaining = Math.max(0, required - completed);
                                const percent = hasOrder ? Math.min(100, Math.round((completed / required) * 100)) : 0;

                                return (
                                  <div
                                    key={stg.stage_code}
                                    className="lot-integrity-stage"
                                    data-state={!hasOrder ? 'empty' : isComplete ? 'complete' : 'open'}
                                  >
                                    <div className="flex items-center justify-between gap-2">
                                      <span className="text-xs font-bold text-foreground">{stg.stage_label}</span>
                                      <span className="lot-integrity-stage-count text-xs font-black tabular-nums">
                                        {hasOrder ? `${completed} / ${required}` : '0 / 0'}
                                      </span>
                                    </div>

                                    {stg.traceable_collection_required === false && (
                                      <div className="flex flex-wrap gap-1">
                                        <Badge variant="outline" data-tone="blue" className="lot-integrity-chip text-[8px]">
                                          Coleta opcional
                                        </Badge>
                                        {Number(stg.manual_quantity || 0) > 0 && (
                                          <Badge variant="outline" data-tone="amber" className="lot-integrity-chip text-[8px]">
                                            {Number(stg.manual_quantity).toLocaleString('pt-BR')} manual
                                          </Badge>
                                        )}
                                      </div>
                                    )}

                                    <div className="h-2 rounded-full bg-secondary overflow-hidden">
                                      {hasOrder ? (
                                        <div
                                          className={`h-full rounded-full transition-all duration-500 ${toneByStage[stg.stage_code] || 'bg-primary'}`}
                                          style={{ width: `${percent}%` }}
                                        />
                                      ) : (
                                        <div className="h-full bg-muted-foreground/15 rounded-full w-full" />
                                      )}
                                    </div>

                                    <div className="flex items-center justify-between text-[10px] text-muted-foreground pt-1">
                                      {hasOrder ? (
                                        <>
                                          <span>{percent}% concluído</span>
                                          <span className="font-semibold">{remaining > 0 ? `${remaining} pendentes` : 'Concluída ✓'}</span>
                                        </>
                                      ) : (
                                        <span className="font-semibold text-muted-foreground italic">Sem pedido</span>
                                      )}
                                    </div>
                                  </div>
                                );
                              })}
                            </div>

                            <div className="rounded-xl border border-border/60 bg-secondary/50 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4 text-xs">
                              <div className="space-y-1">
                                <p className="font-bold text-foreground flex items-center gap-1.5">
                                  <PackageCheck className="lot-integrity-tone-icon w-4 h-4" data-tone="green" />
                                  Total Geral para Fechamento do Lote
                                </p>
                                <p className="text-muted-foreground">
                                  {effectiveIntegrity.approved_pieces == null ? 'Conclusão por peça ainda não confirmada. Atualize a integridade.' : <>
                                    {effectiveIntegrity.approved_pieces} de {effectiveIntegrity.total_pieces} peças prontas/concluídas ({effectiveIntegrity.integrity_percent}%).
                                    {effectiveIntegrity.pending_pieces > 0 ? ` Faltam ${effectiveIntegrity.pending_pieces} peças para concluir o lote 100%.` : ' Todas as peças concluíram a rota; confira a liberação para fechamento.'}
                                  </>}
                                </p>
                              </div>
                              <Badge
                                variant="outline"
                                data-tone={effectiveIntegrity.can_close ? 'green' : 'amber'}
                                className="lot-integrity-chip text-xs font-bold shrink-0 px-3 py-1"
                              >
                                {effectiveIntegrity.can_close ? 'Lote Concluído ✓' : effectiveIntegrity.pending_pieces > 0 ? `Faltam ${effectiveIntegrity.pending_pieces} peças` : 'Fechamento a confirmar'}
                              </Badge>
                            </div>
                          </Card>

                          {/* Tabela de Peças Problemáticas */}
                          <Card className="p-5 space-y-4">
                            <h5 className="font-bold text-sm text-foreground flex items-center gap-2">
                              <ShieldAlert className="lot-integrity-tone-icon w-4 h-4" data-tone="rose" />
                              Peças Pendentes ou com Anomalias ({problematicPieces.length})
                            </h5>

                            {problematicError ? (
                              <LotDetailLoadError
                                title="Falha ao carregar as peças com anomalias"
                                error={problematicError}
                                onRetry={retryProblematic}
                              />
                            ) : loadingPieces ? (
                              <div className="flex justify-center py-6"><Loader2 className="w-6 h-6 animate-spin text-primary" /></div>
                            ) : problematicPieces.length === 0 ? (
                              <p className="text-xs text-muted-foreground italic py-4 text-center">Nenhuma peça deste lote está bloqueada, em retrabalho ou reposição.</p>
                            ) : (
                              <div className="lf-reference-table-wrap">
                                <Table>
                                  <TableHeader>
                                    <TableRow>
                                      <TableHead className="text-xs">Peça</TableHead>
                                      <TableHead className="text-xs">Estação Atual</TableHead>
                                      <TableHead className="text-xs">Status da Peça</TableHead>
                                      <TableHead className="text-xs">Retrabalho/Reposição</TableHead>
                                      <TableHead className="text-xs text-right">Ação</TableHead>
                                    </TableRow>
                                  </TableHeader>
                                  <TableBody>
                                    {problematicPieces.map((p) => (
                                      <TableRow key={p.id}>
                                        <TableCell className="font-mono text-xs font-bold">{physicalTraceabilityCode(p)}</TableCell>
                                        <TableCell className="text-xs font-semibold">{stageLabel(p.current_stage)}</TableCell>
                                        <TableCell className="text-xs">
                                          <Badge variant={p.is_blocked ? "destructive" : "secondary"} className="text-[10px] py-0">
                                            {pieceStatusLabel(p.status)}
                                          </Badge>
                                        </TableCell>
                                        <TableCell className="text-xs font-medium">
                                          <div className="flex flex-wrap gap-1">
                                            {p.rework_status && p.rework_status !== 'none' && <Badge variant="outline" data-tone="violet" className="lot-integrity-chip text-[10px]">Retrabalho: {reworkStatusLabel(p.rework_status)}</Badge>}
                                            {p.replacement_status && p.replacement_status !== 'none' && <Badge variant="outline" data-tone="amber" className="lot-integrity-chip text-[10px]">Reposição: {pieceReplacementStatusLabel(p.replacement_status)}</Badge>}
                                            {(!p.rework_status || p.rework_status === 'none') && (!p.replacement_status || p.replacement_status === 'none') && <span className="text-muted-foreground">-</span>}
                                          </div>
                                        </TableCell>
                                        <TableCell className="text-right">
                                          <div className="flex justify-end gap-1.5">
                                            {openPiece && <Button
                                              size="sm"
                                              variant="outline"
                                              className="h-7 text-[10px] gap-1"
                                              aria-label={`Ver detalhes da peça ${physicalTraceabilityCode(p) || ''}`.trim()}
                                              onClick={() => openPiece(p.id)}
                                            >
                                              <Eye className="w-3.5 h-3.5" /> Detalhes
                                            </Button>}
                                            <Button
                                              size="sm"
                                              variant="outline"
                                              className="h-7 text-[10px] gap-1"
                                              onClick={() => handleOpenReleaseModal(p, p.current_stage, lot.lot_id)}
                                            >
                                              <UserCheck className="w-3.5 h-3.5" /> Liberação Especial
                                            </Button>
                                          </div>
                                        </TableCell>
                                      </TableRow>
                                    ))}
                                  </TableBody>
                                </Table>
                              </div>
                            )}
                          </Card>
                          </section>
                        </>
                      )
                    )}

                    <section className="lot-integrity-section" aria-label="Peças do pedido">
                      <p className="lot-integrity-section-label">Peças</p>
                      <OrderPieceIdentifiers key={lot.lot_id} pieces={identifierPieces} loading={loadingIdentifiers} error={identifiersError} onRetry={retryIdentifiers} onOpenPiece={openPiece} />
                      <LotSpecialPiecesCard
                        special={specialPieces ? specialPieces.lots?.[lot.lot_id] || { special_quantity: 0 } : null}
                        loading={loadingSpecialPieces}
                        error={specialPiecesError}
                      />
                    </section>
                  </TabsContent>

                  {/* ABA 2: PEÇAS FORA DE FLUXO */}
                  <TabsContent value="out-of-flow" className="lot-integrity-tab focus-visible:outline-none">
                    <Card className="p-5 space-y-4">
                      <div className="flex justify-between items-center gap-2">
                        <h4 className="font-bold text-sm text-foreground flex items-center gap-2">
                          <XOctagon className="lot-integrity-tone-icon w-5 h-5" data-tone="rose" />
                          Histórico de Tentativas Irregulares de Bipe
                        </h4>
                        <Button onClick={() => refetchOutOfFlow()} variant="ghost" size="icon" className="h-8 w-8 text-muted-foreground" aria-label="Atualizar peças fora de fluxo" title="Atualizar peças fora de fluxo">
                          <RefreshCw className="w-4 h-4" />
                        </Button>
                      </div>

                      {outOfFlowError ? (
                        <LotDetailLoadError
                          title="Falha ao carregar as peças fora de fluxo"
                          error={outOfFlowError}
                          onRetry={refetchOutOfFlow}
                        />
                      ) : loadingOutOfFlow ? (
                        <div className="flex justify-center py-10"><Loader2 className="w-8 h-8 animate-spin text-primary" /></div>
                      ) : outOfFlowReadings.length === 0 ? (
                        <p className="text-xs text-muted-foreground italic py-8 text-center">Nenhum evento de quebra de fluxo registrado.</p>
                      ) : (
                        <div className="lf-reference-table-wrap">
                          <Table>
                            <TableHeader>
                              <TableRow>
                                <TableHead className="text-xs">Código da Peça</TableHead>
                                <TableHead className="text-xs">Posto</TableHead>
                                <TableHead className="text-xs">De (Estação)</TableHead>
                                <TableHead className="text-xs">Para (Tentado)</TableHead>
                                <TableHead className="text-xs">Operador</TableHead>
                                <TableHead className="text-xs">Data/Hora</TableHead>
                                <TableHead className="text-xs">Motivo do Bloqueio</TableHead>
                                <TableHead className="text-xs text-right">Ação Corretiva</TableHead>
                              </TableRow>
                            </TableHeader>
                            <TableBody>
                              {outOfFlowReadings.map((evt) => (
                                <TableRow key={evt.id}>
                                  <TableCell className="font-mono text-xs font-bold">{openPiece && evt.piece_id
                                    ? <button type="button" className="text-primary underline-offset-2 hover:underline" aria-label={`Ver detalhes da peça ${stripReplacementSuffix(evt.traceability_code)}`} onClick={() => openPiece(evt.piece_id)}>{evt.traceability_code}</button>
                                    : stripReplacementSuffix(evt.traceability_code)}</TableCell>
                                  <TableCell className="text-xs font-semibold">{evt.cell_name}</TableCell>
                                  <TableCell className="text-xs">{stageLabel(evt.from_stage)}</TableCell>
                                  <TableCell className="lot-integrity-tone-text text-xs font-bold" data-tone="rose">{stageLabel(evt.to_stage)}</TableCell>
                                  <TableCell className="text-xs">{evt.operators?.name || 'Operador'}</TableCell>
                                  <TableCell className="text-xs">{new Date(evt.created_at).toLocaleString('pt-BR')}</TableCell>
                                  <TableCell className="lot-integrity-tone-text text-xs font-medium max-w-xs truncate" data-tone="rose" title={evt.notes}>
                                    {evt.notes}
                                  </TableCell>
                                  <TableCell className="text-right">
                                    <Button 
                                      size="sm" 
                                      variant="outline" 
                                      className="h-7 text-[10px] gap-1"
                                      onClick={() => handleOpenReleaseModal(
                                        { id: evt.piece_id, traceability_code: evt.traceability_code },
                                        evt.to_stage,
                                        lot.lot_id
                                      )}
                                    >
                                      <UserCheck className="w-3.5 h-3.5" /> Forçar Liberação
                                    </Button>
                                  </TableCell>
                                </TableRow>
                              ))}
                            </TableBody>
                          </Table>
                        </div>
                      )}
                    </Card>
                  </TabsContent>

                  {/* ABA 3: LOGS DE AUDITORIA */}
                  <TabsContent value="logs" className="lot-integrity-tab focus-visible:outline-none">
                    <Card className="p-5 space-y-4">
                      <h4 className="font-bold text-sm text-foreground flex items-center gap-2">
                        <FileText className="w-5 h-5 text-primary" />
                        Logs Completos do Motor de Rastreabilidade e Integridade
                      </h4>

                      {logsError ? (
                        <LotDetailLoadError
                          title="Falha ao carregar os logs deste lote"
                          error={logsError}
                          onRetry={refetchLogs}
                        />
                      ) : loadingLogs ? (
                        <div className="flex justify-center py-10"><Loader2 className="w-8 h-8 animate-spin text-primary" /></div>
                      ) : integrityLogs.length === 0 ? (
                        <p className="text-xs text-muted-foreground italic py-8 text-center">Nenhum evento de auditoria recente para este lote.</p>
                      ) : (
                        <div className="lf-reference-table-wrap">
                          <Table>
                            <TableHeader>
                              <TableRow>
                                <TableHead className="text-xs">Data/Hora</TableHead>
                                <TableHead className="text-xs">Peça</TableHead>
                                <TableHead className="text-xs">Estação / Célula</TableHead>
                                <TableHead className="text-xs">Operador</TableHead>
                                <TableHead className="text-xs">Ação</TableHead>
                                <TableHead className="text-xs">Resultado da Validação</TableHead>
                                <TableHead className="text-xs">Log de Detalhes</TableHead>
                              </TableRow>
                            </TableHeader>
                            <TableBody>
                              {integrityLogs.map((log) => {
                                const isError = log.result_status === 'blocked' || log.status === 'ignored';
                                const isWarning = log.result_status === 'duplicated';
                                return (
                                  <TableRow key={log.id}>
                                    <TableCell className="text-xs">{new Date(log.processed_at || log.created_at).toLocaleString('pt-BR')}</TableCell>
                                    <TableCell className="font-mono text-xs font-bold">{log.piece_code || log.raw_value}</TableCell>
                                    <TableCell className="text-xs font-semibold">{log.cell_name}</TableCell>
                                    <TableCell className="text-xs">{log.operator_name || 'Operador'}</TableCell>
                                    <TableCell className="text-xs">{readerTypeLabel(log.reader_type)}</TableCell>
                                    <TableCell className="text-xs">
                                      <Badge 
                                        variant={isError ? "destructive" : isWarning ? "outline" : "secondary"} 
                                        data-tone={isWarning ? 'amber' : undefined}
                                        className={`text-[10px] py-0 ${isWarning ? 'lot-integrity-chip' : ''}`}
                                      >
                                        {readingResultLabel(log.result_status || log.status)}
                                      </Badge>
                                    </TableCell>
                                    <TableCell className="text-xs text-muted-foreground max-w-sm truncate" title={log.error_message || 'OK'}>
                                      {log.error_message || 'Sucesso'}
                                    </TableCell>
                                  </TableRow>
                                );
                              })}
                            </TableBody>
                          </Table>
                        </div>
                      )}
                    </Card>
                  </TabsContent>
                </Tabs>
                  );
                  }}
                  </LotIntegrityPanelData>
                </LotDetailErrorBoundary>
              )}
            />
          )}
        </section>
      )}

      {/* DIALOG DE AUTORIZAÇÃO DE LIBERAÇÃO ESPECIAL */}
      <Dialog open={Boolean(pdfPreview && pdfPreview.scope === exportScope)} onOpenChange={(open) => { if (!open) closePdfPreview(); }}>
        <DialogContent className="flex h-[90dvh] max-w-6xl flex-col gap-3 rounded-2xl p-4 sm:p-6">
          <DialogHeader className="shrink-0">
            <DialogTitle>Visualização do relatório de integridade</DialogTitle>
            <DialogDescription>Cores e quantidades por pedido e chapas equivalentes por área no resumo do lote filtrado. O PDF pode ser consultado aqui sem baixar.</DialogDescription>
          </DialogHeader>
          {pdfPreview && pdfPreview.scope === exportScope && <iframe title="Prévia do PDF de integridade do lote" src={pdfPreview.url} className="min-h-0 w-full flex-1 rounded-xl border border-border bg-white" />}
          <DialogFooter className="shrink-0 gap-2">
            <Button variant="outline" onClick={closePdfPreview}>Fechar visualização</Button>
            {pdfPreview && pdfPreview.scope === exportScope && <Button asChild className="gap-2"><a href={pdfPreview.url} download={pdfPreview.filename}><FileDown className="h-4 w-4" />Baixar este PDF</a></Button>}
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={releaseModalOpen} onOpenChange={setReleaseModalOpen}>
        <DialogContent className="max-w-md rounded-2xl bg-card border border-border/80">
          <form onSubmit={handleReleaseSubmit}>
            <DialogHeader>
              <DialogTitle className="text-lg font-bold text-foreground flex items-center gap-2">
                <ShieldCheck className="w-5 h-5 text-primary animate-pulse" />
                Liberação Especial de Fluxo
              </DialogTitle>
              <DialogDescription className="text-xs text-muted-foreground mt-1">
                Aprovação manual supervisionada da peça <strong className="font-mono text-foreground">{stripReplacementSuffix(selectedPieceForRelease?.piece?.traceability_code)}</strong> na etapa <strong className="capitalize text-foreground">{selectedPieceForRelease?.targetStage}</strong>. Esta ação anula bloqueios e audita o responsável.
              </DialogDescription>
            </DialogHeader>

            <div className="space-y-4 py-4">
              <div className="space-y-1.5">
                <Label htmlFor="release-reason" className="text-xs font-semibold">Motivo</Label>
                <select
                  id="release-reason"
                  value={releaseForm.reason}
                  onChange={(e) => setReleaseForm(f => ({ ...f, reason: e.target.value }))}
                  className="w-full h-10 rounded-xl border border-input bg-background px-3 text-sm font-medium"
                >
                  <option value="Etapa executada manualmente offline">Etapa executada manualmente offline</option>
                  <option value="Peça liberada por autorização gerencial">Peça liberada por autorização gerencial</option>
                  <option value="Ajuste técnico de roteiro">Ajuste técnico de roteiro</option>
                  <option value="Necessidade de urgência operacional">Necessidade de urgência operacional</option>
                </select>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="release-justification" className="text-xs font-semibold">Justificativa Detalhada</Label>
                <textarea
                  id="release-justification"
                  value={releaseForm.justification}
                  onChange={(e) => setReleaseForm(f => ({ ...f, justification: e.target.value }))}
                  required
                  placeholder="Informe detalhadamente por que esta peça está sendo autorizada a pular esta estação obrigatória..."
                  className="w-full min-h-20 rounded-xl border border-input bg-background px-3 py-2 text-sm"
                />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="release-impact" className="text-xs font-semibold">Impacto / Risco</Label>
                <Input
                  id="release-impact"
                  value={releaseForm.impact}
                  onChange={(e) => setReleaseForm(f => ({ ...f, impact: e.target.value }))}
                  placeholder="Ex: Nenhum risco para montagem"
                />
              </div>
            </div>

            <DialogFooter className="gap-2">
              <Button type="button" variant="outline" size="sm" onClick={() => setReleaseModalOpen(false)} className="rounded-xl h-9 border-border/60 font-medium">
                Cancelar
              </Button>
              <Button type="submit" disabled={specialReleaseMutation.isPending} size="sm" className="rounded-xl h-9 bg-primary text-white font-bold">
                {specialReleaseMutation.isPending && <Loader2 className="w-3.5 h-3.5 animate-spin mr-1" />}
                Autorizar Liberação
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}


