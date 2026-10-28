import { pieceMachiningText } from '@/lib/pieceMachining.mjs';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams, Link } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Search, RefreshCw, PackageSearch, ArrowUpRight, ChevronLeft, ChevronRight, Info, AlertTriangle, FileDown, Printer, RotateCcw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import VisualIcon from '@/components/ui/VisualIcon';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter, DialogClose } from '@/components/ui/dialog';
import { useSectorWorkspace } from '@/components/sectors/SectorWorkspace';
import { cn } from '@/lib/utils';
import {
  CONSULTATION_CATEGORIES, CONSULTATION_PACKAGING, CATEGORY_LABELS, STATE_LABELS, KIND_LABELS,
  STAGE_LABELS, isConsultationTarget,
  buildConsultationView, filterConsultationRows,
} from '@/lib/orderConsultationModel.mjs';
import { searchOrderConsultation, loadOrderConsultation, listOngoingConsultationLots } from '@/lib/orderConsultationService';
import { exportOrderConsultationPdf } from '@/lib/exportOrderConsultation';
import { exportPieceLabels } from '@/lib/exportPieceLabels';
import ExternalPackagingPanel from '@/components/consultation/ExternalPackagingPanel';
import ConsultationBatchCompletion from '@/components/consultation/ConsultationBatchCompletion';
import { PIECE_LABEL_FORMAT } from '@/lib/pieceLabelFormat.mjs';
import { pieceLabelPageFormat } from '@/lib/pieceLabelFormat.mjs';
import { buildMissingConsultationSnapshot, physicalMissingConsultationRows } from '@/lib/consultationMissingSelection.mjs';
import { invalidateExternalPackagingQueries } from '@/lib/externalPackagingInvalidation.mjs';
import { retryConsultationRead, consultationReadRetryDelay } from '@/lib/consultationReadRetry';
import PieceDrawingPreview from '@/components/consultation/PieceDrawingPreview';
import PieceIdentificationCodes from '@/components/consultation/PieceIdentificationCodes';
import PieceSearchBarcode from '@/components/consultation/PieceSearchBarcode';
import { buildSelectedConsultationInput, consultationSelectionKey, toggleConsultationSelection } from '@/lib/consultationDocumentSelection.mjs';
import { MAX_PIECE_LABELS } from '@/lib/pieceLabelModel';
import { pieceMaterialAppearance } from '@/lib/pieceMaterialAppearance.mjs';
import { isAuthAccessDeniedError } from '@/lib/authErrors';
import { canRequestConsultationReplacements, requestConsultationReplacements, MAX_CONSULTATION_REPLACEMENTS } from '@/lib/consultationReplacementService';
import { formatConsultationMeasures, parseConsultationMeasureSearch } from '@/lib/consultationMeasures.mjs';
import { parsePieceMeasureSearch, splitPieceSearchQuery } from '@/lib/pieceMeasureSearch.mjs';
import QuickLotAccess from '@/components/consultation/QuickLotAccess';
import DocumentedLabelReview from '@/components/consultation/DocumentedLabelReview';
import { consultationLabelRows, documentedReferencePreview } from '@/lib/documentedLabelReference.mjs';

const number = value => Number(value || 0).toLocaleString('pt-BR');
const selectClass = 'h-10 rounded-xl border border-input bg-card px-3 text-sm text-foreground focus:outline-none focus:ring-2 focus:ring-ring';

export default function OrderConsultation() {
  const queryClient = useQueryClient();
  const workspace = useSectorWorkspace();
  const sector = workspace?.context;
  const [params, setParams] = useSearchParams();
  const kind = params.get('kind');
  const id = params.get('id');
  const fromPcp = params.get('source') === 'pcp';
  const validTarget = isConsultationTarget(kind, id);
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
  // Do not carry a cursor (or its page history) into a different sector/session.
  const lotPage = lotNavigation.scope === lotScope ? lotNavigation : { scope: lotScope, after: null, previous: [] };
  const showOngoingLots = !validTarget && !search;
  const autoOpened = useRef(null);
  const [category, setCategory] = useState('all');
  const [status, setStatus] = useState('all');
  const [measureSearch, setMeasureSearch] = useState('');
  const [descriptionSearch, setDescriptionSearch] = useState('');
  const [pieceSearch, setPieceSearch] = useState('');
  const [selectedPopulation, setPopulation] = useState('original');
  const [page, setPage] = useState(1);
  const [pieceId, setPieceId] = useState(null);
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
  const [feedOrientation, setFeedOrientation] = useState('wide');
  const [reconciliation, setReconciliation] = useState({ scope: null, data: null, readable: false });
  const [snapshotInvalidation, setSnapshotInvalidation] = useState({ scope: null, revision: 0 });
  const [reconciliationRefresh, setReconciliationRefresh] = useState(0);
  const [consultationMode, setConsultationMode] = useState({ scope: null, value: 'all' });
  const [missingExpanded, setMissingExpanded] = useState(false);
  const reconciliationScope = `${sector?.id}:${sector?.generation}:${kind}:${id}:${fromPcp ? 'pcp' : 'direct'}`;
  const currentReconciliationScope = useRef(reconciliationScope);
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
    const revision = queryClient.getQueryState(['order-consultation', sector?.id, sector?.generation, kind, id, ...(fromPcp ? ['pcp'] : [])])?.dataUpdatedAt || 0;
    // Actual writes need a new authoritative composition; ordinary background
    // reads can keep using the last complete snapshot, including its as_of time.
    setSnapshotInvalidation({ scope: reconciliationScope, revision });
    void invalidateExternalPackagingQueries(queryClient);
  }, [queryClient, reconciliationScope, sector?.id, sector?.generation, kind, id, fromPcp]);
  useEffect(() => { setExportFeedback(null); setLabelsOpen(false); }, [kind, id, sector?.id, sector?.generation, category, status, selectedPopulation, measureSearch, descriptionSearch]);
  const resultRef = useRef(null);
  const [resultRequest, setResultRequest] = useState(0);
  useEffect(() => {
    if (!resultRequest) return;
    const result = resultRef.current;
    const reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches;
    const content = result?.closest('[data-app-scroll]');
    if (content) {
      // Scroll the content pane only: scrollIntoView also moves the app shell.
      const top = content.scrollTop + result.getBoundingClientRect().top - content.getBoundingClientRect().top - 16;
      content.scrollTo({ top: Math.max(0, top), behavior: reducedMotion ? 'auto' : 'smooth' });
    }
    result?.focus({ preventScroll: true });
  }, [resultRequest]);
  const resetFilters = () => { setCategory('all'); setStatus('all'); setMeasureSearch(''); setDescriptionSearch(''); setPieceSearch(''); setPopulation('original'); setPage(1); setPieceId(null); };
  const ongoing = useQuery({
    queryKey: ['order-consultation-ongoing-lots', sector?.id, sector?.generation, lotPage.after],
    queryFn: ({ signal }) => listOngoingConsultationLots({ after: lotPage.after }, sector.id, signal),
    enabled: Boolean(sector?.id && (showOngoingLots || validTarget)), retry: retryConsultationRead, retryDelay: consultationReadRetryDelay, staleTime: 30000, gcTime: 120000,
    refetchOnWindowFocus: false,
    meta: { manualRecoveryOnError: true, minRefreshIntervalMs: 10_000 },
  });
  const ongoingData = !ongoing.isError && ongoing.data?.sector_id === sector?.id
    && ongoing.data?.sector_generation === sector?.generation ? ongoing.data : null;
  const options = useQuery({
    queryKey: ['order-consultation-options', sector?.id, sector?.generation, search],
    queryFn: ({ signal }) => searchOrderConsultation(search, sector.id, signal),
    enabled: Boolean(sector?.id && search && !validTarget), retry: retryConsultationRead, retryDelay: consultationReadRetryDelay, staleTime: 0, gcTime: 60000,
  });
  const detail = useQuery({
    queryKey: ['order-consultation', sector?.id, sector?.generation, kind, id, ...(fromPcp ? ['pcp'] : [])],
    queryFn: ({ signal }) => loadOrderConsultation({kind,id,...(fromPcp ? {source:'pcp'} : {})}, sector.id, signal),
    enabled: Boolean(sector?.id && validTarget), retry: retryConsultationRead, retryDelay: consultationReadRetryDelay, staleTime: 15000, gcTime: 120000,
    refetchOnWindowFocus: false,
    meta: { manualRecoveryOnError: true, minRefreshIntervalMs: 10_000 },
  });
  const population = kind==='piece' && detail.data?.found ? detail.data.rows[0]?.is_replacement ? 'replacement' : 'original' : selectedPopulation;
  const reconciliationData = reconciliation.scope === reconciliationScope ? reconciliation.data : null;
  const missingSelection = kind === 'general_lot' ? reconciliationData?.selection : null;
  const consultationView = consultationMode.scope === reconciliationScope ? consultationMode.value : missingSelection ? 'missing' : 'all';
  const missingOnly = kind === 'general_lot' && consultationView === 'missing';
  const missingProjection = useMemo(() => {
    if (!missingSelection || !detail.data?.found) return null;
    try { return buildMissingConsultationSnapshot(detail.data, missingSelection); }
    catch (error) { return { error: error.message }; }
  }, [missingSelection, detail.data]);
  const consultationSnapshot = useMemo(() => !missingOnly ? detail.data : missingProjection?.snapshot || (detail.data && { ...detail.data, rows: [] }),
    [missingOnly, detail.data, missingProjection]);
  const missingScopeKey = missingProjection?.selectionKey || missingSelection?.import_id || '';
  useEffect(() => {
    setMissingExpanded(false); setPage(1); setPieceId(null);
    setCategory('all'); setStatus('all'); setPopulation('original');
    setMeasureSearch(''); setDescriptionSearch(''); setPieceSearch('');
  }, [reconciliationScope, missingScopeKey, consultationView]);
  useEffect(() => {
    if(validTarget || options.isFetching || options.isError || search?.mode!=='barcode' || search.after || options.data?.sector_id!==sector?.id ||
      options.data.has_more || options.data.options?.length!==1) return;
    const request=`${sector.id}:${sector.generation}:${search.attempt}`;
    const option=options.data.options[0];
    if(autoOpened.current===request || option.kind!=='piece') return;
    autoOpened.current=request;
    setParams({kind:'piece',id:option.id},{replace:true});
  },[validTarget,options.isFetching,options.isError,options.data,search,sector?.id,sector?.generation,setParams]);
  const accessDenied = isAuthAccessDeniedError(detail.error) || /acesso não autorizado|o setor mudou/i.test(detail.error?.message || '');
  const snapshotMatchesTarget = Boolean(validTarget && !accessDenied && sector?.id === consultationSnapshot?.sector_id
    && (consultationSnapshot?.found === false || (consultationSnapshot?.target?.kind === kind && consultationSnapshot?.target?.id === id)));
  const data = useMemo(() => snapshotMatchesTarget
    ? buildConsultationView(consultationSnapshot,{category,status,population,measureSearch,descriptionSearch,page,pageSize:missingOnly && !missingExpanded ? 3 : 50}) : null,
    [snapshotMatchesTarget,consultationSnapshot,category,status,population,measureSearch,descriptionSearch,page,missingOnly,missingExpanded]);
  const summary = data?.summary;
  const rows = data?.rows || [];
  const selectedPiece = rows.find(row => row.id === pieceId);
  useEffect(() => {
    const request = `${sector?.id}:${sector?.generation}:${kind}:${id}`;
    if (params.get('detail') !== '1' || kind !== 'piece' || !snapshotMatchesTarget || !rows.some(row => row.id === id) || autoDetail.current === request) return;
    autoDetail.current = request;
    setPieceId(id);
  }, [params, kind, id, rows, sector?.id, sector?.generation, snapshotMatchesTarget]);
  const selectedAppearance = selectedPiece ? pieceMaterialAppearance(selectedPiece) : null;
  const availableRows = useMemo(() => snapshotMatchesTarget ? filterConsultationRows(consultationSnapshot, { category, status, population, measureSearch, descriptionSearch }) : [],
    [snapshotMatchesTarget, consultationSnapshot, category, status, population, measureSearch, descriptionSearch]);
  const selectionScope = `${consultationSelectionKey({ sector, kind, id, category, status, population })}:${consultationView}:${missingScopeKey}:${JSON.stringify([measureSearch, descriptionSearch])}`;
  const currentSelectionScope = useRef(selectionScope);
  currentSelectionScope.current = selectionScope;
  const replacementPermission = useQuery({
    queryKey: ['consultation-replacement-permission', sector?.id, sector?.generation],
    queryFn: ({ signal }) => canRequestConsultationReplacements(sector, signal),
    enabled: Boolean(sector?.id && data?.found), retry: false, staleTime: 0,
  });
  // A refreshed snapshot can lose a row before the cleanup effect runs. Never
  // resolve stale selection IDs during render; mutation/export handlers stay strict.
  const availableIds = new Set(availableRows.map(row => row.id));
  const selectedIds = selection.scope === selectionScope ? selection.ids.filter(value => availableIds.has(value)) : [];
  const selectedSet = new Set(selectedIds);
  const physicalActionRows = (ids = null) => missingOnly && missingProjection?.snapshot
    ? physicalMissingConsultationRows(missingProjection, availableRows, ids)
    : ids === null ? availableRows : availableRows.filter(row => ids.includes(row.id));
  const labelActionRows = (ids = null) => missingOnly && missingProjection?.snapshot
    ? consultationLabelRows(availableRows, ids, physicalActionRows) : physicalActionRows(ids);
  const printableRows = labelActionRows();
  const selectedPhysicalRows = selectedIds.length ? physicalActionRows(selectedIds) : [];
  const selectedLabelRows = selectedIds.length ? labelActionRows(selectedIds) : [];
  const detailPhysicalRows = selectedPiece ? physicalActionRows([selectedPiece.id]) : [];
  const drawingPiece = selectedPiece?.is_documented_missing
    ? selectedPiece.physical_identity_available && detailPhysicalRows.length === 1 ? detailPhysicalRows[0] : documentedReferencePreview(selectedPiece)
    : selectedPiece;
  const sourceOrderPiece = selectedPiece?.is_documented_missing && !selectedPiece.physical_identity_available
    ? detail.data?.rows?.find(row => !row.is_replacement && row.order_number === selectedPiece.order_number && row.production_order_id) : null;
  const pageSelected = rows.length > 0 && rows.every(row => selectedSet.has(row.id));
  const changeSelection = (ids, checked) => setSelection(previous => ({
    scope: selectionScope,
    ids: toggleConsultationSelection(previous.scope === selectionScope ? previous.ids : [], ids, checked),
  }));
  useEffect(() => {
    setReferenceLabelRequest(null);
    setSelection({ scope: selectionScope, ids: [] }); setReplacementIds([]); setReplacementFeedback(null);
  }, [selectionScope]);
  // On refresh, remove selections that are no longer in this same filtered population.
  useEffect(() => {
    const available = new Set(availableRows.map(row => row.id));
    setSelection(previous => {
      if (previous.scope !== selectionScope || previous.ids.every(id => available.has(id))) return previous;
      return { ...previous, ids: previous.ids.filter(id => available.has(id)) };
    });
  }, [availableRows, selectionScope]);
  const pageCount = Math.max(1, Math.ceil(Number(data?.filtered_records || 0) / (data?.page_size || 50)));
  const applyCategory = (value, nextStatus = 'all') => { setCategory(value); setStatus(nextStatus); setPage(1); setPieceId(null); setResultRequest(current => current + 1); };
  const applyStatus = value => { setStatus(value); setPage(1); setPieceId(null); };
  const applyMeasurements = value => { setMeasureSearch(value); setPieceSearch([descriptionSearch, value].filter(Boolean).join(' ')); setPage(1); setPieceId(null); };
  const applyPieceSearch = value => { const parsed = splitPieceSearchQuery(value); setPieceSearch(value); setMeasureSearch(parsed.measureSearch); setDescriptionSearch(parsed.descriptionSearch); setPage(1); setPieceId(null); };
  const choose = option => { setQuickSelected(option.kind === 'general_lot' ? { ...option, scope: lotScope } : null); resetFilters(); setParams({ kind: option.kind, id: option.id }); };
  const submit = event => {
    event.preventDefault();
    if (!text.trim()) return;
    // A dimension sequence typed in the main search remains inside the open lot.
    if (validTarget && kind !== 'piece' && mode !== 'barcode' && parseConsultationMeasureSearch(text)?.length > 1) {
      applyMeasurements(text.trim()); setText(''); setResultRequest(current => current + 1); return;
    }
    resetFilters(); setCodeCursors([]); setParams({}); setSearch({ mode, text: text.trim(), attempt: (search?.attempt || 0) + 1 });
  };
  const showLotCards = () => { resetFilters(); setCodeCursors([]); setText(''); setSearch(null); setParams({}); };
  const refreshLots = () => {
    if (lotPage.after) void queryClient.invalidateQueries({ queryKey: ['order-consultation-ongoing-lots', sector?.id, sector?.generation, null], exact: true, refetchType: 'all' });
    setLotNavigation({ scope: lotScope, after: null, previous: [] });
    if (!lotPage.after) ongoing.refetch();
  };
  const currentError = validTarget ? detail.error : options.error;
  const canSelect = Boolean(data?.found && snapshotMatchesTarget);
  const mutationNeedsSnapshot = snapshotInvalidation.scope === reconciliationScope && detail.dataUpdatedAt <= snapshotInvalidation.revision;
  const canExport = Boolean(canSelect && !exporting && !replacementBusy && !mutationNeedsSnapshot &&
    (kind !== 'general_lot' || (reconciliation.scope === reconciliationScope && reconciliation.readable)) && reconciliationData?.latest?.state !== 'applying' &&
    (!missingOnly || missingProjection?.snapshot));
  const canRequestReplacement = canExport && !data?.target?.production_closed && !detail.isFetching && !detail.isError
    && replacementPermission.data === true && !replacementPermission.isFetching;
  const openReplacement = ids => {
    if (!canRequestReplacement || !ids.length) return;
    const physicalIds = physicalActionRows(ids).map(row => row.id);
    if (!physicalIds.length || physicalIds.length > MAX_CONSULTATION_REPLACEMENTS) return;
    setPieceId(null); setReplacementFeedback(null); setReplacementReason('Peça faltante identificada na consulta');
    setReplacementIds(physicalIds);
  };
  const sendReplacements = async () => {
    if (!canRequestReplacement || replacementLock.current || !replacementIds.length) return;
    const scope = selectionScope;
    replacementLock.current = true; setReplacementBusy(true); setReplacementFeedback(null);
    try {
      const result = await requestConsultationReplacements({ sector, kind, targetId: id, pieceIds: replacementIds, reason: replacementReason });
      onReconciliationApplied();
      if (scope !== currentSelectionScope.current) return;
      setReplacementIds([]); setSelection({ scope, ids: [] });
      setReplacementFeedback({ message: `${number(result.requested_count)} reposição(ões) solicitada(s). ${number(result.existing_count)} já estava(m) em reposição e foi(ram) mantida(s). Confira o andamento em Reposição.` });
      if (kind === 'general_lot') setReconciliationRefresh(value => value + 1);
    } catch (error) {
      if (scope === currentSelectionScope.current) setReplacementFeedback({ error: true, message: error.message || 'Não foi possível solicitar reposição. Atualize antes de tentar novamente.' });
    } finally { replacementLock.current = false; setReplacementBusy(false); }
  };
  const refreshConsultation = () => {
    if (kind === 'general_lot') {
      setReconciliationRefresh(value => value + 1);
    }
    detail.refetch();
  };
  const documentInput = ids => {
    const input = { snapshot: consultationSnapshot, sector, filters: { category, status, population, measureSearch, descriptionSearch } };
    return ids === null ? input : buildSelectedConsultationInput(input, availableRows, ids);
  };
  const exportPdf = async (print, ids = null) => {
    if (!canExport || exportLock.current) return;
    const operationScope = selectionScope;
    exportLock.current = true; setExporting(true); setExportFeedback(null);
    try {
      const result = await exportOrderConsultationPdf(documentInput(ids), { print });
      if (operationScope !== currentSelectionScope.current) return;
      setExportFeedback({ message: `PDF A4 vertical com ${number(result.records)} registros ${ids === null ? 'do filtro' : 'selecionados'}. ${result.printed ? 'Aberto para impressão.' : print ? 'A janela de impressão foi bloqueada ou fechada. O PDF foi baixado para impressão.' : 'Download concluído.'}` });
    } catch (error) {
      if (operationScope === currentSelectionScope.current) setExportFeedback({ error: true, message: error?.message || 'Não foi possível gerar o PDF. Tente novamente.' });
    } finally { exportLock.current = false; setExporting(false); }
  };
  const exportLabels = async (print, ids = null, review = null) => {
    if (!canExport || exportLock.current) return;
    const operationScope = selectionScope;
    exportLock.current = true; setExporting(true); setExportFeedback(null);
    try {
      const labelRows = labelActionRows(ids);
      if (!labelRows.length) throw new Error('Não há produtos selecionados para emitir etiquetas.');
      const baseSnapshot = missingOnly ? missingProjection.snapshot : consultationSnapshot;
      const input = missingOnly
        ? { snapshot: { ...baseSnapshot, rows: labelRows }, sector, filters: { category: 'all', status: 'all', population } }
        : documentInput(ids);
      const start = ids === null ? Number(labelStart) : 1;
      const end = ids === null ? Number(labelEnd) : input.snapshot.rows.length;
      if (end - start + 1 > MAX_PIECE_LABELS) throw new Error(`Selecione até ${MAX_PIECE_LABELS} etiquetas por PDF. Nenhuma peça foi omitida ou impressa.`);
      const referenceRows = input.snapshot.rows.slice(start - 1, end).filter(row => row.is_documented_missing);
      if (referenceRows.length && review?.scope !== operationScope) {
        setReferenceLabelRequest({ print, ids, scope: operationScope, rows: referenceRows });
        return;
      }
      const result = await exportPieceLabels(input, { start, end, print, feedOrientation,
        ...(referenceRows.length ? { allowDocumentedReferences: true, referenceMeasurements: review.measurements } : {}) });
      if (operationScope !== currentSelectionScope.current) return;
      const pageFormat = result.pageFormat || pieceLabelPageFormat(feedOrientation);
      setExportFeedback({ message: `${number(result.records)} etiqueta(s) vetorial(is) de ${PIECE_LABEL_FORMAT.label}. ${result.printed ? `PDF aberto em nova aba, uma etiqueta por página de ${pageFormat.label}. No PDF, clique em Imprimir e escolha a Zebra, o papel correspondente e Tamanho real / 100%, sem rotação adicional.` : 'Download concluído.'}${result.warnings?.length ? ` Atenção: ${result.warnings.length} aviso(s) de desenho; foi usado esquema dimensional nas peças sem desenho disponível.` : ''}` });
    } catch (error) {
      if (operationScope === currentSelectionScope.current) setExportFeedback({ error: true, message: error?.message || 'Não foi possível gerar as etiquetas. Tente novamente.' });
    } finally { exportLock.current = false; setExporting(false); }
  };

  return <div className="mx-auto max-w-[1600px] space-y-5 p-4 pb-24 sm:p-6 lg:p-8" data-testid="order-consultation-page">
    <header className="flex flex-wrap items-center justify-between gap-4">
      <div className="flex items-center gap-3">
        <VisualIcon kind="pieces" category="product" className="size-12 rounded-2xl" iconClassName="size-6" />
        <div><h1 className="font-display text-xl font-bold sm:text-2xl">Consulta de Lotes e Pedidos</h1>
          <p className="mt-1 text-sm text-muted-foreground">Composição, peças especiais e pontos de atenção antes da produção.</p></div>
      </div>
      <div className="flex flex-wrap items-center gap-2"><Button asChild variant="outline" className="min-h-11"><Link to="/consulta-mobile">Consultar pelo celular / câmera</Link></Button><Badge variant="outline" className="rounded-lg px-3 py-1.5">{sector?.name || 'Selecione o setor'} · Consulta de lotes</Badge></div>
    </header>

    <section className="rounded-2xl border border-border/60 bg-card p-4 shadow-sm">
      <form onSubmit={submit} className="flex flex-col gap-3 sm:flex-row sm:items-end">
        <label className="space-y-1.5 text-xs font-semibold">Consultar por
          <select aria-label="Consultar por" value={mode} onChange={e => setMode(e.target.value)} className={`${selectClass} block w-full sm:w-64`}>
            <option value="lot">Lote / carga</option><option value="order">Pedido</option><option value="barcode">Código de barras / usinagem</option>
          </select>
        </label>
        <label className="min-w-0 flex-1 space-y-1.5 text-xs font-semibold">Número ou código
          <Input aria-label="Número ou código" value={text} onChange={e => setText(e.target.value)} maxLength={80}
            placeholder={mode === 'barcode' ? 'Rastreabilidade ou usinagem: código completo, incluindo zeros à esquerda' : validTarget ? 'Outro lote/pedido ou medidas da peça: 450x96x15x96' : 'Digite o número do lote ou pedido'} className="h-10 rounded-xl" />
        </label>
        <Button type="submit" disabled={!text.trim() || !sector?.id || options.isFetching} className="h-10 gap-2 rounded-xl"><Search className="h-4 w-4" />Consultar</Button>
      </form>
      {!showOngoingLots && <Button type="button" variant="ghost" size="sm" onClick={showLotCards} className="mt-3 gap-2 rounded-xl"><PackageSearch className="h-4 w-4" />Ver lotes em andamento</Button>}
      {validTarget && <QuickLotAccess options={ongoingData?.options || []}
        current={kind === 'general_lot' ? { kind, id, code: ongoingData?.options.find(lot => lot.id === id)?.code || (quickSelected?.scope === lotScope && quickSelected.id === id ? quickSelected.code : null) || data?.target?.code,
          context: data?.target?.description } : null}
        loading={ongoing.isFetching} error={ongoing.error} onChoose={choose} onRetry={() => ongoing.refetch()}/>}
      <p className="mt-3 flex items-start gap-2 text-xs leading-relaxed text-muted-foreground"><Info className="mt-0.5 h-3.5 w-3.5 shrink-0" />{mode==='barcode' ? 'Busca exata por rastreabilidade ou usinagem no setor selecionado. Se o código pertencer a várias peças, escolha a peça pela rastreabilidade e pelo pedido.' : 'A busca respeita o setor selecionado. Quando houver mais de um resultado, escolha o lote ou pedido correto abaixo.'}</p>
    </section>

    {currentError && <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-destructive/30 bg-destructive/5 p-4 text-sm">
      <p>{currentError.message}</p><Button variant="outline" onClick={() => validTarget ? detail.refetch() : options.refetch()}>Tentar novamente</Button>
    </div>}
    {selectedCompletionBatch && <ConsultationBatchCompletion key={`${completionScope}:${selectedCompletionBatch.id}`} context={sector} batch={selectedCompletionBatch}
      onClear={() => setCompletionSelection(null)} onCompleted={onReconciliationApplied} />}
    {!validTarget && options.isFetching && <p role="status" className="text-sm text-muted-foreground">Buscando no setor {sector?.name}…</p>}
    {!validTarget && search && !options.isError && options.data && <section className="space-y-3" aria-label="Resultados da busca">
      <h2 className="text-sm font-semibold">Resultados para “{search.text}”</h2>
      {options.data.options?.length ? <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">{options.data.options.map(option =>
        <div key={`${option.kind}:${option.id}`} className="min-w-0 rounded-2xl border border-border/60 bg-card p-4 shadow-sm"><button type="button" onClick={() => choose(option)} className="w-full text-left transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
          <span className="text-xs text-muted-foreground">{option.label}</span><span className="mt-1 flex items-center justify-between gap-2 text-lg font-bold">{option.code}<ArrowUpRight className="h-4 w-4 text-primary" /></span>
          {option.kind === 'piece' && <PieceSearchBarcode value={option.traceability_code} />}
          <span className="mt-1 block break-words text-xs text-muted-foreground">{option.context || 'Sem descrição complementar'}</span>
        </button>{option.kind==='general_lot' && <div className="mt-3"><ConsultationBatchCompletion context={sector} batch={{id:option.id,general_lot_code:option.code,file_name:option.context}} onSelect={selectCompletion} /></div>}</div>)}</div> : <div className="rounded-2xl border border-dashed border-border p-8 text-center text-sm text-muted-foreground">Nenhum resultado disponível neste setor. Confira o número e o tipo da busca.</div>}
      {search.mode==='barcode' && (codeCursors.length>0 || options.data.has_more) ? <div className="flex items-center justify-between gap-3 text-xs">
        <span>Página {codeCursors.length+1} de peças com este código exato</span>
        <div className="flex gap-2"><Button variant="outline" disabled={!codeCursors.length || options.isFetching} onClick={()=>{const after=codeCursors.at(-1);setCodeCursors(codeCursors.slice(0,-1));setSearch({...search,after});}}>Peças anteriores</Button>
          <Button variant="outline" disabled={!options.data.next_after || options.isFetching} onClick={()=>{setCodeCursors([...codeCursors,search.after||null]);setSearch({...search,after:options.data.next_after});}}>Próximas peças</Button></div>
      </div> : options.data.has_more && <p className="text-xs text-muted-foreground">Exibindo os primeiros 30 resultados. Digite mais números para restringir a busca.</p>}
    </section>}
    {showOngoingLots && <section className="space-y-3" aria-labelledby="ongoing-lots-heading" aria-busy={ongoing.isFetching}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div><h2 id="ongoing-lots-heading" className="text-base font-semibold">Lotes em andamento</h2><p className="mt-1 text-xs text-muted-foreground">Lotes carregados no PCP, incluindo os ainda não iniciados e bloqueados. Produções encerradas ficam disponíveis pelo atalho Consultar lote no Histórico do PCP.</p></div>
        <Button type="button" variant="outline" size="sm" disabled={!sector?.id || ongoing.isFetching} onClick={refreshLots} className="gap-2 rounded-xl"><RefreshCw className={cn('h-4 w-4', ongoing.isFetching && 'animate-spin')} />Atualizar lotes</Button>
      </div>
      {ongoing.isError && <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-destructive/30 bg-destructive/5 p-4 text-sm"><p>{ongoing.error.message}</p><Button variant="outline" onClick={() => ongoing.refetch()}>Tentar carregar lotes novamente</Button></div>}
      {ongoing.isFetching && <p role="status" className="text-sm text-muted-foreground">Carregando lotes do setor {sector?.name}…</p>}
      {ongoingData?.options?.length > 0 && <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">{ongoingData.options.map(option =>
        <div key={`${option.kind}:${option.id}`} className="rounded-2xl border border-border/60 bg-card p-4 shadow-sm"><button type="button" onClick={() => choose(option)} className="w-full text-left transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
          <span className="text-xs text-muted-foreground">{option.label}</span><span className="mt-2 flex items-center justify-between gap-3"><span className="break-all font-mono text-3xl font-extrabold leading-tight tracking-tight text-primary tabular-nums">{option.code}</span><ArrowUpRight className="h-4 w-4 shrink-0 text-primary" /></span>
          <span className="mt-1 block break-words text-xs text-muted-foreground">{option.context || 'Sem descrição complementar'}</span>
          <span className="mt-2 block text-xs text-muted-foreground">Criado em {new Date(option.created_at).toLocaleString('pt-BR')}</span>
        </button><div className="mt-3"><ConsultationBatchCompletion context={sector} batch={{id:option.id,general_lot_code:option.code,file_name:option.context}} onSelect={selectCompletion} /></div></div>)}</div>}
      {ongoingData && !ongoingData.options.length && !ongoing.isFetching && <div role="status" className="rounded-2xl border border-dashed border-border p-8 text-center text-sm text-muted-foreground"><PackageSearch className="mx-auto mb-3 h-9 w-9 opacity-50" /><p>{lotPage.previous.length ? 'Não há mais lotes em andamento nesta página. Volte à página anterior ou atualize a lista.' : 'Nenhum lote em andamento disponível neste setor.'}</p><p className="mt-2">Para produções encerradas, abra o Histórico do PCP e use Consultar lote.</p></div>}
      {(lotPage.previous.length > 0 || ongoingData?.has_more) && <div className="flex flex-wrap items-center justify-between gap-3 text-xs text-muted-foreground"><span>Página {lotPage.previous.length + 1} de lotes em andamento</span><div className="flex gap-2">
        <Button type="button" variant="outline" size="sm" disabled={!lotPage.previous.length || ongoing.isFetching} onClick={() => setLotNavigation({ scope: lotScope, after: lotPage.previous.at(-1), previous: lotPage.previous.slice(0, -1) })}><ChevronLeft className="mr-1 h-4 w-4" />Lotes anteriores</Button>
        <Button type="button" variant="outline" size="sm" disabled={!ongoingData?.next_after || ongoing.isFetching} onClick={() => setLotNavigation({ scope: lotScope, after: ongoingData.next_after, previous: [...lotPage.previous, lotPage.after] })}>Próximos lotes<ChevronRight className="ml-1 h-4 w-4" /></Button>
      </div></div>}
    </section>}
    {validTarget && detail.isPending && <p role="status" className="text-sm text-muted-foreground">Conferindo peças e classificações…</p>}
    {data?.found === false && <div role="status" className="rounded-xl border border-border p-6 text-sm">{data.production_closed ? <>A produção deste lote está encerrada. Consulte os dados pelo atalho no Histórico do PCP. <Link className="font-semibold text-primary underline" to={`/pcp?tab=history&historySearch=${encodeURIComponent(data.history_search || '')}`}>Abrir Histórico do PCP</Link></> : 'Registro não disponível no setor atual. Faça uma nova busca ou selecione o setor autorizado correspondente.'}</div>}
    {data?.found && data.target.production_closed && <section aria-label="Consulta de produção encerrada" className="rounded-xl border border-border bg-secondary/20 p-4 text-sm"><p className="font-semibold">Produção encerrada · consulta pelo PCP</p><p className="mt-1 text-muted-foreground">O lote continua cadastrado no PCP. Esta visualização preserva o encerramento e permite consultar peças, relatórios e etiquetas.</p><Link className="mt-2 inline-block font-semibold text-primary underline" to={`/pcp?tab=history&historySearch=${encodeURIComponent(data.target.code || '')}`}>Voltar ao Histórico do PCP</Link></section>}

    {validTarget && kind==='general_lot' && sector?.id && detail.data?.found !== false && <ExternalPackagingPanel key={`${sector.id}:${sector.generation}:${id}`} batchId={id} sectorId={sector.id} readOnly={detail.data?.found !== true || Boolean(detail.data?.target?.production_closed)} onApplied={onReconciliationApplied} onDataLoaded={onReconciliationLoaded} refreshToken={`${reconciliationRefresh}:${detail.dataUpdatedAt}`} />}
    {data?.found && summary && <>
      {data.target.completion_batches?.length > 0 && <section aria-label="Baixa sem arquivo dos lotes desta consulta" className="space-y-2 rounded-xl border border-border p-4">
        <p className="text-sm font-semibold">Lotes desta consulta</p><div className="flex flex-wrap gap-3">{data.target.completion_batches.map(batch => <div key={batch.id} className="flex flex-wrap items-center gap-2 text-sm"><span>Lote {batch.general_lot_code || batch.file_name}</span><ConsultationBatchCompletion context={sector} batch={batch} onSelect={selectCompletion} /></div>)}</div>
      </section>}
      {kind==='general_lot' && <section className="space-y-3 rounded-2xl border border-primary/25 bg-primary/5 p-4" aria-label="Visualização da consulta">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div><h3 className="text-sm font-semibold">{missingOnly ? 'Consulta das peças faltantes' : 'Consulta do lote completo'}</h3>
            <p className="mt-1 text-xs text-muted-foreground">{missingOnly ? 'Cards, categorias e relatório mostram todos os produtos e quantidades do CSV. Etiquetas e reposições usam os vínculos físicos comprovados com o PCP.' : 'Cards, categorias, relatório e etiquetas consideram a composição completa do lote.'}</p></div>
          <label className="space-y-1 text-xs font-semibold">Mostrar na consulta<select aria-label="Mostrar na consulta" value={consultationView} onChange={event => {
            setConsultationMode({ scope: reconciliationScope, value: event.target.value }); resetFilters(); setMissingExpanded(false);
          }} className={`${selectClass} ml-2`}>
            <option value="all">Lote completo</option><option value="missing" disabled={!missingSelection}>Faltantes do CSV</option>
          </select></label>
        </div>
        {!reconciliationData && <p role="status" className="text-xs text-muted-foreground">Conferindo o arquivo de faltantes antes de liberar a impressão…</p>}
        {missingOnly && missingSelection && <p className="text-xs text-muted-foreground">{missingSelection.state === 'preview' ? 'Prévia salva; baixas ainda não aplicadas.' : missingSelection.state === 'completed' ? 'Arquivo confirmado.' : 'Conciliação em processamento ou interrompida.'} Arquivo: <strong>{missingSelection.file_name}</strong> · <strong>{number(missingProjection?.documented ? missingSelection.declared_missing_quantity : missingSelection.missing_count)}</strong> faltantes no arquivo.</p>}
        {missingOnly && missingProjection?.documented && <p className="text-xs text-muted-foreground">Relação completa: {number(missingSelection.declared_missing_quantity)} peça(s) em {number(missingSelection.source_row_count)} registro(s) do arquivo. {number(printableRows.length)} etiqueta(s) disponíveis nos filtros atuais. Produtos sem vínculo físico geram etiquetas de identificação do CSV, após conferir os dados, com esquema ilustrativo.</p>}
        {missingOnly && missingProjection?.error && <p role="alert" className="text-sm text-destructive">{missingProjection.error}</p>}
        {missingOnly && missingProjection?.unavailableOriginals > 0 && <p role="alert" className="text-xs text-amber-800 dark:text-amber-300">{number(missingProjection.unavailableOriginals)} original(is) não está(ão) mais disponível(is) na composição ativa. Confira as reposições no fluxo de Reposição antes de etiquetar; nenhuma peça diferente foi incluída.</p>}
        {missingOnly && (Number(missingSelection?.conflict_count) > 0 || Number(missingSelection?.invalid_count) > 0) && <p role="alert" className="text-xs text-amber-800 dark:text-amber-300">Há pendências sem associação. Os cards e as etiquetas mostram somente os faltantes identificados; confira as divergências na conciliação.</p>}
      </section>}
      <section className="flex flex-wrap items-center justify-between gap-3">
        <div><h2 className="text-lg font-bold">{KIND_LABELS[data.target.kind]} <span className="font-mono">{data.target.code}</span></h2><p className="mt-1 break-words text-xs text-muted-foreground">{data.target.description}</p></div>
        <div className="flex flex-wrap items-center gap-3"><span className="text-xs text-muted-foreground">{detail.isFetching ? `Atualizando… · dados confirmados às ${new Date(data.as_of).toLocaleTimeString('pt-BR')}` : `Atualizado às ${new Date(data.as_of).toLocaleTimeString('pt-BR')}`}</span>
          <Button variant="outline" size="sm" disabled={!canExport} onClick={() => exportPdf(false)} className="gap-2 rounded-xl"><FileDown className="h-4 w-4" />Baixar PDF</Button>
          <Button variant="outline" size="sm" disabled={!canExport} onClick={() => exportPdf(true)} className="gap-2 rounded-xl"><Printer className="h-4 w-4" />Imprimir PDF</Button>
          <Button variant="outline" size="sm" disabled={!canExport || !printableRows.length || population === 'replacement'} onClick={() => { setLabelStart('1'); setLabelEnd(String(Math.min(200, printableRows.length))); setExportFeedback(null); setLabelsOpen(true); }} className="gap-2 rounded-xl"><Printer className="h-4 w-4" />Etiquetas {PIECE_LABEL_FORMAT.label}</Button>
          <Button variant="outline" size="sm" disabled={detail.isFetching || exporting} onClick={refreshConsultation} className="gap-2 rounded-xl"><RefreshCw className={cn('h-4 w-4', detail.isFetching && 'animate-spin')} />Atualizar</Button></div>
      </section>
      {kind==='piece' && <div role="status" className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-primary/30 bg-primary/5 p-4 text-sm">
        <p>Consulta restrita à peça localizada. Pedido <strong>{detail.data.rows[0]?.order_number || 'Não informado'}</strong> · Usinagem <strong className="font-mono">{pieceMachiningText(detail.data.rows[0]) || 'Não informada'}</strong>.</p>
        {isConsultationTarget('order',data.target.order_id) && <Link className="font-semibold text-primary underline" to={`?kind=order&id=${data.target.order_id}${fromPcp ? '&source=pcp' : ''}`}>Ver pedido completo</Link>}
      </div>}
      {exporting && <p role="status" className="text-xs text-muted-foreground">Gerando documento com as peças solicitadas…</p>}
      {mutationNeedsSnapshot && <p role="status" className="text-xs text-muted-foreground">Conferindo a composição após a alteração confirmada antes de liberar documentos e novos envios…</p>}
      {detail.isError && <p role="status" className="text-xs text-muted-foreground">A atualização falhou. A consulta e os documentos usam os últimos dados completos confirmados, com o horário indicado acima.</p>}
      {population === 'replacement' && <p className="text-xs text-muted-foreground">Para etiquetar reposições, use o <Link to="/reposicao" className="font-medium underline">fluxo de Reposição</Link>, que registra a via e o motivo de reimpressão.</p>}
      {exportFeedback && <p role={exportFeedback.error ? 'alert' : 'status'} className={cn('text-xs', exportFeedback.error ? 'text-destructive' : 'text-muted-foreground')}>{exportFeedback.message}</p>}
      <div className="flex flex-wrap items-center gap-3">
        <label className="flex items-center gap-2 text-xs font-medium">Composição
          <select aria-label="Composição" value={population} disabled={kind==='piece'} onChange={e => { setPopulation(e.target.value); setCategory('all'); setStatus('all'); setPage(1); setPieceId(null); }} className={selectClass}>
            <option value="original">{missingOnly && missingProjection?.documented ? 'Produtos do CSV' : 'Peças originais'} ({number(summary.original_quantity)})</option><option value="replacement">Reposições ({number(summary.replacement_quantity)})</option>
          </select>
        </label>
        <p className="text-xs text-muted-foreground">Reposições separadas da composição original. Retrabalho não cria uma nova peça nesta contagem.</p>
      </div>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Metric kind="pieces" label={kind==='piece' ? 'Peça localizada' : missingOnly ? population === 'original' ? 'Peças faltantes do CSV' : 'Reposições dos faltantes' : population === 'original' ? 'Peças do pedido / lote' : 'Peças de reposição'} value={summary.quantity} note={`${number(summary.records)} ${missingOnly && missingProjection?.documented ? 'registros do arquivo completo' : 'registros ativos' + (missingOnly ? ' associados ao arquivo' : '')}`} onClick={() => applyCategory('all')} />
        <Metric kind="special" label="Peças especiais" value={summary.special_quantity} highlight={summary.special_quantity>0} note="Sem duplicar múltiplas categorias" onClick={() => applyCategory('special')} />
        <Metric kind="pending" label="Especiais não concluídas" value={summary.special_pending_quantity} highlight={summary.special_pending_quantity>0} note="Inclui bloqueios e roteiro a revisar" onClick={() => applyCategory('special', 'pending')} />
        <Metric kind="review" label="Dados a revisar" value={summary.review_records} note="Quantidade de registros com atenção" onClick={() => applyCategory('all', 'review')} />
      </div>
      {summary.invalid_quantity_records > 0 && <p role="alert" className="rounded-xl border border-amber-500/30 bg-amber-500/5 p-3 text-sm">Existem registros sem quantidade válida. Os totais em peças não incluem essas quantidades; confira “Dados a revisar”.</p>}
      {data.target.archived && <p role="status" className="rounded-xl border border-border p-3 text-sm">Este lote possui detalhes arquivados. A consulta mostra somente as peças ativas disponíveis, não o total histórico arquivado.</p>}
      {kind!=='piece' && <section className="space-y-3" aria-label="Destaques de peças especiais">
        <div className="flex flex-wrap items-center justify-between gap-2"><h3 className="text-sm font-semibold">Peças que merecem atenção</h3><button type="button" onClick={() => applyCategory('all')} className="text-xs font-semibold text-primary underline-offset-4 hover:underline">Limpar filtros</button></div>
        <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-4">{CONSULTATION_CATEGORIES.map(([code,label]) => <button type="button" key={code} aria-pressed={category===code} aria-label={`${label} ${number(summary.categories?.[code])}`} aria-describedby={CONSULTATION_PACKAGING[code] ? `packaging-${code}` : undefined}
          onClick={() => applyCategory(code)} className={cn('rounded-2xl border bg-card p-4 text-left shadow-sm transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring', category===code ? 'border-primary ring-1 ring-primary/30' : summary.categories?.[code]>0 ? 'border-primary/40 bg-primary/5 hover:border-primary/60' : 'border-border/60 hover:border-primary/40')}>
          <VisualIcon kind={code} category="product" className="mb-3" />
          <span className="block text-xs font-medium text-muted-foreground">{label}</span><span className={cn('mt-1 block text-2xl font-extrabold',summary.categories?.[code]>0 && 'text-primary')}>{number(summary.categories?.[code])}</span>
          {CONSULTATION_PACKAGING[code] && <span id={`packaging-${code}`} className="mt-2 flex items-start gap-1.5 text-[11px] font-medium"><VisualIcon kind={CONSULTATION_PACKAGING[code].code} category="product" className="size-5 rounded-md" iconClassName="size-3" /><span>{CONSULTATION_PACKAGING[code].label}</span></span>}
          {code==='large' && <span className="mt-2 block text-[11px] text-muted-foreground">Comprimento e largura</span>}
        </button>)}</div>
        <p className="text-xs leading-relaxed text-muted-foreground">Categorias podem se sobrepor; o total de especiais conta cada peça uma vez. “Dimensões &gt; 1.200 mm” exige comprimento <strong>e</strong> largura acima de 1.200 mm. Os produtos especiais e as peças manuais ou com Marcenaria no cadastro/roteiro compõem “Marcenaria especial”. Mão amiga e tamanho acima do limite, isoladamente, não indicam Marcenaria. Componentes não equivalem a conjuntos montados.</p>
      </section>}
      <section ref={resultRef} tabIndex={-1} aria-labelledby="consultation-results-heading" className="scroll-mt-28 overflow-hidden rounded-2xl border border-border/60 bg-card shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border/60 p-4">
          <div><h3 id="consultation-results-heading" className="text-sm font-semibold">Relação de peças{category!=='all' ? ` · ${category==='special' ? 'Especiais' : CATEGORY_LABELS[category]}` : ''}</h3><p aria-live="polite" aria-atomic="true" className="mt-1 text-xs text-muted-foreground">{number(data.filtered_quantity)} {data.filtered_quantity===1 ? 'peça' : 'peças'} · {number(data.filtered_records)} {data.filtered_records===1 ? 'registro' : 'registros'} no filtro</p><p className="mt-1 text-[11px] text-muted-foreground">Exibindo {data.filtered_records ? number((data.page-1)*data.page_size+1) : '0'}–{number(Math.min(data.page*data.page_size,data.filtered_records))} de {number(data.filtered_records)} registros · Situação: {status==='all' ? 'Todas' : status==='pending' ? 'Não concluídas' : status==='review' ? 'Dados a revisar' : STATE_LABELS[status]}</p></div>
          {(category!=='all' || status!=='all') && <Button variant="ghost" size="sm" onClick={() => applyCategory('all')}>Ver todas as peças</Button>}
          <label className="flex items-center gap-2 text-xs">Situação<select aria-label="Situação" value={status} onChange={e => applyStatus(e.target.value)} className={selectClass}>
            <option value="all">Todas</option><option value="pending">Não concluídas</option><option value="completed">Concluídas</option><option value="blocked">Bloqueadas</option><option value="review">Dados a revisar</option>
          </select></label>
        </div>
        <section className="rounded-2xl border border-border bg-card p-4" aria-label="Busca de peças">
      <label htmlFor="consultation-piece-search" className="text-sm font-semibold">Buscar peças por descrição ou medidas</label>
      <div className="mt-2 flex gap-2"><Input id="consultation-piece-search" aria-label="Buscar peças por descrição ou medidas" aria-describedby="consultation-piece-help" type="search" maxLength={200} placeholder="Ex.: painel, pra inf dir ou 500x150,75" value={pieceSearch} aria-invalid={measureSearch.trim() && parsePieceMeasureSearch(measureSearch) === null ? true : undefined} onChange={event => applyPieceSearch(event.target.value)} className="min-w-0 rounded-xl" />
        {pieceSearch && <Button type="button" variant="outline" onClick={() => applyPieceSearch('')}>Limpar busca</Button>}</div>
      <p id="consultation-piece-help" className="mt-2 text-xs text-muted-foreground">Os resultados atualizam enquanto você digita. Combine descrição e medidas, como painel 500x150.75x150,75mm. Aceita x, ×, espaços, mm e decimais com ponto ou vírgula. A busca acompanha o filtro do PDF.</p>
        </section>

        <div aria-label="Seleção de peças" className="space-y-3 border-b border-border/60 bg-secondary/10 p-4">
          <div className="flex flex-wrap items-center gap-3">
            <p role="status" className="text-sm font-semibold">{number(selectedIds.length)} item(ns) selecionado(s)</p>{missingOnly && missingProjection?.documented && <p className="text-xs text-muted-foreground">Etiquetas: {number(selectedLabelRows.length)}. Peças físicas disponíveis para reposição: {number(selectedPhysicalRows.length)}.</p>}
            <Button variant="outline" size="sm" disabled={!canSelect || !rows.length} onClick={() => changeSelection(rows.map(row => row.id), !pageSelected)}>{pageSelected ? 'Desmarcar página' : 'Selecionar página'}</Button>
            <Button variant="outline" size="sm" disabled={!canSelect || !availableRows.length} onClick={() => changeSelection(availableRows.map(row => row.id), true)}>Selecionar todos do filtro</Button>
            <Button variant="ghost" size="sm" disabled={!canSelect || !selectedIds.length} onClick={() => setSelection({ scope: selectionScope, ids: [] })}>Limpar seleção</Button>
          </div>
          <div className="flex flex-wrap gap-2">
            {replacementPermission.data === true && <Button variant="outline" size="sm" className="gap-2 rounded-xl" disabled={!canRequestReplacement || !selectedPhysicalRows.length || selectedPhysicalRows.length > MAX_CONSULTATION_REPLACEMENTS} onClick={() => openReplacement(selectedIds)}><RotateCcw className="h-4 w-4" />Enviar seleção para reposição</Button>}
            <Button size="sm" className="gap-2 rounded-xl" disabled={!canExport || !selectedLabelRows.length || selectedLabelRows.length > MAX_PIECE_LABELS || population === 'replacement'} onClick={() => exportLabels(true, selectedIds)}><Printer className="h-4 w-4" />Imprimir etiquetas selecionadas</Button>
            <Button variant="outline" size="sm" className="gap-2 rounded-xl" disabled={!canExport || !selectedLabelRows.length || selectedLabelRows.length > MAX_PIECE_LABELS || population === 'replacement'} onClick={() => exportLabels(false, selectedIds)}><FileDown className="h-4 w-4" />Baixar etiquetas selecionadas</Button>
            <Button variant="outline" size="sm" className="gap-2 rounded-xl" disabled={!canExport || !selectedIds.length} onClick={() => exportPdf(false, selectedIds)}><FileDown className="h-4 w-4" />Relatório PDF da seleção</Button>
            <Button variant="outline" size="sm" className="gap-2 rounded-xl" disabled={!canExport || !selectedIds.length} onClick={() => exportPdf(true, selectedIds)}><Printer className="h-4 w-4" />Imprimir PDF da seleção</Button>
          </div>
          {replacementPermission.isError && <p role="alert" className="text-xs text-destructive">{replacementPermission.error.message}</p>}
          {replacementFeedback && !replacementIds.length && <p role={replacementFeedback.error ? 'alert' : 'status'} className={cn('text-sm', replacementFeedback.error ? 'text-destructive' : 'text-emerald-700 dark:text-emerald-300')}>{replacementFeedback.message} {!replacementFeedback.error && <Link to="/reposicao" className="underline">Abrir Reposição</Link>}</p>}
          {replacementPermission.data === true && <p className="text-xs text-muted-foreground">Reposição: até {MAX_CONSULTATION_REPLACEMENTS} peças por envio. Solicitações abertas são mantidas. Ao aplicar um novo CSV de faltantes deste lote, as peças presentes continuam em reposição e as ausentes são concluídas, com histórico.</p>}
          <p className="text-xs text-muted-foreground">Marque itens específicos, inclusive em páginas diferentes. Selecionar todos inclui também os resultados recolhidos. A seleção é limpa ao trocar de lote, pedido, setor, arquivo ou filtro. Etiquetas: {PIECE_LABEL_FORMAT.label}, até {MAX_PIECE_LABELS} por PDF, uma por página em sequência. Relatório: A4 vertical.</p>
          <LabelFeedChoice value={feedOrientation} onChange={setFeedOrientation} disabled={exporting} />
          {selectedLabelRows.length > MAX_PIECE_LABELS && <p role="alert" className="text-xs text-amber-700 dark:text-amber-300">Há mais de {MAX_PIECE_LABELS} itens selecionados. Reduza a seleção para etiquetas; o relatório PDF continua disponível.</p>}
        </div>
        <div className="md:overflow-x-auto"><table className="block w-full text-left text-sm md:table md:min-w-[820px]">
          <thead className="hidden bg-secondary/40 text-xs text-muted-foreground md:table-header-group"><tr><th scope="col" className="px-4 py-3"><input type="checkbox" aria-label="Selecionar peças desta página" checked={pageSelected} disabled={!canSelect || !rows.length} onChange={e => changeSelection(rows.map(row => row.id), e.target.checked)} className="h-4 w-4 accent-primary" /></th>{['Pedido / Rastreabilidade','Peça / Ambiente','Medidas (mm)','Destaques','Situação',''].map((heading,index) => <th scope="col" key={index} className="px-4 py-3 font-medium">{heading || <span className="sr-only">Detalhes</span>}</th>)}</tr></thead>
          <tbody className="block divide-y divide-border/50 md:table-row-group">{rows.map(piece => <tr key={piece.id} className={cn('grid grid-cols-2 py-3 hover:bg-secondary/20 md:table-row md:py-0',piece.classification.categories.length>0 && 'bg-primary/5')}>
            <td className="col-span-2 block px-4 py-2 md:table-cell md:py-3"><label className="inline-flex items-center gap-2 text-xs"><input type="checkbox" aria-label={`Selecionar peça ${piece.is_documented_missing ? `${piece.source_item_code || 'CSV'} · linha ${piece.source_row}` : piece.traceability_code || piece.id}`} checked={selectedSet.has(piece.id)} disabled={!canSelect} onChange={e => changeSelection([piece.id], e.target.checked)} className="h-4 w-4 accent-primary" /><span className="md:sr-only">Selecionar peça</span></label></td>
            <td className="col-span-2 block min-w-0 px-4 py-2 md:table-cell md:py-3"><PieceIdentity piece={piece} /></td>
            <td className="col-span-2 block min-w-0 px-4 py-2 md:table-cell md:max-w-sm md:py-3"><p className="break-words font-medium md:line-clamp-2" title={piece.piece_name}>{piece.piece_name || piece.description || 'Sem descrição'}</p><p className="mt-1 text-xs text-muted-foreground">{piece.environment || 'Ambiente não informado'}</p>{piece.is_documented_missing && <p className="mt-1 break-words text-xs text-muted-foreground">Item: {piece.source_item_code || 'Não informado'} · Cliente: {piece.source_customer || 'Não informado'} · {piece.source_file_name}, linha {piece.source_row}</p>}</td>
            <td className="block px-4 py-2 text-xs md:table-cell md:whitespace-nowrap md:py-3">{formatConsultationMeasures(piece)}<p className="mt-1 text-muted-foreground">Qtd.: {piece.quantity ?? '—'}</p></td>
            <td className="block min-w-0 px-4 py-2 md:table-cell md:max-w-xs md:py-3"><PieceTags piece={piece} /></td>
            <td className="block px-4 py-2 md:table-cell md:py-3"><Badge variant="outline" className={cn('whitespace-nowrap',piece.progress.state==='blocked' && 'border-destructive/30 text-destructive',piece.progress.state==='completed' && 'border-emerald-500/30 text-emerald-700 dark:text-emerald-300')}>{piece.is_documented_missing ? 'Faltante informado no CSV' : STATE_LABELS[piece.progress.state]}</Badge></td>
            <td className="block px-4 py-2 text-right md:table-cell md:py-3 md:text-left"><Button variant="ghost" size="sm" aria-label={`Ver detalhes da peça ${piece.is_documented_missing ? `${piece.source_item_code || 'CSV'} · linha ${piece.source_row}` : piece.traceability_code || piece.id}`} onClick={() => { setPieceId(piece.id); setExportFeedback(null); }}>Detalhes<ArrowUpRight className="ml-1 h-3.5 w-3.5" /></Button></td>
          </tr>)}</tbody>
        </table></div>
        {!rows.length && <p role="status" className="p-8 text-center text-sm text-muted-foreground">Nenhuma peça ativa neste filtro. Os totais acima consideram toda a composição selecionada.</p>}
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border/60 p-4 text-xs text-muted-foreground"><span>{missingOnly && !missingExpanded ? `Mostrando o início: ${number(rows.length)} de ${number(data.filtered_records)} registros` : `Página ${data.page} de ${pageCount}`}</span>
          {missingOnly && data.filtered_records > 3 && <Button variant="outline" size="sm" aria-expanded={missingExpanded} onClick={() => { setMissingExpanded(value => !value); setPage(1); setPieceId(null); }}>{missingExpanded ? 'Recolher produtos' : 'Ver mais produtos'}</Button>}
          {(!missingOnly || missingExpanded) && <div className="flex gap-2"><Button variant="outline" size="sm" disabled={data.page<=1 || !canSelect} onClick={() => { setPage(data.page-1); setPieceId(null); }}><ChevronLeft className="mr-1 h-4 w-4" />Anterior</Button><Button variant="outline" size="sm" disabled={data.page>=pageCount || !canSelect} onClick={() => { setPage(data.page+1); setPieceId(null); }}>Próxima<ChevronRight className="ml-1 h-4 w-4" /></Button></div>}
        </div>
      </section>
      <p className="text-xs leading-relaxed text-muted-foreground">Conclusão produtiva considera o roteiro aplicável anterior à embalagem/expedição, módulos atualmente fora da operação. Não significa que o pedido foi entregue. Use Atualizar para conferir novas movimentações. Totais só são exibidos após a leitura completa da composição selecionada.</p>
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
        <DialogHeader><DialogTitle>Etiquetas {PIECE_LABEL_FORMAT.label}</DialogTitle><DialogDescription>PDF no tamanho físico da etiqueta, com Pedido e Lote em destaque, dados reais da peça, códigos vetoriais de usinagem e rastreabilidade e desenho ou esquema dimensional.</DialogDescription></DialogHeader>
        <p className="text-sm">{number(printableRows.length)} etiqueta(s) disponíveis nos filtros atuais. Produtos do CSV sem vínculo físico passam por revisão e usam esquema ilustrativo, sem código de coleta.</p>
        <div className="grid grid-cols-2 gap-4">
          <label className="space-y-2 text-sm font-medium">Primeira etiqueta<Input aria-label="Primeira etiqueta" type="number" min="1" max={printableRows.length || 1} value={labelStart} disabled={exporting} onChange={e => setLabelStart(e.target.value)} /></label>
          <label className="space-y-2 text-sm font-medium">Última etiqueta<Input aria-label="Última etiqueta" type="number" min={labelStart || 1} max={printableRows.length || 1} value={labelEnd} disabled={exporting} onChange={e => setLabelEnd(e.target.value)} /></label>
        </div>
        <LabelFeedChoice value={feedOrientation} onChange={setFeedOrientation} disabled={exporting} />
        <p className="text-xs leading-relaxed text-muted-foreground">Até {MAX_PIECE_LABELS} etiquetas por PDF, uma por página de {pieceLabelPageFormat(feedOrientation).label}. O PDF informa o tamanho e solicita impressão sem escala. No visualizador, escolha a Zebra, o mesmo tamanho de papel e Tamanho real / 100%, sem Ajustar à página nem rotação adicional. O navegador não identifica o rolo nem altera o cadastro de papel da impressora. O esquema dimensional é proporcional e não substitui o desenho técnico.</p>
        {exporting && <p role="status" className="text-sm">Gerando etiquetas vetoriais…</p>}
        {exportFeedback && <p role={exportFeedback.error ? 'alert' : 'status'} className={cn('text-sm', exportFeedback.error ? 'text-destructive' : 'text-emerald-700 dark:text-emerald-300')}>{exportFeedback.message}</p>}
        <DialogFooter><Button variant="outline" disabled={!canExport} onClick={() => exportLabels(false)}>Baixar etiquetas</Button><Button disabled={!canExport} onClick={() => exportLabels(true)}>Imprimir etiquetas</Button></DialogFooter>
      </DialogContent>
    </Dialog>
    <Dialog open={Boolean(selectedPiece)} onOpenChange={open => { if (!open) setPieceId(null); }}>
      <DialogContent className="flex max-h-[calc(100dvh-2rem)] max-w-[1120px] flex-col gap-3 overflow-hidden p-4 sm:p-5">
        <DialogHeader className="shrink-0 pr-8 text-left"><DialogTitle>Detalhes da peça</DialogTitle><DialogDescription>Identificação, origem dos destaques e roteiro produtivo.</DialogDescription></DialogHeader>
        {selectedPiece && <>
          <div className="min-h-0 space-y-3 overflow-y-auto overscroll-contain pr-1" data-testid="piece-details-content">
            <div className="space-y-3 rounded-xl border border-border/60 bg-secondary/20 p-3">
              <PieceIdentity piece={selectedPiece} horizontal showLot />
              <div className="flex flex-wrap items-start justify-between gap-2"><h3 className="min-w-0 flex-1 basis-72 break-words text-sm font-semibold">{selectedPiece.piece_name}</h3><PieceTags piece={selectedPiece} /></div>
              {selectedPiece.is_documented_missing && <p className="text-xs">Arquivo: <strong>{selectedPiece.source_file_name}</strong> · Linha {selectedPiece.source_row} · Item: <strong>{selectedPiece.source_item_code || 'Não informado'}</strong> · Cliente: <strong>{selectedPiece.source_customer || 'Não informado'}</strong></p>}
              {sourceOrderPiece && <Link className="text-sm font-medium text-primary underline" to={`/consulta-pedidos?kind=order&id=${encodeURIComponent(sourceOrderPiece.production_order_id)}&source=pcp`}>Consultar componentes do pedido {selectedPiece.order_number} no PCP</Link>}
            </div>
            <div className="grid gap-3 md:grid-cols-2">
              <div className="min-w-0 space-y-3">
                {drawingPiece ? <PieceDrawingPreview key={`${sector?.id}:${sector?.generation}:${drawingPiece.id}:${drawingPiece.pcp_import_batch_id}:${drawingPiece.traceability_code}`} piece={drawingPiece} sector={sector} />
                  : <section className="rounded-xl border border-border/60 p-3 text-sm"><h4 className="font-semibold">Produto informado no CSV</h4><p className="mt-2 text-muted-foreground">O arquivo documenta este produto como faltante. Não há desenho de uma peça física única vinculado a este registro.</p>{detailPhysicalRows.length > 0 && <ul className="mt-2 space-y-2">{detailPhysicalRows.map(component => <li key={component.id}><Link className="text-primary underline" to={`/consulta-pedidos?kind=piece&id=${encodeURIComponent(component.id)}&source=pcp`}>{component.traceability_code || component.piece_name} · conferir componente do PCP</Link></li>)}</ul>}</section>}
                <dl className="grid grid-cols-2 gap-x-4 gap-y-3 rounded-xl border border-border/60 p-3 text-sm sm:grid-cols-3">{[
                  ['Quantidade',selectedPiece.quantity],['Tipo',selectedPiece.is_documented_missing ? 'Produto informado no CSV' : selectedPiece.is_replacement ? 'Reposição' : 'Original'],
                  ['Medidas',formatConsultationMeasures(selectedPiece)],
                  ['Ambiente',selectedPiece.environment],
                ].map(([label,value]) => <div key={label} className={['Ambiente','Medidas'].includes(label) ? 'col-span-2 sm:col-span-3' : 'min-w-0'}><dt className="text-xs text-muted-foreground">{label}</dt><dd className="mt-0.5 break-words font-medium">{value ?? '—'}</dd></div>)}</dl>
                <section className="rounded-xl border border-border/60 p-3"><h4 className="text-sm font-semibold">Material informado</h4><p className="mt-1 break-words text-sm">{selectedPiece.material || 'Não informado'}</p><p className="mt-2 text-sm"><span className="text-muted-foreground">Cor / padrão: </span><strong>{selectedAppearance?.color || 'Não informada'}</strong></p><p className="mt-1 text-xs text-muted-foreground">Medidas no texto do material não são usadas como dimensões da peça.</p></section>
                {selectedPiece.classification.packaging && <section aria-label="Orientação de embalagem" className="rounded-xl border border-border/60 bg-secondary/20 p-3"><div className="flex items-center gap-2"><VisualIcon kind={selectedPiece.classification.packaging.code} category="product" className="size-7 rounded-lg" /><h4 className="text-sm font-semibold">{selectedPiece.classification.packaging.label}</h4></div><p className="mt-1 text-sm text-muted-foreground">{selectedPiece.classification.packaging.detail}</p></section>}
              </div>
              <div className="min-w-0 space-y-3">
                <section className="rounded-xl border border-border/60 bg-secondary/20 p-3"><div className="flex flex-wrap items-center justify-between gap-2"><h4 className="text-sm font-semibold">Roteiro e situação</h4><Badge variant="outline">{selectedPiece.is_documented_missing ? 'Faltante informado no CSV' : STATE_LABELS[selectedPiece.progress.state]}</Badge></div><div className="mt-2 flex flex-wrap gap-2">{selectedPiece.progress.required_steps.map(step => <Badge key={step} variant="outline" className={cn(!selectedPiece.progress.pending_steps.includes(step) && 'border-emerald-500/30 text-emerald-700 dark:text-emerald-300')}>{STAGE_LABELS[step] || step} · {selectedPiece.progress.pending_steps.includes(step) ? 'Pendente' : 'Concluída'}</Badge>)}</div>{selectedPiece.is_blocked && <p className="mt-2 text-sm text-destructive">{selectedPiece.block_reason || 'Peça bloqueada'}</p>}</section>
                {selectedPiece.is_documented_missing && !selectedPiece.physical_identity_available ? <section className="rounded-xl border border-border/60 p-3 text-sm"><h4 className="font-semibold">Item informado no CSV</h4><p className="mt-2 break-all font-mono">{selectedPiece.source_item_code || 'Não informado'}</p><p className="mt-2 text-xs text-muted-foreground">Sem código de rastreabilidade ou programa de usinagem de uma peça física comprovada.</p></section> : <PieceIdentificationCodes piece={selectedPiece} />}
                <section className="rounded-xl border border-border/60 p-3"><h4 className="text-sm font-semibold">Por que esta peça foi destacada?</h4><div className="mt-2 space-y-2">{selectedPiece.classification.reasons.map((reason,index) => <div key={index} className="rounded-lg bg-secondary/30 p-2 text-xs"><p className="font-semibold">{CATEGORY_LABELS[reason.category]}</p><p className="mt-1 text-muted-foreground">{reason.detail}</p><p className="mt-1 text-muted-foreground">Origem: {reason.source} · Regra v{selectedPiece.classification.version}</p></div>)}
                  {!selectedPiece.classification.reasons.length && <p className="text-sm text-muted-foreground">Nenhuma regra especial identificada no nome, descrição ou dimensões disponíveis.</p>}</div></section>
                {selectedPiece.needs_review && <section className="rounded-xl border border-amber-500/30 bg-amber-500/5 p-3"><h4 className="flex items-center gap-2 text-sm font-semibold"><AlertTriangle className="h-4 w-4" />Dados a revisar</h4>{selectedPiece.classification.review_reasons.map(reason => <p key={reason} className="mt-1 text-xs">{reason}</p>)}{selectedPiece.progress.state==='unknown' && <p className="mt-1 text-xs">Roteiro não definido: conclusão não presumida.</p>}{!(selectedPiece.quantity>0) && <p className="mt-1 text-xs">Quantidade ausente/inválida: não incluída nos totais em peças.</p>}<p className="mt-2 text-xs text-muted-foreground">Esta tela não altera o cadastro. Corrija a informação na origem/PCP e consulte novamente.</p></section>}
              </div>
            </div>
          </div>
          {exportFeedback && <p role={exportFeedback.error ? 'alert' : 'status'} className={cn('shrink-0 text-xs', exportFeedback.error ? 'text-destructive' : 'text-muted-foreground')}>{exportFeedback.message}</p>}
          {selectedPiece.is_replacement && <p className="shrink-0 text-xs text-muted-foreground">A etiqueta de reposição deve ser emitida no fluxo de Reposição, com registro da via e do motivo. O relatório PDF da peça está disponível.</p>}
          <DialogFooter className="shrink-0 flex-wrap gap-2 border-t border-border/60 pt-3 sm:space-x-0">
            {replacementPermission.data === true && <Button variant="outline" disabled={!canRequestReplacement || !detailPhysicalRows.length} onClick={() => openReplacement([selectedPiece.id])} className="gap-2 rounded-xl"><RotateCcw className="h-4 w-4" />Enviar peça para reposição</Button>}
            <Button disabled={!canExport || selectedPiece.is_replacement || !labelActionRows([selectedPiece.id]).length} onClick={() => exportLabels(true, [selectedPiece.id])} className="gap-2 rounded-xl"><Printer className="h-4 w-4" />Imprimir etiqueta</Button>
            <Button variant="outline" disabled={!canExport} onClick={() => exportPdf(false, [selectedPiece.id])} className="gap-2 rounded-xl"><FileDown className="h-4 w-4" />Relatório PDF da peça</Button>
            <Button variant="outline" disabled={!canExport} onClick={() => exportPdf(true, [selectedPiece.id])} className="gap-2 rounded-xl"><Printer className="h-4 w-4" />Imprimir relatório da peça</Button>
            <DialogClose asChild><Button variant="outline" className="rounded-xl">Fechar detalhes</Button></DialogClose>
            {(!selectedPiece.is_documented_missing || selectedPiece.physical_identity_available) && <Button asChild variant="outline" className="gap-2 rounded-xl"><Link to={`/rastreabilidade?tab=search&q=${encodeURIComponent(selectedPiece.traceability_code || selectedPiece.order_number || '')}`}>Abrir na Rastreabilidade<ArrowUpRight className="h-4 w-4" /></Link></Button>}
          </DialogFooter>
        </>}
      </DialogContent>
    </Dialog>
    {referenceLabelRequest?.scope === selectionScope && <DocumentedLabelReview key={`${selectionScope}:${referenceLabelRequest.ids?.join(',') || 'interval'}`} request={referenceLabelRequest} onClose={() => setReferenceLabelRequest(null)} onGenerate={measurements => {
      const request = referenceLabelRequest; setReferenceLabelRequest(null);
      exportLabels(request.print, request.ids, { scope: request.scope, measurements });
    }} />}
  </div>;
}
function LabelFeedChoice({ value, onChange, disabled }) {
  return <label className="block space-y-1 text-xs font-medium">Sentido do rolo na Zebra
    <select aria-label="Sentido do rolo na Zebra" value={value} disabled={disabled} onChange={event => onChange(event.target.value)} className={`${selectClass} block w-full sm:w-auto`}>
      <option value="wide">105 mm de largura × 90 mm de avanço</option><option value="tall">90 mm de largura × 105 mm de avanço · girar conteúdo</option>
    </select>
  </label>;
}
function Metric({kind,label,value,note,onClick,highlight=false}) {
  return <button type="button" onClick={onClick} className={cn('rounded-2xl border bg-card p-4 text-left shadow-sm transition hover:border-primary/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',highlight ? 'border-primary/40 bg-primary/5' : 'border-border/60')}><VisualIcon kind={kind} category="product" className="mb-3" /><span className="text-xs font-medium text-muted-foreground">{label}</span><span className={cn('mt-2 block text-3xl font-extrabold tracking-tight',highlight && 'text-primary')}>{number(value)}</span><span className="mt-2 block text-[11px] leading-relaxed text-muted-foreground">{note}</span></button>;
}
function PieceTags({piece}) {
  return <div className="flex flex-wrap gap-1.5">{piece.classification.categories.map(tag => <Badge key={tag} variant="outline" className="gap-1 border-primary/30 bg-primary/10 text-[10px] text-primary"><VisualIcon kind={tag} category="product" className="size-5 rounded-md" iconClassName="size-3" />{CATEGORY_LABELS[tag] || tag}</Badge>)}{piece.classification.packaging && <Badge variant="outline" className="max-w-full items-start gap-1 whitespace-normal text-[10px]"><VisualIcon kind={piece.classification.packaging.code} category="product" className="size-5 rounded-md" iconClassName="size-3" /><span className="min-w-0">{piece.classification.packaging.label}</span></Badge>}{piece.needs_review && <Badge variant="outline" className="border-amber-500/30 text-[10px] text-amber-700 dark:text-amber-300">A revisar</Badge>}{piece.is_rework && <Badge variant="outline" className="text-[10px]">Retrabalho</Badge>}{!piece.classification.categories.length && !piece.needs_review && <span className="text-xs text-muted-foreground">Sem destaque especial</span>}</div>;
}

function PieceIdentity({ piece, horizontal=false, showLot=false }) {
  return <div className={horizontal ? cn('grid items-center gap-3', showLot ? 'sm:grid-cols-2 lg:grid-cols-[auto_auto_1fr_1fr]' : 'sm:grid-cols-[auto_1fr_1fr]') : 'space-y-2'}>
    {showLot && <div role="group" aria-label="Lote geral da peça" className="inline-flex max-w-full flex-wrap items-baseline gap-x-2 rounded-lg border border-emerald-700/20 bg-emerald-500/10 px-2.5 py-1.5 text-emerald-950 dark:border-emerald-400/25 dark:text-emerald-200">
      <span className="text-[10px] font-bold uppercase tracking-wide">Lote geral</span>
      <strong className="max-w-full break-all font-mono text-xl font-extrabold leading-tight tabular-nums sm:text-2xl">{piece.general_lot_code || 'Não informado'}</strong>
    </div>}
    <div className="inline-flex max-w-full flex-wrap items-baseline gap-x-2 rounded-lg border border-emerald-700/20 bg-emerald-500/10 px-2.5 py-1.5 text-emerald-950 dark:border-emerald-400/25 dark:text-emerald-200">
      <span className="text-[10px] font-bold uppercase tracking-wide">Pedido</span>
      <strong className="max-w-full break-all font-mono text-xl font-extrabold leading-tight tabular-nums sm:text-2xl">{piece.order_number || 'Não informado'}</strong>
    </div>
    <div>
      <p className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">Rastreabilidade</p>
      <p className="break-all font-mono text-sm font-semibold tabular-nums sm:text-base">{piece.traceability_code || 'Sem código'}</p>
    </div>
    {pieceMachiningText(piece) && <div><p className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">Usinagem</p><p className="break-all font-mono text-xs font-semibold">{pieceMachiningText(piece)}</p></div>}
  </div>;
}




