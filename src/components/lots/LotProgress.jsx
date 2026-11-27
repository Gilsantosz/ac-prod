import { Check } from 'lucide-react';
import { lotPickerProgress } from '@/lib/lotProgress';
import './lotProgress.css';

const count = value => value.toLocaleString('pt-BR');

/** Barra e resumo de progresso do lote, iguais na Integridade do lote e na Consulta. */
export default function LotProgress({ lot }) {
  const progress = lotPickerProgress(lot);
  if (!progress) return null;
  // Com peça pendente, o arredondamento nunca mostra 100%.
  const rounded = Math.round(progress.percent * 10) / 10;
  const shown = progress.done ? rounded : Math.min(rounded, 99.9);
  const percentText = `${shown.toLocaleString('pt-BR', { maximumFractionDigits: 1 })}%`;
  const concluded = lot?.production_archived === true;
  return <span className="lot-picker-progress" data-done={progress.done ? 'true' : undefined}>
    <span className="lot-picker-progress-bar" aria-hidden="true"><span style={{ width: `${progress.done ? 100 : progress.percent}%` }} /></span>
    <span className="lot-picker-progress-text">
      {progress.done ? <><Check aria-hidden="true" />{concluded ? 'Lote concluído' : 'Todas as peças concluídas'}</>
        : <><strong>{percentText}</strong> · {count(progress.pending)} {progress.pending === 1 ? 'peça faltante' : 'peças faltantes'}</>}
    </span>
    {progress.untracked > 0 && <span className="lot-picker-progress-note">{count(progress.untracked)} {progress.untracked === 1 ? 'item fora da rastreabilidade' : 'itens fora da rastreabilidade'} no relatório</span>}
  </span>;
}
