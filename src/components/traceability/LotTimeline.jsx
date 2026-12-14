import { useState, useEffect, useMemo } from 'react';
import '@/styles/operations-reference.css';
import '@/styles/block1-history.css';
import { useQuery } from '@tanstack/react-query';
import { supabase } from '@/lib/supabaseClient';
import { KANBAN_STAGES } from '@/hooks/useTraceability';
import { cn } from '@/lib/utils';
import { fetchExternalPackagingHistory } from '@/lib/externalPackagingHistory';
import { getWorkspaceContext, workspaceError } from '@/lib/sectorWorkspaceRuntime.mjs';
import {
  GitBranch,
  CheckCircle, XCircle, AlertCircle, ArrowRightLeft,
  Play, Square, RefreshCw, FileCheck, ChevronRight, Search, ArrowRight,
} from 'lucide-react';

const EVENT_ICONS = {
  start:    { icon: Play,          color: 'text-blue-500',   bg: 'bg-blue-100 dark:bg-blue-900/30' },
  finish:   { icon: CheckCircle,   color: 'text-green-500',  bg: 'bg-green-100 dark:bg-green-900/30' },
  pause:    { icon: Square,        color: 'text-amber-500',  bg: 'bg-amber-100 dark:bg-amber-900/30' },
  block:    { icon: AlertCircle,   color: 'text-red-500',    bg: 'bg-red-100 dark:bg-red-900/30' },
  unblock:  { icon: CheckCircle,   color: 'text-emerald-500',bg: 'bg-emerald-100 dark:bg-emerald-900/30' },
  rework:   { icon: RefreshCw,     color: 'text-orange-500', bg: 'bg-orange-100 dark:bg-orange-900/30' },
  scrap:    { icon: XCircle,       color: 'text-red-600',    bg: 'bg-red-100 dark:bg-red-900/30' },
  transfer: { icon: ArrowRightLeft,color: 'text-purple-500', bg: 'bg-purple-100 dark:bg-purple-900/30' },
  note:     { icon: GitBranch,     color: 'text-slate-500',  bg: 'bg-slate-100 dark:bg-slate-800' },
  external_reconciliation: { icon: FileCheck, color: 'text-sky-600', bg: 'bg-sky-100 dark:bg-sky-900/30' },
};

const EVENT_LABELS = {
  start: 'Início', finish: 'Conclusão', pause: 'Pausa', block: 'Bloqueio',
  unblock: 'Desbloqueio', rework: 'Retrabalho', scrap: 'Reprovação',
  transfer: 'Transferência', note: 'Registro',
};

const READING_STATUS_CONFIG = {
  approved:       { label: 'Aprovada',   color: 'text-emerald-600', bg: 'bg-emerald-50 dark:bg-emerald-900/20' },
  rejected:       { label: 'Reprovada',  color: 'text-red-600',     bg: 'bg-red-50 dark:bg-red-900/20' },
  duplicated:     { label: 'Duplicada',  color: 'text-amber-600',   bg: 'bg-amber-50 dark:bg-amber-900/20' },
  blocked:        { label: 'Bloqueada',  color: 'text-red-600',     bg: 'bg-red-50 dark:bg-red-900/20' },
  pending_review: { label: 'Em análise', color: 'text-sky-600',     bg: 'bg-sky-50 dark:bg-sky-900/20' },
};

const EMPTY_READINGS = [];

export default function LotTimeline({ trace, filters = {}, onAvailableShifts }) {
  const [selectedLotId, setSelectedLotId] = useState(null);
  const [lotSearch, setLotSearch] = useState('');
  const [showAllReadings, setShowAllReadings] = useState(false);
  const [showAllEvents, setShowAllEvents] = useState(false);
  const selectedLot = trace.lots.data.find(l => l.id === selectedLotId);
  const workspace = getWorkspaceContext();
  const cacheScope = [workspace?.id, workspace?.generation];

  const { data: events = [], isLoading: eventsLoading, error: eventsError } = useQuery({
    queryKey: ['lot-events', selectedLotId, ...cacheScope],
    queryFn: async ({ signal }) => {
      // lot_step_events.user_id aponta para auth.users (não há relação com profiles),
      // então os nomes dos autores vêm numa consulta à parte que não derruba a linha do tempo.
      const [{ data, error }, external] = await Promise.all([
        supabase.from('lot_step_events').select('*')
          .eq('lot_id', selectedLotId).order('created_at', { ascending: true }).abortSignal(signal),
        fetchExternalPackagingHistory({ lotId: selectedLotId, signal }),
      ]);
      if (workspace && getWorkspaceContext() !== workspace) throw workspaceError();
      if (error) throw error;
      const rows = data || [];
      const authorIds = [...new Set(rows.map(row => row.user_id).filter(Boolean))];
      let authors = new Map();
      if (authorIds.length) {
        try {
          const { data: profiles, error: profilesError } = await supabase.from('profiles').select('id, name, role')
            .in('id', authorIds).abortSignal(signal);
          if (!profilesError) authors = new Map((profiles || []).map(profile => [profile.id, profile]));
        } catch (profileFailure) {
          if (profileFailure?.name === 'AbortError') throw profileFailure;
        }
        if (workspace && getWorkspaceContext() !== workspace) throw workspaceError();
      }
      return [...rows.map(row => ({ ...row, profiles: authors.get(row.user_id) || null })), ...external];
    },
    enabled: !!selectedLot,
    retry: false,
  });

  // Busca TODAS as leituras do lote diretamente — sem depender do join do useTraceability
  const { data: lotReadings = EMPTY_READINGS, isLoading: readingsLoading, error: readingsError } = useQuery({
    queryKey: ['lot-readings', selectedLotId, ...cacheScope],
    queryFn: async ({ signal }) => {
      const { data, error } = await supabase
        .from('production_stage_readings')
        .select('*')
        .eq('lot_id', selectedLotId)
        .order('created_at', { ascending: false })
        .abortSignal(signal);
      if (workspace && getWorkspaceContext() !== workspace) throw workspaceError();
      if (error) throw error;
      return data || [];
    },
    enabled: !!selectedLot,
    staleTime: 0,
    retry: false,
  });

  const availableShifts = useMemo(() => [...new Set(lotReadings.map(reading => String(reading.shift_id ?? reading.shift_number ?? reading.shift ?? reading.turno ?? '')).filter(Boolean))].sort(), [lotReadings]);
  useEffect(() => { onAvailableShifts?.(availableShifts); }, [availableShifts, onAvailableShifts]);

  const stageKey = code => String(code || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLocaleLowerCase('pt-BR');
  const stageInfo = code => KANBAN_STAGES.find(stage => stage.code === stageKey(code) || stageKey(stage.label) === stageKey(code) || (stageKey(code) === 'borda' && stage.code === 'edge'));
  const stageColor = code => stageColors[stageInfo(code)?.code || code] || '#758399';
  const stageLabel = code => stageInfo(code)?.label || code || '—';
  const stageColors = { cut: '#ff409d', edge: '#ff901b', drill: '#ffcf22', cnc: '#269bff', joinery: '#9553ed', separation: '#73869e', packaging: '#19c58c', completed: '#19c58c' };
  const formatDate = value => { const date = /^\d{4}-\d{2}-\d{2}$/.test(value || '') ? new Date(`${value}T12:00:00`) : new Date(value); return value && Number.isFinite(date.getTime()) ? date.toLocaleDateString('pt-BR') : '—'; };
  const formatTime = value => value && Number.isFinite(new Date(value).getTime()) ? new Date(value).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }).replace(',', '') : '—';
  const inPeriod = row => {
    if (filters.until && (!Number.isFinite(new Date(row.created_at).getTime()) || new Date(row.created_at).getTime() > new Date(`${filters.until}T23:59:59.999`).getTime())) return false;
    return !filters.shift || filters.shift === 'all' || String(row.shift_id ?? row.shift_number ?? row.shift ?? row.turno ?? '') === filters.shift;
  };
  const filteredReadings = lotReadings.filter(inPeriod);
  const readingEvents = filteredReadings.map(reading => ({
    id: `reading-${reading.id}`, step_code: reading.step_name,
    event_type: reading.status === 'approved' ? 'finish' : reading.status === 'rejected' ? 'scrap' : 'note',
    notes: `${reading.status === 'approved' ? 'Baixa registrada' : 'Leitura registrada'} · ${reading.tag_value || 'sem tag'}`,
    quantity: Number(reading.quantity) || 1, created_at: reading.created_at, operator: reading.operator, source: 'reading',
  }));
  const combinedEvents = [...events.filter(inPeriod), ...readingEvents].sort((a, b) => new Date(a.created_at) - new Date(b.created_at));
  const visibleEvents = showAllEvents ? combinedEvents : combinedEvents.slice(-5);
  const visibleReadings = showAllReadings ? filteredReadings : filteredReadings.slice(0, 5);
  const matchingLots = trace.lots.data.filter(lot => `${lot.lot_code || ''} ${lot.production_orders?.customer_name || lot.customer_name || ''}`.toLocaleLowerCase('pt-BR').includes(lotSearch.toLocaleLowerCase('pt-BR')));
  const order = selectedLot?.production_orders;
  const start = selectedLot?.started_at || selectedLot?.production_start_date || events.find(event => event.event_type === 'start')?.created_at;
  const quantity = selectedLot?.planned_quantity ?? selectedLot?.total_quantity ?? selectedLot?.traceability_progress?.total;

  return <div className="lf-timeline-workspace lf-block1-history">
    <aside className="lf-timeline-catalog" aria-label="Selecionar lote do histórico">
      <h3>Selecionar Lote</h3>
      <label className="lf-history-search"><span className="sr-only">Buscar lote ou cliente no histórico</span><input value={lotSearch} onChange={event => setLotSearch(event.target.value)} placeholder="Buscar lote ou cliente…" /><Search aria-hidden="true" /></label>
      <div className="lf-history-lot-list">
        {matchingLots.map(lot => <button type="button" key={lot.id} aria-pressed={selectedLotId === lot.id} onClick={() => { setSelectedLotId(lot.id); setShowAllReadings(false); setShowAllEvents(false); }}>
          <span className="lf-history-lot-name"><strong>{lot.lot_code}</strong><small>{lot.production_orders?.customer_name || lot.customer_name || 'Cliente não informado'}</small>{lot.pcp_order_load_code && <small>Carga {lot.pcp_order_load_code}</small>}</span>
          <span className="lf-history-stage" style={{ '--history-stage': stageColor(lot.current_stage) }}><i aria-hidden="true" />{stageLabel(lot.current_stage)}</span><ChevronRight aria-hidden="true" />
        </button>)}
        {!matchingLots.length && <p className="lf-history-empty">Nenhum lote encontrado.</p>}
      </div>
    </aside>
    <div className="lf-history-details">
      {!selectedLot ? <div className="lf-history-placeholder"><GitBranch aria-hidden="true" /><p>Selecione um lote para ver o histórico</p><small>O histórico mostra todos os eventos e movimentações do lote</small></div> : <>
        <section className="lf-history-context" aria-label="Identificação do lote acessado">
          <h3>Lote {selectedLot.lot_code}<span className="lf-history-stage" style={{ '--history-stage': stageColor(selectedLot.current_stage) }}><i aria-hidden="true" />{stageLabel(selectedLot.current_stage)}</span>{(order?.order_code || order?.order_number) && <small className="lf-history-order">Pedido {order.order_code || order.order_number}</small>}{selectedLot.pcp_order_load_code && <small className="lf-history-order">Carga {selectedLot.pcp_order_load_code}</small>}</h3>
          <dl><div><dt>Cliente</dt><dd>{order?.customer_name || selectedLot.customer_name || '—'}</dd></div><div><dt>Produto</dt><dd>{selectedLot.product_name || order?.product_name || '—'}</dd></div><div><dt>Qtd. planejada</dt><dd>{quantity !== undefined && quantity !== null && Number.isFinite(Number(quantity)) ? `${Number(quantity).toLocaleString('pt-BR')} peças` : '—'}</dd></div><div><dt>Início da produção</dt><dd>{formatDate(start)}</dd></div><div><dt>Previsão de término</dt><dd>{formatDate(selectedLot.expected_completion_date || order?.delivery_date || order?.finalization_date)}</dd></div></dl>
        </section>
        <section className="lf-history-collection">
          <h4>Histórico de Coleta{readingsLoading && <RefreshCw className="animate-spin" aria-label="Carregando coletas" />}</h4>
          {readingsLoading ? <p className="lf-history-empty">Carregando coletas…</p> : readingsError ? <p role="alert" className="lf-history-empty text-destructive">Não foi possível carregar as coletas deste lote. {readingsError.message}</p> : !filteredReadings.length ? <p className="lf-history-empty">{lotReadings.length ? 'Nenhuma coleta no período e turno selecionados.' : 'Nenhuma coleta registrada para este lote.'}</p> : <>
            <div className="lf-timeline-readings"><table aria-label="Leituras do lote"><thead><tr><th>#</th><th>Código da leitura</th><th>Etapa</th><th>Célula</th><th>Operador</th><th>Máquina</th><th>Resultado</th><th>Data e hora</th></tr></thead><tbody>{visibleReadings.map((reading, index) => {
              const config = READING_STATUS_CONFIG[reading.status] || READING_STATUS_CONFIG.pending_review;
              const Icon = reading.status === 'approved' ? CheckCircle : reading.status === 'rejected' ? XCircle : AlertCircle;
              return <tr key={reading.id}><td>{index + 1}</td><td>{reading.tag_value || '—'}</td><td><span className="lf-history-stage" style={{ '--history-stage': stageColor(reading.step_name) }}><i aria-hidden="true" />{stageLabel(reading.step_name)}</span></td><td>{reading.cell_name || '—'}</td><td>{reading.operator || '—'}</td><td>{reading.machine_name || '—'}</td><td><span data-status={reading.status} className={cn('lf-history-reading-result', config.color)}><Icon aria-hidden="true" />{config.label}</span></td><td>{formatTime(reading.created_at)}</td></tr>;
            })}</tbody></table></div>
            <footer><span>Mostrando {visibleReadings.length} de {filteredReadings.length} leituras.</span>{filteredReadings.length > 5 && <button type="button" onClick={() => setShowAllReadings(!showAllReadings)}>{showAllReadings ? 'Mostrar últimas 5 leituras' : 'Ver todas as leituras'}<ArrowRight aria-hidden="true" /></button>}</footer>
          </>}
        </section>
        <section className="lf-timeline-events lf-history-event-panel">
          <h4>Linha do Tempo de Eventos</h4>
          {eventsLoading ? <p className="lf-history-empty">Carregando eventos…</p> : eventsError ? <p role="alert" className="lf-history-empty text-destructive">Histórico incompleto: não foi possível carregar os eventos deste lote. {eventsError.message}</p> : !combinedEvents.length ? <p className="lf-history-empty">{events.length || lotReadings.length ? 'Nenhum evento no período e turno selecionados.' : 'Nenhum evento de status registrado para este lote'}</p> : <ol>{visibleEvents.map(event => {
            const config = EVENT_ICONS[event.event_type] || EVENT_ICONS.note, Icon = config.icon;
            return <li key={event.id} style={{ '--history-stage': stageColor(event.step_code) }}><span className="lf-history-event-dot" aria-hidden="true" /><time dateTime={event.created_at}>{formatTime(event.created_at)}</time><Icon className={config.color} aria-hidden="true" /><div><p>{event.notes || `${EVENT_LABELS[event.event_type] || 'Registro'} na etapa de ${stageLabel(event.step_name || event.step_code)}.`}</p><small><span>{event.event_label || EVENT_LABELS[event.event_type] || 'Registro'}</span> · {stageLabel(event.step_name || event.step_code)}{event.quantity > 0 && <> · <span>{event.quantity} pç</span></>}</small></div><span className="lf-history-event-operator">{event.profiles?.name || event.operator || '—'}</span></li>;
          })}</ol>}
          {!eventsLoading && !eventsError && combinedEvents.length > 5 && <footer><span>Mostrando {visibleEvents.length} de {combinedEvents.length} eventos.</span><button type="button" onClick={() => setShowAllEvents(!showAllEvents)}>{showAllEvents ? 'Mostrar últimos 5 eventos' : 'Ver todos os eventos'}<ArrowRight aria-hidden="true" /></button></footer>}
        </section>
      </>}
    </div>
  </div>;
}
