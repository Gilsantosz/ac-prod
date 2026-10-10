import { efficiency, scrapRate } from '@/lib/productionMetrics';

export const METRIC_LABELS = {
  efficiency: 'Eficiência (%)',
  efficiency_drop: 'Queda de eficiência (pontos percentuais)',
  scrapRate: 'Refugo (%)',
  downtime: 'Parada (min)',
  produced: 'Produzido (un)',
};

export const OPERATOR_LABELS = {
  lt: 'menor que',
  lte: 'menor ou igual a',
  gt: 'maior que',
  gte: 'maior ou igual a',
};

export const ACTION_LABELS = {
  alert: 'Emitir alerta',
  log_occurrence: 'Registrar ocorrência',
};

// Persist in the columns that actually exist in automation_rules. condition
// retains the operator/cell/options; the legacy "drop" rule keeps its meaning.
export function normalizeAutomationRule(row) {
  let options = {};
  if (typeof row.condition === 'string' && row.condition.startsWith('{')) {
    try { options = JSON.parse(row.condition); } catch { /* invalid rule remains unmatched */ }
  }
  const metric = row.metric || row.trigger_type;
  const operator = row.operator || options.operator || (metric === 'efficiency_drop' && row.condition === 'drop' ? 'gte' : row.condition);
  return { ...row, metric, operator, cell: row.cell ?? options.cell ?? '',
    action: row.action || row.action_type, occurrenceReason: row.occurrenceReason || options.occurrenceReason || 'Outros' };
}

export function automationRuleToDb(payload) {
  const result = { ...payload };
  if (payload.metric !== undefined) result.trigger_type = payload.metric;
  if (payload.action !== undefined) result.action_type = payload.action;
  if (payload.metric !== undefined || payload.operator !== undefined || payload.cell !== undefined) {
    result.condition = JSON.stringify({ version: 1, operator: payload.operator, cell: payload.cell || '', occurrenceReason: payload.occurrenceReason || 'Outros' });
  }
  for (const key of ['metric', 'operator', 'cell', 'action', 'occurrenceReason']) delete result[key];
  return result;
}

// Extrai o valor da métrica de uma entrada de produção
export function metricValue(entry, metric) {
  const produced = Number(entry.produced) || 0;
  const target = Number(entry.target) || 0;
  const scrap = Number(entry.scrap) || 0;
  switch (metric) {
    case 'efficiency': return efficiency(produced, target);
    case 'efficiency_drop': return target > 0 && Number.isFinite(entry.previousEfficiency)
      ? entry.previousEfficiency - produced / target * 100 : null;
    case 'scrapRate': return scrapRate(scrap, produced);
    case 'downtime': return Number(entry.downtime) || 0;
    case 'produced': return produced;
    default: return null;
  }
}

function compare(value, operator, threshold) {
  switch (operator) {
    case 'lt': return value < threshold;
    case 'lte': return value <= threshold;
    case 'gt': return value > threshold;
    case 'gte': return value >= threshold;
    default: return false;
  }
}

// Verifica se uma regra é atendida por uma entrada
export function ruleMatches(rule, entry) {
  rule = normalizeAutomationRule(rule);
  if (!rule.active) return false;
  if (rule.cell && rule.cell !== entry.cell) return false;
  // métrica de eficiência só faz sentido com meta definida
  if (['efficiency', 'efficiency_drop'].includes(rule.metric) && !(Number(entry.target) > 0)) return false;
  const value = metricValue(entry, rule.metric);
  if (!Number.isFinite(value) || !Number.isFinite(Number(rule.threshold))) return false;
  return compare(value, rule.operator, Number(rule.threshold));
}

// Retorna todas as regras disparadas por uma entrada, com o valor obtido
export function evaluateEntry(rules, entry) {
  return rules
    .map(normalizeAutomationRule)
    .filter((r) => ruleMatches(r, entry))
    .map((rule) => ({ rule, value: metricValue(entry, rule.metric), entry }));
}

export function describeRule(rule) {
  rule = normalizeAutomationRule(rule);
  if (!METRIC_LABELS[rule.metric] || !OPERATOR_LABELS[rule.operator]) return 'Regra não reconhecida; revise a configuração';
  return `${METRIC_LABELS[rule.metric]} ${OPERATOR_LABELS[rule.operator]} ${rule.threshold}`;
}
