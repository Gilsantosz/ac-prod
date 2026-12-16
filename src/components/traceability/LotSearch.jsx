import { DismissibleDetails } from '@/components/ui/dismissible-details';
import { lazy, Suspense, useEffect, useMemo, useState } from 'react';
import '@/styles/operations-reference.css';
import '@/styles/block2-history-search.css';
import { Link, useSearchParams } from 'react-router-dom';
import { useInfiniteQuery } from '@tanstack/react-query';
import { translateStage } from '@/hooks/useTraceability';
import { fetchTraceabilityBoardLots } from '@/lib/productionHistoryService';
import { Search, RefreshCw, Layers, Box, List, MoreVertical, Check, Circle } from 'lucide-react';
import { searchTraceabilityPieces } from '@/lib/traceabilityPieceSearch';
import { pieceMachiningText } from '@/lib/pieceMachining.mjs';
import { useSectorWorkspace } from '@/components/sectors/SectorWorkspace';
import { useAuth } from '@/lib/AuthContext';
import { canUserViewRoute } from '@/config/appRoutes';
import { CONSULTATION_PIECE_DIALOG_CLASS } from '@/components/consultation/ConsultationPieceDetailContent';
import OriginalPcpDrawingThumbnail from '@/components/promob/OriginalPcpDrawingThumbnail';
import { stripReplacementSuffix, physicalTraceabilityCode } from '@/lib/pieceTraceability.mjs';
const MesAlertFullDetailDialog = lazy(() => import('./MesAlertFullDetailDialog'));
const EMPTY_FILTERS = { shift: 'all', cell: 'all' };
const MODES = [['piece', 'Código completo da peça ou usinagem'], ['traceability', 'Código de rastreabilidade'], ['machining', 'Código de usinagem A ou B'], ['context', 'Lote, pedido, cliente ou descrição']];

export default function LotSearch({ filters = EMPTY_FILTERS, onAvailableFilters }) {
  const [consultationParams] = useSearchParams();
  const consultationInitialQuery = (consultationParams.get('q') || '').slice(0, 80);
  const [query, setQuery] = useState(consultationInitialQuery);
  const [debouncedQuery, setDebouncedQuery] = useState(consultationInitialQuery);
  const [mode, setMode] = useState('piece');
  const [lotCode, setLotCode] = useState(''), [orderCode, setOrderCode] = useState('');
  const [debouncedFilters, setDebouncedFilters] = useState({ lotCode: '', orderCode: '' });
  const [resultTab, setResultTab] = useState('pieces');
  const [detailTarget, setDetailTarget] = useState(null);
  const workspace = useSectorWorkspace(), { user } = useAuth();
  const scope = workspace?.context;
  const identity = JSON.stringify([user?.id, user?.permission_version, scope?.id, scope?.generation]);
  useEffect(() => { setDetailTarget(null); }, [identity]);
  useEffect(() => {
    setQuery(consultationInitialQuery); setDebouncedQuery(consultationInitialQuery);
    setMode('piece'); setLotCode(''); setOrderCode(''); setDebouncedFilters({ lotCode: '', orderCode: '' }); setResultTab('pieces');
  }, [consultationInitialQuery]);
  useEffect(() => {
    const timer = setTimeout(() => { setDebouncedQuery(query); setDebouncedFilters({ lotCode, orderCode }); }, 350);
    return () => clearTimeout(timer);
  }, [query, lotCode, orderCode]);
  const changing = query !== debouncedQuery || lotCode !== debouncedFilters.lotCode || orderCode !== debouncedFilters.orderCode;
  const enabled = Boolean(scope?.id && debouncedQuery.trim().length >= 2);
  const { data, isFetching, isError, error, refetch, hasNextPage, fetchNextPage } = useInfiniteQuery({
    queryKey: ['trace-search', user?.id, user?.permission_version, scope?.id, scope?.generation, mode, debouncedQuery, debouncedFilters.lotCode, debouncedFilters.orderCode],
    queryFn: ({ signal, pageParam }) => mode === 'context'
      ? fetchTraceabilityBoardLots({ searchQuery: debouncedQuery, limit: 500, signal }).then(lots => ({ lots }))
      : searchTraceabilityPieces({ text: debouncedQuery, mode, ...debouncedFilters, after: pageParam }, signal),
    initialPageParam: null,
    getNextPageParam: last => last.has_more ? last.next_after : undefined,
    enabled, retry: false, staleTime: 10_000,
  });
  const results = useMemo(() => changing ? [] : data?.pages.flatMap(page => mode === 'context' ? page.lots : page.pieces) || [], [changing, data, mode]);
  const readingsFor = row => row.readings || row.production_stage_readings || [];
  const optionsKey = JSON.stringify({ shifts: [...new Set(results.flatMap(row => readingsFor(row).map(reading => reading.shift).filter(Boolean)))].sort(), cells: [...new Set(results.flatMap(row => readingsFor(row).map(reading => reading.cell_name).filter(Boolean)))].sort() });
  useEffect(() => { onAvailableFilters?.(JSON.parse(optionsKey)); }, [optionsKey, onAvailableFilters]);
  const visible = results.filter(row => (filters.shift === 'all' || readingsFor(row).some(reading => String(reading.shift) === filters.shift))
    && (filters.cell === 'all' || readingsFor(row).some(reading => reading.cell_name === filters.cell))
    && (mode !== 'context' || !lotCode || row.general_lot_code === lotCode || row.pcp_import_batch?.general_lot_code === lotCode)
    && (mode !== 'context' || !orderCode || row.order_number === orderCode || row.lot_code === orderCode));
  const lots = mode === 'context' ? visible : [...new Map(visible.filter(piece => piece.lot_id || piece.general_lot_code).map(piece => [piece.lot_id || piece.general_lot_code, { id: piece.lot_id || piece.general_lot_code, consultationTarget: piece.lot_id ? {kind:'lot',id:piece.lot_id} : piece.pcp_import_batch_id ? {kind:'general_lot',id:piece.pcp_import_batch_id} : null, general_lot_code: piece.general_lot_code, order_number: piece.order_number, pcp_order_load_code: piece.pcp_order_load_code, customer_name: piece.customer_name, pieces: visible.filter(item => (item.lot_id || item.general_lot_code) === (piece.lot_id || piece.general_lot_code)).length }])).values()];
  const pieces = mode === 'context' ? [] : visible;
  const canConsult = canUserViewRoute(user, '/consulta-pedidos');
  const submit = event => { event.preventDefault(); if (changing) { setDebouncedQuery(query); setDebouncedFilters({ lotCode, orderCode }); } else if (enabled) refetch(); };
  return <div className="lf-kanban-search lf-block2-search">
    <form className="lf-kanban-search-toolbar" onSubmit={submit}>
      <fieldset><legend>Buscar por</legend>{MODES.map(([value, label]) => <label key={value}><input type="radio" name="traceability-search-mode" value={value} checked={mode === value} onChange={() => { setMode(value); setResultTab(value === 'context' ? 'lots' : 'pieces'); }} />{label}</label>)}</fieldset>
      <div className="lf-kanban-search-term"><label htmlFor="traceability-search-term">Termo de busca</label><div className="relative"><Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" /><input id="traceability-search-term" value={query} onChange={event => setQuery(event.target.value)} aria-label="Buscar na rastreabilidade" maxLength={80} placeholder="Digite o código, lote, pedido ou descrição..." className="w-full rounded-lg border border-border bg-background py-2 pl-9 pr-9 text-sm" />{(isFetching || changing) && <RefreshCw className="absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 animate-spin text-muted-foreground" />}</div></div>
      <div className="lf-kanban-search-optional"><strong>Filtros opcionais</strong><div><label>Lote<input aria-label="Filtrar peças pelo lote" list="traceability-search-lots" placeholder="Todos os lotes" maxLength={80} value={lotCode} onChange={event => setLotCode(event.target.value)} /><datalist id="traceability-search-lots">{[...new Set(results.map(row => row.general_lot_code || row.pcp_import_batch?.general_lot_code).filter(Boolean))].map(code => <option key={code} value={code} />)}</datalist></label><label>Pedido<input aria-label="Filtrar peças pelo pedido" list="traceability-search-orders" placeholder="Todos os pedidos" maxLength={80} value={orderCode} onChange={event => setOrderCode(event.target.value)} /><datalist id="traceability-search-orders">{[...new Set(results.map(row => row.order_number || row.lot_code).filter(Boolean))].map(code => <option key={code} value={code} />)}</datalist></label></div>
        <button type="submit" aria-label={enabled && !changing ? 'Atualizar busca' : 'Buscar'} disabled={query.trim().length < 2 || isFetching}><Search className="h-4 w-4" />Buscar</button>
      </div>
    </form>
    <div className="lf-search-result-tabs" role="tablist" aria-label="Resultados da busca"><button type="button" role="tab" aria-selected={resultTab === 'pieces'} disabled={mode === 'context'} onClick={() => setResultTab('pieces')}><Box />Peças ({pieces.length})</button><button type="button" role="tab" aria-selected={resultTab === 'lots'} onClick={() => setResultTab('lots')}><List />Lotes ({lots.length})</button></div>
    {isError && !changing && <div role="alert" className="rounded-xl border border-destructive/40 p-4 text-sm"><p>Não foi possível confirmar a rastreabilidade. {error?.message}</p><button className="mt-2 underline" onClick={() => refetch()}>Tentar novamente</button></div>}
    {resultTab === 'pieces' && pieces.length > 0 && <div className="lf-kanban-piece-results" role="tabpanel" aria-label="Peças encontradas">
      <div className="lf-search-columns" aria-hidden="true"><span>Descrição da peça</span><span>Identificação</span><span>Vínculo produtivo</span><span>Roteiro</span><span>Status</span><span className="sr-only">Ações</span></div>
      {pieces.map(piece => <PieceSearchResult key={piece.id} piece={piece} canConsult={canConsult} onDetails={() => setDetailTarget({ kind: 'piece', id: piece.id })} />)}
    </div>}
    {resultTab === 'lots' && lots.length > 0 && <div className="lf-search-lots-table" role="tabpanel" aria-label="Lotes encontrados"><table><thead><tr>{['Lote','Pedido','Cliente','Peças encontradas','Etapa registrada','Ações'].map(label => <th key={label}>{label}</th>)}</tr></thead><tbody>{lots.map(lot => <tr key={lot.id}><td>{lot.general_lot_code || lot.pcp_import_batch?.general_lot_code || 'Não informado'}</td><td>{lot.order_number || lot.lot_code || 'Não informado'}{lot.pcp_order_load_code && <small className="block break-words text-muted-foreground">Carga {lot.pcp_order_load_code}</small>}</td><td>{lot.customer_name || lot.production_orders?.customer_name || 'Não informado'}</td><td>{lot.pieces ?? lot.traceability_progress?.total ?? 'Não informado'}</td><td>{lot.current_stage ? translateStage(lot.current_stage) : 'Consultar peças'}</td><td>{canConsult && (mode === 'context' || lot.consultationTarget) && <button type="button" onClick={() => setDetailTarget(mode === 'context' ? {kind:'lot',id:lot.id} : lot.consultationTarget)}><Layers className="h-4 w-4" />Consultar</button>}</td></tr>)}</tbody></table></div>}
    {enabled && !changing && !isFetching && !isError && visible.length === 0 && <div className="lf-search-empty"><Search /><p>{hasNextPage || mode === 'context' && results.length >= 500 ? 'Nenhum resultado destes filtros nos registros carregados para ' : 'Nenhum resultado encontrado para '}<strong>"{debouncedQuery}"</strong></p><p>Confira o código completo e os filtros de lote e pedido.</p></div>}
    {debouncedQuery.length < 2 && <div className="lf-search-empty"><Search /><p>Digite pelo menos 2 caracteres para buscar.</p><p>Selecione a busca por código da peça ou a consulta geral de lotes e pedidos.</p></div>}
    {(isFetching || changing) && <p role="status" className="lf-search-query-note">Consultando os registros autorizados…</p>}
    {hasNextPage && !changing && <button disabled={isFetching} onClick={() => fetchNextPage()} className="lf-search-more">Ver mais peças correspondentes</button>}
    {enabled && !changing && !isError && <p className="lf-search-query-note">{hasNextPage ? `${results.length} peça(s) carregada(s); há mais resultados. ` : ''}{filters.shift !== 'all' || filters.cell !== 'all' ? 'Turno e célula filtram as leituras dos resultados carregados. ' : ''}{mode === 'context' ? 'Consulta de lotes limitada a 500 registros; refine o termo para consultar outros lotes.' : 'A busca exige o código completo. Confira lote, pedido e rastreabilidade quando um programa pertence a várias peças.'}</p>}
    {detailTarget && <Suspense fallback={<p role="status">Abrindo detalhes…</p>}><MesAlertFullDetailDialog pieceDialogClassName={CONSULTATION_PIECE_DIALOG_CLASS} target={detailTarget} onClose={() => setDetailTarget(null)} /></Suspense>}
  </div>;
}

function PieceSearchResult({ piece, canConsult, onDetails }) {
  const route = piece.route_progress || [];
  const latest = [...(piece.readings || [])].sort((a,b) => String(b.created_at).localeCompare(String(a.created_at)))[0];
  const status = ({completed:'Concluída',shipped:'Expedida',replacement_requested:'Reposição solicitada',in_progress:'Em produção',planned:'Planejada',active:'Ativa',blocked:'Bloqueada',rejected:'Reprovada'})[piece.status] || piece.status || 'Não informada';
  return <article aria-label={`Rastreabilidade da peça ${physicalTraceabilityCode(piece) || stripReplacementSuffix(piece.piece_uid)}`} className="lf-search-piece-row">
    <div className="lf-search-piece-description"><OriginalPcpDrawingThumbnail piece={piece} /><div><h3>{piece.piece_name || piece.description || 'Peça sem descrição'}</h3><p>{piece.description || 'Descrição não informada'}</p></div></div>
    <dl className="lf-search-piece-identification"><div><dt className="sr-only">Código de rastreabilidade</dt><dd>{stripReplacementSuffix((piece.matched_by === 'piece_code' ? piece.piece_uid : piece.piece_code) || piece.piece_uid || piece.traceability_code) || 'Código não informado'}</dd><dd>Rast: {physicalTraceabilityCode(piece) || stripReplacementSuffix(piece.piece_uid) || 'Não informado'}</dd></div><div className="lf-search-piece-machining sr-only"><dt>Usinagem</dt><dd>{pieceMachiningText(piece) || 'Não informada'}</dd></div>{['piece_code','machining_code'].includes(piece.matched_by) && <div><dt>{piece.matched_by === 'piece_code' || piece.machining_code === piece.piece_code ? 'Item na origem' : 'Programa legado cadastrado'}</dt><dd>{piece[piece.matched_by]}</dd></div>}</dl>
    <div className="lf-search-piece-link"><p><strong>Lote <span>{piece.general_lot_code || 'Não informado'}</span></strong></p><p>Pedido <span>{piece.order_number || 'Não informado'}</span></p><p>Cliente {piece.customer_name || 'Não informado'}</p>{piece.pcp_order_load_code && <p>Carga <strong>{piece.pcp_order_load_code}</strong></p>}</div>
    <div className="lf-search-piece-route">{route.length ? <ul aria-label="Etapas da peça">{route.map(step => {const completed=Number(step.total)>0 && step.collected===step.total;return <li key={step.step_name} data-complete={completed} data-current={!completed && (piece.current_stage === step.step_name)} title={`${translateStage(step.step_name)} · ${step.collected}/${step.total}`}><span aria-hidden="true" className="lf-route-state-dot">{completed ? <Check /> : piece.current_stage === step.step_name ? <Circle /> : null}</span><span>{translateStage(step.step_name)}</span><strong className="sr-only">{completed ? 'Concluída' : 'Pendente'}</strong></li>;})}</ul> : <p>Roteiro não informado para esta peça.</p>}<small className="sr-only">Etapas conforme registros da peça e leituras aprovadas; inclui conclusões por CSV.</small></div>
    <div className="lf-search-piece-status" data-status={piece.status}><span>{status}</span><span className="sr-only">Etapa atual registrada: {translateStage(piece.current_stage)}</span>{piece.is_blocked && <p role="status" className="text-destructive">Bloqueada: {piece.block_reason || 'Conferir bloqueio da peça.'}</p>}</div>
    <div className="lf-search-piece-actions">{canConsult && <Link className="sr-only" to={`/consulta-pedidos?kind=piece&id=${encodeURIComponent(piece.id)}`}>Abrir detalhes desta peça</Link>}{canConsult && <DismissibleDetails><summary aria-label={`Ações da peça ${piece.traceability_code || piece.piece_uid}`}><MoreVertical /></summary><div><button type="button" onClick={onDetails}>Detalhes da peça</button></div></DismissibleDetails>}</div>
    {latest && <p className="lf-search-piece-latest sr-only">Última leitura: {translateStage(latest.step_name)} · {latest.status === 'approved' ? 'Aprovada' : latest.status === 'rejected' ? 'Reprovada' : latest.status} · {latest.cell_name || 'Célula não informada'} · {new Date(latest.created_at).toLocaleString('pt-BR')}</p>}
  </article>;
}
