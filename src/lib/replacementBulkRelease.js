import { approveReplacement } from './replacementApprovalService';
import { releaseReplacement } from './replacementService';

// O banco aprova e libera no mesmo passo: "solicitada" vai direto para "liberada"
// e a peça substituta entra na fila do posto da primeira etapa. Ordens antigas
// que ficaram em "aprovada" ainda precisam da liberação separada.
const APPROVABLE = new Set(['requested', 'under_review']);
const STOP_CODES = ['PERMISSION_REQUIRED', 'AUTH_REQUIRED'];
const FRIENDLY = [
  ['REPLACEMENT_APPROVAL_PERMISSION_REQUIRED', 'Seu usuário não tem permissão para aprovar reposições.'],
  ['REPLACEMENT_MANAGE_PERMISSION_REQUIRED', 'Seu usuário não tem permissão para liberar reposições.'],
  ['REPLACEMENT_OUTSIDE_CELL_SCOPE', 'A reposição é de uma célula fora do seu acesso.'],
  ['AUTH_REQUIRED', 'Sua sessão expirou. Entre de novo para continuar.'],
];

export function replacementBulkAction(order, permissions = {}) {
  if (APPROVABLE.has(order?.status) && (permissions.approve_replacements || permissions.admin)) return 'approve';
  if (order?.status === 'approved' && (permissions.manage_replacements || permissions.admin)) return 'release';
  return null;
}

export function bulkReleaseErrorMessage(error) {
  const raw = String(error?.message || '').trim();
  return FRIENDLY.find(([code]) => raw.includes(code))?.[1] || raw || 'Falha ao liberar a reposição.';
}

/**
 * Libera as reposições selecionadas, poucas por vez, sem parar na primeira
 * falha: cada ordem é aprovada (ou liberada, se já estava aprovada) pela mesma
 * função do banco usada no botão individual. Falta de permissão interrompe o
 * restante, porque todas as outras falhariam pelo mesmo motivo.
 */
export async function releaseReplacementsInBulk(orders, {
  permissions = {},
  concurrency = 3,
  onProgress,
  approve = approveReplacement,
  release = releaseReplacement,
} = {}) {
  const queue = (orders || [])
    .map(order => ({ order, action: replacementBulkAction(order, permissions) }))
    .filter(item => item.action);
  const released = [];
  const failed = [];
  let next = 0;
  let done = 0;
  let stopped = false;

  await Promise.all(Array.from({ length: Math.min(Math.max(1, concurrency), queue.length) }, async () => {
    while (!stopped && next < queue.length) {
      const { order, action } = queue[next++];
      try {
        await (action === 'approve' ? approve(order.id) : release(order.id));
        released.push(order);
      } catch (error) {
        failed.push({ order, message: bulkReleaseErrorMessage(error) });
        if (STOP_CODES.some(code => String(error?.message || '').includes(code))) stopped = true;
      }
      done += 1;
      onProgress?.(done, queue.length);
    }
  }));

  const attempted = new Set([...released, ...failed.map(item => item.order)]);
  const skipped = queue.filter(item => !attempted.has(item.order)).map(item => item.order);
  return { released, failed, skipped, total: queue.length, stopped };
}
