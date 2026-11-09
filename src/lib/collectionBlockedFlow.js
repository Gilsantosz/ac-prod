// Leitura bloqueada por etapa pulada: identifica o bloqueio no resultado da coleta
// e monta o roteiro da peça (concluída, pulada, você está aqui, aguardando).
export const STAGE_LABELS = Object.freeze({
  cut: 'Corte', edge: 'Bordo', drill: 'Furação', cnc: 'Usinagem CNC', canal: 'Canal',
  maranello: 'Maranello', portajoias: 'Porta Joias', sorrento: 'Sorrento', usi_especial: 'Usinagem especial',
  rasgo_freggio: 'Rasgo Freggio', joinery: 'Marcenaria', separation: 'Separação', packaging: 'Embalagem', shipping: 'Expedição',
});
const LABEL_TO_CODE = Object.fromEntries(Object.entries(STAGE_LABELS).map(([code, label]) => [normalize(label), code]));
Object.assign(LABEL_TO_CODE, { borda: 'edge', usinagem: 'cnc', 'usinagem cnc': 'cnc', furacao: 'drill' });

function normalize(value) {
  return String(value ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').trim().toLowerCase();
}

/** Código canônico da etapa a partir do código ou do nome exibido. */
export function stageCode(value) {
  const text = normalize(value);
  if (!text) return '';
  return STAGE_LABELS[text] ? text : (LABEL_TO_CODE[text] || text);
}
export const stageLabel = value => STAGE_LABELS[stageCode(value)] || String(value || '').trim() || 'Etapa';

const SKIPPED_MESSAGE = /pulou etapas obrigat[oó]rias anteriores:\s*(.+)$/i;

/**
 * Bloqueio por sequência: a peça foi lida numa etapa sem a conclusão de uma
 * etapa obrigatória anterior. Outros bloqueios (lote fechado, peça cancelada,
 * célula fora do roteiro) continuam com o aviso normal.
 */
export function blockedFlowFromFeedback(feedback) {
  if (!feedback || feedback.success) return null;
  const status = String(feedback.status || feedback.decision || '').toLowerCase();
  if (!['blocked', 'wrong_step'].includes(status)) return null;
  const message = String(feedback.message || '');
  const match = message.match(SKIPPED_MESSAGE);
  const flowReason = feedback.reason_code === 'PRODUCTION_FLOW_BLOCKED' || status === 'wrong_step';
  if (!match || !flowReason) return null;
  const pieceId = feedback.piece_id || feedback.item?.piece_id || feedback.reading?.piece_id || null;
  const pendingCodes = match[1].split(',').map(stageCode).filter(Boolean);
  if (!pendingCodes.length) return null;
  return {
    clientEventId: feedback.client_event_id || null,
    pieceId,
    stepCode: stageCode(feedback.step_code || feedback.route?.step_name || ''),
    pendingCodes: [...new Set(pendingCodes)],
    rawValue: feedback.raw_value || feedback.tag_value || feedback.piece_uid || null,
  };
}

/**
 * Roteiro para o modal. "skipped" vem da decisão do servidor (pendências
 * obrigatórias); etapas não coletáveis em aberto ficam como "optional".
 */
export function buildBlockedRoute({ routeSteps = [], completedSteps = [], stepCode, pendingCodes = [] } = {}) {
  const target = stageCode(stepCode);
  const done = new Set((completedSteps || []).map(stageCode));
  const pending = new Set((pendingCodes || []).map(stageCode));
  let steps = [...new Set((routeSteps || []).map(stageCode).filter(Boolean))];
  // Sem roteiro na peça, mostra ao menos as pendências e a etapa lida.
  if (!steps.length) steps = [...pending, ...(target ? [target] : [])];
  else for (const code of [...pending].reverse()) if (!steps.includes(code)) steps.unshift(code);
  const targetIndex = steps.indexOf(target);
  return steps.map((code, index) => {
    let state = 'waiting';
    if (code === target) state = 'current';
    else if (pending.has(code)) state = 'skipped';
    else if (done.has(code)) state = 'done';
    else if (targetIndex >= 0 && index < targetIndex) state = 'optional';
    return { code, label: stageLabel(code), order: index + 1, state };
  });
}

export function blockedSubtitle(route) {
  const current = route.find(step => step.state === 'current');
  const skipped = route.filter(step => step.state === 'skipped').map(step => step.label);
  if (!skipped.length) return 'A leitura não foi registrada porque o roteiro da peça não permite esta etapa agora.';
  const list = skipped.length === 1 ? skipped[0] : `${skipped.slice(0, -1).join(', ')} e ${skipped.at(-1)}`;
  return `A peça foi lida em ${current?.label || 'esta etapa'}, mas não há registro de conclusão em ${list}.`;
}

export function blockedGuidance(route) {
  const current = route.find(step => step.state === 'current');
  const skipped = route.filter(step => step.state === 'skipped').map(step => step.label);
  const where = skipped.length === 1 ? `${/(ção|gem|ria|cnc|especial)$/i.test(skipped[0]) ? 'na' : 'no'} ${skipped[0]}` : `nas etapas ${skipped.join(', ')}`;
  return `Confira a situação da peça ${where}. Se a operação já foi realizada, solicite a regularização do registro. Depois, leia a etiqueta novamente em ${current?.label || 'esta etapa'}.`;
}
