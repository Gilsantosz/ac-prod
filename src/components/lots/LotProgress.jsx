import { AlertTriangle, Check } from 'lucide-react';
import { lotPickerProgress } from '@/lib/lotProgress';
import './lotProgress.css';

const count = value => value.toLocaleString('pt-BR');

/** Barra e resumo de progresso do lote, igual na Integridade do lote e na Consulta. */
export default function LotProgress({ lot }) {
  const progress = lotPickerProgress(lot);
  if (!progress) return null;
  const percentText = `${progress.percent.toLocaleString('pt-BR', { maximumFractionDigits: 1 })}%`;
  const state = progress.done ? 'done' : progress.piecesDone ? 'documented' : undefined;
  return <span className="lot-picker-progress" data-done={progress.done ? 'true' : undefined} data-state={state}>
    <span className="lot-picker-progress-bar" aria-hidden="true"><span style={{ width: `${progress.percent}%` }} /></span>
    <span className="lot-picker-progress-text">
      {progress.done ? <><Check aria-hidden="true" />Todas as peças concluídas</>
        : progress.piecesDone ? <><AlertTriangle aria-hidden="true" />Peças concluídas · {count(progress.documented)} {progress.documented === 1 ? 'faltante no relatório' : 'faltantes no relatório'}</>
        : <><strong>{percentText}</strong> · {count(progress.pending)} {progress.pending === 1 ? 'peça faltante' : 'peças faltantes'}</>}
    </span>
  </span>;
}
