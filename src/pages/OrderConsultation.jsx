import '@/styles/operations-reference.css';
import { pieceMachiningText } from '@/lib/pieceMachining.mjs';
import { memo, useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams, Link } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { CONSULTATION_DRAWING_CACHE, consultationDrawingKey, loadConsultationPieceDrawing } from '@/lib/consultationDrawingService';
import { Search, RefreshCw, PackageSearch, ArrowUpRight, ChevronLeft, ChevronRight, Info, FileDown, Printer, RotateCcw, Eye, ArrowRight, Camera } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import VisualIcon from '@/components/ui/VisualIcon';
import ConsultationReferenceIcon from '@/components/consultation/ConsultationReferenceIcon';
import ConsultationTableTags from '@/components/consultation/ConsultationTableTags';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter, DialogClose } from '@/components/ui/dialog';
import { useSectorWorkspace } from '@/components/sectors/SectorWorkspace';
import { cn } from '@/lib/utils';
import {
  CONSULTATION_PACKAGING, CATEGORY_LABELS, STATE_LABELS, KIND_LABELS,
  isConsultationTarget,
  buildConsultationView, consultationProgress, filterConsultationRows,
} from '@/lib/orderConsultationModel.mjs';
import { searchOrderConsultation, loadOrderConsultation, loadOrderConsultationInitial, listOngoingConsultationLots, loadConsultationLotProgress, loadConsultationLotLoads } from '@/lib/orderConsultationService';
import { usePagedConsultation } from '@/hooks/usePagedConsultation';
import { loadConsultationRevisionDocument } from '@/lib/consultationRevisionDocument';
import { exportOrderConsultationPdf } from '@/lib/exportOrderConsultation';
import { exportPieceLabels } from '@/lib/exportPieceLabels';
import { reserveConsultationPdfViewer } from '@/lib/consultationPdfViewer';
import ExternalPackagingPanel from '@/components/consultation/ExternalPackagingPanel';
import ConsultationBatchCompletion from '@/components/consultation/ConsultationBatchCompletion';
import { PIECE_LABEL_FORMAT } from '@/lib/pieceLabelFormat.mjs';
import { pieceLabelPageFormat } from '@/lib/pieceLabelFormat.mjs';
import { buildMissingConsultationSnapshot, physicalMissingConsultationRows } from '@/lib/consultationMissingSelection.mjs';
import { invalidateExternalPackagingQueries } from '@/lib/externalPackagingInvalidation.mjs';
import { retryConsultationRead, consultationReadRetryDelay } from '@/lib/consultationReadRetry';
import PieceSearchBarcode from '@/components/consultation/PieceSearchBarcode';
import ConsultationPieceDetailContent, { PieceIdentity, CONSULTATION_PIECE_DIALOG_CLASS } from '@/components/consultation/ConsultationPieceDetailContent';
import { buildSelectedConsultationInput, consultationSelectionKey, toggleConsultationSelection } from '@/lib/consultationDocumentSelection.mjs';
import { MAX_PIECE_LABELS } from '@/lib/pieceLabelModel';
import { isAuthAccessDeniedError } from '@/lib/authErrors';
import { canRequestConsultationReplacements, requestConsultationReplacements, MAX_CONSULTATION_REPLACEMENTS } from '@/lib/consultationReplacementService';
import { formatConsultationMeasures, parseConsultationMeasureSearch } from '@/lib/consultationMeasures.mjs';
import { parsePieceMeasureSearch, splitPieceSearchQuery } from '@/lib/pieceMeasureSearch.mjs';
import ConsultationActionMenu from '@/components/consultation/ConsultationActionMenu';
import QuickLotAccess from '@/components/consultation/QuickLotAccess';
import DocumentedLabelReview from '@/components/consultation/DocumentedLabelReview';
import { consultationLabelRows, documentedReferencePreview } from '@/lib/documentedLabelReference.mjs';
import ConsultationCardOrganizer, { ConsultationCardGrid, useConsultationCardLayout } from '@/components/consultation/ConsultationCardLayout';
import '@/components/consultation/consultationDesign.css';
import '@/components/consultation/consultationBlock1.css';
import { moveConsultationCard } from '@/lib/consultationCardLayout.mjs';
import { sanitizeConsultationSearch } from '../../shared/consultationSearchIntent.mjs';
import { physicalTraceabilityCode } from '@/lib/pieceTraceability.mjs';

const number = value => Number(value || 0).toLocaleString('pt-BR');
const selectClass = 'h-10 rounded-xl border border-input bg-card px-3 text-sm text-foreground focus:outline-none focus:ring-2 focus:ring-ring';
const emptyLoadOrders = [];

function focusConsultationSection(section) {
  if (!section) return;
  const content = section.closest('[data-app-scroll]');
  if (content) {
    // Scroll only the app content so navigation stays in place.
    const reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches;
    const top = content.scrollTop + section.getBoundingClientRect().top - content.getBoundingClientRect().top - 16;
    content.scrollTo({ top: Math.max(0, top), behavior: reducedMotion ? 'auto' : 'smooth' });
  }
  section.focus({ preventScroll: true });
}

const CONSULTATION_REVISED_STALE_MS = 300_000;
const CONSULTATION_REVISED_GC_MS = 600_000;

export default function OrderConsultation() {
  const queryClient = useQueryClient();
  const workspace = useSectorWorkspace();
  const sector = workspace?.context;
  const cards = useConsultationCardLayout(sector?.accountId, sector?.id);
  const [params, setParams] = useSearchParams();
  const navigation = useMemo(() => sanitizeConsultationSearch(Object.fromEntries(params)), [params]);
  const navigationKey = JSON.stringify(navigation);
  const receivedNavigation = useRef(null);
  // Filtro escolhido junto com a troca de visão (ex.: um card de categoria em
  // "Em andamento" passa para todas as peças). A limpeza que acompanha a troca
  // de visão aplica este filtro em vez de apagá-lo; sem isso o 1º clique só
  // trocava a lista e era preciso clicar de novo na categoria.
  const viewFilterIntent = useRef(null);
  const kind = params.get('kind');
  const id = params.get('id');
  const fromPcp = params.get('source') === 'pcp';
  const validTarget = isConsultationTarget(kind, id);
  const pagedReads = import.meta.env.VITE_CONSULTATION_PAGING_V2 === 'true' && validTarget && kind !== 'piece' && kind !== 'load';
  const [mode, setMode] = useState('lot');
  const [text, setText] = useState('');
  const [search, setSearch] = useState(null);
  const [codeCursors, setCodeCursors] = useState([]);
  const [lotNavigation, setLotNavigation] = useState({ scope: null, after: null, previous: [] });
  const [quickSelected, setQuickSelected] = useState(null);
  const [completionSelection, setCompletionSelection] = useState(null);
  const completionScope = `${sector?.accountId}:${sector?.id}:${sector?.generation}:${kind}:${id}`;
  const selectedCompletionBatch = completionSelection?.scope === completionScope ? completionSelection.batch : null;
  const selectCompletion = batch => setCompletionSelection({ scope: completionScope, batch });
  const lotScope = `${sector?.id || ''}:${sector?.generation ?? ''}`;
  const currentQuickLot = quickSelected?.scope === lotScope && quickSelected.id === id ? quickSelected : null;
  // Do not carry a cursor (or its page history) into a different sector/session.
  const lotPage = lotNavigation.scope === lotScope ? lotNavigation : { scope: lotScope, after: null, previous: [] };
  const autoOpened = useRef(null);
  const [category, setCategory] = useState('all');
  const [status, setStatus] = useState('all');
  const [measureSearch, setMeasureSearch] = useState('');
  const [descriptionSearch, setDescriptionSearch] = useState('');
  const [pieceSearch, setPieceSearch] = useState('');
  const appliedMeasureSearch = useDeferredValue(measureSearch);
  const appliedDescriptionSearch = useDeferredValue(descriptionSearch);
  const searchPending = appliedMeasureSearch !== measureSearch || appliedDescriptionSearch !== descriptionSearch;
  const [selectedPopulation, setPopulation] = useState('original');
  const [loadOrderSelection, setLoadOrderSelection] = useState(null);
  const [page, setPage] = useState(1);
  const [pieceId, setPieceId] = useState(null);
  const [openedPiece, setOpenedPiece] = useState(null);
  const [routeMode, setRouteMode] = useState('required');
  const autoDetail = useRef(null);
  const [selection, setSelection] = useState({ scope: null, ids: [] });
  const [exporting, setExporting] = useState(false);
  const exportLock = useRef(false);
  const [exportFeedback, setExportFeedback] = useState(null);
  const [replacementIds, setReplacementIds] = useState([]);
  const [replacementReason, setReplacementReason] = useState('Peça faltante identificada na consulta');
  const [replacementBusy, setReplacementBusy] = useState(false);
  const replacementLock = useRef(false);
  const [replacementFeedback, setReplacementFeedback] = useState(null);
  const [labelsOpen, setLabelsOpen] = useState(false);
  const [referenceLabelRequest, setReferenceLabelRequest] = useState(null);
  const [labelStart, setLabelStart] = useState('1');
  const [labelEnd, setLabelEnd] = useState('1');
  const [labelDialogCount, setLabelDialogCount] = useState(0);
  const [feedOrientation, setFeedOrientation] = useState('wide');
  const [reconciliation, setReconciliation] = useState({ scope: null, data: null, readable: false });
  const [snapshotInvalidation, setSnapshotInvalidation] = useState({ scope: null, revision: 0 });
  const [reconciliationRefresh, setReconciliationRefresh] = useState(0);
  const [manualRefreshScope, setManualRefreshScope] = useState(null);
  const [consultationMode, setConsultationMode] = useState({ scope: null, value: 'all' });
  const refreshedMissingImport = useRef(null);
  const [missingExpanded, setMissingExpanded] = useState(false);
  const reconciliationScope = `${sector?.id}:${sector?.generation}:${kind}:${id}:${fromPcp ? 'pcp' : 'direct'}`;
  const currentReconciliationScope = useRef(reconciliationScope);
  const initialViewRequest = useRef(null);
  currentReconciliationScope.current = reconciliationScope;
  const onReconciliationLoaded = useCallback(result => {
    if (currentReconciliationScope.current !== reconciliationScope) return;
    // A routine refresh must not erase a confirmed projection while its read is
    // in flight or temporarily unavailable. A different target never inherits it.
    const readable = result?.sector_id === sector?.id && result?.batch_id === id;
    setReconciliation(previous => ({ scope: reconciliationScope, readable,
      data: readable ? result
        : previous.scope === reconciliationScope ? previous.data : null }));
  }, [reconciliationScope, sector?.id, id]);
  const onReconciliationApplied = useCallback(() => {
    if (currentReconciliationScope.current !== reconciliationScope) return;
    const revision = queryClient.getQueryState(['order-consultation', sector?.id, sector?.generation, kind, id, ...(fromPcp ? ['pcp'] : []), ...(pagedReads ? ['paged-v2', sector?.accountId] : [])])?.dataUpdatedAt || 0;
    // Actual writes need a new authoritative composition; ordinary background
    // reads can keep using the last complete snapshot, including its as_of time.
    setSnapshotInvalidation({ scope: reconciliationScope, revision });
    void invalidateExternalPackagingQueries(queryClient);
  }, [queryClient, reconciliationScope, sector?.id, sector?.generation, sector?.accountId, kind, id, fromPcp, pagedReads]);
  useEffect(() => { setExportFeedback(null); setLabelsOpen(false); }, [kind, id, sector?.id, sector?.generation, category, status, selectedPopulation, measureSearch, descriptionSearch]);
  const resultRef = useRef(null);
  const loadOrdersRef = useRef(null);
  const requestedLoadFocus = useRef(null);
  const [resultRequest, setResultRequest] = useState(0);
  useEffect(() => {
    if (resultRequest) focusConsultationSection(resultRef.current);
  }, [resultRequest]);
  const resetFilters = () => { setCategory('all'); setStatus('all'); setMeasureSearch(''); setDescriptionSearch(''); setPieceSearch(''); setPopulation('original'); setPage(1); setPieceId(null); };
  const options = useQuery({
    queryKey: ['order-consultation-options', sector?.id, sector?.generation, search],
    queryFn: ({ signal }) => searchOrderConsultation(search, sector.id, signal),
    enabled: Boolean(sector?.id && search && !validTarget), retry: retryConsultationRead, retryDelay: consultationReadRetryDelay, staleTime: 0, gcTime: 60000,
  });
  const detail = useQuery({
    queryKey: ['order-consultation', sector?.id, sector?.generation, kind, id, ...(fromPcp ? ['pcp'] : []), ...(pagedReads ? ['paged-v2', sector?.accountId] : kind === 'load' ? [sector?.accountId] : [])],
    queryFn: ({ signal }) => (pagedReads ? loadOrderConsultationInitial : loadOrderConsultation)({kind,id,...(fromPcp ? {source:'pcp'} : {}),
      ...(pagedReads && initialViewRequest.current?.scope === reconciliationScope ? { view: initialViewRequest.current.view } : {})}, sector.id, signal),
    // Na leitura paginada, a revisão (consulta leve) avisa quando o lote mudou e
    // dispara a releitura. Voltar ao mesmo lote reaproveita o resumo guardado em
    // vez de recalcular milhares de peças no banco (plano Micro, cache pequeno).
    enabled: Boolean(sector?.id && validTarget), retry: retryConsultationRead, retryDelay: consultationReadRetryDelay,
    staleTime: pagedReads ? CONSULTATION_REVISED_STALE_MS : 15000, gcTime: pagedReads ? CONSULTATION_REVISED_GC_MS : 120000,
    refetchOnWindowFocus: false,
    meta: { manualRecoveryOnError: true, minRefreshIntervalMs: 10_000,
      ...(pagedReads ? { consultationRevisionManaged: true } : {}) },
  });
  const ongoing = useQuery({
    queryKey: ['order-consultation-ongoing-lots', sector?.id, sector?.generation, lotPage.after],
    queryFn: ({ signal }) => listOngoingConsultationLots({ after: lotPage.after }, sector.id, signal),
    // A lista muda quando um lote é importado, encerrado ou arquivado; o aviso em
    // tempo real de promob_import_batches já invalida esta chave na hora.
    enabled: Boolean(sector?.id), retry: retryConsultationRead, retryDelay: consultationReadRetryDelay, staleTime: CONSULTATION_REVISED_STALE_MS, gcTime: CONSULTATION_REVISED_GC_MS,
    refetchOnWindowFocus: false,
    meta: { manualRecoveryOnError: true, minRefreshIntervalMs: 10_000 },
  });
  const ongoingData = !ongoing.isError && ongoing.data?.sector_id === sector?.id
    && ongoing.data?.sector_generation === sector?.generation ? ongoing.data : null;
  // Barra de progresso dos cartões, no mesmo padrão da Integridade do lote.
  const ongoingIds = (ongoingData?.options || []).map(lot => lot.id);
  const ongoingProgress = useQuery({
    queryKey: ['order-consultation-ongoing-progress', sector?.id, sector?.generation, ongoingIds],
    queryFn: ({ signal }) => loadConsultationLotProgress(ongoingIds, sector.id, signal),
    enabled: Boolean(sector?.id) && ongoingIds.length > 0, retry: false, staleTime: 30000, gcTime: 120000, refetchOnWindowFocus: false,
  });
  // Cargas fechadas por lote (planilha de cargas do PCP). Leitura em segundo
  // plano: os cards aparecem antes; sem resposta, a linha de cargas não aparece.
  const ongoingLoads = useQuery({
    queryKey: ['order-consultation-ongoing-loads', sector?.id, sector?.generation, ongoingIds],
    queryFn: ({ signal }) => loadConsultationLotLoads(ongoingIds, sector.id, signal),
    enabled: Boolean(sector?.id) && ongoingIds.length > 0, retry: false, staleTime: 60000, gcTime: 300000, refetchOnWindowFocus: false,
  });
  const population = kind==='piece' && detail.data?.found ? detail.data.rows[0]?.is_replacement ? 'replacement' : 'original' : selectedPopulation;
  const reconciliationData = reconciliation.scope === reconciliationScope ? reconciliation.data : null;
  const reconciliationReadable = reconciliation.scope === reconciliationScope && reconciliation.readable;
  const missingAccessDenied = pagedReads && detail.data?.missing_access_denied === true;
  const officialImport = missingAccessDenied ? null : detail.data?.official_import;
  const missingSelection = kind === 'general_lot' ? pagedReads ? officialImport && {
    ...officialImport, import_id: officialImport.id, declared_missing_quantity: officialImport.source_quantity_total,
    source_row_count: officialImport.source_item_count,
  } : reconciliationData?.selection : null;
  const requestedView = consultationMode.scope === reconciliationScope ? consultationMode.value
    // Closed production has no pending pieces: open its complete composition.
    : navigation.view || (pagedReads && !fromPcp && !navigation.status && !detail.data?.target?.production_closed ? 'live' : undefined);
  const activeCsvId = reconciliationReadable && reconciliationData?.active?.state === 'completed' ? reconciliationData.active.id : null;
  const awaitingPagedImport = pagedReads && Boolean(activeCsvId && activeCsvId !== officialImport?.id);
  // The status read may settle after the composition, or see a more recent CSV.
  // Wait for the official file before showing the default view.
  const awaitingMissingView = validTarget && kind === 'general_lot' && detail.data?.found !== false && requestedView !== 'all' && requestedView !== 'live' && !missingAccessDenied
    && (awaitingPagedImport || (!missingSelection && (!reconciliationReadable || reconciliationData?.latest?.state === 'applying')));
  const consultationView = requestedView === 'live' ? 'live' : kind === 'general_lot' && requestedView !== 'all' && !missingAccessDenied
    && (requestedView === 'missing' || missingSelection || awaitingMissingView) ? 'missing' : 'all';
  const missingOnly = kind === 'general_lot' && consultationView === 'missing';
  const liveOnly = pagedReads && consultationView === 'live';
  const effectiveStatus = liveOnly ? 'pending' : status;
  const routeFilters = pagedReads && !missingOnly ? { routeMode } : {};
  const missingFileUnavailable = missingOnly && detail.data?.found && !awaitingMissingView && !missingSelection;
  useEffect(() => {
    const refreshScope = `${reconciliationScope}:${activeCsvId}`;
    if (!awaitingMissingView || !awaitingPagedImport || !detail.data?.found || detail.isFetching
      || detail.isError || refreshedMissingImport.current === refreshScope) return;
    refreshedMissingImport.current = refreshScope;
    void detail.refetch({ cancelRefetch: false });
  }, [awaitingMissingView, awaitingPagedImport, reconciliationScope, activeCsvId, detail.data?.found, detail.isFetching, detail.isError, detail.refetch]);
  const paged = usePagedConsultation({ enabled: pagedReads && !awaitingMissingView && !missingFileUnavailable, sector, kind, id, summary: detail.data, missingOnly,
    filters: { category, status: effectiveStatus, population, measureSearch: appliedMeasureSearch, descriptionSearch: appliedDescriptionSearch, ...routeFilters },
    page, pageSize: missingOnly && !missingExpanded ? 3 : 50, setPage, refresh: detail.refetch });
  // Refetch the current cursor/filter atomically with the new summary. The
  // scope check prevents another target or sector from inheriting this request.
  initialViewRequest.current = paged.requestedView.after !== undefined && (!missingOnly || missingSelection)
    ? { scope: reconciliationScope, view: paged.requestedView } : null;
  const missingProjection = useMemo(() => {
    if (!missingSelection || !detail.data?.found) return null;
    if (pagedReads) return { documented: true, selectionKey: missingSelection.import_id,
      snapshot: { ...detail.data, rows: paged.result?.rows || [] },
      physicalSnapshot: { ...detail.data, rows: paged.result?.physical_rows || [] }, unavailableOriginals: 0 };
    try { return buildMissingConsultationSnapshot(detail.data, missingSelection); }
    catch (error) { return { error: error.message }; }
  }, [missingSelection, detail.data, pagedReads, paged.result]);
  const consultationSnapshot = useMemo(() => awaitingMissingView || missingFileUnavailable
    ? null : !missingOnly ? detail.data : missingProjection?.snapshot || (detail.data && { ...detail.data, rows: [] }),
  [awaitingMissingView, missingFileUnavailable, missingOnly, detail.data, missingProjection]);
  const missingScopeKey = missingProjection?.selectionKey || missingSelection?.import_id || '';
  useEffect(() => {
    const intent = viewFilterIntent.current; viewFilterIntent.current = null;
    const keep = intent?.scope === reconciliationScope && intent.view === consultationView;
    setMissingExpanded(false); setPage(1); setPieceId(null);
    setCategory(keep ? intent.category : 'all'); setStatus(keep ? intent.status : 'all'); setPopulation('original');
    setMeasureSearch(''); setDescriptionSearch(''); setPieceSearch('');
  }, [reconciliationScope, missingScopeKey, consultationView]);
  useEffect(() => {
    if (!sector?.id) return;
    const signature = `${sector.id}:${sector.generation}:${navigationKey}:${missingScopeKey}:${consultationView}`;
    if (receivedNavigation.current === signature) return;
    receivedNavigation.current = signature;
    if (!validTarget && navigation.searchMode && navigation.searchText) {
      setMode(navigation.searchMode); setText(navigation.searchText); setCodeCursors([]);
      setSearch({ mode: navigation.searchMode, text: navigation.searchText, attempt: signature, origin: 'navigation' });
    }
    if (!validTarget) return;
    if (navigation.category) setCategory(navigation.category);
    if (navigation.status) setStatus(navigation.status);
    if (navigation.population) setPopulation(navigation.population);
    if (navigation.pieceSearch !== undefined) {
      const parsed = splitPieceSearchQuery(navigation.pieceSearch);
      setPieceSearch(navigation.pieceSearch); setMeasureSearch(parsed.measureSearch); setDescriptionSearch(parsed.descriptionSearch);
    }
  }, [navigationKey, sector?.id, sector?.generation, validTarget, reconciliationScope, missingScopeKey, consultationView]);
  useEffect(() => {
    if(validTarget || options.isFetching || options.isError || search?.mode!=='barcode' || search.after || options.data?.sector_id!==sector?.id ||
      options.data.has_more || options.data.options?.length!==1) return;
    const request=`${sector.id}:${sector.generation}:${search.attempt}`;
    const option=options.data.options[0];
    if(autoOpened.current===request || option.kind!=='piece') return;
    autoOpened.current=request;
    const filters = search.origin === 'navigation' ? Object.fromEntries(Object.entries(navigation).filter(([key]) => ['pieceSearch','category','status','population','view'].includes(key))) : {};
    setParams({ kind: 'piece', id: option.id, ...filters }, { replace: true });
  },[validTarget,options.isFetching,options.isError,options.data,search,sector?.id,sector?.generation,setParams,navigationKey]);
  const accessDenied = isAuthAccessDeniedError(detail.error) || /acesso não autorizado|o setor mudou/i.test(detail.error?.message || '');
  const snapshotMatchesTarget = Boolean(validTarget && !accessDenied && sector?.id === consultationSnapshot?.sector_id
    && (consultationSnapshot?.found === false || (consultationSnapshot?.target?.kind === kind && consultationSnapshot?.target?.id === id)));
  const loadOrders = kind === 'load' && snapshotMatchesTarget ? consultationSnapshot.target?.load_orders || emptyLoadOrders : emptyLoadOrders;
  useEffect(() => {
    if (kind !== 'load' || requestedLoadFocus.current !== id || !loadOrders.length) return;
    requestedLoadFocus.current = null;
    focusConsultationSection(loadOrdersRef.current);
  }, [kind, id, loadOrders.length]);
  const loadOrderScope = JSON.stringify([sector?.accountId, sector?.id, sector?.generation, id]);
  const selectedOrderNumbers = loadOrderSelection?.scope === loadOrderScope ? loadOrderSelection.orders : null;
  const selectedLoadOrders = useMemo(() => {
    if (selectedOrderNumbers === null) return new Set(loadOrders);
    const selected = new Set(selectedOrderNumbers);
    return new Set(loadOrders.filter(order => selected.has(order)));
  }, [loadOrders, selectedOrderNumbers]);
  const allLoadOrdersSelected = selectedLoadOrders.size === loadOrders.length;
  const changeLoadOrders = orders => {
    setLoadOrderSelection({ scope: loadOrderScope, orders });
    setPage(1); setPieceId(null); setLabelsOpen(false); setExportFeedback(null);
  };
  const displaySnapshot = useMemo(() => pagedReads || missingOnly || !consultationSnapshot?.rows
    ? consultationSnapshot : { ...consultationSnapshot, rows: (allLoadOrdersSelected
      ? consultationSnapshot.rows : consultationSnapshot.rows.filter(row => selectedLoadOrders.has(row.order_number))).map(row => ({
        ...row, progress: consultationProgress(row, { routeMode }),
      })) }, [pagedReads, missingOnly, consultationSnapshot, routeMode, allLoadOrdersSelected, selectedLoadOrders]);
  const data = useMemo(() => snapshotMatchesTarget
    ? pagedReads ? paged.view : buildConsultationView(displaySnapshot,{category,status,population,measureSearch:appliedMeasureSearch,descriptionSearch:appliedDescriptionSearch,page,pageSize:missingOnly && !missingExpanded ? 3 : 50}) : null,
    [snapshotMatchesTarget,pagedReads,paged.view,displaySnapshot,category,status,population,appliedMeasureSearch,appliedDescriptionSearch,page,missingOnly,missingExpanded]);
  const summary = data?.summary;
  const remainingCompletionBatches = data?.target?.completion_batches?.filter(batch => kind !== 'general_lot' || !ongoingData?.options.some(lot => lot.id === batch.id)) || [];
  // "Ver todas": a mesma leitura completa usada no PDF e nas etiquetas, nos filtros atuais.
  const [allRows, setAllRows] = useState(null);
  const rows = data?.rows || [];
  const fullPiece = useQuery({
    queryKey: ['order-consultation-document-detail', sector?.accountId, sector?.id, sector?.generation, kind, id, openedPiece?.revision, missingOnly, pieceId],
    queryFn: ({ signal }) => loadConsultationRevisionDocument({ target: { kind, id, ...(fromPcp ? { source: 'pcp' } : {}) },
      sectorId: sector.id, revision: openedPiece.revision, missingOnly, importId: missingSelection?.import_id,
      filters: { category, status: effectiveStatus, population, measureSearch, descriptionSearch, ...routeFilters }, selection: [pieceId] }, signal),
    enabled: Boolean(pagedReads && pieceId && detail.data?.found && openedPiece?.revision === detail.data.revision), retry: false, staleTime: 0, gcTime: 0,
  });
  const detailRevisionMatches = !pagedReads || openedPiece?.revision === detail.data?.revision;
  const selectedPiece = pieceId && snapshotMatchesTarget && !paged.denied && !isAuthAccessDeniedError(fullPiece.error)
    ? rows.find(row => row.id === pieceId) || fullPiece.data?.snapshot.rows.find(row => row.id === pieceId)
      || (openedPiece?.scope === reconciliationScope && openedPiece.row.id === pieceId ? openedPiece.row : null)
    : null;
  useEffect(() => {
    const request = `${sector?.id}:${sector?.generation}:${kind}:${id}`;
    if (params.get('detail') !== '1' || kind !== 'piece' || !snapshotMatchesTarget || !rows.some(row => row.id === id) || autoDetail.current === request) return;
    autoDetail.current = request;
    setPieceId(id);
  }, [params, kind, id, rows, sector?.id, sector?.generation, snapshotMatchesTarget]);
  const availableRows = useMemo(() => snapshotMatchesTarget ? pagedReads ? data?.rows || [] : filterConsultationRows(displaySnapshot, { category, status, population, measureSearch: appliedMeasureSearch, descriptionSearch: appliedDescriptionSearch }) : [],
    [snapshotMatchesTarget, pagedReads, data, displaySnapshot, category, status, population, appliedMeasureSearch, appliedDescriptionSearch]);
  const selectionScope = `${routeMode}:${consultationSelectionKey({ sector, kind, id, category, status, population })}:${consultationView}:${missingScopeKey}:${JSON.stringify([measureSearch, descriptionSearch, selectedOrderNumbers])}`;
  // Checkboxes belong to the view. Documents and writes still belong to one
  // exact revision and are cancelled if it changes while an action is running.
  const documentScope = `${selectionScope}:${pagedReads ? data?.revision : ''}`;
  const showingAll = allRows?.scope === documentScope;
  const listRows = showingAll && allRows.rows ? allRows.rows : rows;
  // Ao trocar de página, volta ao topo da lista para o operador ver a primeira linha.
  const showResultTop = () => requestAnimationFrame(() => focusConsultationSection(resultRef.current));
  const goToPage = value => { setPage(value); setPieceId(null); showResultTop(); };
  const currentDocumentScope = useRef(documentScope);
  currentDocumentScope.current = documentScope;
  const previousSelectionPage = useRef(null);
  const replacementPermission = useQuery({
    queryKey: ['consultation-replacement-permission', sector?.id, sector?.generation],
    queryFn: ({ signal }) => canRequestConsultationReplacements(sector, signal),
    enabled: Boolean(sector?.id && data?.found && kind !== 'load'), retry: false, staleTime: 0,
  });
  // A refreshed snapshot can lose a row before the cleanup effect runs. Never
  // resolve stale selection IDs during render; mutation/export handlers stay strict.
  const availableIds = useMemo(() => new Set(availableRows.map(row => row.id)), [availableRows]);
  const selectedIds = useMemo(() => selection.scope === selectionScope ? selection.all ? availableRows.filter(row => !selection.excluded.includes(row.id)).map(row => row.id)
    : selection.ids.filter(value => pagedReads || availableIds.has(value)) : [], [selection, selectionScope, availableIds, pagedReads, availableRows]);
  const selectedCount = selection.scope === selectionScope && selection.all ? Math.max(0, Number(data?.filtered_records || 0) - selection.excluded.length) : selectedIds.length;
  const selectedRequest = selection.scope === selectionScope && selection.all ? { all: true, excluded: selection.excluded } : selectedIds;
  const selectedSet = useMemo(() => new Set(selectedIds), [selectedIds]);
  const physicalActionRows = useCallback((ids = null) => {
    if (missingOnly && missingProjection?.snapshot) return physicalMissingConsultationRows(missingProjection, availableRows,
      pagedReads && ids ? ids.filter(id => availableRows.some(row => row.id === id)) : ids);
    if (ids === null) return availableRows;
    const requested = new Set(ids);
    return availableRows.filter(row => requested.has(row.id));
  }, [missingOnly, missingProjection, availableRows, pagedReads]);
  const labelActionRows = useCallback((ids = null) => missingOnly && missingProjection?.snapshot
    ? consultationLabelRows(availableRows, ids, physicalActionRows) : physicalActionRows(ids), [missingOnly, missingProjection, availableRows, physicalActionRows]);
  const printableRows = useMemo(() => labelActionRows(), [labelActionRows]);
  const selectedPhysicalRows = useMemo(() => selectedIds.length ? physicalActionRows(selectedIds) : [], [selectedIds, physicalActionRows]);
  const selectedLabelRows = useMemo(() => missingOnly && missingProjection?.snapshot
    ? selectedIds.length ? labelActionRows(selectedIds) : [] : selectedPhysicalRows,
  [missingOnly, missingProjection, selectedIds, labelActionRows, selectedPhysicalRows]);
  const detailPhysicalRows = useMemo(() => pagedReads && fullPiece.data ? fullPiece.data.projection
    ? physicalMissingConsultationRows(fullPiece.data.projection, fullPiece.data.availableRows, [pieceId])
    : fullPiece.data.availableRows.filter(row => row.id === pieceId)
    : selectedPiece ? physicalActionRows([selectedPiece.id]) : [], [pagedReads, fullPiece.data, pieceId, selectedPiece, physicalActionRows]);
  const detailLabelRows = useMemo(() => pagedReads && fullPiece.data ? fullPiece.data.availableRows.filter(row => row.id === pieceId)
    : selectedPiece ? labelActionRows([selectedPiece.id]) : [], [pagedReads, fullPiece.data, pieceId, selectedPiece, labelActionRows]);
  const drawingPiece = useMemo(() => selectedPiece?.is_documented_missing
    ? selectedPiece.physical_identity_available && detailPhysicalRows.length === 1 ? detailPhysicalRows[0] : documentedReferencePreview(selectedPiece)
    : selectedPiece, [selectedPiece, detailPhysicalRows]);
  const sourceOrderPiece = useMemo(() => selectedPiece?.is_documented_missing && !selectedPiece.physical_identity_available
    ? detail.data?.rows?.find(row => !row.is_replacement && row.order_number === selectedPiece.order_number && row.production_order_id) : null, [selectedPiece, detail.data?.rows]);
  // The drawing starts loading when the pointer or focus reaches "Detalhes", so the modal
  // usually opens with it ready. Same query as the preview: no duplicate request.
  const prefetchDrawing = piece => {
    if (!sector?.id || !piece?.id || piece.is_documented_missing || !piece.pcp_import_batch_id || !piece.traceability_code) return;
    queryClient.prefetchQuery({ queryKey: consultationDrawingKey(piece, sector), queryFn: ({ signal }) => loadConsultationPieceDrawing(piece, sector, signal), retry: false, ...CONSULTATION_DRAWING_CACHE });
  };
  const pageSelected = listRows.length > 0 && listRows.every(row => selectedSet.has(row.id));
  const changeSelection = (ids, checked) => setSelection(previous => previous.scope === selectionScope && previous.all
    ? { ...previous, excluded: toggleConsultationSelection(previous.excluded, ids, !checked) }
    : { scope: selectionScope, ids: toggleConsultationSelection(previous.scope === selectionScope ? previous.ids : [], ids, checked) });
  // Handlers das linhas com identidade estável: o ref guarda a versão atual
  // (escopo da seleção, revisão, setor) e o ConsultationRow memorizado só
  // redesenha a linha cuja marcação ou dados mudaram.
  const rowHandlersRef = useRef(null);
  rowHandlersRef.current = {
    toggle: (pieceRowId, checked) => changeSelection([pieceRowId], checked),
    prefetch: prefetchDrawing,
    open: piece => { setOpenedPiece({ row: piece, revision: data?.revision, scope: reconciliationScope }); setPieceId(piece.id); setExportFeedback(null); },
  };
  const toggleRow = useCallback((pieceRowId, checked) => rowHandlersRef.current.toggle(pieceRowId, checked), []);
  const prefetchRow = useCallback(piece => rowHandlersRef.current.prefetch(piece), []);
  const openRow = useCallback(piece => rowHandlersRef.current.open(piece), []);
  useEffect(() => {
    setSelection({ scope: selectionScope, ids: [] });
  }, [selectionScope]);
  useEffect(() => {
    setReferenceLabelRequest(null); setReplacementIds([]); setReplacementFeedback(null);
  }, [documentScope]);
  useEffect(() => {
    if (!pagedReads || !data?.found || paged.isRetainingView || data.page_pending || data.page_error) return;
    const previous = previousSelectionPage.current;
    const ids = new Set(data.rows.map(row => row.id));
    previousSelectionPage.current = { scope: selectionScope, revision: data.revision, page: data.page, ids };
    if (previous?.scope !== selectionScope || previous.page !== data.page || previous.revision === data.revision) return;
    const removed = new Set([...previous.ids].filter(id => !ids.has(id)));
    if (removed.size) setSelection(current => current.scope === selectionScope && !current.all
      ? { ...current, ids: current.ids.filter(id => !removed.has(id)) } : current);
  }, [pagedReads, data, paged.isRetainingView, selectionScope]);
  // On refresh, remove selections that are no longer in this same filtered population.
  useEffect(() => {
    setSelection(previous => {
      if (pagedReads || previous.scope !== selectionScope || previous.ids.every(id => availableIds.has(id))) return previous;
      return { ...previous, ids: previous.ids.filter(id => availableIds.has(id)) };
    });
  }, [availableIds, selectionScope, pagedReads]);
  const pageCount = Math.max(1, data?.page || 1, Math.ceil(Number(data?.filtered_records || 0) / (data?.page_size || 50)));
  // Os cartões contam todas as peças da categoria. Em "Faltantes agora" a lista
  // só mostra as não concluídas e uma categoria já concluída aparecia vazia; ao
  // escolher uma categoria, uma situação (ex.: Dados a revisar) ou o card do lote
  // inteiro, a relação passa a mostrar todas as peças no mesmo clique.
  const applyCategory = (value, nextStatus = 'all', { openAll = value !== 'all' || nextStatus !== 'all' } = {}) => {
    if (liveOnly && openAll) {
      viewFilterIntent.current = { scope: reconciliationScope, view: 'all', category: value, status: nextStatus };
      setConsultationMode({ scope: reconciliationScope, value: 'all' });
    }
    setCategory(value); setStatus(nextStatus); setPage(1); setPieceId(null); setResultRequest(current => current + 1);
  };
  const applyStatus = value => { setStatus(value); setPage(1); setPieceId(null); };
  const applyMeasurements = value => { setMeasureSearch(value); setPieceSearch([descriptionSearch, value].filter(Boolean).join(' ')); setPage(1); setPieceId(null); };
  const applyPieceSearch = value => { const parsed = splitPieceSearchQuery(value); setPieceSearch(value); setMeasureSearch(parsed.measureSearch); setDescriptionSearch(parsed.descriptionSearch); setPage(1); setPieceId(null); };
  const selectConsultationView = value => { setConsultationMode({ scope: reconciliationScope, value }); resetFilters(); setMissingExpanded(false); };
  const choose = (option, keepIntent = false) => {
    setQuickSelected(option.kind === 'general_lot' ? { ...option, scope: lotScope } : null); resetFilters();
    setLoadOrderSelection(null);
    requestedLoadFocus.current = option.kind === 'load' ? option.id : null;
    setConsultationMode({ scope: null, value: 'all' });
    const filters = keepIntent && search?.origin === 'navigation' ? Object.fromEntries(Object.entries(navigation).filter(([key]) => ['pieceSearch','category','status','population','view'].includes(key))) : {};
    setParams({ kind: option.kind, id: option.id, ...filters });
  };
  const submit = event => {
    event.preventDefault();
    if (!text.trim()) return;
    // A dimension sequence typed in the main search remains inside the open lot.
    if (validTarget && kind !== 'piece' && !['barcode', 'load', 'piece'].includes(mode) && parseConsultationMeasureSearch(text)?.length > 1) {
      applyMeasurements(text.trim()); setText(''); setResultRequest(current => current + 1); return;
    }
    resetFilters(); setCodeCursors([]); setParams({}); setSearch({ mode, text: text.trim(), attempt: (search?.attempt || 0) + 1 });
  };
  const showLotCards = () => { resetFilters(); setCodeCursors([]); setText(''); setSearch(null); setParams({}); };
  const refreshLots = () => {
    void queryClient.invalidateQueries({ queryKey: ['order-consultation-ongoing-progress', sector?.id, sector?.generation] });
    void queryClient.invalidateQueries({ queryKey: ['order-consultation-ongoing-loads', sector?.id, sector?.generation] });
    if (lotPage.after) void queryClient.invalidateQueries({ queryKey: ['order-consultation-ongoing-lots', sector?.id, sector?.generation, null], exact: true, refetchType: 'all' });
    setLotNavigation({ scope: lotScope, after: null, previous: [] });
    if (!lotPage.after) ongoing.refetch();
  };
  const revisionError = paged.query.error || paged.revisionQuery.error;
  const expectedRefresh = paged.isRefreshing && !detail.isError;
  const pageError = expectedRefresh ? null : paged.recoveryError || revisionError || (data?.page_error ? { message: data.page_error } : null);
  const showSavedMissingRows = pagedReads && !accessDenied
    && !isAuthAccessDeniedError(paged.query.error) && !isAuthAccessDeniedError(paged.revisionQuery.error)
    && (awaitingMissingView || detail.isPending || detail.isError || Boolean(pageError));
  const currentError = validTarget ? detail.error || (pagedReads ? pageError : null) : options.error;
  const canSelect = Boolean(data?.found && !data.page_pending && !data.page_error && snapshotMatchesTarget && !searchPending
    && (!pagedReads || expectedRefresh || !paged.isRetainingView && !paged.query.isError));
  const mutationNeedsSnapshot = snapshotInvalidation.scope === reconciliationScope && detail.dataUpdatedAt <= snapshotInvalidation.revision;
  const canExport = Boolean(canSelect && !exporting && !replacementBusy && !mutationNeedsSnapshot &&
    (kind !== 'load' || selectedLoadOrders.size > 0) &&
    (kind !== 'general_lot' || (pagedReads ? detail.data?.found : reconciliationReadable)) && reconciliationData?.latest?.state !== 'applying' &&
    (!pagedReads || !pieceId || fullPiece.isSuccess && detailRevisionMatches) &&
    (!missingOnly || missingProjection?.snapshot));
  const canRequestReplacement = canExport && kind !== 'load' && !data?.target?.production_closed && !detail.isFetching && !detail.isError
    && (!pagedReads || !paged.isRetainingView && !paged.query.isFetching)
    && replacementPermission.data === true && !replacementPermission.isFetching;
  const resolveDocument = async ids => {
    if (!pagedReads) return { snapshot: displaySnapshot, projection: missingOnly ? missingProjection : null,
      availableRows, ids, physicalSnapshot: detail.data };
    return loadConsultationRevisionDocument({ target: { kind, id, ...(fromPcp ? { source: 'pcp' } : {}) },
      sectorId: sector.id, revision: data.revision, missingOnly, importId: missingSelection?.import_id,
      filters: { category, status: effectiveStatus, population, measureSearch, descriptionSearch, ...routeFilters }, selection: ids });
  };
  const showAllRows = async () => {
    if (!canSelect || allRows?.loading) return;
    const scope = documentScope;
    setAllRows({ scope, loading: true });
    try {
      const complete = await resolveDocument(null);
      setAllRows(current => current?.scope === scope ? { scope, rows: complete.availableRows } : current);
      showResultTop();
    } catch (error) {
      setAllRows(current => current?.scope === scope ? { scope, error: error?.message || 'Não foi possível carregar todas as peças. Tente novamente.' } : current);
    }
  };
  const openReplacement = async ids => {
    if (!canRequestReplacement || !(ids?.all || ids?.length)) return;
    const operationScope = documentScope;
    let complete;
    try { complete = await resolveDocument(ids); }
    catch (error) { setReplacementFeedback({ error: true, message: error.message }); return; }
    if (operationScope !== currentDocumentScope.current) return;
    const physicalIds = (complete.projection ? physicalMissingConsultationRows(complete.projection, complete.availableRows, complete.ids)
      : complete.availableRows.filter(row => complete.ids.includes(row.id))).map(row => row.id);
    if (!physicalIds.length || physicalIds.length > MAX_CONSULTATION_REPLACEMENTS) {
      setReplacementFeedback({ error: true, message: !physicalIds.length ? 'A seleção não possui vínculos físicos disponíveis para reposição.' : `Selecione até ${MAX_CONSULTATION_REPLACEMENTS} peças físicas por envio.` });
      return;
    }
    setPieceId(null); setReplacementFeedback(null); setReplacementReason('Peça faltante identificada na consulta');
    setReplacementIds(physicalIds);
  };
  const sendReplacements = async () => {
    if (!canRequestReplacement || replacementLock.current || !replacementIds.length) return;
    const scope = documentScope;
    replacementLock.current = true; setReplacementBusy(true); setReplacementFeedback(null);
    try {
      const result = await requestConsultationReplacements({ sector, kind, targetId: id, pieceIds: replacementIds, reason: replacementReason });
      onReconciliationApplied();
      if (scope !== currentDocumentScope.current) return;
      setReplacementIds([]); setSelection({ scope: selectionScope, ids: [] });
      setReplacementFeedback({ message: `${number(result.requested_count)} reposição(ões) solicitada(s). ${number(result.existing_count)} já estava(m) em reposição e foi(ram) mantida(s). Confira o andamento em Reposição.` });
      if (kind === 'general_lot') setReconciliationRefresh(value => value + 1);
    } catch (error) {
      if (scope === currentDocumentScope.current) setReplacementFeedback({ error: true, message: error.message || 'Não foi possível solicitar reposição. Atualize antes de tentar novamente.' });
    } finally { replacementLock.current = false; setReplacementBusy(false); }
  };
  const refreshConsultation = async () => {
    setManualRefreshScope(reconciliationScope);
    if (kind === 'general_lot') {
      setReconciliationRefresh(value => value + 1);
    }
    try { await detail.refetch({ cancelRefetch: false }); }
    finally { setManualRefreshScope(current => current === reconciliationScope ? null : current); }
  };
  const documentInput = (complete, ids) => {
    const input = { snapshot: complete.snapshot, sector, filters: { category, status: effectiveStatus, population, measureSearch, descriptionSearch } };
    return ids === null ? input : buildSelectedConsultationInput(input, complete.availableRows, ids);
  };
  const exportPdf = async (print, ids = null) => {
    if (!canExport || exportLock.current) return;
    const operationScope = documentScope;
    const viewer = print ? reserveConsultationPdfViewer() : null;
    let viewerPassed = false;
    exportLock.current = true; setExporting(true); setExportFeedback(null);
    try {
      const complete = await resolveDocument(ids);
      if (operationScope !== currentDocumentScope.current) return;
      const result = await exportOrderConsultationPdf({ ...documentInput(complete, complete.ids), includePcpOrderLoads: kind !== 'load' }, { print, ...(print ? { viewer } : {}) });
      viewerPassed = true;
      if (operationScope !== currentDocumentScope.current) return;
      setExportFeedback({ message: `PDF A4 vertical com ${number(result.records)} registros ${ids === null ? 'do filtro' : 'selecionados'}. ${result.printed ? 'Aberto para impressão.' : print ? 'A janela de impressão foi bloqueada ou fechada. O PDF foi baixado para impressão.' : 'Download concluído.'}` });
    } catch (error) {
      if (operationScope === currentDocumentScope.current) setExportFeedback({ error: true, message: error?.message || 'Não foi possível gerar o PDF. Tente novamente.' });
    } finally {
      if (viewer && !viewer.closed && !viewerPassed) viewer.close();
      exportLock.current = false; setExporting(false);
    }
  };
  const exportLabels = async (print, ids = null, review = null) => {
    if (!canExport || exportLock.current) return;
    const operationScope = documentScope;
    const viewer = print ? reserveConsultationPdfViewer() : null;
    let viewerPassed = false;
    exportLock.current = true; setExporting(true); setExportFeedback(null);
    try {
      const complete = await resolveDocument(ids);
      if (operationScope !== currentDocumentScope.current) return;
      const physical = selected => complete.projection ? physicalMissingConsultationRows(complete.projection, complete.availableRows, selected)
        : selected === null ? complete.availableRows : complete.availableRows.filter(row => selected.includes(row.id));
      const labelRows = missingOnly && complete.projection ? consultationLabelRows(complete.availableRows, complete.ids, physical) : physical(complete.ids);
      if (!labelRows.length) throw new Error('Não há produtos selecionados para emitir etiquetas.');
      const baseSnapshot = complete.snapshot;
      const input = missingOnly
        ? { snapshot: { ...baseSnapshot, rows: labelRows }, sector, filters: { category: 'all', status: 'all', population } }
        : documentInput(complete, complete.ids);
      const start = ids === null ? Number(labelStart) : 1;
      const end = ids === null ? Number(labelEnd) : input.snapshot.rows.length;
      if (end - start + 1 > MAX_PIECE_LABELS) throw new Error(`Selecione até ${MAX_PIECE_LABELS} etiquetas por PDF. Nenhuma peça foi omitida ou impressa.`);
      const referenceRows = input.snapshot.rows.slice(start - 1, end).filter(row => row.is_documented_missing);
      if (referenceRows.length && review?.scope !== operationScope) {
        setReferenceLabelRequest({ print, ids, scope: operationScope, rows: referenceRows });
        return;
      }
      const result = await exportPieceLabels({ ...input, includePcpOrderLoads: kind !== 'load' }, { start, end, print, feedOrientation,
        ...(print ? { viewer } : {}),
        ...(referenceRows.length ? { allowDocumentedReferences: true, referenceMeasurements: review.measurements } : {}) });
      viewerPassed = true;
      if (operationScope !== currentDocumentScope.current) return;
      const pageFormat = result.pageFormat || pieceLabelPageFormat(feedOrientation);
      setExportFeedback({ message: `${number(result.records)} etiqueta(s) vetorial(is) de ${PIECE_LABEL_FORMAT.label}. ${result.printed ? `PDF aberto em nova aba, uma etiqueta por página de ${pageFormat.label}. No PDF, clique em Imprimir e escolha a Zebra, o papel correspondente e Tamanho real / 100%, sem rotação adicional.` : 'Download concluído.'}${result.warnings?.length ? ` Atenção: ${result.warnings.length} aviso(s) de desenho; foi usado esquema dimensional nas peças sem desenho disponível.` : ''}` });
    } catch (error) {
      if (operationScope === currentDocumentScope.current) setExportFeedback({ error: true, message: error?.message || 'Não foi possível gerar as etiquetas. Tente novamente.' });
    } finally {
      if (viewer && !viewer.closed && !viewerPassed) viewer.close();
      exportLock.current = false; setExporting(false);
    }
  };
  const openLabels = async () => {
    if (!canExport || exportLock.current) return;
    const operationScope = documentScope;
    exportLock.current = true; setExporting(true); setExportFeedback(null);
    try {
      const complete = await resolveDocument(null);
      if (operationScope !== currentDocumentScope.current) return;
      const physical = ids => complete.projection ? physicalMissingConsultationRows(complete.projection, complete.availableRows, ids) : complete.availableRows;
      const labels = missingOnly && complete.projection ? consultationLabelRows(complete.availableRows, null, physical) : physical(null);
      setLabelDialogCount(labels.length); setLabelStart('1'); setLabelEnd(String(Math.min(200, labels.length))); setLabelsOpen(true);
    } catch (error) {
      if (operationScope === currentDocumentScope.current) setExportFeedback({ error: true, message: error.message });
    } finally { exportLock.current = false; setExporting(false); }
  };

  const currentLotClient = data?.found ? [...new Set((detail.data?.rows || []).map(row => row.customer_name).filter(Boolean))].join(' · ') : '';
  return <div className="order-consultation-design lf-consultation-complete consultation-block1 mx-auto max-w-[1600px] space-y-3 p-4 pb-24 sm:p-5" data-testid="order-consultation-page">
    <header className="flex flex-wrap items-center justify-between gap-4">
      <div className="flex items-center gap-3">
        <VisualIcon kind="pieces" category="product" className="size-12 rounded-2xl" iconClassName="size-6" />
        <div><p className="block1-eyebrow">CONSULTAS</p><h1 className="font-display text-xl font-bold sm:text-2xl">Consulta de Lotes e Pedidos</h1>
          <p className="mt-1 text-sm text-muted-foreground">Composição, peças especiais e pontos de atenção antes da produção. <span className="block1-sector-context">{sector?.name || 'Selecione o setor'}</span></p></div>
      </div>
      <div className="block1-header-actions flex flex-wrap items-center gap-2"><Button asChild variant="outline" className="min-h-11"><Link aria-label="Consultar pelo celular / câmera" to="/consulta-mobile"><Camera aria-hidden="true" className="h-4 w-4" />Consultar pelo celular</Link></Button>{validTarget && <Button variant="outline" size="sm" disabled={manualRefreshScope === reconciliationScope || exporting} onClick={refreshConsultation} className="gap-2 rounded-xl"><RefreshCw className={cn('h-4 w-4', manualRefreshScope === reconciliationScope && 'animate-spin')} />Atualizar</Button>}</div>
    </header>

    <section className="consultation-search-section block1-search-band rounded-xl border border-border/60 bg-card p-3 shadow-sm">
      <form onSubmit={submit} className="flex flex-col gap-3 sm:flex-row sm:items-end">
        <label className="space-y-1.5 text-xs font-semibold">Consultar por
          <select aria-label="Consultar por" value={mode} onChange={e => setMode(e.target.value)} className={`${selectClass} block w-full sm:w-64`}>
            <option value="lot">Lote</option><option value="order">Pedido</option><option value="load">Carga</option><option value="barcode">Código de barras / usinagem</option><option value="piece">Medidas ou descrição da peça</option>
          </select>
        </label>
        <label className="min-w-0 flex-1 space-y-1.5 text-xs font-semibold">Número ou código
          <Input aria-label="Número ou código" value={text} onChange={e => setText(e.target.value)} maxLength={80}
            placeholder={mode === 'barcode' ? 'Rastreabilidade ou usinagem: código completo, incluindo zeros à esquerda' : mode === 'piece' ? 'Medidas (450x96x15) ou descrição da peça' : mode === 'load' ? 'Digite o código completo da carga' : validTarget ? 'Outro lote/pedido ou medidas da peça: 450x96x15x96' : 'Digite o número do lote ou pedido'} className="h-10 rounded-xl" />
        </label>
        <Button type="submit" disabled={!text.trim() || !sector?.id || options.isFetching} className="h-10 gap-2 rounded-xl"><Search className="h-4 w-4" />Consultar</Button>
      </form>

      <div className="block1-search-links">
      {(validTarget || search) && <Button type="button" variant="ghost" size="sm" onClick={showLotCards} className="lf-consultation-ongoing-link gap-2 rounded-lg">Ver lotes em andamento<ArrowRight aria-hidden="true" className="h-4 w-4" /></Button>}
        <details className="block1-search-guidance"><summary>Como consultar</summary>      <p className="lf-consultation-search-help flex items-start gap-2 text-xs leading-relaxed text-muted-foreground"><Info className="mt-0.5 h-3.5 w-3.5 shrink-0" />{mode==='barcode' ? 'Busca exata por rastreabilidade ou usinagem no setor selecionado. Se o código pertencer a várias peças, escolha a peça pela rastreabilidade e pelo pedido.' : mode==='piece' ? 'Busca as peças de todos os lotes do setor, inclusive os encerrados, pelas medidas em mm (450x96x15) ou por parte da descrição.' : 'A busca respeita o setor selecionado e inclui lotes e pedidos encerrados. Escolha um lote, pedido ou a carga consolidada nos resultados.'}</p></details>
      </div>
      <label className="block1-quick-select">Acesso rápido<select aria-label="Acesso rápido ao lote" value={kind === 'general_lot' && validTarget ? id : ''} onChange={event => { const option = ongoingData?.options.find(lot => lot.id === event.target.value); if (option) choose(option); }}><option value="">Selecione um lote do setor</option>{kind === 'general_lot' && validTarget && !ongoingData?.options.some(lot => lot.id === id) && <option value={id}>{data?.target?.code || currentQuickLot?.code || 'Lote atual'} · {currentLotClient || 'em visualização'}</option>}{(ongoingData?.options || []).map(lot => <option key={lot.id} value={lot.id}>{lot.code} · {lot.id === id && currentLotClient || lot.context || 'Disponível no setor'}</option>)}</select></label>

    </section>

    {currentError && <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-destructive/30 bg-destructive/5 p-4 text-sm">
      <p>{currentError.message}</p><Button variant="outline" onClick={() => validTarget ? pagedReads && !detail.error ? paged.retry() : detail.refetch() : options.refetch()}>Tentar novamente</Button>
    </div>}
    {selectedCompletionBatch && <ConsultationBatchCompletion key={`${completionScope}:${selectedCompletionBatch.id}`} context={sector} batch={selectedCompletionBatch}
      onClear={() => setCompletionSelection(null)} onCompleted={onReconciliationApplied} />}
    {!validTarget && options.isFetching && <p role="status" className="text-sm text-muted-foreground">Buscando no setor {sector?.name}…</p>}
    {!validTarget && search && !options.isError && options.data && <section className="space-y-3" aria-label="Resultados da busca">
      <h2 className="text-sm font-semibold">Resultados para “{search.text}”</h2>
      {search.mode === 'load' && options.data.sector_id === sector?.id && options.data.options?.length > 0 &&
        <Button type="button" onClick={() => choose({ kind: 'load', id: search.text }, true)} className="h-auto min-h-11 max-w-full gap-2 whitespace-normal rounded-xl py-2 text-left">
          Selecionar todos os pedidos da carga {search.text}<ArrowUpRight aria-hidden="true" className="h-4 w-4 shrink-0" />
        </Button>}
      {options.data.options?.length ? <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">{options.data.options.map(option =>
        <div key={`${option.kind}:${option.id}`} className="min-w-0 rounded-2xl border border-border/60 bg-card p-4 shadow-sm"><button type="button" onClick={() => choose(option, true)} className="w-full text-left transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
          <span className="text-xs text-muted-foreground">{option.label}</span><span className="mt-1 flex items-center justify-between gap-2 text-lg font-bold">{option.code}<ArrowUpRight className="h-4 w-4 text-primary" /></span>
          {option.kind === 'piece' && <PieceSearchBarcode value={option.traceability_code} />}
          <span className="mt-1 block break-words text-xs text-muted-foreground">{option.context || 'Sem descrição complementar'}</span>
        </button>{option.kind==='general_lot' && <div className="mt-3"><ConsultationBatchCompletion context={sector} batch={{id:option.id,general_lot_code:option.code,file_name:option.context}} onSelect={selectCompletion} /></div>}</div>)}</div> : <div className="rounded-2xl border border-dashed border-border p-8 text-center text-sm text-muted-foreground">Nenhum resultado disponível neste setor. Confira o número e o tipo da busca.</div>}
      {['barcode', 'load', 'piece'].includes(search.mode) && (codeCursors.length>0 || options.data.has_more) ? <div className="flex items-center justify-between gap-3 text-xs">
        <span>Página {codeCursors.length+1} {search.mode === 'load' ? 'de pedidos desta carga' : search.mode === 'piece' ? 'de peças encontradas' : 'de peças com este código exato'}</span>
        <div className="flex gap-2"><Button variant="outline" disabled={!codeCursors.length || options.isFetching} onClick={()=>{const after=codeCursors.at(-1);setCodeCursors(codeCursors.slice(0,-1));setSearch({...search,after});}}>{search.mode === 'load' ? 'Pedidos anteriores' : 'Peças anteriores'}</Button>
          <Button variant="outline" disabled={!options.data.next_after || options.isFetching} onClick={()=>{setCodeCursors([...codeCursors,search.after||null]);setSearch({...search,after:options.data.next_after});}}>{search.mode === 'load' ? 'Próximos pedidos' : 'Próximas peças'}</Button></div>
      </div> : options.data.has_more && <p className="text-xs text-muted-foreground">Exibindo os primeiros 30 resultados. Digite mais números para restringir a busca.</p>}
    </section>}
    <section className="block1-ongoing-panel" aria-labelledby="ongoing-lots-heading" aria-busy={ongoing.isFetching}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div><h2 id="ongoing-lots-heading" className="text-base font-semibold">Lotes em andamento</h2><p className="mt-1 text-xs text-muted-foreground">Lotes carregados no PCP, incluindo os ainda não iniciados e bloqueados. Produções encerradas aparecem na busca acima.</p></div>
        <Button type="button" variant="outline" size="sm" disabled={!sector?.id || ongoing.isFetching} onClick={refreshLots} className="gap-2 rounded-xl"><RefreshCw className={cn('h-4 w-4', ongoing.isFetching && 'animate-spin')} />Atualizar lotes</Button>
      </div>
      {ongoing.isError && <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-destructive/30 bg-destructive/5 p-4 text-sm"><p>{ongoing.error.message}</p><Button variant="outline" onClick={() => ongoing.refetch()}>Tentar carregar lotes novamente</Button></div>}
      {ongoing.isPending && <p role="status" className="text-sm text-muted-foreground">Carregando lotes do setor {sector?.name}…</p>}
      <QuickLotAccess options={ongoingData?.options || []} progressById={ongoingProgress.isError ? null : ongoingProgress.data}
        current={kind === 'general_lot' && validTarget && (data?.found || detail.isPending && (currentQuickLot || ongoingData?.options.some(lot => lot.id === id))) ? { kind, id, code: data?.target?.code || currentQuickLot?.code || ongoingData?.options.find(lot => lot.id === id)?.code,
          context: data?.target?.description || currentQuickLot?.context || ongoingData?.options.find(lot => lot.id === id)?.context,
          client: currentLotClient,
          status: data?.target?.production_closed ? 'Produção encerrada' : data?.target?.archived ? 'Detalhes arquivados' : data?.found ? 'Consulta atual' : 'Carregando consulta' } : null}
        onChoose={option => choose(option, true)}
        loadsById={ongoingLoads.isError ? null : ongoingLoads.data}
        onOpenLoad={code => choose({ kind: 'load', id: code })}
        renderActions={option => ongoingData?.options.some(lot => lot.id === option.id) ? <ConsultationBatchCompletion context={sector} batch={{id:option.id,general_lot_code:option.code,file_name:option.context}} onSelect={selectCompletion} /> : null} />
      {ongoingData && !ongoingData.options.length && <div role="status" className="rounded-2xl border border-dashed border-border p-8 text-center text-sm text-muted-foreground"><PackageSearch className="mx-auto mb-3 h-9 w-9 opacity-50" /><p>{lotPage.previous.length ? 'Não há mais lotes em andamento nesta página. Volte à página anterior ou atualize a lista.' : 'Nenhum lote em andamento disponível neste setor.'}</p><p className="mt-2">Para produções encerradas, busque pelo lote, pedido, código ou medidas acima.</p></div>}
      {(lotPage.previous.length > 0 || ongoingData?.has_more) && <div className="flex flex-wrap items-center justify-between gap-3 text-xs text-muted-foreground"><span>Página {lotPage.previous.length + 1} de lotes em andamento</span><div className="flex gap-2">
        <Button type="button" variant="outline" size="sm" disabled={!lotPage.previous.length || ongoing.isFetching} onClick={() => setLotNavigation({ scope: lotScope, after: lotPage.previous.at(-1), previous: lotPage.previous.slice(0, -1) })}><ChevronLeft className="mr-1 h-4 w-4" />Lotes anteriores</Button>
        <Button type="button" variant="outline" size="sm" disabled={!ongoingData?.next_after || ongoing.isFetching} onClick={() => setLotNavigation({ scope: lotScope, after: ongoingData.next_after, previous: [...lotPage.previous, lotPage.after] })}>Próximos lotes<ChevronRight className="ml-1 h-4 w-4" /></Button>
      </div></div>}
    </section>
    {validTarget && !data?.rows?.length && (detail.isPending || data?.page_pending && !paged.isRetainingView) && <p role="status" className="text-sm text-muted-foreground">Conferindo peças e classificações…</p>}
    {data?.found === false && <div role="status" className="rounded-xl border border-border p-6 text-sm">{data.production_closed ? <>A produção deste lote está encerrada. Consulte os dados também pelo Histórico do PCP. <Link className="font-semibold text-primary underline" to={`/pcp?tab=history&historySearch=${encodeURIComponent(data.history_search || '')}`}>Abrir Histórico do PCP</Link></> : 'Registro não disponível no setor atual. Faça uma nova busca ou selecione o setor autorizado correspondente.'}</div>}
    {data?.found && data.target.production_closed && kind !== 'load' && <section aria-label="Consulta de produção encerrada" className="rounded-xl border border-border bg-secondary/20 p-4 text-sm"><p className="font-semibold">Produção encerrada · somente consulta</p><p className="mt-1 text-muted-foreground">Peças, medidas, códigos, relatórios e etiquetas continuam disponíveis. Reposições e alterações de produção ficam bloqueadas.</p><Link className="mt-2 inline-block font-semibold text-primary underline" to={`/pcp?tab=history&historySearch=${encodeURIComponent(data.target.code || '')}`}>{fromPcp ? 'Voltar ao Histórico do PCP' : 'Abrir no Histórico do PCP'}</Link></section>}

    {data?.found && summary && <>
      <section className="block1-target-panel">
      <div className="block1-target-header">
        <div><h2 className="text-lg font-bold">{KIND_LABELS[data.target.kind]} <span className="font-mono">{data.target.code}</span></h2><div className="block1-target-context"><p className="mt-1 break-words text-xs text-muted-foreground">{data.target.description}</p><span className="text-xs text-muted-foreground">{`Atualizado às ${new Date(data.as_of).toLocaleTimeString('pt-BR')}`}</span></div></div>
        <div className="block1-target-controls">
          {kind === 'load' && <Button type="button" variant="outline" size="sm" onClick={() =>
            setParams({ searchMode: 'load', searchText: id })} className="gap-2 rounded-xl">
            <ChevronLeft aria-hidden="true" className="h-4 w-4" />Ver pedidos da carga
          </Button>}
          {(pagedReads || kind==='general_lot') && <label className="space-y-1 text-xs font-semibold">Mostrar na consulta<select aria-label="Mostrar na consulta" value={consultationView} onChange={event => selectConsultationView(event.target.value)} className={`${selectClass} ml-2`}>
            {pagedReads && <option value="live">Faltantes agora</option>}
            <option value="all">Todas as peças</option>
            {kind==='general_lot' && <option value="missing" disabled={!missingSelection}>CSV original de faltantes</option>}
          </select></label>}
          {!missingOnly && <label className="flex items-center gap-2 text-xs font-medium">Percurso
            <select aria-label="Percurso" value={routeMode} className={selectClass} onChange={event => {
              setRouteMode(event.target.value); setPage(1); setPieceId(null);
            }}>
              <option value="required">Obrigatório · roteiro do CSV</option>
              <option value="extended">Ampliado · com Separação e Embalagem</option>
            </select>
          </label>}
        <label className="flex items-center gap-2 text-xs font-medium">Composição
          <select aria-label="Composição" value={population} disabled={kind==='piece'} onChange={e => { setPopulation(e.target.value); setCategory('all'); setStatus('all'); setPage(1); setPieceId(null); }} className={selectClass}>
            <option value="original">{missingOnly && missingProjection?.documented ? 'Produtos do CSV' : 'Peças originais'} ({number(summary.original_quantity)})</option><option value="replacement">Reposições ({number(summary.replacement_quantity)})</option>
          </select>
        </label>
        <div className="flex flex-wrap items-center gap-3">
          <Button aria-label="Baixar PDF" variant="outline" size="sm" disabled={!canExport} onClick={() => exportPdf(false)} className="gap-2 rounded-xl"><FileDown className="h-4 w-4" />Relatório PDF</Button>
          <Button aria-label={`Etiquetas ${PIECE_LABEL_FORMAT.label}`} variant="outline" size="sm" disabled={!canExport || !(pagedReads ? data.filtered_records : printableRows.length) || population === 'replacement'} onClick={openLabels} className="gap-2 rounded-xl"><Printer className="h-4 w-4" />Etiquetas</Button>
          <ConsultationActionMenu label="Mais ações do lote">
          <Button variant="outline" size="sm" disabled={!canExport} onClick={() => exportPdf(true)} className="gap-2 rounded-xl"><Printer className="h-4 w-4" />Imprimir PDF</Button>
          </ConsultationActionMenu>
          </div>
      <div className="flex flex-wrap items-center justify-end gap-2"><ConsultationCardOrganizer key={cards.scope} layout={cards.layout} onSave={cards.save} /></div>
        </div>
      </div>


      {loadOrders.length > 0 && <section ref={loadOrdersRef} tabIndex={-1} aria-label="Pedidos da carga" className="space-y-3 rounded-xl border border-border bg-card p-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-semibold">Pedidos da carga</h3>
          <div className="flex flex-wrap gap-2">
            <Button type="button" variant="outline" size="sm" disabled={allLoadOrdersSelected} onClick={() => changeLoadOrders(null)}>Selecionar todos os pedidos</Button>
            <Button type="button" variant="ghost" size="sm" disabled={!selectedLoadOrders.size} onClick={() => changeLoadOrders([])}>Limpar seleção de pedidos</Button>
          </div>
        </div>
        <p role="status" className="text-sm text-muted-foreground">
          {number(selectedLoadOrders.size)} de {number(loadOrders.length)} pedidos selecionados · <strong className="text-foreground">{number(summary.original_quantity)} peças originais</strong>
          {summary.replacement_quantity > 0 && <> · {number(summary.replacement_quantity)} reposições</>}
        </p>
        <ul className="grid max-h-56 gap-2 overflow-y-auto sm:grid-cols-2 lg:grid-cols-3">
          {loadOrders.map(order => <li key={order}>
            <label className="flex min-h-11 cursor-pointer items-center gap-3 rounded-lg border border-border px-3 text-sm">
              <input type="checkbox" checked={selectedLoadOrders.has(order)} className="size-4 accent-primary"
                onChange={event => changeLoadOrders(toggleConsultationSelection([...selectedLoadOrders], [order], event.target.checked))} />
              Pedido {order}
            </label>
          </li>)}
        </ul>
      </section>}
      {kind === 'load' && data.target.production_closed && <p className="mt-3 text-sm text-muted-foreground">Produção encerrada · consulta das peças disponíveis</p>}
      {kind==='piece' && <div role="status" className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-primary/30 bg-primary/5 p-4 text-sm">
        <p>Consulta restrita à peça localizada. Pedido <strong>{detail.data.rows[0]?.order_number || 'Não informado'}</strong> · Usinagem <strong className="font-mono">{pieceMachiningText(detail.data.rows[0]) || 'Não informada'}</strong>.</p>
        {isConsultationTarget('order',data.target.order_id) && <Link className="font-semibold text-primary underline" to={`?kind=order&id=${data.target.order_id}${fromPcp ? '&source=pcp' : ''}`}>Ver pedido completo</Link>}
      </div>}
      {exporting && <p role="status" className="text-xs text-muted-foreground">Gerando documento com as peças solicitadas…</p>}
      {mutationNeedsSnapshot && <p role="status" className="text-xs text-muted-foreground">Conferindo a composição após a alteração confirmada antes de liberar documentos e novos envios…</p>}
      {detail.isError && <p role="status" className="text-xs text-muted-foreground">A atualização falhou. A consulta e os documentos usam os últimos dados completos confirmados, com o horário indicado acima.</p>}
      {population === 'replacement' && <p className="text-xs text-muted-foreground">Para etiquetar reposições, use o <Link to="/reposicao" className="font-medium underline">fluxo de Reposição</Link>, que registra a via e o motivo de reimpressão.</p>}
      {searchPending && <p role="status" className="text-xs text-muted-foreground">Atualizando filtro de peças…</p>}
      {exportFeedback && <p role={exportFeedback.error ? 'alert' : 'status'} className={cn('text-xs', exportFeedback.error ? 'text-destructive' : 'text-muted-foreground')}>{exportFeedback.message}</p>}
      {cards.feedback && <p role="status" className="text-xs text-muted-foreground">{cards.feedback}</p>}
      <ConsultationCardGrid group="summary" order={cards.layout.summary} className="consultation-summary-grid grid grid-cols-2 gap-3 lg:grid-cols-4" onMove={(id, target) => cards.save(moveConsultationCard(cards.layout, 'summary', id, target))}>{card => {
        switch (card) {
          case 'pieces': return <Metric kind="pieces" label={kind==='piece' ? 'Peça localizada' : missingOnly ? population === 'original' ? 'Peças faltantes do CSV' : 'Reposições dos faltantes' : population === 'original' ? (kind === 'load' ? 'Peças da carga' : kind === 'order' ? 'Peças do pedido' : 'Peças do lote') : 'Peças de reposição'} value={summary.quantity} note={`${number(summary.records)} ${missingOnly && missingProjection?.documented ? 'registros do arquivo completo' : 'registros ativos' + (missingOnly ? ' associados ao arquivo' : '')}`} onClick={() => applyCategory('all', 'all', { openAll: true })} />;
          case 'special': return <Metric kind="special" label="Peças especiais" value={summary.special_quantity} highlight={summary.special_quantity>0} note="Sem duplicar múltiplas categorias" onClick={() => applyCategory('special')} />;
          case 'pending': return pagedReads && !missingOnly
             ? <Metric kind="pending" label={liveOnly ? 'Faltantes no filtro' : 'Peças no filtro'} value={data.filtered_quantity}
               note={liveOnly ? 'Conforme o percurso selecionado' : 'Abra os faltantes por percurso'} onClick={() => { selectConsultationView('live'); setResultRequest(current => current + 1); }} />
             : <Metric kind="pending" label="Especiais não concluídas" value={summary.special_pending_quantity} highlight={summary.special_pending_quantity>0} note="Inclui bloqueios e roteiro a revisar" onClick={() => applyCategory('special', 'pending')} />;
          case 'review': return <Metric kind="review" label="Dados a revisar" value={summary.review_records} note="Quantidade de registros com atenção" onClick={() => applyCategory('all', 'review')} />;
          default: return null;
        }
      }}</ConsultationCardGrid>
      <details className="block1-target-help"><summary>Como os totais e a composição são calculados</summary>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div><h3 className="text-sm font-semibold">{missingOnly ? 'Consulta das peças faltantes' : kind === 'load' ? 'Consulta da carga' : 'Consulta do lote completo'}</h3>
            <p className="mt-1 text-xs text-muted-foreground">{missingOnly ? 'Cards, categorias e relatório mostram todos os produtos e quantidades do CSV. Etiquetas e reposições usam os vínculos físicos comprovados com o PCP.' : kind === 'load' ? 'Os totais, relatórios e etiquetas consideram os pedidos selecionados.' : 'Cards, categorias, relatório e etiquetas consideram a composição completa do lote.'}</p></div>

        </div>
      <p className="block1-composition-note text-xs text-muted-foreground">Reposições separadas da composição original. Retrabalho não cria uma nova peça nesta contagem.</p>
      </details>
      {kind==='general_lot' && <section className="consultation-view-options space-y-3 rounded-2xl border border-primary/25 bg-primary/5 p-4" aria-label="Visualização da consulta">
        {!reconciliationData && !pagedReads && <p role="status" className="text-xs text-muted-foreground">Conferindo o arquivo de faltantes antes de liberar a impressão…</p>}
        {missingOnly && missingSelection && <p className="text-xs text-muted-foreground">{missingSelection.state === 'preview' ? 'Prévia salva; baixas ainda não aplicadas.' : missingSelection.state === 'completed' ? 'Arquivo confirmado.' : 'Conciliação em processamento ou interrompida.'} Arquivo: <strong>{missingSelection.file_name}</strong> · <strong>{number(missingProjection?.documented ? missingSelection.declared_missing_quantity : missingSelection.missing_count)}</strong> faltantes no arquivo.</p>}
        {missingOnly && missingProjection?.documented && <p className="text-xs text-muted-foreground">Relação completa: {number(missingSelection.declared_missing_quantity)} peça(s) em {number(missingSelection.source_row_count)} registro(s) do arquivo. {pagedReads ? 'As etiquetas do filtro completo são preparadas ao solicitar o documento.' : `${number(printableRows.length)} etiqueta(s) disponíveis nos filtros atuais.`} Produtos sem vínculo físico geram etiquetas de identificação do CSV, após conferir os dados, com esquema ilustrativo.</p>}
        {missingOnly && missingProjection?.error && <p role="alert" className="text-sm text-destructive">{missingProjection.error}</p>}
        {missingOnly && missingProjection?.unavailableOriginals > 0 && <p role="alert" className="text-xs text-amber-800 dark:text-amber-300">{number(missingProjection.unavailableOriginals)} original(is) não está(ão) mais disponível(is) na composição ativa. Confira as reposições no fluxo de Reposição antes de etiquetar; nenhuma peça diferente foi incluída.</p>}
        {missingOnly && (Number(missingSelection?.conflict_count) > 0 || Number(missingSelection?.invalid_count) > 0) && <p role="alert" className="text-xs text-amber-800 dark:text-amber-300">Há pendências sem associação. Os cards e as etiquetas mostram somente os faltantes identificados; confira as divergências na conciliação.</p>}
      </section>}

      {summary.invalid_quantity_records > 0 && <p role="alert" className="rounded-xl border border-amber-500/30 bg-amber-500/5 p-3 text-sm">Existem registros sem quantidade válida. Os totais em peças não incluem essas quantidades; confira “Dados a revisar”.</p>}
      {data.target.archived && <p role="status" className="rounded-xl border border-border p-3 text-sm">{kind === 'load' ? 'Esta carga inclui pedidos com detalhes arquivados.' : 'Este lote possui detalhes arquivados.'} A consulta mostra somente as peças ativas disponíveis, não o total histórico arquivado.</p>}
      </section>
    </>}
    {(awaitingMissingView || missingFileUnavailable) && detail.data?.found && !accessDenied && <div className="flex flex-wrap items-center justify-between gap-2">
      <p role="status" className="text-sm text-muted-foreground">{missingFileUnavailable ? 'Este lote ainda não tem um CSV de faltantes vigente.' : 'Conferindo o arquivo de faltantes do lote…'}</p>
      <Button variant="outline" size="sm" onClick={() => selectConsultationView('all')}>Ver lote completo</Button>
    </div>}
    {validTarget && kind==='general_lot' && sector?.id && detail.data?.found !== false && <ExternalPackagingPanel title="Conciliação de faltantes por CSV" key={`${sector.id}:${sector.generation}:${id}`} batchId={id} sectorId={sector.id} lightweight={pagedReads} showSavedMissingRows={showSavedMissingRows} readOnly={detail.data?.found !== true || Boolean(detail.data?.target?.production_closed)} onApplied={onReconciliationApplied} onDataLoaded={onReconciliationLoaded} refreshToken={`${reconciliationRefresh}:${officialImport?.id || ''}`} />}
    {data?.found && summary && <>
      {remainingCompletionBatches.length > 0 && <section aria-label="Baixa sem arquivo dos lotes desta consulta" className="block1-completion-batches space-y-2 rounded-xl border border-border p-4">
        <p className="text-sm font-semibold">Lotes desta consulta</p><div className="flex flex-wrap gap-3">{remainingCompletionBatches.map(batch => <div key={batch.id} className="flex flex-wrap items-center gap-2 text-sm"><span>Lote {batch.general_lot_code || batch.file_name}</span><ConsultationBatchCompletion context={sector} batch={batch} onSelect={selectCompletion} /></div>)}</div>
      </section>}
      {kind!=='piece' && <section className="block1-categories" aria-label="Destaques de peças especiais">
        <div className="flex flex-wrap items-center justify-between gap-2"><h3 className="text-sm font-semibold">Peças que merecem atenção</h3><button type="button" onClick={() => applyCategory('all')} className="text-xs font-semibold text-primary underline-offset-4 hover:underline">Limpar filtros</button></div>
        <ConsultationCardGrid group="categories" order={cards.layout.categories} className="consultation-category-grid grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6" onMove={(id, target) => cards.save(moveConsultationCard(cards.layout, 'categories', id, target))}>{code => { const label = CATEGORY_LABELS[code]; return <button type="button" key={code} aria-pressed={category===code} aria-label={`${label} ${number(summary.categories?.[code])}`} aria-describedby={CONSULTATION_PACKAGING[code] ? `packaging-${code}` : undefined}
          onClick={() => applyCategory(code)} className={cn('rounded-2xl border bg-card p-4 text-left shadow-sm transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring', category===code ? 'border-primary ring-1 ring-primary/30' : summary.categories?.[code]>0 ? 'border-primary/40 bg-primary/5 hover:border-primary/60' : 'border-border/60 hover:border-primary/40')}>
          <ConsultationReferenceIcon kind={code} className="mb-3" />
          <span className="block text-xs font-medium text-muted-foreground">{label}</span><span className={cn('mt-1 block text-2xl font-extrabold',summary.categories?.[code]>0 && 'text-primary')}>{number(summary.categories?.[code])}</span>
          {CONSULTATION_PACKAGING[code] && <span id={`packaging-${code}`} className="mt-2 flex items-start gap-1.5 text-[11px] font-medium"><VisualIcon kind={CONSULTATION_PACKAGING[code].code} category="product" className="size-5 rounded-md" iconClassName="size-3" /><span>{CONSULTATION_PACKAGING[code].label}</span></span>}
          {code==='large' && <span className="mt-2 block text-[11px] text-muted-foreground">Comprimento e largura</span>}
        </button>; }}</ConsultationCardGrid>
        <div className="block1-category-note"><p>Categorias podem se sobrepor; o total de especiais conta cada peça uma vez.</p><details><summary>Critérios de classificação</summary><p>“Dimensões &gt; 1.200 mm” exige comprimento <strong>e</strong> largura acima de 1.200 mm. Os produtos especiais e as peças manuais ou com Marcenaria no cadastro/roteiro compõem “Marcenaria especial”. Mão amiga e tamanho acima do limite, isoladamente, não indicam Marcenaria. Componentes não equivalem a conjuntos montados.</p></details></div>
      </section>}
      <section ref={resultRef} tabIndex={-1} aria-labelledby="consultation-results-heading" className="block1-piece-list scroll-mt-28 overflow-hidden rounded-2xl border border-border/60 bg-card shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
        <div className="block1-piece-toolbar">
          <div><h3 id="consultation-results-heading" className="text-sm font-semibold">Relação de peças{category!=='all' ? ` · ${category==='special' ? 'Especiais' : CATEGORY_LABELS[category]}` : ''}</h3><p aria-live="polite" aria-atomic="true" className="mt-1 text-xs text-muted-foreground">{data.totals_pending ? 'Contando as peças deste filtro…' : <>{number(data.filtered_quantity)} {data.filtered_quantity===1 ? 'peça' : 'peças'} · {number(data.filtered_records)} {data.filtered_records===1 ? 'registro' : 'registros'} no filtro</>}</p><p className="mt-1 text-[11px] text-muted-foreground">{!data.totals_pending && <>Exibindo {data.filtered_records ? number((data.page-1)*data.page_size+1) : '0'}–{number(Math.min(data.page*data.page_size,data.filtered_records))} de {number(data.filtered_records)} registros · </>}Situação: {status==='all' ? 'Todas' : status==='pending' ? 'Não concluídas' : status==='review' ? 'Dados a revisar' : STATE_LABELS[status]}</p></div>
          {(category!=='all' || status!=='all') && <Button variant="ghost" size="sm" onClick={() => applyCategory('all')}>Ver todas as peças</Button>}
        <section className="block1-piece-search" aria-label="Busca de peças">
      <label htmlFor="consultation-piece-search" className="sr-only">Buscar peças por descrição ou medidas</label>
      <div className="mt-2 flex gap-2"><Input id="consultation-piece-search" aria-label="Buscar peças por descrição ou medidas" aria-describedby="consultation-piece-help" type="search" maxLength={200} placeholder="Ex.: painel, pra inf dir ou 500x150,75" value={pieceSearch} aria-invalid={measureSearch.trim() && parsePieceMeasureSearch(measureSearch) === null ? true : undefined} onChange={event => applyPieceSearch(event.target.value)} className="min-w-0 rounded-xl" />
        {pieceSearch && <Button type="button" variant="outline" onClick={() => applyPieceSearch('')}>Limpar busca</Button>}</div>

        </section>
          <label className="flex items-center gap-2 text-xs">Situação<select aria-label="Situação" value={effectiveStatus} disabled={liveOnly} onChange={e => applyStatus(e.target.value)} className={selectClass}>
            <option value="all">Todas</option><option value="pending">Não concluídas</option><option value="completed">Concluídas</option><option value="blocked">Bloqueadas</option><option value="review">Dados a revisar</option>
          </select></label>
          <label className="block1-category-filter flex items-center gap-2 text-xs">Categoria<select aria-label="Categoria das peças" value={category} onChange={event => applyCategory(event.target.value, status)} className={selectClass}><option value="all">Todas</option><option value="special">Especiais</option>{Object.entries(CATEGORY_LABELS).map(([code, label]) => <option key={code} value={code}>{label} ({number(summary.categories?.[code])})</option>)}</select></label>

          <div aria-label="Seleção de peças" className="block1-selection">
            <p role="status" className="text-sm font-semibold">{number(selectedCount)} item(ns) selecionado(s)</p>{missingOnly && missingProjection?.documented && !pagedReads && <p className="text-xs text-muted-foreground">Etiquetas: {number(selectedLabelRows.length)}. Peças físicas disponíveis para reposição: {number(selectedPhysicalRows.length)}.</p>}
            {replacementPermission.data === true && <Button variant="outline" size="sm" className="gap-2 rounded-xl" disabled={!canRequestReplacement || !(pagedReads ? selectedCount : selectedPhysicalRows.length) || (pagedReads ? selectedCount : selectedPhysicalRows.length) > MAX_CONSULTATION_REPLACEMENTS} onClick={() => openReplacement(selectedRequest)}><RotateCcw className="h-4 w-4" />Enviar seleção para reposição</Button>}
            <Button aria-label="Imprimir etiquetas selecionadas" size="sm" className="gap-2 rounded-xl" disabled={!canExport || !(pagedReads ? selectedCount : selectedLabelRows.length) || (pagedReads ? selectedCount : selectedLabelRows.length) > MAX_PIECE_LABELS || population === 'replacement'} onClick={() => exportLabels(true, selectedRequest)}><Printer className="h-4 w-4" />Etiquetas da seleção</Button>
            <Button aria-label="Relatório PDF da seleção" variant="outline" size="sm" className="gap-2 rounded-xl" disabled={!canExport || !selectedCount} onClick={() => exportPdf(false, selectedRequest)}><FileDown className="h-4 w-4" />PDF da seleção</Button>
            <ConsultationActionMenu>
              <p className="block1-menu-title">Seleção de peças</p>
            <Button variant="outline" size="sm" disabled={!canSelect || !listRows.length} onClick={() => changeSelection(listRows.map(row => row.id), !pageSelected)}>{pageSelected ? 'Desmarcar página' : 'Selecionar página'}</Button>
            <Button variant="outline" size="sm" disabled={!canSelect || !data.filtered_records} onClick={() => pagedReads ? setSelection({ scope: selectionScope, ids: [], all: true, excluded: [] }) : changeSelection(availableRows.map(row => row.id), true)}>Selecionar todos do filtro</Button>
            <Button variant="ghost" size="sm" disabled={!canSelect || !selectedCount} onClick={() => setSelection({ scope: selectionScope, ids: [] })}>Limpar seleção</Button>
            <Button variant="outline" size="sm" className="gap-2 rounded-xl" disabled={!canExport || !(pagedReads ? selectedCount : selectedLabelRows.length) || (pagedReads ? selectedCount : selectedLabelRows.length) > MAX_PIECE_LABELS || population === 'replacement'} onClick={() => exportLabels(false, selectedRequest)}><FileDown className="h-4 w-4" />Baixar etiquetas selecionadas</Button>
            <Button variant="outline" size="sm" className="gap-2 rounded-xl" disabled={!canExport || !selectedCount} onClick={() => exportPdf(true, selectedRequest)}><Printer className="h-4 w-4" />Imprimir PDF da seleção</Button>
          <LabelFeedChoice value={feedOrientation} onChange={setFeedOrientation} disabled={exporting} />
          <details className="block1-selection-help"><summary>Orientações de seleção, reposição e impressão</summary>
          {replacementPermission.data === true && <p className="text-xs text-muted-foreground">Reposição: até {MAX_CONSULTATION_REPLACEMENTS} peças por envio. Solicitações abertas são mantidas. Ao aplicar um novo CSV de faltantes deste lote, as peças presentes continuam em reposição e as ausentes são concluídas, com histórico.</p>}
          <p className="text-xs text-muted-foreground">Marque itens específicos, inclusive em páginas diferentes. Selecionar todos inclui também os resultados recolhidos. A seleção é limpa ao trocar de lote, pedido, setor, arquivo ou filtro. Etiquetas: {PIECE_LABEL_FORMAT.label}, até {MAX_PIECE_LABELS} por PDF, uma por página em sequência. Relatório: A4 vertical.</p>
          </details>

      <p id="consultation-piece-help" className="mt-2 text-xs text-muted-foreground">Os resultados atualizam enquanto você digita. Combine descrição e medidas, como painel 500x150.75x150,75mm. Aceita x, ×, espaços, mm e decimais com ponto ou vírgula. A busca acompanha o filtro do PDF.</p>
            </ConsultationActionMenu>
          {replacementPermission.isError && <p role="alert" className="text-xs text-destructive">{replacementPermission.error.message}</p>}
          {replacementFeedback && !replacementIds.length && <p role={replacementFeedback.error ? 'alert' : 'status'} className={cn('text-sm', replacementFeedback.error ? 'text-destructive' : 'text-emerald-700 dark:text-emerald-300')}>{replacementFeedback.message} {!replacementFeedback.error && <Link to="/reposicao" className="underline">Abrir Reposição</Link>}</p>}
          {selectedLabelRows.length > MAX_PIECE_LABELS && <p role="alert" className="text-xs text-amber-700 dark:text-amber-300">Há mais de {MAX_PIECE_LABELS} itens selecionados. Reduza a seleção para etiquetas; o relatório PDF continua disponível.</p>}
          </div>
        </div>


        <div className="md:overflow-x-auto"><table className="block w-full text-left text-sm md:table md:min-w-[820px]">
          <thead className="hidden bg-secondary/40 text-xs text-muted-foreground md:table-header-group"><tr><th scope="col" className="px-4 py-3"><input type="checkbox" aria-label="Selecionar peças desta página" checked={pageSelected} disabled={!canSelect || !listRows.length} onChange={e => changeSelection(listRows.map(row => row.id), e.target.checked)} className="h-4 w-4 accent-primary" /></th>{['Pedido / Rastreabilidade','Peça / Ambiente','Medidas (mm)','Destaques','Situação','Ações'].map((heading,index) => <th scope="col" key={index} className="px-4 py-3 font-medium">{heading || <span className="sr-only">Detalhes</span>}</th>)}</tr></thead>
          <tbody className="block divide-y divide-border/50 md:table-row-group">{listRows.map(piece => <ConsultationRow key={piece.id} piece={piece} checked={selectedSet.has(piece.id)} canSelect={canSelect} onToggle={toggleRow} onPrefetch={prefetchRow} onOpen={openRow} />)}</tbody>
        </table></div>
        {!rows.length && <p role="status" className="p-8 text-center text-sm text-muted-foreground">{data.page_pending ? 'Conferindo os resultados deste filtro na revisão selecionada…' : data.page_error ? 'A relação de peças aguarda uma nova leitura. Use Tentar novamente para atualizar.' : 'Nenhuma peça ativa neste filtro. Os totais acima consideram toda a composição selecionada.'}</p>}
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border/60 p-4 text-xs text-muted-foreground"><span>{showingAll && allRows.rows ? `Mostrando todas as ${number(listRows.length)} peças deste filtro` : missingOnly && !missingExpanded ? `Mostrando o início: ${number(rows.length)} de ${number(data.filtered_records)} registros` : `Página ${data.page} de ${pageCount}`}</span>      <details className="block1-production-help"><summary>Critérios de conclusão produtiva</summary><p className="text-xs leading-relaxed text-muted-foreground">O percurso obrigatório considera as etapas produtivas do CSV. O ampliado acompanha também Separação e Embalagem como etapas complementares. A consulta usa baixas confirmadas e sincroniza em segundo plano.</p></details>
          {missingOnly && data.filtered_records > 3 && <Button variant="outline" size="sm" aria-expanded={missingExpanded} onClick={() => { setMissingExpanded(value => !value); setPage(1); setPieceId(null); }}>{missingExpanded ? 'Recolher produtos' : 'Ver mais produtos'}</Button>}
          {showingAll && allRows.error && <p role="alert" className="text-xs text-destructive">{allRows.error}</p>}
          {(!missingOnly || missingExpanded) && pageCount > 1 && (showingAll && allRows.rows
            ? <Button variant="outline" size="sm" onClick={() => { setAllRows(null); goToPage(1); }}>Voltar às páginas</Button>
            : <Button variant="outline" size="sm" disabled={!canSelect || Boolean(showingAll && allRows.loading)} onClick={showAllRows}>{showingAll && allRows.loading ? 'Carregando todas…' : `Ver todas (${number(data.filtered_records)})`}</Button>)}
          {(!missingOnly || missingExpanded) && !(showingAll && allRows.rows) && <div className="flex gap-2"><Button variant="outline" size="sm" disabled={data.page<=1 || !canSelect} onClick={() => goToPage(data.page-1)}><ChevronLeft className="mr-1 h-4 w-4" />Anterior</Button><Button variant="outline" size="sm" disabled={(pagedReads ? !data.has_more : data.page>=pageCount) || !canSelect} onClick={() => goToPage(data.page+1)}>Próxima<ChevronRight className="ml-1 h-4 w-4" /></Button></div>}
        </div>
      </section>

    </>}
    <Dialog open={replacementIds.length > 0} onOpenChange={open => { if (!open && !replacementBusy) setReplacementIds([]); }}>
      <DialogContent onEscapeKeyDown={event => { if (replacementBusy) event.preventDefault(); }} onPointerDownOutside={event => { if (replacementBusy) event.preventDefault(); }}>
        <DialogHeader><DialogTitle>Enviar peças para reposição</DialogTitle><DialogDescription>{number(replacementIds.length)} peça(s) selecionada(s). A solicitação seguirá o fluxo de Reposição, sem duplicar ordens abertas.</DialogDescription></DialogHeader>
        <label className="space-y-2 text-sm font-medium">Motivo da reposição<Input aria-label="Motivo da reposição" maxLength={1000} value={replacementReason} disabled={replacementBusy} onChange={event => setReplacementReason(event.target.value)} /></label>
        <p className="text-sm text-muted-foreground">As peças continuarão em reposição enquanto constarem no arquivo de faltantes. Ao aplicar um novo relatório oficial do lote, as que não constarem serão concluídas e sairão da fila ativa.</p>
        {replacementFeedback?.error && <p role="alert" className="text-sm text-destructive">{replacementFeedback.message}</p>}
        {replacementBusy && <p role="status" className="text-sm">Enviando peças para reposição…</p>}
        <DialogFooter><Button variant="outline" disabled={replacementBusy} onClick={() => setReplacementIds([])}>Voltar</Button><Button disabled={!canRequestReplacement || !replacementReason.trim()} onClick={sendReplacements}>Confirmar envio para reposição</Button></DialogFooter>
      </DialogContent>
    </Dialog>
    <Dialog open={labelsOpen} onOpenChange={open => { if (!exporting) setLabelsOpen(open); }}>
      <DialogContent>
        <DialogHeader><DialogTitle>Etiquetas {PIECE_LABEL_FORMAT.label}</DialogTitle><DialogDescription>PDF no tamanho físico da etiqueta, com Pedido, Lote e Carga no cabeçalho, dados reais da peça, códigos vetoriais de usinagem e rastreabilidade e desenho ou esquema dimensional.</DialogDescription></DialogHeader>
        <p className="text-sm">{number(printableRows.length)} etiqueta(s) disponíveis nos filtros atuais. Produtos do CSV sem vínculo físico passam por revisão e usam esquema ilustrativo, sem código de coleta.</p>
        <div className="grid grid-cols-2 gap-4">
          <label className="space-y-2 text-sm font-medium">Primeira etiqueta<Input aria-label="Primeira etiqueta" type="number" min="1" max={labelDialogCount || 1} value={labelStart} disabled={exporting} onChange={e => setLabelStart(e.target.value)} /></label>
          <label className="space-y-2 text-sm font-medium">Última etiqueta<Input aria-label="Última etiqueta" type="number" min={labelStart || 1} max={labelDialogCount || 1} value={labelEnd} disabled={exporting} onChange={e => setLabelEnd(e.target.value)} /></label>
        </div>
        <LabelFeedChoice value={feedOrientation} onChange={setFeedOrientation} disabled={exporting} />
        <p className="text-xs leading-relaxed text-muted-foreground">Até {MAX_PIECE_LABELS} etiquetas por PDF, uma por página de {pieceLabelPageFormat(feedOrientation).label}. O PDF informa o tamanho e solicita impressão sem escala. No visualizador, escolha a Zebra, o mesmo tamanho de papel e Tamanho real / 100%, sem Ajustar à página nem rotação adicional. O navegador não identifica o rolo nem altera o cadastro de papel da impressora. O esquema dimensional é proporcional e não substitui o desenho técnico.</p>
        {exporting && <p role="status" className="text-sm">Gerando etiquetas vetoriais…</p>}
        {exportFeedback && <p role={exportFeedback.error ? 'alert' : 'status'} className={cn('text-sm', exportFeedback.error ? 'text-destructive' : 'text-emerald-700 dark:text-emerald-300')}>{exportFeedback.message}</p>}
        <DialogFooter><Button variant="outline" disabled={!canExport} onClick={() => exportLabels(false)}>Baixar etiquetas</Button><Button disabled={!canExport} onClick={() => exportLabels(true)}>Imprimir etiquetas</Button></DialogFooter>
      </DialogContent>
    </Dialog>
    <Dialog open={Boolean(selectedPiece)} onOpenChange={open => { if (!open) setPieceId(null); }}>
      <DialogContent className={CONSULTATION_PIECE_DIALOG_CLASS}>
        {selectedPiece && <ConsultationPieceDetailContent piece={selectedPiece} sector={sector} drawingPiece={drawingPiece} detailPhysicalRows={detailPhysicalRows} sourceOrderPiece={sourceOrderPiece} routeMode={missingOnly ? undefined : routeMode}
          feedback={pagedReads && !detailRevisionMatches ? <p className="text-xs text-muted-foreground">A consulta recebeu uma nova revisão. Reabra o detalhe para executar ações nesta revisão.</p> : exportFeedback && <p role={exportFeedback.error ? 'alert' : 'status'} className={cn('shrink-0 text-xs', exportFeedback.error ? 'text-destructive' : 'text-muted-foreground')}>{exportFeedback.message}</p>}>
          <DialogFooter className="piece-reference-footer shrink-0">
            <Button variant="outline" disabled={!canExport || selectedPiece.is_replacement || !detailLabelRows.length} onClick={() => exportLabels(true, [selectedPiece.id])}><Printer aria-hidden="true" />Imprimir etiqueta</Button>
            <Button variant="outline" aria-label="Relatório PDF da peça" disabled={!canExport} onClick={() => exportPdf(false, [selectedPiece.id])}><FileDown aria-hidden="true" />Relatório PDF</Button>
            <Button variant="outline" aria-label="Imprimir relatório da peça" title="Imprimir relatório da peça" className="piece-reference-report-print" disabled={!canExport} onClick={() => exportPdf(true, [selectedPiece.id])}><Printer aria-hidden="true" /><span className="sr-only">Imprimir relatório da peça</span></Button>
            {replacementPermission.data === true && <Button variant="outline" aria-label="Enviar peça para reposição" disabled={!canRequestReplacement || !detailPhysicalRows.length} onClick={() => openReplacement([selectedPiece.id])}><RotateCcw aria-hidden="true" />Enviar para reposição</Button>}
            {(!selectedPiece.is_documented_missing || selectedPiece.physical_identity_available) && <Button asChild variant="outline"><Link aria-label="Abrir na Rastreabilidade" to={`/rastreabilidade?tab=search&q=${encodeURIComponent(selectedPiece.traceability_code || selectedPiece.order_number || '')}`}><ArrowUpRight aria-hidden="true" />Abrir rastreabilidade</Link></Button>}
            <DialogClose asChild><Button aria-label="Fechar detalhes" className="piece-reference-close">Fechar</Button></DialogClose>
          </DialogFooter>
        </ConsultationPieceDetailContent>}
      </DialogContent>
    </Dialog>
    {referenceLabelRequest?.scope === documentScope && <DocumentedLabelReview key={`${documentScope}:${referenceLabelRequest.ids?.join(',') || 'interval'}`} request={referenceLabelRequest} onClose={() => setReferenceLabelRequest(null)} onGenerate={measurements => {
      const request = referenceLabelRequest; setReferenceLabelRequest(null);
      exportLabels(request.print, request.ids, { scope: request.scope, measurements });
    }} />}
  </div>;
}
// Linha da tabela de peças. Memorizada: marcar uma peça redesenha só ela, não
// as outras dezenas de linhas da página (selos, etiquetas e botões).
const ConsultationRow = memo(function ConsultationRow({ piece, checked, canSelect, onToggle, onPrefetch, onOpen }) {
  const pieceLabel = piece.is_documented_missing ? `${piece.source_item_code || 'CSV'} · linha ${piece.source_row}` : physicalTraceabilityCode(piece) || piece.id;
  const prefetch = () => onPrefetch(piece);
  return <tr className={cn('grid grid-cols-2 py-3 hover:bg-secondary/20 md:table-row md:py-0',piece.classification.categories.length>0 && 'bg-primary/5')}>
    <td className="col-span-2 block px-4 py-2 md:table-cell md:py-3"><label className="inline-flex items-center gap-2 text-xs"><input type="checkbox" aria-label={`Selecionar peça ${pieceLabel}`} checked={checked} disabled={!canSelect} onChange={e => onToggle(piece.id, e.target.checked)} className="h-4 w-4 accent-primary" /><span className="md:sr-only">Selecionar peça</span></label></td>
    <td className="col-span-2 block min-w-0 px-4 py-2 md:table-cell md:py-3"><PieceIdentity piece={piece} /></td>
    <td className="col-span-2 block min-w-0 px-4 py-2 md:table-cell md:max-w-sm md:py-3"><p className="break-words font-medium md:line-clamp-2" title={piece.piece_name}>{piece.piece_name || piece.description || 'Sem descrição'}</p><p className="mt-1 text-xs text-muted-foreground">{piece.environment || 'Ambiente não informado'}</p>{piece.is_documented_missing && <p className="mt-1 break-words text-xs text-muted-foreground">Item: {piece.source_item_code || 'Não informado'} · Cliente: {piece.source_customer || 'Não informado'} · {piece.source_file_name}, linha {piece.source_row}</p>}</td>
    <td className="block px-4 py-2 text-xs md:table-cell md:whitespace-nowrap md:py-3">{formatConsultationMeasures(piece)}<p className="mt-1 text-muted-foreground">Qtd.: {piece.quantity ?? '—'}</p></td>
    <td className="block min-w-0 px-4 py-2 md:table-cell md:max-w-xs md:py-3"><ConsultationTableTags piece={piece} /></td>
    <td className="block px-4 py-2 md:table-cell md:py-3"><Badge data-state={piece.is_documented_missing ? 'documented' : piece.progress.state} variant="outline" className={cn('block1-piece-status whitespace-nowrap',piece.progress.state==='blocked' && 'border-destructive/30 text-destructive',piece.progress.state==='completed' && 'border-emerald-500/30 text-emerald-700 dark:text-emerald-300')}>{piece.is_documented_missing ? 'Faltante informado no CSV' : STATE_LABELS[piece.progress.state]}</Badge></td>
    <td className="block px-4 py-2 text-right md:table-cell md:py-3 md:text-left"><Button variant="ghost" size="sm" aria-label={`Ver detalhes da peça ${pieceLabel}`} onPointerEnter={prefetch} onPointerDown={prefetch} onFocus={prefetch} onClick={() => onOpen(piece)}><Eye aria-hidden="true" className="mr-1 h-3.5 w-3.5" />Detalhes<ChevronRight aria-hidden="true" className="ml-1 h-3.5 w-3.5" /></Button></td>
  </tr>;
});

function LabelFeedChoice({ value, onChange, disabled }) {
  return <label className="block space-y-1 text-xs font-medium">Sentido do rolo na Zebra
    <select aria-label="Sentido do rolo na Zebra" value={value} disabled={disabled} onChange={event => onChange(event.target.value)} className={`${selectClass} block w-full sm:w-auto`}>
      <option value="wide">105 mm de largura × 90 mm de avanço</option><option value="tall">90 mm de largura × 105 mm de avanço · girar conteúdo</option>
    </select>
  </label>;
}
function Metric({kind,label,value,note,onClick,highlight=false}) {
  return <button type="button" onClick={onClick} className={cn('consultation-metric rounded-2xl border bg-card p-4 text-left shadow-sm transition hover:border-primary/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',highlight ? 'border-primary/40 bg-primary/5' : 'border-border/60')}><ConsultationReferenceIcon kind={kind} className="mb-3" /><span className="text-xs font-medium text-muted-foreground">{label}</span><span className={cn('mt-2 block text-3xl font-extrabold tracking-tight',highlight && 'text-primary')}>{number(value)}</span><span className="mt-2 block text-[11px] leading-relaxed text-muted-foreground">{note}</span></button>;
}


