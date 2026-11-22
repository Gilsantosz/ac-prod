/**
 * Etapa efetiva de um lote.
 *
 * production_lots guarda duas colunas de etapa: current_step (canônica do
 * roteiro) e current_stage (legado). Ao encerrar o lote, o ciclo de vida marca
 * current_stage = 'completed' sem mover current_step, que fica na última etapa
 * apontada ('imported', 'cut', 'edge'). Em 22/11/2026 eram 544 lotes encerrados
 * assim. Lotes encerrados são imutáveis (admin_batch_closed_lifecycle_guard) e
 * suas versões de linha entram na impressão digital da retenção anual, então a
 * correção é na leitura: lote concluído mostra a etapa concluída.
 */
export function effectiveLotStep(lot) {
  if (!lot) return null;
  const stage = typeof lot.current_stage === 'string' ? lot.current_stage.trim().toLowerCase() : '';
  if (stage === 'completed') return 'completed';
  return lot.current_step || lot.current_stage || null;
}
