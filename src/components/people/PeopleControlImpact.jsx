import { useMemo } from 'react';
import { buildPeopleControlImpact } from '@/lib/peopleControlImpact';
import { PeopleStatCard, PeoplePanel, PeopleTable } from './PeopleShared';
import { civilDate } from './peoplePresentation';

export default function PeopleControlImpact({ data, filters, compact = false, metrics = true, result: prepared }) {
  const result = useMemo(() => prepared || buildPeopleControlImpact(data, filters), [prepared, data, filters.from, filters.to, filters.cells, filters.shifts, filters.employee, filters.operator]);
  return <>
    {metrics && <div className="people-kpis">
      <PeopleStatCard label="Equipe cadastrada" value={result.registered_people} hint="Colaboradores nos filtros" />
      <PeopleStatCard label="Maior saída por férias" value={result.peak_vacation_people} hint="Pessoas com período confirmado" />
      <PeopleStatCard label="Férias planejadas" value={result.peak_planned_people} hint="Maior saída ainda em planejamento" />
      <PeopleStatCard label="Menor equipe prevista" value={result.min_available_people} hint="Desconta férias e ausências integrais confirmadas" />
    </div>}
    {!compact && <PeoplePanel title="Impacto das férias na equipe" description="Pessoas por dia. A previsão produtiva em horas usa as jornadas individuais e os modelos da análise detalhada.">
      <PeopleTable pageSize={8} rows={result.days} columns={[
        { key: 'date', label: 'Dia', render: row => civilDate(row.date) }, { key: 'registered_people', label: 'Equipe', numeric: true },
        { key: 'vacation_people', label: 'Em férias confirmadas', numeric: true }, { key: 'planned_people', label: 'Planejadas', numeric: true },
        { key: 'available_people', label: 'Equipe prevista', numeric: true }, { key: 'projected_people', label: 'Com todos os planos', numeric: true },
      ]} />
    </PeoplePanel>}
  </>;
}

