import {
  canonicalProductionStage,
  normalizeProductionName,
} from '@/lib/productionStagePolicyService';

export const MES_RULE_KINDS = {
  retention: 'Peças paradas por etapa',
  special_piece: 'Peça especial aguardando baixa',
  late_lot: 'Lote com entrega vencida',
  blocked_lot: 'Lote bloqueado',
  pending_rework: 'Retrabalho pendente',
  collection_error: 'Falha de coleta',
  stuck_collection: 'Coleta sem finalizar',
  high_rejections: 'Rejeições frequentes',
  high_duplicates: 'Leituras duplicadas frequentes',
  pending_replacement: 'Reposição solicitada',
};
export const MES_RULE_STAGES = {
  cut: 'Corte',
  edge: 'Bordo',
  drill: 'Furação',
  cnc: 'Usinagem CNC',
  joinery: 'Marcenaria',
  separation: 'Separação',
  other: 'Outras etapas',
};
export const MES_RULE_SEVERITIES = {
  info: 'Informativo',
  warning: 'Advertência',
  high: 'Alta',
  critical: 'Crítica',
};
export const isFrequencyRule = (rule) =>
  ['high_rejections', 'high_duplicates'].includes(rule.kind);
export function describeMesRule(rule) {
  const scope = rule.cell ? ` · ${rule.cell}` : '';
  if (rule.kind === 'retention')
    return `${MES_RULE_STAGES[rule.stage]}: mais de ${rule.threshold_minutes} min sem atualização${scope}`;
  if (rule.kind === 'late_lot')
    return `Entrega vencida há mais de ${rule.grace_days} dia(s) em Brasília${scope}`;
  if (isFrequencyRule(rule))
    return `${rule.threshold_count} ou mais ocorrências em ${rule.window_minutes} min${scope}`;
  return `${rule.threshold_minutes ? `Condição pendente há mais de ${rule.threshold_minutes} min` : 'Assim que a condição for identificada'}${scope}`;
}
export function mesRuleStage(stage) {
  const canonical = [
    'maranello',
    'sorrento',
    'gallardos',
    'puxadorescavagallardos',
    'puxadorcavagallardos',
  ].includes(normalizeProductionName(stage))
    ? 'joinery'
    : canonicalProductionStage(stage);
  return Object.hasOwn(MES_RULE_STAGES, canonical) ? canonical : 'other';
}
export async function fetchMesAlertConfiguration(client) {
  const { data, error } = await client.rpc('get_mes_alert_configuration_v1');
  if (error) throw error;
  if (
    data?.complete !== true ||
    !Array.isArray(data.rules) ||
    data.count !== data.rules.length ||
    !data.rules_version
  )
    throw new Error(
      'Configuração dos alertas incompleta. Atualize antes de verificar ou alterar regras.'
    );
  return data;
}
export function evaluateMesAlertCandidates(
  candidates,
  rules,
  now = new Date()
) {
  const result = [];
  const ageMinutes = (timestamp) =>
    (Number(now) - Number(new Date(timestamp))) / 60000;
  for (const candidate of candidates) {
    const kind =
      candidate.metadata.type === 'stuck_pieces_group'
        ? 'retention'
        : candidate.metadata.type;
    for (const rule of rules.filter(
      (r) =>
        r.active && r.kind === kind && (!r.cell || r.cell === candidate.cell)
    )) {
      const metadata = { ...candidate.metadata };
      let message = candidate.message;
      if (kind === 'retention') {
        if (mesRuleStage(metadata.stage) !== rule.stage) continue;
        const pieces = (candidate._pieces || []).filter(
          (p) => ageMinutes(p.updated_at) > rule.threshold_minutes
        );
        if (!pieces.length) continue;
        const dates = pieces
          .map((p) => p.updated_at)
          .sort((a, b) => new Date(a) - new Date(b));
        Object.assign(metadata, {
          piece_ids: pieces.map((p) => p.id),
          piece_count: pieces.length,
          oldest_piece_updated_at: dates[0],
          last_movement_at: dates.at(-1),
          max_hours: ageMinutes(dates[0]) / 60,
        });
        const readings = pieces
          .map((p) => candidate._readings?.[p.id])
          .filter(Boolean)
          .sort((a, b) => new Date(b.created_at) - new Date(a.created_at));
        metadata.last_operator = readings[0]?.operator || null;
        metadata.last_machine = readings[0]?.machine_name || null;
        message = `Lote Geral: ${metadata.general_lot_code} | Pedido: ${metadata.client_lot_code} (${metadata.customer_name}) — ${pieces.length} peça(s) retida(s) em ${candidate.cell} acima de ${rule.threshold_minutes} min. Mais antiga: ${new Date(dates[0]).toLocaleString('pt-BR')}.`;
      } else if (isFrequencyRule(rule)) {
        const count = (candidate._readings || []).filter(
          (r) => ageMinutes(r.created_at) <= rule.window_minutes
        ).length;
        if (count < rule.threshold_count) continue;
        Object.assign(metadata, { count, window_minutes: rule.window_minutes });
        message = `${MES_RULE_KINDS[kind]} na célula ${candidate.cell}: ${count} ocorrências nos últimos ${rule.window_minutes} min.`;
      } else if (kind === 'late_lot') {
        const today = new Intl.DateTimeFormat('en-CA', {
          timeZone: 'America/Sao_Paulo',
          year: 'numeric',
          month: '2-digit',
          day: '2-digit',
        }).format(now);
        const days =
          (Date.parse(today) -
            Date.parse(metadata.delivery_date.slice(0, 10))) /
          86400000;
        if (days <= rule.grace_days) continue;
      } else if (
        rule.threshold_minutes > 0 &&
        !(
          ageMinutes(candidate._since || metadata.created_at) >
          rule.threshold_minutes
        )
      )
        continue;
      Object.assign(metadata, {
        rule_id: rule.id,
        rule_name: rule.name,
        rule_revision: rule.revision,
        threshold_minutes: rule.threshold_minutes,
      });
      result.push({
        signature:
          candidate.signature + (rule.native_key ? '' : `:rule:${rule.id}`),
        cell: candidate.cell,
        message,
        severity:
          rule.use_priority &&
          kind === 'pending_replacement' &&
          metadata.priority === 'critical'
            ? 'critical'
            : rule.severity,
        metadata,
      });
    }
  }
  return result;
}
