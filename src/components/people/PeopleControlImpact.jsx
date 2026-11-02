import { UsersRound, CalendarDays, CalendarClock } from 'lucide-react';
import { useMemo } from 'react';
import { buildPeopleControlImpact } from '@/lib/peopleControlImpact';
import { PeopleStatCard, PeoplePanel, PeopleTable } from './PeopleShared';
import { civilDate } from './peoplePresentation';

export default function PeopleControlImpact({ data, filters, compact = false, metrics = true, result: prepared, reference = false }) {
  const result = useMemo(() => prepared || buildPeopleControlImpact(data, filters), [prepared, data, filters.from, filters.to, filters.cells, filters.shifts, filters.employee, filters.operator]);
  return <>
    {metrics && <div className="people-kpis">
      <PeopleStatCard label="Equipe cadastrada" value={result.registered_people} unit="colaboradores" hint="Ativos nos filtros selecionados" icon={UsersRound} />
      <PeopleStatCard label="Maior saída por férias" value={result.peak_vacation_people} unit="colaboradores" hint="No mesmo período confirmado" icon={CalendarDays} />
      <PeopleStatCard label="Férias planejadas" value={result.peak_planned_people} unit="saídas" hint="Maior saída ainda em planejamento" icon={CalendarClock} />
      <PeopleStatCard label="Menor equipe prevista" value={result.min_available_people} unit="colaboradores" hint="Após férias e ausências confirmadas" icon={UsersRound} />
    </div>}
    {!compact && <PeoplePanel title={reference ? 'Impacto das férias na equipe por dia' : 'Impacto das férias na equipe'} description={reference ? 'Equipe disponível considerando férias confirmadas e planejadas.' : 'Pessoas por dia. A previsão produtiva em horas usa as jornadas individuais e os modelos da análise detalhada.'}>
      <PeopleTable pageSize={8} rows={result.days} columns={[
        { key: 'date', label: reference ? 'Data' : 'Dia', render: row => civilDate(row.date) }, ...(reference ? [{ key: 'weekday', label: 'Dia', render: row => new Intl.DateTimeFormat('pt-BR', { weekday: 'short', timeZone: 'UTC' }).format(new Date(`${row.date}T12:00:00Z`)) }] : []), { key: 'registered_people', label: 'Equipe', numeric: true },
        { key: 'vacation_people', label: 'Em férias confirmadas', numeric: true }, { key: 'planned_people', label: 'Planejadas', numeric: true },
        ...(!reference ? [{ key: 'available_people', label: 'Equipe prevista', numeric: true }] : []), { key: 'projected_people', label: reference ? 'Equipe prevista' : 'Com todos os planos', numeric: true },
      ]} />
    </PeoplePanel>}
  </>;
}

