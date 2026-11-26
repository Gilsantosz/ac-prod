// Progresso de um lote geral (importação do PCP) a partir dos totais que o
// servidor mantém. "Faltantes documentados" são produtos que o relatório
// oficial de embalagem ainda lista como faltantes: o lote só está concluído
// quando não restam peças nem faltantes documentados.
export function lotPickerProgress(lot) {
  const total = Number(lot?.total_parts);
  if (!Number.isFinite(total) || total <= 0) return null;
  const completed = Math.min(total, Math.max(0, Number(lot.completed_parts) || 0));
  const pending = Number.isFinite(Number(lot.pending_parts)) && lot.pending_parts !== null ? Math.max(0, Number(lot.pending_parts)) : total - completed;
  const rawPercent = Number(lot.progress_percent);
  const percent = Math.min(100, Math.max(0, Number.isFinite(rawPercent) && lot.progress_percent !== null ? rawPercent : completed * 100 / total));
  const documented = Math.max(0, Number(lot.documented_missing_parts) || 0);
  return { total, completed, pending, percent, documented, piecesDone: pending === 0, done: pending === 0 && documented === 0 };
}
