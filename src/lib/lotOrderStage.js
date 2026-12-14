// Em que etapa produtiva cada pedido do lote está.
//
// As peças de um pedido andam em paralelo pelas células, então a "etapa atual"
// é a primeira etapa obrigatória do roteiro que ainda tem peças faltando: é ela
// que segura o pedido. Separação e Embalagem com coleta opcional não contam como
// produção; quando só elas faltam, o pedido está pronto para separação.

const num = value => {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
};

const remainingOf = stage => (stage.remaining_pieces != null
  ? num(stage.remaining_pieces)
  : Math.max(0, num(stage.required_pieces) - num(stage.completed_pieces)));

export const ORDER_STAGE_STATES = {
  not_started: 'Não iniciado',
  in_progress: 'Em produção',
  ready: 'Pronto para separação',
  completed: 'Concluído',
};

/** Pedido com peças faltando e que já começou: progresso acima de 0% e abaixo de 100%. */
export function isMissingInProgress(lot) {
  const progress = Number(lot?.progress_percent) || 0;
  return progress > 0 && progress < 100;
}

/**
 * @returns {{ state: keyof ORDER_STAGE_STATES, label: string, current: {code,label,remaining}|null,
 *   pending: Array<{code,label,remaining}>, productionRemaining: number }}
 */
export function orderStageSummary(lot) {
  const stages = (Array.isArray(lot?.stages) ? lot.stages : [])
    .filter(stage => num(stage.required_pieces) > 0 || remainingOf(stage) > 0)
    .map(stage => ({
      code: stage.stage_code || '',
      label: stage.stage_label || stage.stage_code || 'Etapa',
      order: Number(stage.stage_order) || 0,
      optional: stage.traceable_collection_required === false,
      remaining: remainingOf(stage),
    }))
    .sort((a, b) => a.order - b.order);
  const production = stages.filter(stage => !stage.optional);
  const pending = production.filter(stage => stage.remaining > 0)
    .map(({ code, label, remaining }) => ({ code, label, remaining }));
  const productionRemaining = pending.reduce((total, stage) => total + stage.remaining, 0);
  const progress = Number(lot?.progress_percent) || 0;
  if (!pending.length) {
    const optionalPending = stages.some(stage => stage.optional && stage.remaining > 0);
    const state = progress >= 100 && !optionalPending ? 'completed' : 'ready';
    return { state, label: ORDER_STAGE_STATES[state], current: null, pending, productionRemaining };
  }
  const state = progress > 0 ? 'in_progress' : 'not_started';
  return { state, label: pending[0].label, current: pending[0], pending, productionRemaining };
}

/** "Corte 2 · Borda 1": peças que faltam por etapa obrigatória, na ordem do roteiro. */
export function pendingStagesText(summary) {
  return summary.pending.length
    ? summary.pending.map(stage => `${stage.label} ${stage.remaining.toLocaleString('pt-BR')}`).join(' · ')
    : 'Nada faltando na produção';
}

/**
 * Quantos pedidos estão em cada etapa, na ordem do roteiro, e depois os prontos
 * e concluídos. Serve para a faixa do resumo e para o relatório.
 */
export function stageDistribution(lots = []) {
  const groups = new Map();
  for (const lot of lots) {
    const summary = orderStageSummary(lot);
    const key = summary.current ? `stage:${summary.current.code || summary.current.label}` : summary.state;
    const order = summary.current
      ? (Number((lot.stages || []).find(stage => (stage.stage_code || '') === summary.current.code)?.stage_order) || 0)
      : summary.state === 'ready' ? 1000 : 1001;
    const group = groups.get(key) || { key, code: summary.current?.code || summary.state, label: summary.label, order, orders: 0 };
    group.orders += 1;
    groups.set(key, group);
  }
  return [...groups.values()].sort((a, b) => a.order - b.order || a.label.localeCompare(b.label, 'pt-BR'));
}
