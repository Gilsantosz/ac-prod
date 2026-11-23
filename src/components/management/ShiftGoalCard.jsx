import { Link } from 'react-router-dom';
import { Gauge } from 'lucide-react';

const fmt = value => Number(value).toLocaleString('pt-BR', { maximumFractionDigits: 1 });

export default function ShiftGoalCard({ units, loading, error, ranged }) {
  return <section className="mes-chart-card lf-shift-goals" aria-label="Metas por unidade">
    <h2><Gauge aria-hidden="true" />{ranged ? 'Meta do período' : 'Meta do dia'}<Link to="/" aria-label="Abrir metas no Painel">Painel</Link></h2>
    {error ? <p role="alert" className="mes-error">Não foi possível confirmar as metas. Use Atualizar.</p>
      : <table aria-label="Meta e realizado por unidade"><thead><tr><th>Unidade</th><th>Meta</th><th>Realizado</th></tr></thead>
        <tbody>{units.map(row => <tr key={row.unit} data-unit={row.unit}>
          <th scope="row">{row.label}</th><td>{loading ? '…' : row.target != null ? fmt(row.target) : row.registeredTarget != null ? <>{fmt(row.registeredTarget)}<small>Cadastrada</small></> : <span title="Nenhuma meta cadastrada nesta unidade">—</span>}</td>
          <td>{loading ? '…' : fmt(row.produced)}{!loading && row.attainment != null && <small>{fmt(row.attainment)}%</small>}</td>
        </tr>)}</tbody></table>}
    {!loading && !error && units.some(row => row.outsideCalendar) && <p className="lf-shift-chart-note">Meta cadastrada como referência; sem jornada prevista no calendário deste dia.</p>}
  </section>;
}
