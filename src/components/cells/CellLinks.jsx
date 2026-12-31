import { CellIcon } from '@/components/daily/DailyTableElements';

const WITHOUT_CELL = 'Outros';
const title = (name) => (name === WITHOUT_CELL ? 'Sem célula ativa' : name);
const people = (count) => `${count} ${count === 1 ? 'operador' : 'operadores'}`;
const registration = (operator) => operator.corporate_id || operator.registration || operator.login_name || 'Sem matrícula';
const initials = (value) => String(value || '').split(/[\s/]+/).filter(Boolean).slice(0, 2).map((part) => part[0]).join('').toUpperCase();
const State = ({ operator }) => <span className="cl-state" data-active={operator.active !== false}>{operator.active !== false ? 'Ativo' : 'Inativo'}</span>;

/** Quem está ligado a cada célula. Quem não tem célula só aparece quando existe. */
export default function CellLinks({ groups, machineName, view }) {
  const shown = Object.entries(groups).filter(([name, list]) => list.length || name !== WITHOUT_CELL);
  if (view === 'cards') return <div className="cl-cards">{shown.map(([name, list]) => <article key={name} className="cl-card" aria-label={`Vínculos de ${title(name)}`}>
    <header><CellIcon cell={name} className="size-9 rounded-lg" iconClassName="size-5" /><div><h2>{title(name)}</h2><p>{people(list.length)}</p></div></header>
    {!list.length ? <p className="cl-well-empty">Sem operadores vinculados</p>
      : <ul className="cl-people">{list.map((operator) => <li key={operator.id}>
        <span className="cl-avatar" aria-hidden="true">{initials(operator.name)}</span>
        <div><strong title={operator.name}>{operator.name}</strong><small>Matrícula: {registration(operator)}</small></div>
        <span>{operator.shift || 'Sem turno'}</span>
      </li>)}</ul>}
  </article>)}</div>;
  return <div className="cl-table-scroll" role="region" aria-label="Vínculos de operadores por célula" tabIndex={0}>
    <table className="cl-table cl-links" role="table">
      <thead role="rowgroup"><tr role="row">{['Célula', 'Operador', 'Posto principal', 'Turno', 'Situação'].map((label) => <th role="columnheader" scope="col" key={label}>{label}</th>)}</tr></thead>
      {shown.map(([name, list]) => <tbody role="rowgroup" key={name}>{(list.length ? list : [null]).map((operator, index) => <tr role="row" key={operator?.id || 'none'}>
        {index === 0 && <th role="rowheader" scope="rowgroup" rowSpan={list.length || 1}><span className="cl-group"><CellIcon cell={name} /><span><span>{title(name)}</span>{list.length > 0 && <small>{people(list.length)}</small>}</span></span></th>}
        {operator ? <>
          <td role="cell" className="cl-l-name"><strong>{operator.name}</strong><small>{registration(operator)}</small></td>
          <td role="cell" className="cl-l-post">{machineName.get(operator.primary_machine_id) || <span className="cl-none">Sem posto principal</span>}</td>
          <td role="cell" className="cl-l-shift">{operator.shift || 'Sem turno'}</td>
          <td role="cell" className="cl-l-state"><State operator={operator} /></td>
        </> : <td role="cell" colSpan={4} className="cl-l-none"><span className="cl-none">Nenhum operador vinculado.</span></td>}
      </tr>)}</tbody>)}
    </table>
  </div>;
}
