import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { ChevronLeft, ChevronRight, Eye, Layers3, PackageCheck, PackageSearch, UsersRound } from 'lucide-react';
import { supabase } from '@/lib/supabaseClient';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import { canUserViewRoute } from '@/config/appRoutes';
import { recentCompletionSince } from '@/lib/lotProgress';

export const canShowOperationalLotProgress = user =>
  canUserViewRoute(user, '/consulta-pedidos') || canUserViewRoute(user, '/acompanhamento-lotes');

export async function fetchPcpBatchProgress(lotIds = [], { operational = false, signal, assertScope } = {}) {
  if (!operational && !lotIds.length) return [];
  const batches = new Map();
  for (let offset = 0; operational ? offset === 0 : offset < lotIds.length; offset += 100) {
    assertScope?.();
    signal?.throwIfAborted();
    let query = supabase.from('promob_import_batches')
      .select(`id, general_lot_code, file_name, status, total_parts,
        completed_parts, pending_parts, progress_percent, total_operations, completed_operations,
        client_lots_count, customers_count, imported_at, created_at, production_lots!inner(id)`);
    // Operational progress exists even when the lot has no operator production
    // entries in the dashboard's time period. Workspace/RLS still scopes rows.
    if (!operational) query = query.in('production_lots.id', lotIds.slice(offset, offset + 100));
    if (signal) query = query.abortSignal(signal);
    // Lote concluído (arquivado pelo banco ao terminar ou ao ser encerrado) fica
    // 1 dia no painel e depois só no Histórico do PCP.
    const { data, error } = await query
      .or(`production_archived.eq.false,production_completed_at.gt."${recentCompletionSince()}"`)
      .in('status', ['parsed', 'processed'])
      .order('created_at', { ascending: false }).order('id').limit(20);
    assertScope?.();
    signal?.throwIfAborted();
    if (error) throw error;
    (data || []).forEach((batch) => batches.set(batch.id, batch));
  }
  return [...batches.values()].sort((a, b) => String(b.created_at).localeCompare(String(a.created_at))).slice(0, 20);
}

export default function GeneralLotProgressPanel({ lotIds = [], operational = false, scopeKey = '', querySchedule, compact = false, table = false }) {
  const { data: batches = [], isLoading, isError } = useQuery({
    queryKey: ['pcp-batches', 'dashboard', operational ? 'current' : 'production-period', scopeKey, lotIds],
    queryFn: ({ signal }) => querySchedule
      ? querySchedule.run('lots', signal, assertScope => fetchPcpBatchProgress(lotIds, { operational, signal, assertScope }))
      : fetchPcpBatchProgress(lotIds, { operational }),
    enabled: (operational || lotIds.length > 0) && (querySchedule?.enabled ?? true),
    ...(querySchedule ? { refetchOnWindowFocus: false, refetchOnReconnect: false } : {}),
    staleTime: 10_000,
    refetchInterval: false,
    meta: { recoveryStaleTimeMs: 60_000 },
  });
  const visible = batches;
  if (table) return <LotProgressTable key={scopeKey} batches={visible} isLoading={isLoading} isError={isError} operational={operational} />;
  return <LotProgressDetails visible={visible} isLoading={isLoading} isError={isError} operational={operational} compact={compact} />;
}

function LotProgressDetails({ visible, isLoading, isError, operational, compact }) {
  const totalPieces = visible.reduce((sum, batch) => sum + Number(batch.total_parts || 0), 0);
  const completedPieces = visible.reduce((sum, batch) => sum + Number(batch.completed_parts || 0), 0);
  const pendingPieces = visible.reduce((sum, batch) => sum + Number(batch.pending_parts ?? Math.max(0, Number(batch.total_parts || 0) - Number(batch.completed_parts || 0))), 0);
  const clientLots = visible.reduce((sum, batch) => sum + Number(batch.client_lots_count || 0), 0);
  const overallPercent = totalPieces > 0 ? ((completedPieces / totalPieces) * 100).toFixed(2) : '0.00';

  const detail = (
    <div className="general-lot-progress-panel rounded-2xl border border-white/60 dark:border-white/10 bg-white/80 dark:bg-card/75 backdrop-blur-md p-5 sm:p-6 space-y-5 shadow-[0_8px_30px_rgb(0,0,0,0.06)] dark:shadow-[0_8px_30px_rgb(0,0,0,0.25)] transition-all">
      {/* Cabeçalho com recuo à direita para não colidir com os controles flutuantes do painel */}
      <div>
        <div className="flex items-center gap-2 flex-wrap">
          <Layers3 className="w-5 h-5 text-blue-500 shrink-0" />
          <h3 className="font-semibold text-base text-foreground tracking-tight">{operational ? 'Andamento atual dos lotes' : 'Andamento dos pedidos por célula produtiva'}</h3>
          <span className="text-xs font-semibold rounded-full bg-blue-500/10 text-blue-600 dark:text-blue-400 px-2.5 py-0.5 border border-blue-500/20">
            {visible.length} lote{visible.length === 1 ? '' : 's'}
          </span>
        </div>
        <p className="text-xs sm:text-sm text-muted-foreground mt-1">
          {operational
            ? 'Até os 20 lotes PCP mais recentes autorizados neste setor. Estado atual, independente do período dos indicadores de produção; inclui baixas confirmadas por CSV e encerramento administrativo.'
            : 'Pedidos com produção no recorte selecionado. As barras mostram o progresso consolidado por célula produtiva.'}
        </p>
      </div>

      {visible.length > 0 && (
        <div className="rounded-xl bg-blue-50/70 dark:bg-blue-950/30 border border-blue-200/60 dark:border-blue-900/40 p-4 space-y-3 shadow-sm">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0">
              <div className="h-10 w-10 rounded-xl bg-blue-500/15 dark:bg-blue-500/20 text-blue-600 dark:text-blue-400 flex items-center justify-center font-bold text-xs shrink-0 border border-blue-500/20">
                <Layers3 className="w-5 h-5" />
              </div>
              <div className="min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="text-[11px] uppercase font-bold tracking-wider text-blue-600 dark:text-blue-400">
                    Lote
                  </span>
                  <span className="text-xs text-muted-foreground font-medium">· Progresso Consolidado</span>
                </div>
                <p className="text-xs text-muted-foreground mt-0.5">
                  <strong className="text-foreground font-semibold tabular-nums">{completedPieces.toLocaleString('pt-BR')}</strong> de{' '}
                  <strong className="text-foreground font-semibold tabular-nums">{totalPieces.toLocaleString('pt-BR')}</strong> peças finalizadas
                </p>
              </div>
            </div>

            <div className="flex items-baseline gap-1.5 self-start sm:self-auto shrink-0 bg-white/80 dark:bg-card/80 px-3.5 py-1.5 rounded-xl border border-blue-200/50 dark:border-blue-800/40 shadow-xs">
              <span className="text-2xl sm:text-3xl font-black text-blue-600 dark:text-blue-400 tracking-tight tabular-nums">
                {overallPercent}%
              </span>
              <span className="text-xs text-muted-foreground font-medium">concluído</span>
            </div>
          </div>

          <div className="h-3 w-full rounded-full bg-secondary/60 dark:bg-secondary/40 overflow-hidden p-0.5 border border-border/30">
            <div
              className="h-full rounded-full bg-gradient-to-r from-blue-500 via-sky-500 to-indigo-600 shadow-[0_0_12px_rgba(59,130,246,0.4)] transition-all duration-1000 ease-out"
              style={{ width: `${Math.max(0, Math.min(100, Number(overallPercent)))}%` }}
            />
          </div>
        </div>
      )}

      <div className="grid grid-cols-2 xl:grid-cols-4 gap-3">
        <Summary icon={Layers3} label="Pedidos" value={clientLots} />
        <Summary icon={PackageCheck} label="Peças finais" value={`${completedPieces}/${totalPieces}`} />
        <Summary icon={PackageSearch} label="Peças faltantes" value={pendingPieces.toLocaleString('pt-BR')} />
        <Summary icon={UsersRound} label="Lotes" value={visible.length} />
      </div>

      {isError ? <p role="alert" className="text-sm text-destructive">Não foi possível carregar os lotes do recorte.</p> : isLoading ? (
        <p className="text-xs text-muted-foreground py-5 text-center">Carregando lotes PCP…</p>
      ) : visible.length === 0 ? (
        <p className="text-xs text-muted-foreground py-5 text-center border border-dashed border-border/50 rounded-xl">
          {operational ? 'Nenhum lote PCP autorizado disponível neste setor.' : 'Nenhum lote PCP vinculado aos registros selecionados.'}
        </p>
      ) : (
        <div className="general-lot-progress-list space-y-2.5 max-h-72 overflow-y-auto pr-1">
          {visible.map((batch) => {
            const percent = Math.max(0, Math.min(100, Number(batch.progress_percent || 0)));
            return (
              <div key={batch.id} className="rounded-xl border border-border/50 bg-secondary/20 dark:bg-secondary/15 px-3.5 py-3 space-y-2 hover:bg-secondary/30 transition-colors">
                <div className="flex items-center justify-between gap-3 text-xs">
                  <div className="min-w-0">
                    <span className="font-semibold text-foreground">Lote </span>
                    <span className="font-mono font-bold text-foreground">{batch.general_lot_code || batch.file_name || '—'}</span>
                    <span className="text-muted-foreground"> · {Number(batch.client_lots_count || 0)} pedidos</span>
                  </div>
                  <strong className="text-blue-600 dark:text-blue-400 shrink-0 font-semibold">{percent}% das operações</strong>
                </div>
                <div className="h-2 rounded-full bg-secondary/80 overflow-hidden">
                  <div className="h-full rounded-full bg-gradient-to-r from-blue-500 to-indigo-600 transition-all duration-700 ease-out" style={{ width: `${percent}%` }} />
                </div>
                <div className="flex justify-between gap-3 text-[10px] text-muted-foreground">
                  <span>{Number(batch.completed_operations || 0)}/{Number(batch.total_operations || 0)} operações concluídas</span>
                  <span>{Number(batch.completed_parts || 0)}/{Number(batch.total_parts || 0)} peças finalizadas · {Number(batch.pending_parts ?? Math.max(0, Number(batch.total_parts || 0) - Number(batch.completed_parts || 0)))} faltantes</span>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
  if (!compact) return detail;
  return <section className="productivity-lot-preview">
    <header><h3>{operational ? 'Andamento atual dos lotes' : 'Andamento dos pedidos por célula produtiva'}</h3><p>Operações confirmadas · estado atual autorizado</p></header>
    {isError ? <p role="alert" className="text-sm text-destructive">Não foi possível carregar os lotes do recorte.</p> : isLoading ? <p role="status" className="text-xs text-muted-foreground">Carregando lotes PCP…</p> : !visible.length ? <p className="text-xs text-muted-foreground">Nenhum lote PCP autorizado disponível neste setor.</p> : <div className="productivity-lot-preview-list">{visible.map(batch => {
      const total = Number(batch.total_operations || 0), completed = Number(batch.completed_operations || 0);
      const hasProgress = batch.progress_percent != null && Number.isFinite(Number(batch.progress_percent));
      const percent = hasProgress ? Math.max(0, Math.min(100, Number(batch.progress_percent))) : null;
      return <div key={batch.id} className="productivity-lot-row"><strong>Lote {batch.general_lot_code || batch.file_name || '—'}</strong><span>{total > 0 ? `${completed}/${total}` : 'Sem operações'}</span><i aria-hidden="true"><b style={{ width: `${percent ?? 0}%` }} /></i><strong>{percent == null ? '—' : `${percent.toLocaleString('pt-BR', { maximumFractionDigits: 1 })}%`}</strong></div>;
    })}</div>}
    <details className="productivity-lot-details"><summary>Conferir peças, pedidos e operações</summary><div>{detail}</div></details>
  </section>;
}

const lotNumber = value => value != null && Number.isFinite(Number(value)) ? Number(value).toLocaleString('pt-BR', { maximumFractionDigits: 1 }) : '—';
const lotPair = (done, total) => total != null ? `${lotNumber(done)} / ${lotNumber(total)}` : '—';

function LotProgressTable({ batches, isLoading, isError, operational }) {
  const [page, setPage] = useState(0);
  const [pageSize, setPageSize] = useState(5);
  const pages = Math.ceil(batches.length / pageSize) || 1;
  const current = Math.min(page, pages - 1);
  const totals = batches.reduce((sum, batch) => {
    const total = Number(batch.total_parts), done = Number(batch.completed_parts);
    if (!Number.isFinite(total) || !Number.isFinite(done)) return sum;
    return { total: sum.total + total, done: sum.done + done, known: sum.known + 1 };
  }, { total: 0, done: 0, known: 0 });
  const showTotals = totals.known > 0 && totals.total > 0;
  return (
    <section className="productivity-lot-table">
      <header>
        <h3>Andamento atual dos lotes <span>PCP</span></h3>
        {showTotals && <dl className="productivity-lot-totals" aria-label="Resumo dos lotes PCP">
          <div><dt>Peças finalizadas</dt><dd>{lotNumber(totals.done)} <small>/ {lotNumber(totals.total)}</small></dd></div>
          <div data-tone="pending"><dt>Faltantes</dt><dd>{lotNumber(Math.max(0, totals.total - totals.done))}</dd></div>
          <div data-tone="progress"><dt>Progresso geral</dt><dd>{lotNumber(totals.done / totals.total * 100)}%</dd></div>
        </dl>}
        {batches.length > 0 && <nav aria-label="Páginas dos lotes PCP">
          <button type="button" aria-label="Página anterior" onClick={() => setPage(current - 1)} disabled={current === 0}><ChevronLeft aria-hidden="true" /></button>
          {Array.from({ length: pages }, (_, index) => <button type="button" key={index} aria-label={`Página ${index + 1}`}
            aria-current={current === index ? 'page' : undefined} onClick={() => setPage(index)}>{index + 1}</button>)}
          <button type="button" aria-label="Próxima página" onClick={() => setPage(current + 1)} disabled={current === pages - 1}><ChevronRight aria-hidden="true" /></button>
          <select aria-label="Lotes por página" value={pageSize} onChange={event => { setPageSize(Number(event.target.value)); setPage(0); }}>
            {[5, 10, 20].map(size => <option key={size} value={size}>{size} por página</option>)}
          </select>
        </nav>}
      </header>
      {isError && <p role="alert">Não foi possível carregar os lotes do recorte.</p>}
      {isLoading && <p role="status">Carregando lotes PCP…</p>}
      {!isLoading && !isError && !batches.length && <p>Nenhum lote PCP autorizado disponível neste setor.</p>}
      {batches.length > 0 && <div className="productivity-lot-table-scroll">
        <table aria-label="Andamento atual dos lotes PCP">
          <colgroup>{['lot', 'orders', 'operations', 'completed', 'missing', 'progress', 'state', 'actions'].map(column => <col key={column} className={`lot-column-${column}`} />)}</colgroup>
          <thead><tr><th>Lote geral</th><th>Pedidos</th><th>Operações concluídas</th><th>Peças finalizadas</th><th>Faltantes</th><th>Progresso</th><th>Situação</th><th>Ações</th></tr></thead>
          <tbody>{batches.slice(current * pageSize, (current + 1) * pageSize).map(batch => {
            const percent = batch.progress_percent != null && Number.isFinite(Number(batch.progress_percent))
              ? Math.min(100, Math.max(0, Number(batch.progress_percent))) : null;
            const lot = batch.general_lot_code || batch.file_name || '—';
            const finished = percent === 100;
            const pending = batch.pending_parts ?? (batch.total_parts != null && batch.completed_parts != null ? Math.max(0, Number(batch.total_parts) - Number(batch.completed_parts)) : null);
            const near = !finished && percent != null && percent >= 99 && pending != null && pending > 0 && pending <= 5;
            const idle = percent === 0;
            const state = finished ? 'Operações concluídas' : percent == null ? 'Sem progresso informado' : idle ? 'Não iniciado' : near ? `Falta${pending === 1 ? '' : 'm'} ${lotNumber(pending)} peça${pending === 1 ? '' : 's'}` : 'Em andamento';
            return <tr key={batch.id} data-complete={finished} data-state={finished ? 'done' : idle ? 'idle' : near ? 'near' : 'progress'}>
              <td><strong>{lot}</strong></td>
              <td>{lotNumber(batch.client_lots_count)}</td>
              <td>{lotPair(batch.completed_operations, batch.total_operations)}</td>
              <td>{lotPair(batch.completed_parts, batch.total_parts)}</td>
              <td className="productivity-lot-pending">{lotNumber(pending)}</td>
              <td><span className="productivity-lot-progress">{percent != null && <i aria-hidden="true"><b style={{ width: `${percent}%` }} /></i>}<strong>{percent == null ? '—' : `${lotNumber(percent)}%`}</strong></span></td>
              <td><span className="productivity-lot-state">{state}</span></td>
              <td><Dialog>
                <DialogTrigger asChild><Button type="button" variant="outline" size="icon" aria-label={`Detalhes do lote ${lot}`}><Eye aria-hidden="true" /></Button></DialogTrigger>
                <DialogContent className="max-w-3xl"><DialogHeader><DialogTitle>Lote {lot}</DialogTitle><DialogDescription>Peças, pedidos e operações confirmadas.</DialogDescription></DialogHeader>
                  <LotProgressDetails visible={[batch]} operational={operational} />
                </DialogContent>
              </Dialog></td>
            </tr>;
          })}</tbody>
        </table>
      </div>}
    </section>
  );
}

function Summary({ icon: Icon, label, value }) {
  return (
    <div className="rounded-xl bg-secondary/30 dark:bg-secondary/20 border border-border/40 px-3.5 py-2.5 flex items-center gap-3 min-w-0">
      <div className="p-2 rounded-lg bg-blue-500/10 text-blue-500 shrink-0">
        <Icon className="w-4 h-4" />
      </div>
      <div className="min-w-0">
        <p className="text-sm font-bold text-foreground truncate">{value}</p>
        <p className="text-[11px] text-muted-foreground truncate">{label}</p>
      </div>
    </div>
  );
}
