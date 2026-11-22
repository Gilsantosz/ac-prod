import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { skipToken, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { BookmarkPlus, Camera, ChevronDown, ChevronLeft, ChevronRight, Layers3, ListChecks, Loader2, Package, PackageSearch, Printer, Ruler, ScanBarcode, Search, ShoppingCart, SlidersHorizontal, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useSectorWorkspace } from '@/components/sectors/SectorWorkspace';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import PieceSearchBarcode from '@/components/consultation/PieceSearchBarcode';
import { searchMobilePieces } from '@/lib/mobilePieceSearchService';
import { loadOrderConsultation } from '@/lib/orderConsultationService';
import { pieceDrawingVector } from '@/lib/consultationDrawingModel.mjs';
import { consultationDrawingKey, loadConsultationResultDrawings, CONSULTATION_DRAWING_CACHE } from '@/lib/consultationDrawingService';
import { buildMobilePieceFilters, isGeneratedPieceCode, mobilePieceMeasures } from '@/lib/mobilePieceRecognition.mjs';
import { pieceMachiningText } from '@/lib/pieceMachining.mjs';
import { PIECE_LABEL_FORMAT } from '@/lib/pieceLabelFormat.mjs';
import { savePieceLabel } from '@/lib/savedPieceLabelsService';
import { withLabelDeadline } from '@/lib/savedPieceLabelSelection';
import { ReferencePageHeader } from '@/components/design/ReferencePage';
import SavedLabelSharing from '@/components/consultation/SavedLabelSharing';
import '@/styles/locate-piece.css';

const MobilePieceCapture = lazy(() => import('@/components/consultation/MobilePieceCapture'));
const PieceDrawingPreview = lazy(() => import('@/components/consultation/PieceDrawingPreview'));
const fields = [['lot', 'Lote'], ['order', 'Pedido'], ['traceability', 'Rastreabilidade'], ['machining', 'Usinagem / Item'], ['name', 'Nome da peça'], ['customer', 'Cliente'], ['environment', 'Ambiente'], ['color', 'Cor'], ['material', 'Material'], ['length', 'Comprimento (mm)'], ['width', 'Largura (mm)'], ['thickness', 'Espessura (mm)']];
const measureFields = fields.filter(([field]) => ['length', 'width', 'thickness'].includes(field));
const additionalFields = fields.filter(([field]) => !['length', 'width', 'thickness', 'name'].includes(field));
const PAGE_SIZE = 20;
const MAX_OFFSET = 300;
const loadingNote = <p role="status" className="flex items-center gap-2 p-3 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" />Carregando…</p>;
const compactLayout = '(max-width: 899px)';
const compactLayoutSnapshot = () => window.matchMedia?.(compactLayout)?.matches ?? false;
const subscribeToCompactLayout = listener => {
  const media = window.matchMedia?.(compactLayout);
  media?.addEventListener?.('change', listener);
  return () => media?.removeEventListener?.('change', listener);
};

function ImportedPieceThumbnail({ drawing, piece, sector, loading, failed }) {
  const { data: cached } = useQuery({ queryKey: consultationDrawingKey(piece, sector), queryFn: skipToken });
  const source = drawing?.label?.DESENHO_VETOR ? drawing : cached || drawing;
  const vector = useMemo(() => pieceDrawingVector(source?.label?.DESENHO_VETOR), [source]);
  if (vector) return <svg role="img" aria-label="Desenho importado da peça" viewBox={`0 0 ${vector.width} ${vector.height}`} focusable="false"><path d={vector.path} fill="currentColor" /></svg>;
  return <div className="flex flex-col items-center gap-2 text-center text-xs">
    {loading ? <Loader2 className="animate-spin" aria-hidden="true" /> : <Package aria-hidden="true" />}
    <span>{loading ? 'Carregando desenho…' : failed || drawing?.warnings?.length ? 'Não foi possível carregar o desenho' : 'Sem desenho vinculado'}</span>
  </div>;
}

function PieceResultCard({ piece, selected, sector, drawing, drawingsLoading, drawingsFailed, showContext, onSelect }) {
  const name = piece.piece_name || piece.description || 'Peça sem descrição';
  return <article className="lf-locate-result">
    <div className="lf-locate-thumbnail">
      <ImportedPieceThumbnail piece={piece} sector={sector} drawing={drawing} loading={drawingsLoading} failed={drawingsFailed} />
    </div>
    <div className="lf-locate-result-info">
      <h3>{name}</h3>
      <dl>
        <div><dt className="sr-only">Rastreabilidade</dt><dd><ScanBarcode aria-hidden="true" />{piece.traceability_code || piece.piece_uid || 'Sem código físico'}</dd></div>
        <div><dt className="sr-only">Medidas</dt><dd><Ruler aria-hidden="true" />{mobilePieceMeasures(piece)}</dd></div>
        <div><dt className="sr-only">Material e cor</dt><dd><Layers3 aria-hidden="true" />{[piece.material, piece.color].filter(Boolean).join(' · ') || 'Material não informado'}</dd></div>
        <div className="lf-locate-result-order"><dt><Package aria-hidden="true" /> Lote</dt><dd>{piece.general_lot_code || piece.lot_code || 'Não informado'}</dd></div>
        <div className="lf-locate-result-order"><dt><ShoppingCart aria-hidden="true" /> Pedido</dt><dd>{piece.order_number || 'Não informado'}</dd></div>
      </dl>
      {showContext && <p className="lf-locate-result-context">
        {[piece.customer_name, piece.environment, pieceMachiningText(piece), piece.piece_code && `Item ${piece.piece_code}`].filter(Boolean).join(' · ')}
      </p>}
    </div>
    <Button type="button" variant="outline" className="lf-locate-result-action" aria-controls={selected ? 'lf-locate-selected-piece' : undefined} aria-label={`Ver detalhes de ${name}`} onClick={() => onSelect(piece)}>
      Ver detalhes
    </Button>
    {piece.matched_measure_orientation === 'swapped_face' && <p className="lf-locate-orientation rounded-lg border border-amber-500/30 bg-amber-500/5 p-2 text-xs">Medidas encontradas com os eixos da face invertidos. Confira a etiqueta.</p>}
  </article>;
}

function MobilePieceWorkspace({ sector }) {
  const compact = useSyncExternalStore(subscribeToCompactLayout, compactLayoutSnapshot, () => false);
  const [query, setQuery] = useState('');
  const [filters, setFilters] = useState({});
  const [measuresOpen, setMeasuresOpen] = useState(false);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [captureOpen, setCaptureOpen] = useState(false);
  const [captureMode, setCaptureMode] = useState('label');
  const [reference, setReference] = useState({ origin: 'manual', unassignedCodes: [], suggestedFilters: {} });
  const [request, setRequest] = useState(null);
  const [result, setResult] = useState(null);
  const queryClient = useQueryClient();
  const resultDrawings = useQuery({
    queryKey: ['mobile-result-drawings', sector.accountId, sector.id, sector.generation, result?.rows.map(row => [row.id, row.pcp_import_batch_id, row.traceability_code])],
    queryFn: async ({ signal }) => {
      const cached = result.rows.map(piece => ({ piece, data: queryClient.getQueryData(consultationDrawingKey(piece, sector)) }));
      const missing = cached.filter(item => !item.data?.label?.DESENHO_VETOR).map(item => item.piece);
      const drawings = [
        ...cached.filter(item => item.data?.label?.DESENHO_VETOR).map(item => ({ ...item.data, piece: item.piece, warnings: item.data.warnings || [] })),
        ...(missing.length ? await loadConsultationResultDrawings(missing, sector, signal) : []),
      ];
      for (const drawing of drawings) {
        // Failed downloads remain retryable in the details view.
        if (!drawing.warnings.length) queryClient.setQueryData(consultationDrawingKey(drawing.piece, sector), drawing);
      }
      return drawings;
    },
    enabled: Boolean(result?.rows.length), retry: false, ...CONSULTATION_DRAWING_CACHE,
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [selected, setSelected] = useState(null);
  const [snapshot, setSnapshot] = useState(null);
  const [detailsBusy, setDetailsBusy] = useState(false);
  const [detailError, setDetailError] = useState('');
  const [confirmed, setConfirmed] = useState(false);
  const [printing, setPrinting] = useState(false);
  const [printFeedback, setPrintFeedback] = useState('');
  const [saveState, setSaveState] = useState('idle');
  const [saveFeedback, setSaveFeedback] = useState('');
  const [recipientIds, setRecipientIds] = useState([]);
  const searchController = useRef(null), detailController = useRef(null);
  const automaticKey = useRef(null), hadAutomatic = useRef(false), preserveInputFocus = useRef(false);
  const searchAction = useRef(null), resultAnchor = useRef(null), detailAnchor = useRef(null), revealDetails = useRef(false);
  const saveController = useRef(null), saveLock = useRef(false);
  const searchTurn = useRef(0), detailTurn = useRef(0), alive = useRef(true), printer = useRef(null), printLock = useRef(false);
  useEffect(() => {
    alive.current = true;
    return () => { alive.current = false; searchTurn.current += 1; detailTurn.current += 1; searchController.current?.abort(); detailController.current?.abort(); saveController.current?.abort(); };
  }, []);
  useEffect(() => {
    if (preserveInputFocus.current) return;
    const anchor = selected && revealDetails.current ? detailAnchor.current : result ? resultAnchor.current : null;
    anchor?.focus({ preventScroll: true });
    anchor?.scrollIntoView?.({ block: 'nearest', behavior: 'auto' });
  }, [selected, result]);
  const resetSelection = () => { if (saveLock.current) return; detailController.current?.abort(); detailTurn.current += 1; setSelected(null); setSnapshot(null); setConfirmed(false); setDetailError(''); setPrintFeedback(''); setSaveState('idle'); setSaveFeedback(''); setRecipientIds([]); printer.current = null; };
  const search = async (next, offset = 0, { automatic = false } = {}) => {
    preserveInputFocus.current = automatic;
    if (saveLock.current) return;
    automaticKey.current = JSON.stringify([next.query, next.filters]);
    searchController.current?.abort(); resetSelection();
    const controller = new AbortController(), turn = ++searchTurn.current;
    searchController.current = controller;
    setBusy(true); setError(''); setResult(null); setRequest({ ...next, offset });
    try {
      let used = { ...next, searchPlan: undefined }, attempt = 0;
      const data = await withLabelDeadline(async signal => {
        const plan = offset === 0 && Array.isArray(next.searchPlan) && next.searchPlan.length ? next.searchPlan.slice(0, 4) : [next];
        let found;
        for (let index = 0; index < plan.length; index++) {
          if (signal.aborted) throw new DOMException('Consulta cancelada.', 'AbortError');
          used = { ...next, query: (plan[index].query || '').trim(), filters: buildMobilePieceFilters(plan[index].filters), searchPlan: undefined };
          found = await searchMobilePieces({ query: used.query, filters: used.filters, limit: PAGE_SIZE, offset, sectorId: sector.id }, signal);
          attempt = index; if (found.rows.length || found.has_more) break;
        }
        return found;
      },
        { signal: controller.signal, timeoutMs: 12000, timeoutMessage: 'A consulta demorou mais de 12 segundos. Tente um código, lote ou pedido para restringir a busca.' });
      if (!alive.current || turn !== searchTurn.current || controller.signal.aborted) return;
      if (data.sector_id !== sector.id || data.sector_generation !== sector.generation) throw new Error('O setor mudou. Faça uma nova busca.');
      automaticKey.current = JSON.stringify([used.query, used.filters]);
      setRequest({ ...used, offset, partialPhoto: attempt > 0 || next.partialPhoto });
      if (attempt > 0) { setQuery(used.query); setFilters(used.filters); }
      setResult(data);
      // A single search candidate may be inspected immediately; saving/printing still needs explicit confirmation.
      if (data.rows.length === 1 && !data.has_more) void choose(data.rows[0], { automatic, reveal: false });
    } catch (cause) { if (alive.current && turn === searchTurn.current && !controller.signal.aborted) setError(cause.message || 'Não foi possível consultar as peças.'); }
    finally { if (alive.current && turn === searchTurn.current) setBusy(false); }
  };
  searchAction.current = search;
  useEffect(() => {
    if (saveLock.current) return undefined;
    const active = filters.measure_search || filters.name || measureFields.some(([field]) => filters[field]);
    if (!active) {
      if (hadAutomatic.current) { searchController.current?.abort(); searchTurn.current++; setBusy(false); setResult(null); setRequest(null); resetSelection(); automaticKey.current = null; }
      hadAutomatic.current = false; return undefined;
    }
    hadAutomatic.current = true;
    try {
      if (automaticKey.current === JSON.stringify([query.trim(), buildMobilePieceFilters(filters)])) return undefined;
    } catch (cause) { searchController.current?.abort(); searchTurn.current++; automaticKey.current = null; setBusy(false); setError(cause.message); setResult(null); setRequest(null); resetSelection(); return undefined; }
    searchController.current?.abort(); searchTurn.current++; automaticKey.current = null; setBusy(false); setResult(null); setRequest(null); setError(''); resetSelection();
    const timeout = setTimeout(() => {
      try {
        const next = { query: query.trim(), filters: buildMobilePieceFilters(filters), origin: reference.origin };
        if (next.query && next.query.length < 3 || filters.name && filters.name.trim().length < 2) return;
        const key = JSON.stringify([next.query, next.filters]);
        if (automaticKey.current !== key) void searchAction.current(next, 0, { automatic: true });
      } catch (cause) { setError(cause.message); setResult(null); }
    }, 400);
    return () => clearTimeout(timeout);
  }, [filters, query, reference.origin]);
  const submit = event => {
    event.preventDefault();
    try {
      const next = { query: query.trim(), filters: buildMobilePieceFilters(filters), origin: reference.origin };
      if (next.query && (next.query.length < 3 || next.query.length > 120)) throw new Error('Digite entre 3 e 120 caracteres na busca geral.');
      if (!next.query && !Object.keys(next.filters).length) throw new Error('Informe um código, nome ou ao menos uma medida ou filtro antes de consultar.');
      void search(next);
    } catch (cause) { setError(cause.message); }
  };
  const onReference = useCallback(value => {
    if (saveLock.current) return;
    searchController.current?.abort(); detailController.current?.abort();
    searchTurn.current += 1; detailTurn.current += 1;
    setBusy(false); setDetailsBusy(false); setResult(null); setRequest(null); setSelected(null); setSnapshot(null); printer.current = null;
    hadAutomatic.current = false;
    setCaptureOpen(false); setQuery(value.query || ''); setFilters({ ...(value.filters || {}), ...(value.measureSearch ? { measure_search: value.measureSearch } : {}) }); setFiltersOpen(false);
    if (value.measureSearch || measureFields.some(([field]) => value.filters?.[field])) setMeasuresOpen(true);
    setReference({ origin: value.origin, unassignedCodes: value.unassignedCodes || [], suggestedFilters: value.suggestedFilters || {} });
    setConfirmed(false); setError(''); setSaveState('idle'); setSaveFeedback(''); setRecipientIds([]);
    try {
      const next = { query: (value.query || '').trim(), filters: buildMobilePieceFilters({ ...(value.filters || {}), ...(value.measureSearch ? { measure_search: value.measureSearch } : {}) }), origin: value.origin, ...(value.searchPlan ? { searchPlan: value.searchPlan } : {}) };
      if (next.query || Object.keys(next.filters).length) void searchAction.current(next);
      else setFiltersOpen(true);
    } catch (cause) { setError(cause.message); setFiltersOpen(true); }
  }, []);
  const choose = async (piece, { automatic = false, reveal = true } = {}) => {
    preserveInputFocus.current = automatic;
    if (printLock.current || saveLock.current) return;
    revealDetails.current = reveal;
    if (reveal && selected === piece.id) {
      detailAnchor.current?.focus({ preventScroll: true });
      detailAnchor.current?.scrollIntoView?.({ block: 'start', behavior: 'auto' });
      if (snapshot || detailsBusy) return;
    }
    detailController.current?.abort(); const controller = new AbortController(), turn = ++detailTurn.current;
    detailController.current = controller;
    setSelected(piece.id); setSnapshot(null); setConfirmed(false); setDetailsBusy(true); setDetailError(''); setPrintFeedback(''); setSaveState('idle'); setSaveFeedback(''); setRecipientIds([]); printer.current = null;
    try {
      const data = await withLabelDeadline(signal => loadOrderConsultation({ kind: 'piece', id: piece.id, source: 'pcp' }, sector.id, signal),
        { signal: controller.signal, timeoutMs: 12000, timeoutMessage: 'Os detalhes demoraram mais de 12 segundos. Toque em Ver detalhes para tentar novamente.' });
      if (!alive.current || turn !== detailTurn.current || controller.signal.aborted) return;
      if (data.sector_id !== sector.id || !data.found || data.rows?.length !== 1 || data.rows[0].id !== piece.id) throw new Error('A peça não está mais disponível nesta consulta. Atualize a busca.');
      // Details and saving a reference do not wait for the PDF engine download on a phone.
      printer.current = async (...args) => {
        const module = await import('@/lib/exportPieceLabels');
        if (!alive.current || turn !== detailTurn.current || controller.signal.aborted) throw new DOMException('Impressão cancelada.', 'AbortError');
        return module.exportPieceLabels(...args);
      };
      setSnapshot(data);
    } catch (cause) { if (alive.current && turn === detailTurn.current && !controller.signal.aborted) setDetailError(cause.message || 'Não foi possível conferir esta peça.'); }
    finally { if (alive.current && turn === detailTurn.current) setDetailsBusy(false); }
  };
  const print = async () => {
    if (!confirmed || !snapshot || !printer.current || printLock.current || saveLock.current) return;
    const turn = detailTurn.current;
    printLock.current = true; setPrinting(true); setPrintFeedback('');
    try {
      const answer = await printer.current({ snapshot, sector, includePcpOrderLoads: true, filters: { population: 'original', category: 'all', status: 'all' } }, { start: 1, end: 1, print: true });
      if (alive.current && turn === detailTurn.current) setPrintFeedback(answer.warnings?.length ? answer.warnings.join(' ') : 'PDF da etiqueta aberto. Use a opção de impressão do visualizador para escolher a impressora.');
    } catch (cause) { if (alive.current && turn === detailTurn.current) setPrintFeedback(cause.message || 'Não foi possível preparar a impressão.'); }
    finally { printLock.current = false; if (alive.current) setPrinting(false); }
  };
  const save = async () => {
    const currentPiece = snapshot?.rows?.[0];
    if (!confirmed || !currentPiece || currentPiece.is_replacement || saveLock.current || printLock.current || saveState !== 'idle') return;
    const turn = detailTurn.current, controller = new AbortController(); saveController.current = controller;
    saveLock.current = true; setSaveState('saving'); setSaveFeedback('');
    try {
      const data = await withLabelDeadline(signal => savePieceLabel({ pieceId: currentPiece.id, sectorId: sector.id, recipientIds }, signal),
        { signal: controller.signal, timeoutMs: 10000, timeoutMessage: 'Não foi possível confirmar o salvamento em 10 segundos. Abra Etiquetas salvas para conferir antes de tentar novamente.' });
      if (!alive.current || turn !== detailTurn.current || controller.signal.aborted) return;
      if (data.sector_id !== sector.id || data.sector_generation !== sector.generation || data.row?.piece_id !== currentPiece.id) throw new Error('Não foi possível confirmar a etiqueta no setor atual. Confira sua lista de etiquetas salvas.');
      setSaveState('saved'); setSaveFeedback(`Etiqueta salva na sua conta e neste setor.${recipientIds.length ? ` Compartilhada também com ${recipientIds.length} usuário(s) escolhido(s).` : ''} No computador, entre na mesma conta e abra Etiquetas salvas para selecionar e imprimir.`);
    } catch (cause) {
      if (alive.current && turn === detailTurn.current) { setSaveState('uncertain'); setSaveFeedback(controller.signal.aborted ? 'Salvamento interrompido. Confira Etiquetas salvas para saber se a referência já foi guardada.' : `${cause.message || 'Não foi possível confirmar o salvamento.'} O envio não será repetido automaticamente.`); }
    } finally { saveLock.current = false; }
  };
  const piece = snapshot?.rows?.[0];
  const extracted = reference.origin !== 'manual';
  const extractedResult = request?.origin !== 'manual';
  const updateFilter = (field, value) => {
    setFilters(previous => ({ ...previous, [field]: value }));
    setConfirmed(false);
  };
  const clearFields = () => {
    if (saveLock.current) return;
    searchController.current?.abort();
    ++searchTurn.current;
    resetSelection();
    setBusy(false); setError(''); setResult(null); setRequest(null);
    setQuery(''); setFilters({}); setReference({ origin: 'manual', unassignedCodes: [], suggestedFilters: {} });
  };
  const openCapture = mode => { setCaptureMode(mode); setCaptureOpen(true); };
  const actions = <div className="lf-locate-actions">
    <Button type="submit" disabled={busy} className="lf-locate-submit">
      {busy ? <Loader2 aria-hidden="true" className="animate-spin" /> : <Search aria-hidden="true" />}Consultar
    </Button>
    <Button type="button" variant="outline" onClick={() => openCapture('label')}>
      <ScanBarcode aria-hidden="true" />Ler etiqueta
    </Button>
  </div>;

  return <div className="lf-reference-page lf-locate-page">
    <ReferencePageHeader className="lf-locate-header" eyebrow={`Setor ${sector.name}`} title="Localizar peça" icon={PackageSearch}
      actions={<Link to="/etiquetas-salvas" className="lf-locate-saved"><ListChecks aria-hidden="true" />Etiquetas salvas</Link>} />
    <p className="lf-locate-mobile-intro">Busque por medidas, código, lote ou pedido e confira os dados da peça.</p>
    <div className="lf-locate-workspace">
    <form onSubmit={submit} className="lf-locate-form" aria-label="Buscar peça">
      <div className="lf-locate-search">
        <h2>Buscar peça</h2>
        <div className="lf-locate-field lf-locate-query">
          <label htmlFor="lf-locate-query">Código, lote, pedido ou cliente</label>
          <div>
            <Input id="lf-locate-query" autoComplete="off" enterKeyHint="search" maxLength={120} placeholder="Ex.: rastreabilidade ou usinagem" value={query} onChange={event => { setQuery(event.target.value); setConfirmed(false); }} />
            {(query || Object.values(filters).some(Boolean)) && <Button type="button" variant="ghost" size="icon" className="lf-locate-clear" aria-label="Limpar campos" title="Limpar campos" onClick={clearFields}><X aria-hidden="true" /></Button>}
          </div>
        </div>
        {compact && actions}
        {compact && <Button type="button" variant="outline" aria-expanded={measuresOpen} aria-controls="lf-locate-measure-fields" className="lf-locate-disclosure" onClick={() => setMeasuresOpen(value => !value)}>
          <Ruler aria-hidden="true" />Descrição e medidas<ChevronDown aria-hidden="true" className="lf-locate-chevron" />
        </Button>}
        <div id="lf-locate-measure-fields" className="lf-locate-measure-fields" hidden={compact && !measuresOpen}>
          <label className="lf-locate-field">
            Descrição da peça
            <Input placeholder="Ex.: painel ou lateral" autoComplete="off" maxLength={80} value={filters.name || ''} onChange={event => updateFilter('name', event.target.value)} />
          </label>
          <fieldset className="lf-locate-measures">
            <legend>Medidas da peça (mm)</legend>
            <Button type="button" variant="outline" className="lf-locate-photo" onClick={() => openCapture('measures')}>
              <Camera aria-hidden="true" />Buscar medidas por foto
            </Button>
            <div className="lf-locate-measure-inputs">
              {measureFields.map(([field, label]) => <label key={field} className="lf-locate-field">
                {label.replace(' (mm)', '')}
                <Input aria-label={label} aria-describedby="lf-locate-measure-hint" inputMode="decimal" autoComplete="off" enterKeyHint="search" maxLength={80} value={filters[field] || ''} onChange={event => updateFilter(field, event.target.value)} />
              </label>)}
            </div>
            <p id="lf-locate-measure-hint">Busque só pelas medidas, se preferir. Aceita decimais com vírgula, como 18,5.</p>
          </fieldset>
        </div>
        {!compact && actions}
        <Button type="button" variant={compact ? 'outline' : 'ghost'} aria-expanded={filtersOpen} aria-controls="lf-locate-other-filters" className="lf-locate-disclosure" onClick={() => setFiltersOpen(value => !value)}>
          <SlidersHorizontal aria-hidden="true" />Outros filtros<ChevronDown aria-hidden="true" className="lf-locate-chevron" />
        </Button>
        <div id="lf-locate-other-filters" hidden={!filtersOpen} className="lf-locate-extra-filters">
          {additionalFields.map(([field, label]) => <label key={field} className="lf-locate-field">
            {label}
            <Input inputMode="text" maxLength={80} value={filters[field] || ''} onChange={event => updateFilter(field, event.target.value)} />
          </label>)}
          <p>Os filtros se combinam com as medidas. Informe lote ou pedido para restringir os resultados.</p>
        </div>
      {extracted && <div role="note" className="space-y-2 rounded-xl border border-amber-500/30 bg-amber-500/5 p-3 text-xs"><p>Referências extraídas da etiqueta: confira possíveis erros de leitura. A busca cruza as referências legíveis. Se o código não for encontrado, tenta os demais dados da etiqueta; confira os candidatos antes de salvar ou imprimir.</p>{reference.unassignedCodes.length > 0 && <div className="flex flex-wrap gap-2"><span>Consultar outro código identificado:</span>{reference.unassignedCodes.map(code => <button key={code} type="button" className="min-h-11 break-all rounded border border-border px-2 py-1 font-mono" onClick={() => onReference({ ...reference, query: code, filters: {} })}>{code}</button>)}</div>}
        {Object.keys(reference.suggestedFilters).length > 0 && <details><summary className="min-h-11 cursor-pointer py-3 font-semibold">Refinar com outros dados extraídos</summary><p className="mb-2">Toque somente nos dados corretos para adicioná-los aos filtros editáveis. Depois use Consultar.</p><div className="flex flex-wrap gap-2">{fields.filter(([field]) => reference.suggestedFilters[field]).map(([field, label]) => <button key={field} type="button" className="min-h-11 max-w-full break-words rounded border border-border px-2 py-1 text-left" onClick={() => { setFilters(previous => ({ ...previous, [field]: reference.suggestedFilters[field] })); setFiltersOpen(true); setConfirmed(false); }}>{label}: {reference.suggestedFilters[field]}</button>)}</div></details>}
      </div>}
      </div>
    </form>
    <div className="lf-locate-results">
    {!busy && !result && !error && <section className="lf-locate-empty">
      <PackageSearch aria-hidden="true" />
      <h2>Encontre e confira a peça</h2>
      <p>Informe uma referência, use as medidas ou leia a etiqueta para consultar.</p>
    </section>}
    {error && <p role="alert" className="rounded-xl border border-destructive/30 bg-destructive/5 p-4 text-sm">{error}</p>}
    {busy && <p role="status" className="lf-locate-results-panel flex items-center gap-2 text-sm"><Loader2 aria-hidden="true" className="h-4 w-4 animate-spin" />Consultando peças do setor…</p>}
    {request?.partialPhoto && <p role="note" className="rounded-xl border border-amber-500/30 p-3 text-sm">Busca por referências parciais da foto. Confira cliente, ambiente, medidas e rastreabilidade antes de escolher a peça.</p>}
    {result && <section ref={resultAnchor} tabIndex={-1} className="lf-locate-results-panel scroll-mt-4 focus:outline-none" aria-label="Resultados da busca">
      <header className="lf-locate-results-heading">
        <h2>Resultados</h2>
        <p>{result.rows.length === 1 ? '1 peça encontrada' : `${result.rows.length} peças encontradas`}{(request.offset > 0 || result.has_more) && ' nesta página'}</p>
      </header>
      {result.rows.length > 1 && <p className="lf-locate-result-context">Há mais de uma peça. Confira lote, pedido, cliente e medidas.</p>}
      {extractedResult && <p className="lf-locate-result-context">Confira os dados desta leitura antes de salvar ou imprimir.</p>}
      {request.filters.measure_search && <p className="lf-locate-result-context">Medidas consultadas: {request.filters.measure_search}</p>}
      {request.filters.name && <p className="lf-locate-result-context">Descrição consultada: {request.filters.name}</p>}
      {measureFields.some(([field]) => request.filters[field] !== undefined) && <p className="lf-locate-result-context">Medidas consultadas: {measureFields.filter(([field]) => request.filters[field] !== undefined).map(([field, label]) => `${label.replace(' (mm)', '')}: ${Number(request.filters[field]).toLocaleString('pt-BR', { useGrouping: false, maximumFractionDigits: 6 })} mm`).join(' · ')}</p>}
      {(resultDrawings.isError || resultDrawings.data?.some(item => item.warnings.length)) && <div role="status" className="mb-3 text-sm"><p>Alguns desenhos não puderam ser carregados.</p><Button variant="outline" disabled={resultDrawings.isFetching} onClick={() => resultDrawings.refetch()}>Tentar carregar desenhos novamente</Button></div>}
      {result.rows.length ? result.rows.map(row => <PieceResultCard key={row.id} piece={row} selected={selected === row.id} sector={sector} drawing={resultDrawings.data?.find(item => item.piece.id === row.id)} drawingsLoading={resultDrawings.isFetching} drawingsFailed={resultDrawings.isError} showContext={result.rows.length > 1 || extractedResult} onSelect={choose} />) : <p role="status" className="lf-locate-empty">Nenhuma peça corresponde aos dados informados no setor atual. Confira a referência ou reduza os filtros.</p>}
      {(request.offset > 0 || result.has_more) && <div className="flex flex-wrap items-center justify-between gap-2 text-xs"><span>Página {Math.floor(request.offset / PAGE_SIZE) + 1}</span><div className="flex gap-2"><Button type="button" variant="outline" disabled={busy || request.offset === 0} onClick={() => search(request, Math.max(0, request.offset - PAGE_SIZE))}><ChevronLeft className="mr-1 h-4 w-4" />Anterior</Button><Button type="button" variant="outline" disabled={busy || !result.has_more || request.offset + PAGE_SIZE > MAX_OFFSET} onClick={() => search(request, request.offset + PAGE_SIZE)}>Próxima<ChevronRight className="ml-1 h-4 w-4" /></Button></div></div>}
      {result.has_more && request.offset + PAGE_SIZE > MAX_OFFSET && <p className="text-sm text-muted-foreground">Refine lote, pedido ou descrição para continuar. A consulta limita páginas para manter o carregamento rápido.</p>}
    </section>}
    <Link className="lf-locate-guide" to="/consulta-mobile/guia">
      <Package aria-hidden="true" />
      <span><strong>Guia de montagem</strong><span>Ler etiqueta e ver em 3D</span></span>
      <ChevronRight aria-hidden="true" />
    </Link>
    {selected && <section id="lf-locate-selected-piece" ref={detailAnchor} tabIndex={-1} aria-label="Conferência da peça selecionada" className="scroll-mt-4 focus:outline-none space-y-4 rounded-2xl border border-primary/30 bg-card p-4"><div className="flex items-center justify-between gap-2"><h2 className="text-lg font-bold">Detalhes da peça · confira antes de etiquetar</h2><Button type="button" variant="ghost" size="icon" disabled={printing || saveState === 'saving'} aria-label="Fechar detalhes da peça" onClick={resetSelection}><X /></Button></div>
      {detailsBusy && loadingNote}{detailError && <p role="alert" className="text-sm text-destructive">{detailError}</p>}
      {piece && <><div><p className="text-xl font-bold text-primary">Pedido {piece.order_number || 'Não informado'} · Lote {piece.general_lot_code || 'Não informado'}</p><p className="mt-2 font-bold">{piece.piece_name}</p><p className="mt-1 text-sm">Cliente: <strong>{piece.customer_name || 'Não informado'}</strong></p><p className="text-sm">Ambiente: <strong>{piece.environment || piece.environment_name || 'Não informado'}</strong></p><p className="mt-2 break-all font-mono text-sm">Rastreabilidade: {piece.traceability_code || 'Sem código físico'}</p>{!isGeneratedPieceCode(piece.traceability_code) && <PieceSearchBarcode value={piece.traceability_code} />}<p className="mt-2 break-all text-sm">Usinagem: <strong>{pieceMachiningText(piece) || 'Não informada'}</strong></p>{piece.piece_code && <p className="mt-1 break-all text-sm">Item: <strong>{piece.piece_code}</strong></p>}<p className="mt-1 text-sm">Material: <strong>{piece.material || 'Não informado'}</strong> · Cor: <strong>{piece.color || 'Não informada'}</strong></p></div>
        <Suspense fallback={loadingNote}><PieceDrawingPreview piece={piece} sector={sector} /></Suspense>
        <p className="text-xs text-muted-foreground">A etiqueta usa os dados atuais do sistema, data e hora de emissão e o formato validado {PIECE_LABEL_FORMAT.label}. Um esquema dimensional gerado não é desenho oficial de fabricação.</p>
        {piece.is_replacement ? <p className="rounded-xl border border-border p-3 text-sm">Esta peça é uma reposição. Imprima pelo fluxo de Reposição, que registra a via e o motivo da reimpressão.</p> : <><SavedLabelSharing key={piece.id} sector={sector} selectedIds={recipientIds} disabled={printing || saveState === 'saving' || saveState === 'uncertain'} onChange={ids => { setRecipientIds(ids); setSaveState('idle'); setSaveFeedback(''); }} /><label className="flex min-h-12 cursor-pointer items-start gap-3 rounded-xl border border-border p-3 text-sm"><input type="checkbox" className="mt-1 h-5 w-5 shrink-0" checked={confirmed} disabled={printing || saveState === 'saving'} onChange={event => setConfirmed(event.target.checked)} /><span>Conferi pedido, cliente, peça, códigos e medidas. Esta é a peça que quero etiquetar.</span></label><Button type="button" className="h-auto min-h-12 w-full gap-2 whitespace-normal py-3" disabled={!confirmed || printing || saveState !== 'idle'} onClick={save}>{saveState === 'saving' ? <Loader2 className="h-4 w-4 animate-spin" /> : <BookmarkPlus className="h-4 w-4" />}{saveState === 'saved' ? 'Etiqueta salva para imprimir no computador' : 'Salvar para imprimir no computador'}</Button>{saveState === 'saving' && <Button type="button" variant="outline" className="min-h-11 w-full" onClick={() => saveController.current?.abort()}>Cancelar salvamento</Button>}<Button type="button" variant="outline" className="min-h-12 w-full gap-2" disabled={!confirmed || printing || saveState === 'saving' || !printer.current} onClick={print}>{printing ? <Loader2 className="h-4 w-4 animate-spin" /> : <Printer className="h-4 w-4" />}Imprimir etiqueta {PIECE_LABEL_FORMAT.label}</Button></>}
        {saveFeedback && <div role="status" className="space-y-2 rounded-xl border border-border p-3 text-sm"><p>{saveFeedback}</p><Link to="/etiquetas-salvas" className="inline-flex min-h-11 items-center font-semibold text-primary underline">Abrir etiquetas salvas</Link></div>}
        <Link className="inline-block min-h-11 py-3 text-sm font-semibold text-primary underline" to={`/consulta-pedidos?kind=piece&id=${encodeURIComponent(piece.id)}&source=pcp`}>Abrir consulta completa da peça</Link>
        {printFeedback && <p role="status" className="text-sm text-muted-foreground">{printFeedback}</p>}
      </>}
    </section>}
    </div></div>
    <Dialog open={captureOpen} onOpenChange={setCaptureOpen}><DialogContent className="max-h-[90dvh] max-w-xl overflow-y-auto p-4 [&>button:last-child]:hidden"><DialogHeader className="sr-only"><DialogTitle>Leitura da etiqueta</DialogTitle><DialogDescription>Leitura local por câmera ou foto para preparar uma busca revisável.</DialogDescription></DialogHeader>{captureOpen && <Suspense fallback={loadingNote}><MobilePieceCapture mode={captureMode} onReference={onReference} onClose={() => setCaptureOpen(false)} /></Suspense>}</DialogContent></Dialog>
  </div>;
}

export default function MobilePieceConsultation() {
  const workspace = useSectorWorkspace();
  const sector = workspace?.context;
  if (!sector?.id || workspace.switching) return <p role="status" className="p-5 text-sm text-muted-foreground">Selecione e valide um setor para consultar as peças.</p>;
  return <MobilePieceWorkspace key={`${sector.id}:${sector.generation}`} sector={sector} />;
}
