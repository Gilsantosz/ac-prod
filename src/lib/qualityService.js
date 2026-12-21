/**
 * AC.Prod MES — Serviço de Gestão da Qualidade Industrial
 * Catálogo de Defeitos 6M, Não Conformidades (NC), Ações 5W2H, Pareto, FPY e Controle Estatístico (SPC)
 */

import { supabase } from '@/lib/supabaseClient';
import { auditLog } from '@/lib/auditLog';
import { downloadBlob } from '@/lib/reportBranding';
import { buildRawCsv } from '@/lib/reports/reportDataUtils';

export const SIX_M_CATEGORIES = [
  'Máquina',
  'Método',
  'Material',
  'Mão de obra',
  'Medição',
  'Meio ambiente'
];

export const NC_DISPOSITION_LABELS = {
  scrap: { label: 'Refugo', color: 'bg-rose-500/10 text-rose-600 border-rose-500/20' },
  rework: { label: 'Retrabalho', color: 'bg-purple-500/10 text-purple-600 border-purple-500/20' },
  replacement: { label: 'Reposição', color: 'bg-amber-500/10 text-amber-600 border-amber-500/20' },
  use_as_is: { label: 'Uso Como Está', color: 'bg-sky-500/10 text-sky-600 border-sky-500/20' },
  hold: { label: 'Quarentena / Retido', color: 'bg-slate-500/10 text-slate-600 border-slate-500/20' }
};

export const NC_STATUS_LABELS = {
  open: { label: 'Aberta', color: 'bg-sky-500/10 text-sky-700 dark:text-sky-400 border-sky-500/20' },
  contained: { label: 'Contida', color: 'bg-purple-500/10 text-purple-600 border-purple-500/20' },
  analysis: { label: 'Em Análise', color: 'bg-amber-500/10 text-amber-600 border-amber-500/20' },
  action_plan: { label: 'Plano de Ação', color: 'bg-blue-500/10 text-blue-600 border-blue-500/20' },
  verification: { label: 'Em Verificação', color: 'bg-indigo-500/10 text-indigo-600 border-indigo-500/20' },
  closed: { label: 'Encerrada', color: 'bg-emerald-500/10 text-emerald-600 border-emerald-500/20' },
  cancelled: { label: 'Cancelada', color: 'bg-slate-500/10 text-slate-600 border-slate-500/20' }
};

/**
 * Catálogo de Defeitos: Busca a lista completa de defeitos configurados.
 */
export async function getDefectCatalog({ activeOnly = true, category = null, sixM = null } = {}) {
  let query = supabase
    .from('quality_defect_catalog')
    .select('*')
    .order('display_order', { ascending: true })
    .order('name', { ascending: true });

  if (activeOnly) {
    query = query.eq('active', true);
  }
  if (category && category !== 'all') {
    query = query.eq('category', category);
  }
  if (sixM && sixM !== 'all') {
    query = query.eq('six_m_category', sixM);
  }

  const { data, error } = await query;
  if (error) throw error;
  return data || [];
}

/**
 * Catálogo de Defeitos: Salva/Atualiza um defeito.
 */
export async function saveDefectInCatalog(defect) {
  const isEdit = !!defect.id;
  if (!defect.code?.trim() || !defect.name?.trim()) throw new Error('Informe o código e o nome do defeito.');
  if (!SIX_M_CATEGORIES.includes(defect.six_m_category)) throw new Error('Selecione uma categoria 6M válida.');
  if (!['low', 'medium', 'high', 'critical'].includes(defect.default_severity)) throw new Error('Selecione uma severidade válida.');
  const displayOrder = Number(defect.display_order || 0);
  if (!Number.isInteger(displayOrder) || displayOrder < 0) throw new Error('A ordem de exibição deve ser um número inteiro igual ou maior que zero.');
  const payload = {
    code: defect.code.trim(),
    name: defect.name.trim(),
    description: defect.description || '',
    category: defect.category || 'Geral',
    six_m_category: defect.six_m_category || 'Método',
    default_severity: defect.default_severity || 'medium',
    active: defect.active !== false,
    display_order: displayOrder,
    updated_at: new Date().toISOString()
  };

  let result;
  if (isEdit) {
    const { data, error } = await supabase
      .from('quality_defect_catalog')
      .update(payload)
      .eq('id', defect.id)
      .select()
      .single();
    if (error) throw error;
    result = data;
  } else {
    const { data, error } = await supabase
      .from('quality_defect_catalog')
      .insert(payload)
      .select()
      .single();
    if (error) throw error;
    result = data;
  }

  await auditLog(
    isEdit ? 'defect_updated' : 'defect_created',
    'quality_defect_catalog',
    result.id,
    payload
  );

  return result;
}

/**
 * Não Conformidades: Lista com filtros e paginação.
 */
// A NC guarda só o id da peça. Para a busca achar a NC pelo código da peça, resolve antes os ids
// das peças com esse código exato (igualdade, que usa os índices da tabela de peças).
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
async function findPieceIdsByCode(code) {
  if (code.length < 3) return [];
  const literal = JSON.stringify(code);
  const { data, error } = await supabase.from('production_pieces').select('id')
    .or(`piece_uid.eq.${literal},traceability_code.eq.${literal},piece_code.eq.${literal}`)
    .range(0, 19);
  if (error) return [];
  return (data || []).map((piece) => piece.id).filter((id) => UUID_PATTERN.test(String(id)));
}

export async function getNonconformities({
  status = null,
  disposition = null,
  severity = null,
  defectId = null,
  cellId = null,
  cellName = null,
  lotCode = null,
  orderNumber = null,
  search = null,
  dateFrom = null,
  dateTo = null,
  limit = 50,
  offset = 0,
  includeActions = true
} = {}) {
  let query = supabase
    .from('quality_nonconformities')
    .select('*', { count: 'exact' });

  if (status && status !== 'all') {
    query = query.eq('status', status);
  }
  if (disposition && disposition !== 'all') {
    query = query.eq('disposition', disposition);
  }
  if (severity && severity !== 'all') {
    query = query.eq('severity', severity);
  }
  if (defectId) {
    query = query.eq('defect_id', defectId);
  }
  if (cellId) {
    query = query.eq('cell_id', cellId);
  }
  if (cellName) query = query.eq('cell_name', cellName);
  if (lotCode) {
    query = query.ilike('lot_code', `%${lotCode}%`);
  }
  if (orderNumber) {
    query = query.ilike('order_number', `%${orderNumber}%`);
  }
  if (search && search.trim()) {
    const term = search.trim().replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/[%_]/g, '\\$&');
    const clauses = ['nc_code', 'defect_name', 'lot_code', 'order_number', 'customer_name'].map(column => `${column}.ilike."%${term}%"`);
    const pieceIds = await findPieceIdsByCode(search.trim());
    if (pieceIds.length) clauses.push(`piece_id.in.(${pieceIds.join(',')})`);
    query = query.or(clauses.join(','));
  }

  const from = normalizeQualityBoundary(dateFrom, 'from');
  const to = normalizeQualityBoundary(dateTo, 'to');
  if (from) query = query.gte('created_at', from);
  if (to) query = query.lte('created_at', to);

  query = query.order('created_at', { ascending: false }).order('id', { ascending: false })
    .range(offset, offset + limit - 1);

  const { data, error, count } = await query;
  if (error) {
    console.error('Erro ao buscar não conformidades:', error);
    throw error;
  }

  const nonconformities = (data || []).map((nc) => ({
    ...nc,
    detected_at: nc.detected_at || nc.created_at,
    actions: [],
  }));

  if (includeActions && nonconformities.length > 0) {
    const ncIds = nonconformities.map((nc) => nc.id);
    const { data: actions, error: actionsError } = await supabase
      .from('quality_actions')
      .select('id, nonconformity_id, action_type, what, status, efficacy_verified, when_deadline, who_owner_name, result_notes, evidence_url, why, how, where_location, how_much, who_owner_id, created_at, updated_at')
      .in('nonconformity_id', ncIds)
      .order('created_at', { ascending: false });

    if (actionsError) throw actionsError;
    {
      const actionsByNc = (actions || []).reduce((grouped, action) => {
        if (!grouped[action.nonconformity_id]) grouped[action.nonconformity_id] = [];
        grouped[action.nonconformity_id].push(action);
        return grouped;
      }, {});

      nonconformities.forEach((nc) => {
        nc.actions = actionsByNc[nc.id] || [];
      });
    }
  }

  return {
    nonconformities,
    count: count || 0
  };
}

/**
 * Não Conformidades: Encerra uma Não Conformidade.
 */
export async function closeNonconformity(ncId, { notes = '' } = {}) {
  if (!ncId) throw new Error('ID da Não Conformidade é obrigatório.');
  if (!notes.trim()) throw new Error('Informe a justificativa e o resultado do encerramento.');
  const { data: actions, error: actionsError } = await supabase.from('quality_actions').select('id,status,efficacy_verified').eq('nonconformity_id', ncId);
  if (actionsError) throw actionsError;
  if ((actions || []).some(a => a.status !== 'cancelled' && (a.status !== 'verified' || !a.efficacy_verified))) throw new Error('Conclua e verifique a eficácia das ações antes de encerrar a NC.');

  const { data: current, error: currentError } = await supabase
    .from('quality_nonconformities')
    .select('notes, updated_at')
    .eq('id', ncId)
    .single();
  if (currentError) throw currentError;

  const user = (await supabase.auth.getUser())?.data?.user;
  const closedAt = new Date().toISOString();
  const closingNote = `Encerramento: ${notes.trim()}`;

  let update = supabase
    .from('quality_nonconformities')
    .update({
      status: 'closed',
      closed_at: closedAt,
      closed_by: user?.id || null,
      notes: current.notes ? `${current.notes}\n\n${closingNote}` : closingNote,
      updated_at: closedAt
    })
    .eq('id', ncId);

  // Compare both the version and the original text, including legacy nulls.
  // A concurrent edit must be reviewed, never silently replaced or retried.
  for (const field of ['updated_at', 'notes']) {
    update = current[field] == null
      ? update.is(field, null)
      : update.eq(field, current[field]);
  }
  const { data, error } = await update.select().maybeSingle();

  if (error) throw error;
  if (!data) throw new Error('A NC foi alterada durante o encerramento. Atualize os dados e revise as alterações antes de tentar novamente.');

  await auditLog(
    'nonconformity_closed',
    'quality_nonconformities',
    ncId,
    { notes }
  );

  return data;
}

/**
 * Ações 5W2H: Salva ou atualiza uma ação corretiva/preventiva/contenção.
 */
export async function saveQualityAction(action) {
  const isEdit = !!action.id;
  if (!action.what?.trim() || !action.who_owner_name?.trim() || !action.when_deadline) throw new Error('Informe ação, responsável e prazo.');
  if (['completed', 'verified', 'cancelled'].includes(action.status) && !action.result_notes?.trim()) throw new Error('Registre a evidência e o resultado da execução.');
  if (action.status === 'verified' && !action.efficacy_verified) throw new Error('Confirme a eficácia da ação para verificar.');
  const cost = action.how_much == null || action.how_much === '' ? 0 : Number(action.how_much);
  if (!Number.isFinite(cost) || cost < 0) throw new Error('Informe um custo estimado válido, igual ou maior que zero.');
  if (action.evidence_url) {
    try { if (!['https:', 'http:'].includes(new URL(action.evidence_url).protocol)) throw new Error(); }
    catch { throw new Error('Informe um link de evidência HTTP ou HTTPS válido.'); }
  }
  const user = (await supabase.auth.getUser())?.data?.user;

  const payload = {
    nonconformity_id: action.nonconformity_id,
    action_type: action.action_type || 'corrective',
    what: action.what,
    why: action.why || '',
    where_location: action.where_location || '',
    when_deadline: action.when_deadline || null,
    who_owner_id: action.who_owner_id || null,
    who_owner_name: action.who_owner_name || '',
    how: action.how || '',
    how_much: cost,
    status: action.status || 'pending',
    result_notes: action.result_notes || '',
    evidence_url: action.evidence_url || null,
    efficacy_verified: action.status === 'verified' && action.efficacy_verified === true,
    efficacy_verified_at: action.status === 'verified' ? new Date().toISOString() : null,
    efficacy_verified_by: action.status === 'verified' ? user?.id || null : null,
    updated_at: new Date().toISOString()
  };

  if (!isEdit) {
    payload.created_by = user?.id || null;
  }

  let result;
  if (isEdit) {
    const { data, error } = await supabase
      .from('quality_actions')
      .update(payload)
      .eq('id', action.id)
      .select()
      .single();
    if (error) throw error;
    result = data;
  } else {
    const { data, error } = await supabase
      .from('quality_actions')
      .insert(payload)
      .select()
      .single();
    if (error) throw error;
    result = data;
  }

  return result;
}

const OPEN_NC_STATUSES = new Set(['open', 'contained', 'analysis', 'action_plan', 'verification']);
const TERMINAL_QUALITY_STATUSES = new Set(['approved', 'rejected']);
const QUALITY_PAGE_SIZE = 1_000;
const QUALITY_MAX_ROWS = 100_000;
const QUALITY_NC_COLUMNS = [
  'id', 'nc_code', 'defect_id', 'defect_code', 'defect_name', 'quantity', 'severity',
  'disposition', 'status', 'lot_code', 'order_number', 'customer_name', 'environment_name',
  'cell_id', 'cell_name', 'stage_name', 'operator_name', 'detected_at', 'closed_at',
  'notes', 'created_at',
].join(', ');

function isUuid(value) {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(String(value || ''));
}

function normalizeQualityBoundary(value, boundary) {
  if (!value) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    const [year, month, day] = value.split('-').map(Number);
    const date = new Date(year, month - 1, day);
    if (boundary === 'to') date.setHours(23, 59, 59, 999);
    return date.toISOString();
  }
  return value;
}

export function isInvalidQualityRange(from, to) {
  if (!from || !to) return false;
  const start = Date.parse(normalizeQualityBoundary(from, 'from'));
  const end = Date.parse(normalizeQualityBoundary(to, 'to'));
  return !Number.isFinite(start) || !Number.isFinite(end) || start > end;
}

function localDateKey(value) {
  const date = new Date(value);
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function resolveQualityPeriod({ period = null, dateFrom = null, dateTo = null, now = new Date() } = {}) {
  let from = normalizeQualityBoundary(dateFrom, 'from');
  const snapshotAt = new Date(now).toISOString();
  let to = normalizeQualityBoundary(dateTo, 'to') || snapshotAt;

  if (period && !from) {
    const current = new Date(now);
    if (period === 'today') {
      const todayStart = new Date(current);
      todayStart.setHours(0, 0, 0, 0);
      from = todayStart.toISOString();
    } else if (period === '7d') {
      from = new Date(current.getTime() - 7 * 86400 * 1000).toISOString();
    } else if (period === '30d') {
      from = new Date(current.getTime() - 30 * 86400 * 1000).toISOString();
    } else if (period === 'month') {
      from = new Date(current.getFullYear(), current.getMonth(), 1).toISOString();
    }
  }

  if (!from) from = new Date(new Date(now).getTime() - 7 * 86400 * 1000).toISOString();
  if (new Date(to).getTime() > new Date(snapshotAt).getTime()) to = snapshotAt;
  return { from, to, snapshotAt, display: { from: localDateKey(from), to: localDateKey(to) } };
}

async function fetchQualityPages(createQuery, label) {
  const rows = [];
  for (let offset = 0; offset <= QUALITY_MAX_ROWS; offset += QUALITY_PAGE_SIZE) {
    const lastIndex = Math.min(offset + QUALITY_PAGE_SIZE - 1, QUALITY_MAX_ROWS);
    const { data, error } = await createQuery().range(offset, lastIndex);
    if (error) throw error;
    const page = data || [];
    if (offset === QUALITY_MAX_ROWS && page.length > 0) {
      const limitError = new Error(`${label} excedeu o limite seguro de ${QUALITY_MAX_ROWS.toLocaleString('pt-BR')} registros. Reduza o período ou aplique mais filtros.`);
      limitError.code = 'QUALITY_REPORT_ROW_LIMIT_EXCEEDED';
      throw limitError;
    }
    rows.push(...page);
    if (page.length < QUALITY_PAGE_SIZE) return rows;
  }
  return rows;
}

function toPositiveQuantity(value) {
  const quantity = Number(value);
  return Number.isFinite(quantity) && quantity > 0 ? quantity : 1;
}

function qualityEventDate(row) {
  return row?.detected_at || row?.created_at || null;
}

/**
 * Consolida os dados de Qualidade sem misturar leituras bloqueadas/duplicadas
 * com as aprovações e reprovações produtivas.
 */
export function calculateQualityDashboardMetrics({
  nonconformities = [],
  readings = [],
  defectCatalog = [],
} = {}) {
  const defectById = new Map(defectCatalog.map((defect) => [defect.id, defect]));
  const ncList = nonconformities.map((nc) => {
    const catalogDefect = defectById.get(nc.defect_id);
    return {
      ...nc,
      detected_at: qualityEventDate(nc),
      defect_name: nc.defect_name || catalogDefect?.name || 'Outros',
      six_m_category: catalogDefect?.six_m_category || nc.six_m_category || 'Método',
      quantity: toPositiveQuantity(nc.quantity),
    };
  });

  const terminalReadings = readings
    .filter((reading) => TERMINAL_QUALITY_STATUSES.has(reading.status))
    .map((reading) => ({ ...reading, quantity: toPositiveQuantity(reading.quantity) }));

  const totalNCs = ncList.length;
  const totalDefects = ncList.reduce((sum, nc) => sum + nc.quantity, 0);
  const openNCs = ncList.filter((nc) => OPEN_NC_STATUSES.has(nc.status)).length;
  const closedNCs = ncList.filter(nc => nc.status === 'closed').length;
  const criticalNCs = ncList.filter((nc) =>
    OPEN_NC_STATUSES.has(nc.status) && ['high', 'critical'].includes(nc.severity)
  ).length;
  const closureRate = totalNCs > 0 ? (closedNCs / totalNCs) * 100 : 100;

  // 1. ANÁLISE DE PARETO DE DEFEITOS (com percentual acumulado)
  const defectCounts = {};
  ncList.forEach(nc => {
    defectCounts[nc.defect_name] = (defectCounts[nc.defect_name] || 0) + nc.quantity;
  });

  const sortedDefects = Object.entries(defectCounts)
    .map(([defect, count]) => ({ defect, count }))
    .sort((a, b) => b.count - a.count);

  const totalDefectCount = sortedDefects.reduce((sum, item) => sum + item.count, 0);

  let cumulative = 0;
  const paretoData = sortedDefects.map(item => {
    cumulative += item.count;
    const percentage = totalDefectCount > 0 ? (item.count / totalDefectCount) * 100 : 0;
    const cumulativePercentage = totalDefectCount > 0 ? (cumulative / totalDefectCount) * 100 : 0;
    return {
      defect: item.defect,
      count: item.count,
      percentage: Number(percentage.toFixed(1)),
      cumulativePercentage: Number(cumulativePercentage.toFixed(1))
    };
  });

  // 2. FPY: considera apenas a primeira leitura terminal de cada peça/etapa.
  const orderedReadings = [...terminalReadings].sort((a, b) =>
    String(a.created_at || '').localeCompare(String(b.created_at || ''))
  );
  const firstPassReadings = [];
  const seenPieceStages = new Set();

  orderedReadings.forEach((reading, index) => {
    const traceableKey = reading.piece_id
      ? `${reading.piece_id}:${reading.step_name || reading.cell_name || 'etapa'}`
      : `volume:${reading.id || index}`;
    if (seenPieceStages.has(traceableKey)) return;
    seenPieceStages.add(traceableKey);
    firstPassReadings.push(reading);
  });

  const firstPassTotal = firstPassReadings.reduce((sum, reading) => sum + reading.quantity, 0);
  const firstPassApproved = firstPassReadings
    .filter((reading) => reading.status === 'approved')
    .reduce((sum, reading) => sum + reading.quantity, 0);
  const approvedReadings = terminalReadings
    .filter((reading) => reading.status === 'approved')
    .reduce((sum, reading) => sum + reading.quantity, 0);
  const rejectedReadings = terminalReadings
    .filter((reading) => reading.status === 'rejected')
    .reduce((sum, reading) => sum + reading.quantity, 0);
  const totalReadings = approvedReadings + rejectedReadings;

  const fpy = firstPassTotal > 0 ? (firstPassApproved / firstPassTotal) * 100 : 100;
  const rejectionRate = totalReadings > 0 ? (rejectedReadings / totalReadings) * 100 : 0;

  // 3. DEFEITOS POR CATEGORIA 6M
  const sixMCounts = Object.fromEntries(SIX_M_CATEGORIES.map((category) => [category, 0]));
  ncList.forEach(nc => {
    const category = SIX_M_CATEGORIES.includes(nc.six_m_category) ? nc.six_m_category : 'Método';
    sixMCounts[category] += nc.quantity;
  });

  const sixMData = Object.entries(sixMCounts)
    .map(([name, value]) => ({ name, value }))
    .filter((item) => item.value > 0);

  // 4. CONTROLE ESTATÍSTICO com amostra diária real.
  const dailyMap = {};
  terminalReadings.forEach((reading) => {
    const day = reading.created_at ? localDateKey(reading.created_at) : null;
    if (!day) return;
    if (!dailyMap[day]) {
      dailyMap[day] = { day, approved: 0, rejected: 0, defects: 0, nonconformities: 0 };
    }
    dailyMap[day][reading.status] += reading.quantity;
  });

  ncList.forEach(nc => {
    const day = nc.detected_at ? localDateKey(nc.detected_at) : null;
    if (!day) return;
    if (!dailyMap[day]) {
      dailyMap[day] = { day, approved: 0, rejected: 0, defects: 0, nonconformities: 0 };
    }
    dailyMap[day].defects += nc.quantity;
    dailyMap[day].nonconformities += 1;
  });

  const pBar = totalReadings > 0 ? rejectedReadings / totalReadings : 0;
  // A day with NCs but without an inspection denominator is not a zero-rate sample.
  const sampledDefects = Object.values(dailyMap).filter(day => day.approved + day.rejected > 0).reduce((sum, day) => sum + day.defects, 0);
  const uBar = totalReadings > 0 ? sampledDefects / totalReadings : 0;
  const pChartData = Object.values(dailyMap).sort((a, b) => a.day.localeCompare(b.day)).map(d => {
    const sampleSize = d.approved + d.rejected;
    const p = sampleSize > 0 ? d.rejected / sampleSize : null;
    const u = sampleSize > 0 ? d.defects / sampleSize : null;
    const sigma = sampleSize > 0 ? Math.sqrt((pBar * (1 - pBar)) / sampleSize) : 0;
    const uclP = sampleSize > 0 ? Math.min(1, pBar + 3 * sigma) : null;
    const lclP = sampleSize > 0 ? Math.max(0, pBar - 3 * sigma) : null;
    const sigmaU = sampleSize > 0 ? Math.sqrt(uBar / sampleSize) : 0;

    return {
      date: d.day,
      approved: d.approved,
      rejected: d.rejected,
      defects: d.defects,
      nonconformities: d.nonconformities,
      sampleSize,
      rejectionRate: p == null ? null : Number((p * 100).toFixed(1)),
      p,
      u,
      pBar: sampleSize > 0 ? pBar : null,
      ucl: uclP,
      lcl: lclP,
      uBar: sampleSize > 0 ? uBar : null,
      uclU: sampleSize > 0 ? uBar + 3 * sigmaU : null,
      lclU: sampleSize > 0 ? Math.max(0, uBar - 3 * sigmaU) : null,
    };
  });

  const cellCounts = {};
  ncList.forEach((nc) => {
    const cell = nc.cell_name || nc.stage_name || 'Não informada';
    cellCounts[cell] = (cellCounts[cell] || 0) + nc.quantity;
  });
  const byCellData = Object.entries(cellCounts)
    .map(([cell, defects]) => ({ cell, defects }))
    .sort((a, b) => b.defects - a.defects);

  return {
    totalNCs,
    totalDefects,
    openNCs,
    closedNCs,
    criticalNCs,
    closureRate: Number(closureRate.toFixed(1)),
    fpy: Number(fpy.toFixed(1)),
    rejectionRate: Number(rejectionRate.toFixed(1)),
    approvedReadings,
    rejectedReadings,
    topDefect: paretoData[0]?.defect || 'Sem ocorrências',
    paretoData,
    sixMData,
    pChartData,
    byCellData,
    rawNCs: ncList
  };
}

/**
 * Dashboard & Estatísticas de Qualidade: Retorna KPIs, Pareto, FPY e Cartas SPC.
 */
export async function getQualityDashboardMetrics({ cellId = null, cellName = null, dateFrom = null, dateTo = null, period = null } = {}) {
  const queryPeriod = resolveQualityPeriod({ period, dateFrom, dateTo });
  const resolvedCellId = isUuid(cellId) ? cellId : null;
  const resolvedCellName = cellName || (cellId && !resolvedCellId ? cellId : null);

  const createNcQuery = () => {
    let query = supabase
      .from('quality_nonconformities')
      .select(QUALITY_NC_COLUMNS)
      .gte('created_at', queryPeriod.from)
      .lte('created_at', queryPeriod.to)
      .order('created_at', { ascending: true });
    if (resolvedCellId) query = query.eq('cell_id', resolvedCellId);
    if (resolvedCellName) query = query.eq('cell_name', resolvedCellName);
    return query;
  };
  const createReadingsQuery = () => {
    let query = supabase
      .from('production_stage_readings')
      .select('id, piece_id, step_name, cell_name, status, quantity, created_at')
      .in('status', ['approved', 'rejected'])
      .gte('created_at', queryPeriod.from)
      .lte('created_at', queryPeriod.to)
      .order('created_at', { ascending: true });
    if (resolvedCellId) query = query.eq('cell_id', resolvedCellId);
    if (resolvedCellName) query = query.eq('cell_name', resolvedCellName);
    return query;
  };

  const [nonconformities, readings, defectsResult] = await Promise.all([
    fetchQualityPages(createNcQuery, 'A consulta de não conformidades'),
    fetchQualityPages(createReadingsQuery, 'A consulta de leituras da qualidade'),
    supabase
      .from('quality_defect_catalog')
      .select('id, name, six_m_category'),
  ]);

  if (defectsResult.error) throw defectsResult.error;

  const metrics = calculateQualityDashboardMetrics({
    nonconformities,
    readings,
    defectCatalog: defectsResult.data || [],
  });
  return {
    ...metrics,
    period: queryPeriod.display,
    snapshotAt: queryPeriod.snapshotAt,
  };
}

/**
 * Exporta lista de Não Conformidades para arquivo CSV.
 */
export function exportNonconformitiesCSV(nonconformities = []) {
  if (!nonconformities.length) return;

  const columns = [
    ['code', 'Código NC'], ['defect', 'Defeito'], ['quantity', 'Quantidade'], ['severity', 'Severidade'],
    ['disposition', 'Disposição'], ['status', 'Status'], ['lot', 'Lote'], ['order', 'Pedido'],
    ['customer', 'Cliente'], ['cell', 'Célula'], ['detectedAt', 'Data Detecção'], ['notes', 'Observações'],
  ].map(([key, label]) => ({ key, label }));
  const rows = nonconformities.map((nc) => ({
    code: nc.nc_code || '',
    defect: nc.defect_name || '',
    quantity: Number(nc.quantity) || 1,
    severity: nc.severity || '',
    disposition: NC_DISPOSITION_LABELS[nc.disposition]?.label || nc.disposition || '',
    status: NC_STATUS_LABELS[nc.status]?.label || nc.status || '',
    lot: nc.lot_code || '',
    order: nc.order_number || '',
    customer: nc.customer_name || '',
    cell: nc.cell_name || '',
    detectedAt: nc.detected_at ? new Date(nc.detected_at).toISOString() : '',
    notes: nc.notes || '',
  }));
  const csv = buildRawCsv({ columns, rows });
  downloadBlob(
    new Blob([csv], { type: 'text/csv;charset=utf-8' }),
    `leo-flow-dados-qualidade-${new Date().toISOString().substring(0, 10)}.csv`,
  );
}
