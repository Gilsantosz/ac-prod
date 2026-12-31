import { Factory, Flag } from 'lucide-react';
import { CellIcon } from '@/components/daily/DailyTableElements';
import { stageRankForCell } from '@/lib/shiftCenter';

/** Cabem nove ícones ao lado do número. Passou disso, oito e o resto em "+N". */
const ROOM = 9;

/** Quanto já está completo, com o assunto no meio. A legenda ao lado diz o mesmo em palavras. */
function Ring({ part, whole, icon: Icon, tone }) {
  const share = whole > 0 ? Math.min(100, (part / whole) * 100) : 0;
  return <span className="cl-ring" data-tone={tone}>
    <svg viewBox="0 0 48 48"><circle cx="24" cy="24" r="21" /><circle cx="24" cy="24" r="21" pathLength="100" strokeDasharray={`${share} 100`} data-empty={share === 0} /></svg>
    <Icon className="size-5" />
  </span>;
}

/** A linha da fábrica em miniatura: as células em uso na ordem do fluxo; as inativas ficam fora do trilho. */
function Line({ cells }) {
  const inUse = (cell) => cell.active !== false;
  const order = [...cells].sort((a, b) => Number(inUse(b)) - Number(inUse(a)) || stageRankForCell(a.name) - stageRankForCell(b.name));
  const shown = order.length > ROOM ? ROOM - 1 : order.length;
  return <span className="cl-line">{order.slice(0, shown).map((cell) => <span key={cell.id} title={cell.name} data-off={!inUse(cell)}><CellIcon cell={cell.name} className="size-8 rounded-lg" iconClassName="size-[18px]" /></span>)}
    {order.length > shown && <span className="cl-line-more">+{order.length - shown}</span>}</span>;
}

const cellsNote = (total, active) => {
  const off = total - active;
  if (!total) return 'Nenhuma cadastrada';
  if (!off) return total === 1 ? 'Ativa' : 'Todas ativas';
  if (!active) return total === 1 ? 'Inativa' : 'Todas inativas';
  return `${active} ${active === 1 ? 'ativa' : 'ativas'}, ${off} ${off === 1 ? 'inativa' : 'inativas'}`;
};
const machinesNote = (total, informed) => {
  if (!total) return 'Nenhuma cadastrada';
  return informed >= total ? 'Todas com capacidade informada' : `${total - informed} sem capacidade informada`;
};
const goalsNote = (active, missing) => {
  if (!active) return 'Nenhuma célula ativa';
  if (!missing.length) return active === 1 ? 'A célula ativa' : 'Todas as células ativas';
  return missing.length > 2 ? `${missing.length} células ativas sem meta` : `Sem meta: ${missing.join(' e ')}`;
};

/** Os três números da tela: o que existe, o que falta informar e o que está sem meta. `summary` nulo: ainda não se sabe. */
export default function CellFigures({ cells, summary, withCapacity, goalsLabel }) {
  const missing = summary?.missingCells || [];
  return <div className="cl-figures-room"><dl className="cl-figures" aria-label="Indicadores de células, máquinas e metas">
    <div className="cells-kpi-card">
      <dt>Células</dt>
      <dd><strong>{summary ? summary.totalCells : '—'}</strong>{summary && <small>{cellsNote(summary.totalCells, summary.activeCells)}</small>}</dd>
      <dd className="cl-figure-art" aria-hidden="true">{summary && <Line cells={cells} />}</dd>
    </div>
    <div className="cells-kpi-card">
      <dt>Máquinas e postos</dt>
      <dd><strong>{summary ? summary.totalMachines : '—'}</strong>{summary && <small>{machinesNote(summary.totalMachines, withCapacity)}</small>}</dd>
      <dd className="cl-figure-art" aria-hidden="true"><Ring part={summary ? withCapacity : 0} whole={summary?.totalMachines} icon={Factory} tone={summary?.totalMachines ? 'brand' : 'idle'} /></dd>
    </div>
    <div className="cells-kpi-card" data-warn={missing.length > 0}>
      <dt>{goalsLabel}</dt>
      <dd><strong>{summary ? summary.activeGoals : '—'}</strong>{summary && <small>{goalsNote(summary.activeCells, missing)}</small>}</dd>
      <dd className="cl-figure-art" aria-hidden="true"><Ring part={summary?.activeGoals || 0} whole={summary?.activeCells} icon={Flag} tone={!summary?.activeCells ? 'idle' : missing.length ? 'warn' : 'done'} /></dd>
    </div>
  </dl></div>;
}
