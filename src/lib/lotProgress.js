// Progresso de um lote geral (importação do PCP) a partir dos totais que o
// servidor mantém. Só peças rastreáveis contam como pendentes: itens fora da
// rastreabilidade (vidros, espelhos, ferragens) aparecem como informação, sem
// segurar a conclusão — mesmo critério do arquivamento no banco.
export const RECENT_COMPLETION_MS = 24 * 60 * 60 * 1000;

/** Início da janela em que um lote concluído ainda aparece nos cards (1 dia). */
export const recentCompletionSince = (now = Date.now()) => new Date(now - RECENT_COMPLETION_MS).toISOString();

export function isRecentlyCompleted(batch, now = Date.now()) {
  const at = Date.parse(batch?.production_completed_at || '');
  return Number.isFinite(at) && now - at < RECENT_COMPLETION_MS;
}

export function lotPickerProgress(lot) {
  const total = Number(lot?.total_parts);
  if (!Number.isFinite(total) || total <= 0) return null;
  const completed = Math.min(total, Math.max(0, Number(lot.completed_parts) || 0));
  const pending = Number.isFinite(Number(lot.pending_parts)) && lot.pending_parts !== null ? Math.max(0, Number(lot.pending_parts)) : total - completed;
  const rawPercent = Number(lot.progress_percent);
  const percent = Math.min(100, Math.max(0, Number.isFinite(rawPercent) && lot.progress_percent !== null ? rawPercent : completed * 100 / total));
  const untracked = Math.max(0, Number(lot.documented_missing_parts) || 0);
  return { total, completed, pending, percent, untracked, done: pending === 0 };
}
