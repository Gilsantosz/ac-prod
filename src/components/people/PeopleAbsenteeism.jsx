import { useMemo } from 'react';
import { Percent, Clock3, Users, UserRound } from 'lucide-react';
import { buildPeopleAbsenteeism } from '@/lib/peopleAbsenteeism';
import { PeoplePanel, PeopleStatCard, PeopleTable } from './PeopleShared';
import { civilDate, fmtNumber } from './peoplePresentation';

export default function PeopleAbsenteeism({ data, filters, rows, search }) {
  const selectedKey = JSON.stringify(rows.map(row => row.id));
  const metrics = useMemo(() => buildPeopleAbsenteeism(data, filters, { search, absenceIds: new Set(JSON.parse(selectedKey)) }), [data, filters.from, filters.to, filters.query, search, selectedKey]);
  const rate = value => value == null ? '—' : `${fmtNumber(value)}%`;
  return <PeoplePanel title="Indicadores de absenteísmo" description="Acompanhe o período, a célula, o turno e os colaboradores selecionados nos filtros.">
    <div className="grid gap-3 p-3 sm:grid-cols-2 xl:grid-cols-3">
      <PeopleStatCard label="Taxa de absenteísmo" icon={Percent} value={metrics.totals.absenteeism_pct} unit="%" hint="Horas de faltas ÷ horas previstas, sem férias" />
      <PeopleStatCard label="Horas de faltas" icon={Clock3} value={metrics.totals.absence_hours} unit="h" hint="Faltas integrais e parciais dentro da jornada" />
      <PeopleStatCard label="Horas previstas, sem férias" icon={Users} value={metrics.totals.expected_hours} unit="h" hint="Jornada cadastrada, descontadas pausas e férias" />
      <PeopleStatCard label="Colaboradores com ausência" icon={UserRound} value={metrics.affected} hint={`${metrics.occurrences} ocorrência(s) confirmada(s) no recorte`} />
      <PeopleStatCard label="Horas em afastamento" icon={Clock3} value={metrics.totals.leave_hours} unit="h" hint="Separadas do índice de faltas" />
      <PeopleStatCard label="Horas em férias" icon={Users} value={metrics.totals.vacation_hours} unit="h" hint="Indisponibilidade planejada dentro da jornada" />
    </div>
    {metrics.pending && <p role="status" className="m-3 rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900 dark:bg-amber-950 dark:text-amber-100">Taxa indisponível neste recorte: confira as jornadas, os vínculos, os horários das ausências e a autorização para consultar sua classificação. A falta de dados não equivale a 0%.</p>}
    <p className="px-4 pb-3 text-sm text-muted-foreground">Férias e afastamentos são apresentados separadamente e não entram nas horas de faltas. Intervalos sobrepostos da mesma pessoa são contados uma única vez.</p>
    <div className="grid gap-4 p-3 lg:grid-cols-2">
      <section className="min-w-0" aria-label="Absenteísmo por célula e turno"><h3 className="mb-2 font-semibold">Por célula e turno</h3><PeopleTable rows={metrics.byCellShift} columns={[{ key: 'label', label: 'Célula / turno' }, { key: 'absence_hours', label: 'Horas de faltas', render: row => row.known ? `${fmtNumber(row.absence_hours)} h` : '—' }, { key: 'absenteeism_pct', label: 'Taxa', render: row => rate(row.absenteeism_pct) }]} empty="Nenhuma jornada neste recorte." /></section>
      <section className="min-w-0" aria-label="Evolução diária do absenteísmo"><h3 className="mb-2 font-semibold">Evolução diária</h3><PeopleTable rows={metrics.byDay} columns={[{ key: 'label', label: 'Data', render: row => civilDate(row.label) }, { key: 'absence_hours', label: 'Horas de faltas', render: row => row.known ? `${fmtNumber(row.absence_hours)} h` : '—' }, { key: 'absenteeism_pct', label: 'Taxa', render: row => <span className="flex min-w-20 items-center gap-2"><span className="h-2 w-12 overflow-hidden rounded bg-muted" aria-hidden="true"><span className="block h-full bg-sky-500" style={{ width: `${Math.min(100, row.absenteeism_pct || 0)}%` }} /></span>{rate(row.absenteeism_pct)}</span> }]} empty="Nenhuma jornada neste recorte." /></section>
    </div>
  </PeoplePanel>;
}
