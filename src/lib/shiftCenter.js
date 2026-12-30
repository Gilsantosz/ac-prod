// Central do Turno: leitura e regras puras de consolidação para supervisores.
import { plainCellName } from '@/lib/cellNames';
import { flowStageRank } from '@/lib/flowTotals';
import { supabase } from '@/lib/supabaseClient';
import { alertKind } from '@/lib/mesAlertsDashboard';

export const SHIFT_CENTER_ALERT_LABELS = {
  stuck_pieces_group: 'Peças retidas', late_lot: 'Lote atrasado', blocked_lot: 'Lote bloqueado', pending_rework: 'Retrabalho pendente',
  pending_replacement: 'Reposição pendente', incomplete_package: 'Embalagem incompleta', collection_error: 'Erro de coleta',
  stuck_collection: 'Coleta travada', high_rejections: 'Rejeição anormal', high_duplicates: 'Leitura duplicada',
  special_piece: 'Peça especial', pending_special_piece: 'Peça especial', automation_rule: 'Regra de automação',
};
const SEVERITY_RANK = { critical: 4, high: 3, warning: 2, info: 1 };
const num = value => (Number.isFinite(Number(value)) ? Number(value) : 0);

export async function fetchShiftCenterSummary({ date = null, signal } = {}) {
  let request = supabase.rpc('get_shift_center_summary_v1', { p_date: date });
  if (signal) request = request.abortSignal(signal);
  const { data, error } = await request;
  if (error) throw error;
  if (!data || data.version !== 1 || !Array.isArray(data.lots) || !data.replacements) throw new Error('Resumo da Central do Turno incompleto. Atualize novamente.');
  return data;
}

/**
 * Linhas meta x realizado por célula/unidade, a partir da mesma análise do painel
 * (buildDashboardGoalAnalysis). O atingimento só é mostrado quando a análise o
 * confirma; baixas confirmadas sem turno ou meta incompatível ficam "parciais".
 */
export function buildCellBoard(analysisCells = [], collection = []) {
  const collectionByCell = new Map((collection || []).map(row => [String(row.cell || '').trim().toLowerCase(), row]));
  const rows = (analysisCells || []).filter(cell => num(cell.target) > 0 || num(cell.produced) > 0).map(cell => {
    const target = cell.target == null ? null : num(cell.target);
    const produced = num(cell.produced);
    const confirmed = cell.attainment != null && Number.isFinite(Number(cell.attainment));
    const reading = collectionByCell.get(String(cell.cell || '').trim().toLowerCase()) || null;
    const state = confirmed ? 'confirmed' : !num(cell.count) ? 'no_production' : target > 0 ? 'partial' : 'no_target';
    return {
      key: `${cell.cell}|${cell.metric_unit || cell.unitLabel}`, cell: cell.cell, metric_unit: cell.metric_unit, unitLabel: cell.unitLabel || '', produced, target, state,
      attainment: confirmed ? Math.round(Number(cell.attainment) * 10) / 10 : null,
      progress: target > 0 ? Math.min(100, (produced / target) * 100) : null,
      gap: confirmed && target > 0 ? Math.max(0, target - produced) : null,
      readings: reading ? num(reading.readings) : 0, lastReadingAt: reading?.last_at || null,
    };
  });
  const comparable = rows.filter(row => row.attainment != null);
  const bottleneck = comparable.filter(row => row.attainment < 100).sort((a, b) => a.attainment - b.attainment)[0] || null;
  const onTarget = comparable.filter(row => row.attainment >= 100).length;
  const totals = comparable.reduce((sum, row) => ({ produced: sum.produced + Math.min(row.produced, row.target), target: sum.target + row.target }), { produced: 0, target: 0 });
  const order = { confirmed: 0, partial: 1, no_production: 2, no_target: 3 };
  return {
    rows: rows.sort((a, b) => order[a.state] - order[b.state] || (a.attainment ?? a.progress ?? 999) - (b.attainment ?? b.progress ?? 999) || a.cell.localeCompare(b.cell)),
    bottleneck, onTarget, comparable: comparable.length,
    // Média ponderada pela meta, com cada célula limitada a 100%: uma célula acima da meta não esconde outra abaixo.
    attainment: new Set(comparable.map(row => row.metric_unit || row.unitLabel)).size === 1 && totals.target > 0 ? Math.round((totals.produced / totals.target) * 1000) / 10 : null,
  };
}

/** Lotes abertos: mais adiantados primeiro (próximos da separação), concluídos à parte. */
export function rankLots(lots = []) {
  const rows = (lots || []).map(lot => {
    const totalOps = num(lot.total_operations);
    const progress = totalOps > 0 ? (num(lot.completed_operations) / totalOps) * 100 : num(lot.progress_percent);
    return { ...lot, progress: Math.round(Math.min(100, progress) * 10) / 10, totalParts: num(lot.total_parts), completedParts: num(lot.completed_parts), pendingParts: num(lot.pending_parts) };
  });
  const active = rows.filter(lot => lot.progress < 100).sort((a, b) => b.progress - a.progress);
  const done = rows.filter(lot => lot.progress >= 100);
  const avg = rows.length ? Math.round((rows.reduce((sum, lot) => sum + lot.progress, 0) / rows.length) * 10) / 10 : null;
  return { active, done, average: avg, total: rows.length };
}

/** Alertas ativos agrupados por causa (não por ocorrência), mais graves primeiro. */
export function groupAlertsByCause(groups = []) {
  const causes = new Map();
  for (const alert of groups || []) {
    if (alert?.resolved === true) continue;
    const kind = alertKind(alert);
    const cause = causes.get(kind) || { kind, label: SHIFT_CENTER_ALERT_LABELS[kind] || kind, count: 0, severity: 'info', lots: new Set(), pieces: 0 };
    cause.count += alert._count ?? 1;
    if ((SEVERITY_RANK[alert.severity] || 0) > (SEVERITY_RANK[cause.severity] || 0)) cause.severity = alert.severity;
    if (alert.metadata?.general_lot_code) cause.lots.add(alert.metadata.general_lot_code);
    cause.pieces += num(alert.metadata?.piece_count);
    causes.set(kind, cause);
  }
  const list = [...causes.values()].map(cause => ({ ...cause, lots: [...cause.lots].sort() }))
    .sort((a, b) => (SEVERITY_RANK[b.severity] || 0) - (SEVERITY_RANK[a.severity] || 0) || b.count - a.count);
  return {
    causes: list,
    total: list.reduce((sum, cause) => sum + cause.count, 0),
    critical: list.filter(cause => ['critical', 'high'].includes(cause.severity)).reduce((sum, cause) => sum + cause.count, 0),
  };
}

export function ageLabel(iso, now = new Date()) {
  const time = Date.parse(iso);
  if (!Number.isFinite(time)) return '—';
  const minutes = Math.max(0, Math.round((now.getTime() - time) / 60000));
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} h`;
  const days = Math.floor(hours / 24);
  return hours % 24 ? `${days} d ${hours % 24} h` : `${days} d`;
}

export const isOlderThan = (iso, hours, now = new Date()) => Number.isFinite(Date.parse(iso)) && now.getTime() - Date.parse(iso) > hours * 3600000;

/**
 * O que impede os números da central de refletirem a fábrica. Cada item diz o
 * que falta e onde resolver; nenhum número é inventado para preencher a falta.
 */
export function buildDataHealth({ summary, board, cellNames = [], analysisStatus = 'ready', missingTargets = 0 }) {
  const items = [];
  if (!summary) return items;
  const downtime = summary.downtime || {};
  const stops = num(downtime.occurrences) + num(downtime.entries_with_downtime);
  if (!stops) items.push({ id: 'downtime', tone: 'amber', title: 'Nenhuma parada registrada hoje',
    detail: 'Sem paradas, a disponibilidade do OEE fica em 100% e o motivo das perdas não aparece. Registre as paradas no posto de coleta ou em Ocorrências.',
    action: { label: 'Registrar ocorrência', path: '/ocorrencias' } });
  const collected = new Set((summary.collection || []).filter(row => num(row.readings) > 0).map(row => String(row.cell).trim().toLowerCase()));
  const withoutCollection = cellNames.filter(name => !collected.has(String(name).trim().toLowerCase()));
  if (cellNames.length && withoutCollection.length) items.push({ id: 'collection', tone: collected.size ? 'slate' : 'amber',
    title: `${withoutCollection.length} de ${cellNames.length} células sem bipagem hoje`,
    detail: `${withoutCollection.slice(0, 6).join(', ')}${withoutCollection.length > 6 ? '…' : ''}. Nessas células o andamento vem das baixas confirmadas, sem hora, operador nem parada.`,
    action: { label: 'Abrir coleta', path: '/coleta' } });
  const blocked = (summary.collection || []).reduce((sum, row) => sum + num(row.blocked), 0);
  const readings = (summary.collection || []).reduce((sum, row) => sum + num(row.readings), 0);
  if (blocked && blocked / Math.max(1, blocked + readings) >= 0.05) items.push({ id: 'blocked', tone: 'rose',
    title: `${blocked} bipagens bloqueadas hoje (${Math.round((blocked / (blocked + readings)) * 100)}%)`,
    detail: 'Leituras recusadas por fluxo, duplicidade ou etapa errada. Confira os motivos para não perder produção na contagem.',
    action: { label: 'Ver logs de integridade', path: '/logs-integridade' } });
  if (missingTargets > 0) items.push({ id: 'targets', tone: 'amber', title: `${missingTargets} grupo(s) com produção sem meta compatível`,
    detail: 'Sem meta na mesma célula, turno e unidade o atingimento não é calculado.', action: { label: 'Células e metas', path: '/celulas-metas' } });
  if (analysisStatus === 'error') items.push({ id: 'analysis', tone: 'rose', title: 'Produção e metas não confirmadas',
    detail: 'A consulta de produção ou de metas falhou. Os percentuais ficam suspensos até atualizar.', action: null });
  items.push({ id: 'deadline', tone: 'slate', title: 'Prazo de entrega ainda não informado',
    detail: 'Sem a data de entrega dos pedidos, a central mostra o andamento, mas não o atraso em relação ao cliente. Será ativado quando a data vier do PCP.', action: null });
  return items;
}

// ---------------------------------------------------------------------------
// Consolidação do roteiro produtivo e filtros da Central do Turno (BI).
// O roteiro usa a projeção canônica de etapas, um lote por vez. O bundle do
// acompanhamento também calcula métricas de conclusão que esta tela não usa.
// ---------------------------------------------------------------------------
export const ROUTE_STAGES = [
  { code: 'cut', label: 'Corte' }, { code: 'edge', label: 'Bordo' }, { code: 'drill', label: 'Furação' },
  { code: 'cnc', label: 'Usinagem CNC' }, { code: 'joinery', label: 'Marcenaria' },
  { code: 'separation', label: 'Separação' }, { code: 'packaging', label: 'Embalagem' },
];
const STAGE_ALIASES = {
  cut: 'cut', corte: 'cut', edge: 'edge', bordo: 'edge', borda: 'edge', coladeira: 'edge', drill: 'drill', furacao: 'drill', furadeira: 'drill',
  cnc: 'cnc', usinagem: 'cnc', 'usinagem cnc': 'cnc', joinery: 'joinery', marcenaria: 'joinery',
  separation: 'separation', separacao: 'separation', packaging: 'packaging', embalagem: 'packaging',
};
const plain = value => String(value ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').trim().replace(/\s+/g, ' ').toLowerCase();
const sameText = (a, b) => plain(a) === plain(b);

/** Etapa do roteiro correspondente a uma célula (Borda/Bordo, Usinagem/Usinagem CNC…); null quando a célula não é etapa do roteiro. */
export const stageCodeForCell = cell => STAGE_ALIASES[plain(plainCellName(cell))] || null;

/** Posição da célula no fluxo, para listar as etapas na ordem da peça. A montagem de módulo não é etapa do
 * roteiro do PCP, mas acontece entre a separação e a embalagem; o que não se reconhece vai para o fim. */
export const stageRankForCell = flowStageRank;

/** Roteiro de um lote geral: etapas do lote e de cada pedido. Leitura invoker, isolada por setor. */
export async function fetchLotRouteMetrics(batchId, { signal } = {}) {
  let request = supabase.rpc('get_lot_route_stage_progress', { p_batch_id: batchId });
  if (signal) request = request.abortSignal(signal);
  const { data, error } = await request;
  if (error) throw error;
  if (!data || data.batch_id !== batchId || !Array.isArray(data.batch_stages)
    || !data.lot_stages || typeof data.lot_stages !== 'object' || Array.isArray(data.lot_stages)) {
    throw new Error('Roteiro do lote incompleto. Atualize novamente.');
  }
  return { batch_id: batchId, batch_stages: data.batch_stages, lot_stages: data.lot_stages };
}

/** Pedidos (lotes de cliente) de um lote geral, para o filtro por pedido. */
export async function fetchLotOrders(batchId, { signal } = {}) {
  let request = supabase.from('production_lots').select('id, lot_code, customer_name, order_number, pcp_import_batch_id')
    .eq('pcp_import_batch_id', batchId).order('order_number', { ascending: true }).limit(500);
  if (signal) request = request.abortSignal(signal);
  const { data, error } = await request;
  if (error) throw error;
  return (data || []).filter(row => row.pcp_import_batch_id === batchId).map(row => ({
    id: row.id, order: String(row.order_number || row.lot_code || '').trim(), lotCode: String(row.lot_code || '').trim(), customer: String(row.customer_name || '').trim(),
  }));
}

/** Pedidos de vários lotes gerais numa leitura só (faixa de lotes e pedidos para separar). */
export const LOT_ORDERS_LIMIT = 3000;
export async function fetchLotOrdersForBatches(batchIds = [], { signal } = {}) {
  const ids = [...new Set((batchIds || []).filter(Boolean))].sort();
  if (!ids.length) return [];
  let request = supabase.from('production_lots').select('id, lot_code, customer_name, order_number, pcp_import_batch_id')
    .in('pcp_import_batch_id', ids).order('order_number', { ascending: true }).limit(LOT_ORDERS_LIMIT);
  if (signal) request = request.abortSignal(signal);
  const { data, error } = await request;
  if (error) throw error;
  const allowed = new Set(ids);
  return (data || []).filter(row => allowed.has(row.pcp_import_batch_id)).map(row => ({
    id: row.id, batchId: row.pcp_import_batch_id, order: String(row.order_number || row.lot_code || '').trim(),
    lotCode: String(row.lot_code || '').trim(), customer: String(row.customer_name || '').trim(),
  }));
}

/**
 * Consolida o roteiro (peças necessárias, concluídas, aguardando reposição e
 * pendentes por etapa) somando os lotes informados. Com `orderId`, usa só as
 * etapas daquele pedido; com `cell`, só a etapa correspondente à célula.
 * `routes` é um mapa batch_id -> retorno de fetchLotRouteMetrics; lotes ainda
 * não carregados ficam fora da soma e são contados em `missing`.
 */
export function consolidateRoute({ lots = [], routes = {}, orderId = '', cell = '' } = {}) {
  const stageFilter = cell ? stageCodeForCell(cell) : null;
  const byCode = new Map(ROUTE_STAGES.map((stage, index) => [stage.code, { ...stage, order: index + 1, required: 0, completed: 0, replacement: 0 }]));
  let loaded = 0;
  for (const lot of lots || []) {
    const route = routes[lot.batch_id];
    if (!route) continue;
    loaded += 1;
    const stages = orderId ? route.lot_stages?.[orderId] || [] : route.batch_stages || [];
    for (const stage of stages) {
      const target = byCode.get(stage.stage_code);
      if (!target) continue;
      const required = num(stage.required_pieces);
      const replacement = Math.min(required, num(stage.replacement_pending_pieces));
      target.required += required;
      target.replacement += replacement;
      target.completed += Math.max(0, Math.min(required - replacement, num(stage.completed_pieces ?? stage.effective_completed_pieces)));
    }
  }
  const percent = (done, total) => (total > 0 ? Math.round((done / total) * 1000) / 10 : null);
  const stages = [...byCode.values()].filter(stage => stage.required > 0 && (!cell || stage.code === stageFilter))
    .map(stage => ({ ...stage, pending: Math.max(0, stage.required - stage.completed - stage.replacement), progress: percent(stage.completed, stage.required) }));
  const totals = stages.reduce((sum, stage) => ({ required: sum.required + stage.required, completed: sum.completed + stage.completed,
    replacement: sum.replacement + stage.replacement, pending: sum.pending + stage.pending }), { required: 0, completed: 0, replacement: 0, pending: 0 });
  const open = stages.filter(stage => stage.pending + stage.replacement > 0);
  return {
    stages, totals: { ...totals, progress: percent(totals.completed, totals.required) },
    // Etapa com mais peças ainda por fazer: onde está o maior volume de trabalho do roteiro.
    heaviest: open.sort((a, b) => (b.pending + b.replacement) - (a.pending + a.replacement) || a.order - b.order)[0] || null,
    loaded, missing: (lots || []).length - loaded, cellOutsideRoute: Boolean(cell) && !stageFilter,
  };
}

const matchesSearch = (search, ...values) => !search || values.some(value => plain(value).includes(search));
const alertCell = alert => alert?.cell || alert?.metadata?.cell_name || '';

/**
 * Texto enviado ao resumo de alertas (filtro `search` do próprio servidor, que procura em pedido,
 * cliente e mensagem). Pedido escolhido tem prioridade; uma busca que é código de lote fica no
 * filtro local por lote, porque o servidor não procura o lote geral nesse campo.
 */
export function alertServerSearch({ lots = { active: [], done: [] }, order = null, search = '' } = {}) {
  if (order) return String(order.order || order.lotCode || '').trim();
  const text = plain(search);
  if (!text) return '';
  const hitsLot = [...(lots.active || []), ...(lots.done || [])].some(row => plain(row.code).includes(text));
  return hitsLot ? '' : String(search).trim();
}

/**
 * Aplica os filtros da tela (lote, pedido, célula, situação e busca) sobre o
 * que já foi lido — nenhum filtro dispara consulta. `order` é o pedido
 * escolhido ({ id, order, lotCode }) dentro do lote selecionado.
 */
export function applyShiftFilters({ lots = { active: [], done: [] }, replacements = null, alerts = null, boardRows = [] } = {}, filters = {}) {
  const { lot = '', order = null, cell = '', status = '' } = filters;
  const search = plain(filters.search);
  const all = [...(lots.active || []), ...(lots.done || [])];
  const selectedLot = lot ? all.find(row => row.batch_id === lot) || null : null;
  const lotCode = selectedLot?.code || '';
  const orderKeys = order ? [order.order, order.lotCode].filter(Boolean) : [];
  const inOrder = value => !order || orderKeys.some(key => sameText(key, value));
  const keepLot = row => (!lot || row.batch_id === lot) && (!status || (status === 'done') === (row.progress >= 100));
  // A busca recorta a lista de lotes só quando o texto bate com algum código de lote;
  // caso contrário ela está procurando pedido/cliente e os lotes continuam visíveis.
  const searchHitsLot = Boolean(search) && all.some(row => keepLot(row) && plain(row.code).includes(search));
  const visible = row => keepLot(row) && (!searchHitsLot || plain(row.code).includes(search));
  const active = (lots.active || []).filter(visible);
  const done = (lots.done || []).filter(visible);
  const shown = [...active, ...done];
  const scopedCodes = lot || status || searchHitsLot ? new Set(shown.map(row => plain(row.code))) : null;
  const inLotScope = code => !scopedCodes || scopedCodes.has(plain(code));

  const byLot = (replacements?.by_lot || []).filter(row => inLotScope(row.general_lot_code)
    && (inOrder(row.order_number) || inOrder(row.lot_code))
    && (searchHitsLot || matchesSearch(search, row.order_number, row.lot_code, row.customer_name, row.general_lot_code)));
  const byCell = (replacements?.by_cell || []).filter(row => !cell || sameText(row.cell, cell));
  const narrowedByLot = Boolean(scopedCodes || order || (search && !searchHitsLot));
  // O resumo traz reposições por pedido e por célula de origem em listas independentes: a interseção
  // (célula + lote/pedido/busca) não existe nos dados lidos e fica indisponível, sem total inventado.
  const unavailable = narrowedByLot && Boolean(cell);
  const replacementView = replacements ? {
    ...replacements, by_lot: byLot, by_cell: byCell,
    // Com recorte de lote/pedido/busca o total vem só da lista (os pedidos mais antigos); com célula, da origem.
    open: unavailable ? null : narrowedByLot ? byLot.reduce((sum, row) => sum + num(row.open), 0) : cell ? byCell.reduce((sum, row) => sum + num(row.open), 0) : num(replacements.open),
    partial: narrowedByLot && !unavailable, filtered: narrowedByLot || Boolean(cell), unavailable,
  } : null;

  // O resumo de alertas do banco agrupa por célula, tipo, gravidade, dia e lote geral: não traz pedido
  // nem cliente. Pedido e busca são aplicados no servidor (alertServerSearch); aqui só célula e lote.
  const alertView = alerts ? alerts.filter(alert => (!cell || sameText(alertCell(alert), cell))
    && (!scopedCodes || inLotScope(alert.metadata?.general_lot_code))) : null;

  return {
    lots: { ...lots, active, done, total: shown.length, average: shown.length ? Math.round((shown.reduce((sum, row) => sum + row.progress, 0) / shown.length) * 10) / 10 : null },
    selectedLot, lotCode, replacements: replacementView, alerts: alertView,
    boardRows: (boardRows || []).filter(row => !cell || sameText(row.cell, cell)),
    filtered: Boolean(lot || order || cell || status || search),
  };
}

const UNIT_SERIES = { pieces: ['Peças', '#289df2'], meters: ['Metros (Bordo)', '#a66af3'], sheets: ['Chapas', '#ffc52c'], covers: ['Capas', '#19c79b'], volumes: ['Volumes', '#f0729b'] };

/**
 * Evolução do realizado por unidade (peças, metros e chapas nunca são somados).
 * Um único dia vira série por hora; um intervalo, série por dia. Recebe as
 * entradas já normalizadas pela análise de metas (metric_unit + produced).
 */
export function buildProductionTrend(entries = [], { from, to, cell = '' } = {}) {
  const hourly = from === to;
  const buckets = new Map();
  if (!hourly && from && to) {
    for (let day = new Date(`${from}T12:00:00Z`), end = new Date(`${to}T12:00:00Z`); day <= end; day.setUTCDate(day.getUTCDate() + 1)) {
      const key = day.toISOString().slice(0, 10);
      buckets.set(key, { key, name: `${key.slice(8, 10)}/${key.slice(5, 7)}` });
    }
  }
  const units = new Set();
  let withoutHour = 0;
  for (const entry of entries || []) {
    if (cell && !sameText(entry.cell, cell)) continue;
    const unit = UNIT_SERIES[entry.metric_unit] ? entry.metric_unit : null;
    const produced = num(entry.produced);
    if (!unit || produced <= 0) continue;
    let key = entry.date;
    if (hourly) {
      const hour = /^\s*(\d{1,2})/.exec(String(entry.hour ?? ''))?.[1];
      if (hour == null || Number(hour) > 23) { withoutHour += 1; continue; }
      key = String(Number(hour)).padStart(2, '0');
      if (!buckets.has(key)) buckets.set(key, { key, name: `${key}h` });
    }
    const bucket = buckets.get(key);
    if (!bucket) continue;
    units.add(unit);
    bucket[unit] = Math.round(((bucket[unit] || 0) + produced) * 10) / 10;
  }
  const series = Object.keys(UNIT_SERIES).filter(unit => units.has(unit)).map(unit => ({ key: unit, name: UNIT_SERIES[unit][0], color: UNIT_SERIES[unit][1] }));
  const data = [...buckets.values()].sort((a, b) => a.key.localeCompare(b.key)).map(bucket => ({ ...Object.fromEntries(series.map(item => [item.key, 0])), ...bucket }));
  return { data, series, hourly, withoutHour };
}

/** Período da tela: hoje, 7 ou 14 dias terminando hoje (datas de São Paulo). */
export function shiftPeriod(value, today) {
  const days = value === '14d' ? 14 : value === '7d' ? 7 : 1;
  const start = new Date(`${today}T12:00:00Z`);
  start.setUTCDate(start.getUTCDate() - (days - 1));
  return { value: days === 1 ? 'today' : value, days, from: start.toISOString().slice(0, 10), to: today };
}

export const sameName = sameText;

/** Andamento de cada pedido do lote, etapa a etapa (mesma base do roteiro do lote). */
export function orderRouteRows(route, orders = []) {
  if (!route) return [];
  return (orders || []).map(order => {
    const stages = Object.fromEntries((route.lot_stages?.[order.id] || []).filter(stage => num(stage.required_pieces) > 0).map(stage => {
      const required = num(stage.required_pieces);
      const completed = Math.max(0, Math.min(required, num(stage.completed_pieces ?? stage.effective_completed_pieces)));
      return [stage.stage_code, { required, completed, progress: Math.round((completed / required) * 1000) / 10 }];
    }));
    const list = Object.values(stages);
    const required = list.reduce((sum, stage) => sum + stage.required, 0);
    const completed = list.reduce((sum, stage) => sum + stage.completed, 0);
    return { ...order, stages, progress: required > 0 ? Math.round((completed / required) * 1000) / 10 : null };
  }).filter(row => row.progress != null).sort((a, b) => b.progress - a.progress || a.order.localeCompare(b.order, 'pt-BR', { numeric: true }));
}

// Peças dos lotes abertos sem nenhum movimento há mais de `hours` horas.
// "Movimento" = última atualização da peça (bipe, baixa, bloqueio, reposição).
export const STALLED_HOURS = 24;
export const STALLED_LIMIT = 2000;
// Mesmos status concluídos do banco (completed, packed, inspected, ready_for_shipping, shipped) + encerrados.
export const DONE_PIECE_STATUSES = '(completed,packed,inspected,ready_for_shipping,shipped,finished,cancelled,canceled,replaced)';
export async function fetchStalledPieces(batchIds = [], { hours = STALLED_HOURS, now = new Date(), signal } = {}) {
  const ids = [...new Set((batchIds || []).filter(Boolean))];
  if (!ids.length) return { rows: [], total: 0 };
  const before = new Date(now.getTime() - hours * 3600000).toISOString();
  let request = supabase.from('production_pieces')
    .select('id, pcp_import_batch_id, current_stage, updated_at', { count: 'exact' })
    .in('pcp_import_batch_id', ids).eq('is_active', true)
    .not('status', 'in', DONE_PIECE_STATUSES).lt('updated_at', before)
    .order('updated_at', { ascending: true }).range(0, STALLED_LIMIT - 1);
  if (signal) request = request.abortSignal(signal);
  const { data, error, count } = await request;
  if (error) throw error;
  return { rows: data || [], total: Number.isFinite(count) ? count : (data || []).length };
}

export function summarizeStalledPieces({ rows = [], total = 0 } = {}, lots = []) {
  const codes = new Map((lots || []).map(lot => [lot.batch_id, lot.code]));
  const byStage = new Map(), byLot = new Map();
  for (const piece of rows) {
    const code = STAGE_ALIASES[plain(piece.current_stage)] || 'other';
    const stage = byStage.get(code) || { code, label: ROUTE_STAGES.find(item => item.code === code)?.label || 'Sem etapa definida', count: 0 };
    stage.count += 1; byStage.set(code, stage);
    const lot = byLot.get(piece.pcp_import_batch_id) || { batchId: piece.pcp_import_batch_id, code: codes.get(piece.pcp_import_batch_id) || 'Sem código', count: 0, oldestAt: piece.updated_at };
    lot.count += 1;
    if (Date.parse(piece.updated_at) < Date.parse(lot.oldestAt)) lot.oldestAt = piece.updated_at;
    byLot.set(piece.pcp_import_batch_id, lot);
  }
  const order = code => { const index = ROUTE_STAGES.findIndex(item => item.code === code); return index < 0 ? 99 : index; };
  return {
    total: Math.max(total, rows.length), truncated: total > rows.length,
    byStage: [...byStage.values()].sort((a, b) => b.count - a.count || order(a.code) - order(b.code)),
    byLot: [...byLot.values()].sort((a, b) => b.count - a.count || Date.parse(a.oldestAt) - Date.parse(b.oldestAt)),
  };
}
