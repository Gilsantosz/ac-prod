// Central do Turno: leitura e regras puras de consolidação para supervisores.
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
      key: `${cell.cell}|${cell.metric_unit || cell.unitLabel}`, cell: cell.cell, unitLabel: cell.unitLabel || '', produced, target, state,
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
    attainment: totals.target > 0 ? Math.round((totals.produced / totals.target) * 1000) / 10 : null,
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
