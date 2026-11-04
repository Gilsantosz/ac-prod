import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { BookmarkPlus, Camera, ChevronLeft, ChevronRight, ListChecks, Loader2, PackageSearch, Printer, Search, SlidersHorizontal, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useSectorWorkspace } from '@/components/sectors/SectorWorkspace';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import PieceSearchBarcode from '@/components/consultation/PieceSearchBarcode';
import { searchMobilePieces } from '@/lib/mobilePieceSearchService';
import { loadOrderConsultation } from '@/lib/orderConsultationService';
import { buildMobilePieceFilters, isGeneratedPieceCode, mobilePieceMeasures } from '@/lib/mobilePieceRecognition.mjs';
import { pieceMachiningText } from '@/lib/pieceMachining.mjs';
import { PIECE_LABEL_FORMAT } from '@/lib/pieceLabelFormat.mjs';
import { savePieceLabel } from '@/lib/savedPieceLabelsService';
import { withLabelDeadline } from '@/lib/savedPieceLabelSelection';
import { ReferencePageHeader } from '@/components/design/ReferencePage';
import '@/styles/operations-reference.css';
import SavedLabelSharing from '@/components/consultation/SavedLabelSharing';

const MobilePieceCapture = lazy(() => import('@/components/consultation/MobilePieceCapture'));
const PieceDrawingPreview = lazy(() => import('@/components/consultation/PieceDrawingPreview'));
const fields = [['lot', 'Lote'], ['order', 'Pedido'], ['traceability', 'Rastreabilidade'], ['machining', 'Usinagem / Item'], ['name', 'Nome da peça'], ['customer', 'Cliente'], ['environment', 'Ambiente'], ['color', 'Cor'], ['material', 'Material'], ['length', 'Comprimento (mm)'], ['width', 'Largura (mm)'], ['thickness', 'Espessura (mm)']];
const measureFields = fields.filter(([field]) => ['length', 'width', 'thickness'].includes(field));
const additionalFields = fields.filter(([field]) => !['length', 'width', 'thickness', 'name'].includes(field));
const PAGE_SIZE = 20;
const MAX_OFFSET = 300;
const loadingNote = <p role="status" className="flex items-center gap-2 p-3 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" />Carregando…</p>;

function PieceCard({ piece, selected, onSelect }) {
  return <button type="button" aria-pressed={selected} onClick={() => onSelect(piece)} className="lf-mobile-piece-card min-w-0 rounded-xl border border-border bg-card p-3 text-left shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring hover:border-primary">
    <div className="flex flex-wrap items-start justify-between gap-2"><span className="text-sm">Pedido <strong className="text-xl text-primary">{piece.order_number || 'Não informado'}</strong></span><span className="text-xs text-muted-foreground">Lote <strong>{piece.general_lot_code || piece.lot_code || 'Não informado'}</strong></span></div>
    <p className="mt-3 break-words text-sm font-bold">{piece.piece_name || piece.description || 'Peça sem descrição'}</p>
    <dl className="mt-3 space-y-1 text-xs"><div><dt className="inline text-muted-foreground">Rastreabilidade: </dt><dd className="inline break-all font-mono font-bold">{piece.traceability_code || 'Sem código físico'}</dd></div>
      <div><dt className="inline text-muted-foreground">Usinagem: </dt><dd className="inline break-all font-mono">{pieceMachiningText(piece) || 'Não informada'}</dd></div>
      {piece.piece_code && <div><dt className="inline text-muted-foreground">Item: </dt><dd className="inline break-all font-mono">{piece.piece_code}</dd></div>}
      <div><dt className="inline text-muted-foreground">Medidas: </dt><dd className="inline">{mobilePieceMeasures(piece)}</dd></div>
      <div><dt className="inline text-muted-foreground">Cliente: </dt><dd className="inline break-words">{piece.customer_name || 'Não informado'}</dd></div>
      {piece.environment && <div><dt className="inline text-muted-foreground">Ambiente: </dt><dd className="inline break-words">{piece.environment}</dd></div>}
      <div><dt className="inline text-muted-foreground">Material / cor: </dt><dd className="inline break-words">{[piece.material, piece.color].filter(Boolean).join(' · ') || 'Não informado'}</dd></div>
    </dl>{piece.matched_measure_orientation === 'swapped_face' && <p className="mt-3 rounded-lg border border-amber-500/30 bg-amber-500/5 p-2 text-xs">Medidas encontradas com os eixos da face invertidos; confira a etiqueta.</p>}<p className="mt-3 text-sm font-semibold text-primary">Conferir esta peça</p>
  </button>;
}

function MobilePieceWorkspace({ sector }) {
  const [query, setQuery] = useState('');
  const [filters, setFilters] = useState({});
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [captureOpen, setCaptureOpen] = useState(false);
  const [captureMode, setCaptureMode] = useState('label');
  const [reference, setReference] = useState({ origin: 'manual', unassignedCodes: [], suggestedFilters: {} });
  const [request, setRequest] = useState(null);
  const [result, setResult] = useState(null);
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
  const searchAction = useRef(null), resultAnchor = useRef(null), detailAnchor = useRef(null);
  const saveController = useRef(null), saveLock = useRef(false);
  const searchTurn = useRef(0), detailTurn = useRef(0), alive = useRef(true), printer = useRef(null), printLock = useRef(false);
  useEffect(() => {
    alive.current = true;
    return () => { alive.current = false; searchTurn.current += 1; detailTurn.current += 1; searchController.current?.abort(); detailController.current?.abort(); saveController.current?.abort(); };
  }, []);
  useEffect(() => {
    if (preserveInputFocus.current) return;
    const anchor = selected ? detailAnchor.current : result ? resultAnchor.current : null;
    anchor?.focus({ preventScroll: true });
    anchor?.scrollIntoView?.({ block: 'start', behavior: 'auto' });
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
      if (data.rows.length === 1 && !data.has_more) void choose(data.rows[0], { automatic });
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
    setReference({ origin: value.origin, unassignedCodes: value.unassignedCodes || [], suggestedFilters: value.suggestedFilters || {} });
    setConfirmed(false); setError(''); setSaveState('idle'); setSaveFeedback(''); setRecipientIds([]);
    try {
      const next = { query: (value.query || '').trim(), filters: buildMobilePieceFilters({ ...(value.filters || {}), ...(value.measureSearch ? { measure_search: value.measureSearch } : {}) }), origin: value.origin, ...(value.searchPlan ? { searchPlan: value.searchPlan } : {}) };
      if (next.query || Object.keys(next.filters).length) void searchAction.current(next);
      else setFiltersOpen(true);
    } catch (cause) { setError(cause.message); setFiltersOpen(true); }
  }, []);
  const choose = async (piece, { automatic = false } = {}) => {
    preserveInputFocus.current = automatic;
    if (printLock.current || saveLock.current) return;
    detailController.current?.abort(); const controller = new AbortController(), turn = ++detailTurn.current;
    detailController.current = controller;
    setSelected(piece.id); setSnapshot(null); setConfirmed(false); setDetailsBusy(true); setDetailError(''); setPrintFeedback(''); setSaveState('idle'); setSaveFeedback(''); setRecipientIds([]); printer.current = null;
    try {
      const data = await withLabelDeadline(signal => loadOrderConsultation({ kind: 'piece', id: piece.id, source: 'pcp' }, sector.id, signal),
        { signal: controller.signal, timeoutMs: 12000, timeoutMessage: 'Os detalhes demoraram mais de 12 segundos. Toque em Conferir esta peça para tentar novamente.' });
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
  return <main className="lf-reference-page lf-mobile-piece-page">
    <ReferencePageHeader eyebrow={`Consulta no setor ${sector.name}`} title="Localizar peça" icon={PackageSearch} description="Busque medidas, código, lote ou pedido e confira os dados das peças encontradas." actions={<Link to="/etiquetas-salvas" className="inline-flex min-h-10 items-center gap-2 rounded-lg border border-border bg-card px-3 text-xs font-semibold"><ListChecks className="h-4 w-4" />Etiquetas salvas da minha conta</Link>} />
    <div className="lf-mobile-piece-workspace">
    <form onSubmit={submit} className="space-y-3 rounded-2xl border border-border bg-card p-4">
      <label className="block space-y-2 text-sm font-semibold">Código, lote, pedido ou descrição<Input autoComplete="off" maxLength={120} placeholder="Rastreabilidade, usinagem, nome, cliente…" value={query} onChange={event => { setQuery(event.target.value); setConfirmed(false); }} className="min-h-12 text-base" /></label>
      <label className="block space-y-2 text-sm font-semibold">Descrição da peça<Input aria-label="Descrição da peça" placeholder="Ex.: painel ou pra inf dir" autoComplete="off" maxLength={80} value={filters.name || ''} onChange={event => { setFilters(previous => ({ ...previous, name: event.target.value })); setConfirmed(false); }} className="min-h-12 text-base" /></label>
      <label className="block space-y-2 text-sm font-semibold">Buscar por medidas<Input aria-label="Buscar por medidas" placeholder="Ex.: 500x150.75x150,75mm" type="search" maxLength={120} autoComplete="off" value={filters.measure_search || ''} onChange={event => { setFilters(previous => ({ ...previous, measure_search: event.target.value })); setConfirmed(false); }} className="min-h-12 text-base" /><span className="block text-xs font-normal text-muted-foreground">Os resultados atualizam enquanto você digita. Aceita medidas completas ou parciais, x, ×, mm, ponto e vírgula.</span></label>
      <Button type="button" variant="outline" className="min-h-12 w-full gap-2" onClick={() => { setCaptureMode('measures'); setCaptureOpen(true); }}><Camera className="h-4 w-4" />Buscar medidas por foto</Button>
      <fieldset className="min-w-0 space-y-3 rounded-xl border border-border p-3"><legend className="px-1 text-sm font-semibold">Medidas da peça (mm)</legend><div className="grid grid-cols-1 gap-3 min-[360px]:grid-cols-3">{measureFields.map(([field, label]) => <label key={field} className="block min-w-0 space-y-1 text-xs font-medium">{label}<Input aria-label={label} inputMode="decimal" autoComplete="off" enterKeyHint="search" maxLength={80} value={filters[field] || ''} onChange={event => { setFilters(previous => ({ ...previous, [field]: event.target.value })); setConfirmed(false); }} className="min-h-12 min-w-0 text-base" /></label>)}</div><p className="text-xs text-muted-foreground">Preencha uma ou mais medidas e toque Consultar. Não é necessário informar um código. Aceita decimais com vírgula, como 18,5.</p></fieldset>
      <div className="grid grid-cols-2 gap-2"><Button type="submit" disabled={busy} className="min-h-12 gap-2">{busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Search className="h-4 w-4" />}Consultar</Button><Button type="button" variant="outline" className="min-h-12 gap-2" onClick={() => { setCaptureMode('label'); setCaptureOpen(true); }}><Camera className="h-4 w-4" />Ler etiqueta</Button></div>
      <Button type="button" variant="ghost" aria-expanded={filtersOpen} className="min-h-11 w-full justify-between" onClick={() => setFiltersOpen(value => !value)}><span className="flex items-center gap-2"><SlidersHorizontal className="h-4 w-4" />Outros filtros</span><span>{filtersOpen ? 'Ocultar' : 'Abrir'}</span></Button>
      {filtersOpen && <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">{additionalFields.map(([field, label]) => <label key={field} className="space-y-1 text-xs font-medium">{label}<Input aria-label={label} inputMode="text" maxLength={80} value={filters[field] || ''} onChange={event => { setFilters(previous => ({ ...previous, [field]: event.target.value })); setConfirmed(false); }} className="min-h-11 text-base" /></label>)}<p className="col-span-2 text-xs text-muted-foreground sm:col-span-3">Os filtros preenchidos se combinam com as medidas. Informe lote ou pedido para restringir os resultados, se necessário.</p></div>}
      {extracted && <div role="note" className="space-y-2 rounded-xl border border-amber-500/30 bg-amber-500/5 p-3 text-xs"><p>Referências extraídas da etiqueta: confira possíveis erros de leitura. A busca cruza as referências legíveis. Se o código não for encontrado, tenta os demais dados da etiqueta; confira os candidatos antes de salvar ou imprimir.</p>{reference.unassignedCodes.length > 0 && <div className="flex flex-wrap gap-2"><span>Consultar outro código identificado:</span>{reference.unassignedCodes.map(code => <button key={code} type="button" className="min-h-11 break-all rounded border border-border px-2 py-1 font-mono" onClick={() => onReference({ ...reference, query: code, filters: {} })}>{code}</button>)}</div>}
        {Object.keys(reference.suggestedFilters).length > 0 && <details><summary className="min-h-11 cursor-pointer py-3 font-semibold">Refinar com outros dados extraídos</summary><p className="mb-2">Toque somente nos dados corretos para adicioná-los aos filtros editáveis. Depois use Consultar.</p><div className="flex flex-wrap gap-2">{fields.filter(([field]) => reference.suggestedFilters[field]).map(([field, label]) => <button key={field} type="button" className="min-h-11 max-w-full break-words rounded border border-border px-2 py-1 text-left" onClick={() => { setFilters(previous => ({ ...previous, [field]: reference.suggestedFilters[field] })); setFiltersOpen(true); setConfirmed(false); }}>{label}: {reference.suggestedFilters[field]}</button>)}</div></details>}
      </div>}
      {(query || Object.values(filters).some(Boolean)) && <button type="button" className="min-h-11 text-sm font-semibold text-muted-foreground" onClick={() => { setQuery(''); setFilters({}); setReference({ origin: 'manual', unassignedCodes: [], suggestedFilters: {} }); setConfirmed(false); }}>Limpar campos</button>}
      <p className="text-xs text-muted-foreground">Digite e toque Consultar, ou escolha uma referência no leitor. Um resultado único abre os detalhes para conferência. A consulta não registra coleta nem baixa.</p>
    </form>
    <div className="lf-mobile-piece-results">
    {!busy && !result && !error && <section className="lf-mobile-piece-empty rounded-xl border border-dashed border-border bg-card p-8"><PackageSearch className="mb-3 h-8 w-8 text-primary" /><h2 className="font-bold">Encontre e confira a peça</h2><p className="mt-2 text-sm text-muted-foreground">Use a referência do lote, pedido, etiqueta ou medidas. Os resultados e a conferência aparecem neste painel.</p></section>}
    {error && <p role="alert" className="rounded-xl border border-destructive/30 bg-destructive/5 p-4 text-sm">{error}</p>}
    {busy && <p role="status" className="text-sm text-muted-foreground">Consultando somente as peças autorizadas deste setor…</p>}
    {request?.partialPhoto && <p role="note" className="rounded-xl border border-amber-500/30 p-3 text-sm">Busca por referências parciais da foto. Confira cliente, ambiente, medidas e rastreabilidade antes de escolher a peça.</p>}
    {result && <section ref={resultAnchor} tabIndex={-1} className="scroll-mt-4 space-y-3 focus:outline-none" aria-label="Resultados da busca"><div><h2 className="font-bold">{result.match_kind === 'exact_identifier' && !extractedResult ? 'Identificador exato localizado' : 'Candidatos para conferência'}</h2><p className="text-xs text-muted-foreground">{result.rows.length} peças nesta página da última busca.{extractedResult && ' Mesmo uma referência extraída com resultado único precisa ser conferida.'}{result.rows.length > 1 && ' Há mais de uma peça: confira lote, pedido, cliente e medidas.'}</p>{request.filters.measure_search && <p className="mt-1 text-sm font-medium">Medidas consultadas: {request.filters.measure_search}</p>}{request.filters.name && <p className="mt-1 text-sm font-medium">Descrição consultada: {request.filters.name}</p>}{measureFields.some(([field]) => request.filters[field] !== undefined) && <p className="mt-1 text-sm font-medium">Medidas consultadas: {measureFields.filter(([field]) => request.filters[field] !== undefined).map(([field, label]) => `${label.replace(' (mm)', '')}: ${Number(request.filters[field]).toLocaleString('pt-BR', { useGrouping: false, maximumFractionDigits: 6 })} mm`).join(' · ')}</p>}</div>
      {result.rows.length ? <div className="grid gap-3 sm:grid-cols-2">{result.rows.map(row => <PieceCard key={row.id} piece={row} selected={selected === row.id} onSelect={choose} />)}</div> : <p role="status" className="rounded-xl border border-dashed border-border p-5 text-sm">Nenhuma peça corresponde aos dados informados no setor atual. Confira a referência ou reduza os filtros.</p>}
      {(request.offset > 0 || result.has_more) && <div className="flex flex-wrap items-center justify-between gap-2 text-xs"><span>Página {Math.floor(request.offset / PAGE_SIZE) + 1}</span><div className="flex gap-2"><Button type="button" variant="outline" disabled={busy || request.offset === 0} onClick={() => search(request, Math.max(0, request.offset - PAGE_SIZE))}><ChevronLeft className="mr-1 h-4 w-4" />Anterior</Button><Button type="button" variant="outline" disabled={busy || !result.has_more || request.offset + PAGE_SIZE > MAX_OFFSET} onClick={() => search(request, request.offset + PAGE_SIZE)}>Próxima<ChevronRight className="ml-1 h-4 w-4" /></Button></div></div>}
      {result.has_more && request.offset + PAGE_SIZE > MAX_OFFSET && <p className="text-sm text-muted-foreground">Refine lote, pedido ou descrição para continuar. A consulta limita páginas para manter o carregamento rápido.</p>}
    </section>}
    {selected && <section ref={detailAnchor} tabIndex={-1} aria-label="Conferência da peça selecionada" className="scroll-mt-4 focus:outline-none space-y-4 rounded-2xl border border-primary/30 bg-card p-4"><div className="flex items-center justify-between gap-2"><h2 className="text-lg font-bold">Detalhes da peça · confira antes de etiquetar</h2><Button type="button" variant="ghost" size="icon" disabled={printing || saveState === 'saving'} aria-label="Fechar detalhes da peça" onClick={resetSelection}><X /></Button></div>
      {detailsBusy && loadingNote}{detailError && <p role="alert" className="text-sm text-destructive">{detailError}</p>}
      {piece && <><div><p className="text-xl font-bold text-primary">Pedido {piece.order_number || 'Não informado'} · Lote {piece.general_lot_code || 'Não informado'}</p><p className="mt-2 font-bold">{piece.piece_name}</p><p className="mt-1 text-sm">Cliente: <strong>{piece.customer_name || 'Não informado'}</strong></p><p className="text-sm">Ambiente: <strong>{piece.environment || piece.environment_name || 'Não informado'}</strong></p><p className="mt-2 break-all font-mono text-sm">Rastreabilidade: {piece.traceability_code || 'Sem código físico'}</p>{!isGeneratedPieceCode(piece.traceability_code) && <PieceSearchBarcode value={piece.traceability_code} />}<p className="mt-2 break-all text-sm">Usinagem: {pieceMachiningText(piece) || 'Não informada'}</p><p className="mt-1 text-sm">Material: <strong>{piece.material || 'Não informado'}</strong> · Cor: <strong>{piece.color || 'Não informada'}</strong></p></div>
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
  </main>;
}

export default function MobilePieceConsultation() {
  const workspace = useSectorWorkspace();
  const sector = workspace?.context;
  if (!sector?.id || workspace.switching) return <p role="status" className="p-5 text-sm text-muted-foreground">Selecione e valide um setor para consultar as peças.</p>;
  return <MobilePieceWorkspace key={`${sector.id}:${sector.generation}`} sector={sector} />;
}


