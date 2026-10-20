import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useInfiniteQuery } from '@tanstack/react-query';
import { KANBAN_STAGES, translateStage } from '@/hooks/useTraceability';
import { fetchTraceabilityBoardLots } from '@/lib/productionHistoryService';
import { Search, RefreshCw, Layers, CheckCircle2, MapPin, Route } from 'lucide-react';
import { cn } from '@/lib/utils';
import { searchTraceabilityPieces } from '@/lib/traceabilityPieceSearch';
import { pieceMachiningText } from '@/lib/pieceMachining.mjs';
import { useSectorWorkspace } from '@/components/sectors/SectorWorkspace';
import { useAuth } from '@/lib/AuthContext';
import { canUserViewRoute } from '@/config/appRoutes';

export default function LotSearch() {
  // LeoFlow consultation deep link v1
  const [consultationParams] = useSearchParams();
  const consultationInitialQuery = (consultationParams.get('q') || '').slice(0, 80);
  const [query, setQuery] = useState(consultationInitialQuery);
  const [debouncedQuery, setDebouncedQuery] = useState(consultationInitialQuery);
  const [mode, setMode] = useState('piece');
  const [lotCode, setLotCode] = useState(''), [orderCode, setOrderCode] = useState('');
  const [debouncedFilters, setDebouncedFilters] = useState({ lotCode:'', orderCode:'' });
  const workspace = useSectorWorkspace(), { user } = useAuth();
  const scope = workspace?.context;
  useEffect(() => {
    setQuery(consultationInitialQuery); setDebouncedQuery(consultationInitialQuery);
    setMode('piece'); setLotCode(''); setOrderCode(''); setDebouncedFilters({lotCode:'',orderCode:''});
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
  const results = changing ? [] : data?.pages.flatMap(page => mode === 'context' ? page.lots : page.pieces) || [];

  return (
    <div className="space-y-5 max-w-4xl">
      <div className="space-y-3">
        <label className="flex flex-col gap-1 text-xs font-semibold">Pesquisar por
          <select aria-label="Pesquisar rastreabilidade por" value={mode} onChange={event => setMode(event.target.value)} className="h-10 rounded-xl border border-border/60 bg-card px-3 text-sm">
            <option value="piece">Código completo da peça ou usinagem</option>
            <option value="traceability">Código de rastreabilidade</option>
            <option value="machining">Código de usinagem A ou B</option>
            <option value="context">Lote, pedido, cliente ou descrição</option>
          </select>
        </label>
      <div className="relative">
        <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
        <input
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          aria-label="Buscar na rastreabilidade" maxLength={80}
          placeholder={mode === 'context' ? 'Buscar por lote, pedido, cliente ou descrição...' : 'Digite o código completo da peça ou da usinagem...'}
          className="w-full pl-10 pr-4 h-10 rounded-xl border border-border/60 bg-card text-sm text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-[#76FB91]/40 focus:border-[#76FB91]/60"
        />
        {(isFetching || changing) && (
          <RefreshCw className="absolute right-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground animate-spin" />
        )}
      </div>
      {mode !== 'context' && <div className="grid gap-3 sm:grid-cols-2">
        <input aria-label="Filtrar peças pelo lote geral" placeholder="Lote geral (opcional)" maxLength={80} value={lotCode} onChange={event => setLotCode(event.target.value)} className="h-10 rounded-xl border border-border/60 bg-card px-3 text-sm" />
        <input aria-label="Filtrar peças pelo pedido" placeholder="Pedido (opcional)" maxLength={80} value={orderCode} onChange={event => setOrderCode(event.target.value)} className="h-10 rounded-xl border border-border/60 bg-card px-3 text-sm" />
      </div>}
      {mode !== 'context' && <p className="text-xs text-muted-foreground">A busca exige o código completo. Programas de usinagem podem pertencer a várias peças; confira lote, pedido e rastreabilidade de cada resultado.</p>}
      {enabled && <button disabled={isFetching || changing} onClick={() => refetch()} className="inline-flex items-center gap-2 rounded-xl border px-3 py-2 text-xs font-semibold"><RefreshCw className="h-3.5 w-3.5" />Atualizar busca</button>}
      </div>

      {isError && !changing && <div role="alert" className="rounded-xl border border-destructive/40 p-4 text-sm"><p>Não foi possível confirmar a rastreabilidade. {error?.message}</p><button className="mt-2 underline" onClick={() => refetch()}>Tentar novamente</button></div>}

      {results.length > 0 && (
        <div className="grid md:grid-cols-2 gap-3">
          {results.map((lot) => (
            mode === 'context' ? <SearchResult key={lot.id} lot={lot} /> : <PieceSearchResult key={lot.id} piece={lot} canConsult={canUserViewRoute(user, '/consulta-pedidos')} />
          ))}
        </div>
      )}

      {enabled && !changing && !isFetching && !isError && results.length === 0 && (
        <div className="text-center py-12 text-muted-foreground">
          <Search className="w-8 h-8 mx-auto mb-3 opacity-50" />
          <p>{hasNextPage ? 'Nenhuma peça destes filtros nesta página para ' : 'Nenhum resultado encontrado para '}<strong>"{debouncedQuery}"</strong></p>
          <p className="text-xs mt-1">{mode === 'context' ? 'Confira o lote, pedido, cliente ou descrição.' : 'Confira o código completo e os filtros de lote e pedido.'}</p>
        </div>
      )}

      {debouncedQuery.length < 2 && (
        <div className="text-center py-12 text-muted-foreground">
          <Search className="w-8 h-8 mx-auto mb-3 opacity-30" />
          <p className="text-sm">Digite pelo menos 2 caracteres para buscar.</p>
          <p className="text-xs mt-1">Selecione a busca por código da peça ou a consulta geral de lotes e pedidos.</p>
        </div>
      )}
      {hasNextPage && !changing && <button disabled={isFetching} onClick={() => fetchNextPage()} className="rounded-xl border px-4 py-2 text-sm font-semibold">Ver mais peças correspondentes</button>}
    </div>
  );
}

function PieceSearchResult({ piece, canConsult }) {
  const route = piece.route_progress || [];
  const latest = [...(piece.readings || [])].sort((a,b) => String(b.created_at).localeCompare(String(a.created_at)))[0];
  return <article aria-label={`Rastreabilidade da peça ${piece.traceability_code || piece.piece_uid}`} className="space-y-3 rounded-xl border border-border/60 bg-card p-4">
    <p className="text-xs font-semibold">Lote geral <strong>{piece.general_lot_code || 'Não informado'}</strong> · Pedido <strong>{piece.order_number || 'Não informado'}</strong></p>
    <h3 className="text-sm font-bold">{piece.piece_name || piece.description || 'Peça sem descrição'}</h3>
    <p className="text-xs text-muted-foreground">{piece.customer_name || 'Cliente não informado'}</p>
    <dl className="space-y-2 text-xs">
      <div><dt>Código de rastreabilidade</dt><dd className="break-all font-mono font-bold">{piece.traceability_code || piece.piece_uid || 'Não informado'}</dd></div>
      <div><dt>Usinagem</dt><dd className="break-all font-mono font-bold">{pieceMachiningText(piece) || 'Não informada'}</dd></div>
      {['piece_code','machining_code'].includes(piece.matched_by) && <div><dt>{piece.matched_by === 'piece_code' || piece.machining_code === piece.piece_code ? 'Item na origem' : 'Programa legado cadastrado'}</dt><dd className="break-all font-mono font-bold">{piece[piece.matched_by]}</dd></div>}
      <div><dt>Situação registrada</dt><dd>{({ completed:'Concluída',shipped:'Expedida',replacement_requested:'Reposição solicitada',in_progress:'Em produção',planned:'Planejada',active:'Ativa',blocked:'Bloqueada',rejected:'Reprovada' })[piece.status] || piece.status || 'Não informada'}</dd></div>
      <div><dt>Etapa atual registrada</dt><dd>{translateStage(piece.current_stage)}</dd></div>
    </dl>
    {piece.is_blocked && <p role="status" className="text-xs text-destructive">Bloqueada: {piece.block_reason || 'Conferir bloqueio da peça.'}</p>}
    {route.length ? <ul aria-label="Etapas da peça" className="space-y-1 border-t pt-2 text-xs">{route.map(step => <li key={step.step_name} className="flex justify-between gap-2"><span>{translateStage(step.step_name)}</span><strong>{step.collected === step.total ? 'Concluída' : 'Pendente'}</strong></li>)}</ul> : <p className="text-xs text-muted-foreground">Roteiro não informado para esta peça.</p>}
    <p className="text-xs text-muted-foreground">Etapas conforme registros da peça e leituras aprovadas; inclui conclusões por CSV.</p>
    {latest && <p className="text-xs">Última leitura: {translateStage(latest.step_name)} · {latest.status === 'approved' ? 'Aprovada' : latest.status === 'rejected' ? 'Reprovada' : latest.status} · {latest.cell_name || 'Célula não informada'} · {new Date(latest.created_at).toLocaleString('pt-BR')}</p>}
    {canConsult && <Link to={`/consulta-pedidos?kind=piece&id=${encodeURIComponent(piece.id)}`} className="inline-block text-xs font-semibold underline">Abrir detalhes desta peça</Link>}
  </article>;
}

function SearchResult({ lot }) {
  const stage = KANBAN_STAGES.find((item) => item.code === lot.current_stage);
  const progress = lot.traceability_progress || {};
  const routeProgress = lot.route_progress || [];
  const order = lot.production_orders || {};
  const batch = lot.pcp_import_batch || null;
  const total = Number(progress.total || 0);
  const collected = Number(progress.completed || 0);
  const pending = Number(progress.pending || 0);
  const percent = Math.max(0, Math.min(100, Number(progress.percent || 0)));
  const batchPercent = Math.max(0, Math.min(100, Number(batch?.progress_percent || 0)));

  return (
    <div className="bg-card border border-border/60 rounded-xl p-4 space-y-3">
      <div className="flex items-start gap-3">
        <div className={cn('w-9 h-9 rounded-lg flex items-center justify-center shrink-0', stage?.bg || 'bg-secondary/50')}>
          <Layers className={cn('w-4 h-4', stage?.color || 'text-muted-foreground')} />
        </div>
        <div className="min-w-0 flex-1">
          {batch?.general_lot_code && (
            <p className="text-[10px] uppercase tracking-wide text-muted-foreground">
              Lote geral <strong className="font-mono text-foreground">{batch.general_lot_code}</strong>
            </p>
          )}
          <p className="font-semibold text-sm text-foreground break-words">
            Pedido <span className="font-mono">{lot.lot_code}</span>
          </p>
          <p className="text-xs text-muted-foreground break-words">
            {lot.customer_name || order.customer_trade_name || order.customer_name || 'Cliente não informado'}
          </p>
          <p className={cn('text-xs font-medium mt-1', stage?.color)}>{stage?.label || lot.current_stage}</p>
        </div>
      </div>

      <div className="grid grid-cols-3 gap-2 text-center">
        <Metric label="Total" value={total} />
        <Metric label="Coletadas" value={collected} color="text-emerald-600" />
        <Metric label="Faltam" value={pending} color="text-amber-600" />
      </div>

      <div className="space-y-1">
        <div className="flex justify-between text-[11px] text-muted-foreground">
          <span>Pedido · {percent}% completo por célula produtiva</span>
          <span>{collected}/{total}</span>
        </div>
        <div className="h-1.5 bg-secondary rounded-full overflow-hidden">
          <div className="h-full bg-[#2d9c4a]" style={{ width: `${percent}%` }} />
        </div>
      </div>

      {batch?.general_lot_code && (
        <div className="rounded-lg border border-border/50 bg-secondary/20 p-2.5 space-y-1">
          <div className="flex justify-between text-[11px] text-muted-foreground gap-2">
            <span className="truncate">Lote geral {batch.general_lot_code}</span>
            <span className="shrink-0">{batchPercent}% · {Number(batch.completed_parts || 0)}/{Number(batch.total_parts || 0)} finalizadas</span>
          </div>
          <div className="h-1.5 bg-secondary rounded-full overflow-hidden">
            <div className="h-full bg-blue-500" style={{ width: `${batchPercent}%` }} />
          </div>
        </div>
      )}

      <div className="grid sm:grid-cols-2 gap-2 text-xs text-muted-foreground">
        <span className="flex items-center gap-1 min-w-0">
          <Route className="w-3.5 h-3.5 shrink-0" />
          <span className="truncate">{translateStage(lot.current_step)}</span>
        </span>
        <span className="flex items-center gap-1 min-w-0">
          <MapPin className="w-3.5 h-3.5 shrink-0" />
          <span className="truncate">{translateStage(lot.current_cell) || 'Sem célula definida'}</span>
        </span>
      </div>

      {routeProgress.length > 0 && (
        <div className="border-t border-border/60 pt-2 space-y-1">
          {routeProgress.map((step) => (
            <div key={step.id || `${step.step_order}-${step.step_name}`} className="flex items-center justify-between gap-2 text-xs">
              <span className="truncate text-muted-foreground">{translateStage(step.step_name)}</span>
              <span className={cn('font-semibold shrink-0', step.pending === 0 ? 'text-emerald-600' : step.collected > 0 ? 'text-amber-600' : 'text-muted-foreground')}>
                {step.pending === 0 && <CheckCircle2 className="inline w-3 h-3 mr-1" />}
                {step.collected}/{step.total}
              </span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function Metric({ label, value, color = 'text-foreground' }) {
  return (
    <div className="rounded-lg bg-secondary/50 px-2 py-2">
      <p className={cn('text-base font-bold leading-none', color)}>{Number(value) || 0}</p>
      <p className="text-[10px] text-muted-foreground mt-1">{label}</p>
    </div>
  );
}
