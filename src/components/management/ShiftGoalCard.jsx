import { Link } from 'react-router-dom';
import { Target } from 'lucide-react';
import { unitProjection } from '@/lib/shiftCenterPace';

const fmt = value => Number(value).toLocaleString('pt-BR', { maximumFractionDigits: 1 });
const toneOf = percent => percent == null ? 'slate' : percent >= 100 ? 'green' : percent >= 85 ? 'amber' : 'rose';

/** Meta x realizado por unidade (peças, chapas, metros) com a projeção do turno.
 * Cabeçalho no mesmo padrão dos demais cards (ícone de 36 px em círculo). */
export default function ShiftGoalCard({ units, loading, error, ranged, clock = null }) {
  const projecting = !ranged && clock?.projectable;
  const title = ranged ? 'Meta do período' : clock?.names?.length === 1 ? `Meta do ${clock.label}` : 'Meta do dia';
  return <section className="mes-chart-card lf-shift-goals" aria-label="Metas por unidade" data-tone="green">
    <header className="lf-shift-goals-header">
      <span className="mes-kpi-icon" aria-hidden="true"><Target /></span>
      <span className="min-w-0"><h2>{title}</h2>
        <span className="lf-shift-goals-caption">{projecting ? 'Realizado e projeção até o fim do turno' : 'Peças, chapas e metros não são somados'}</span></span>
      <Link to="/" aria-label="Abrir metas no Painel">Painel</Link>
    </header>
    {error ? <p role="alert" className="mes-error">Não foi possível confirmar as metas. Use Atualizar.</p>
      : <table aria-label="Meta e realizado por unidade"><thead><tr><th>Unidade</th><th>Meta</th><th>Realizado</th>{projecting && <th>Projeção</th>}</tr></thead>
        <tbody>{units.map(row => {
          const projection = projecting && row.target != null ? unitProjection(row, clock) : null;
          return <tr key={row.unit} data-unit={row.unit}>
            <th scope="row">{row.label}</th><td>{loading ? '…' : row.target != null ? fmt(row.target) : row.registeredTarget != null ? <>{fmt(row.registeredTarget)}<small>Cadastrada</small></> : <span title="Nenhuma meta cadastrada nesta unidade">—</span>}</td>
            <td>{loading ? '…' : fmt(row.produced)}{!loading && row.attainment != null && <small>{fmt(row.attainment)}%</small>}</td>
            {projecting && <td data-tone={projection ? toneOf(projection.attainment) : undefined}>{loading ? '…' : projection ? <>{fmt(projection.projected)}<small>{fmt(projection.attainment)}%</small></> : '—'}</td>}
          </tr>;
        })}</tbody></table>}
    {!loading && !error && units.some(row => row.outsideCalendar) && <p className="lf-shift-chart-note">Meta cadastrada como referência; sem jornada prevista no calendário deste dia.</p>}
  </section>;
}
