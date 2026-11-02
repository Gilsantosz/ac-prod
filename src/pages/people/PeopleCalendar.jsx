import { registeredPeopleTeam } from '@/lib/peopleRegisteredTeam';
import { vacationConflicts } from '@/lib/peopleVacationStatus';
import { useMemo, useRef, useState } from "react";
import {
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  Umbrella,
  Clock3,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
import { usePeopleWorkspace } from "@/hooks/usePeopleWorkspace";
import { getWorkspaceContext } from "@/lib/sectorWorkspaceRuntime.mjs";
import {
  PeopleScope,
  PeoplePageShell,
  PeopleFilters,
  PeoplePanel,
  PeopleTable,
  PeopleStatus,
  usePeopleFilters,
} from "@/components/people/PeopleShared";
import {
  civilDate,
  civilToday,
  calendarEvents,
  eventsForDay,
  fmtNumber,
  rowMatches,
  employmentMatches,
} from "@/components/people/peoplePresentation";

const monthName = (date) =>
  new Intl.DateTimeFormat("pt-BR", {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  }).format(new Date(`${date}-01T12:00Z`));
const shiftedMonth = (first, offset) => {
  const date = new Date(`${first}-01T12:00Z`);
  date.setUTCMonth(date.getUTCMonth() + offset);
  return date.toISOString().slice(0, 7);
};
export default function PeopleCalendar() {
  return <PeopleScope component={CalendarPage} />;
}
function CalendarPage() {
  const filters = usePeopleFilters({ annual: true });
  const [view, setView] = useState("month");
  const [month, setMonth] = useState(() => new URLSearchParams(filters.query).get('from')?.slice(5, 7) || civilToday().slice(5, 7));
  const [selectedDay, setSelectedDay] = useState(null);
  const scroll = useRef(null);
  const first =
    view === "rolling" ? civilToday().slice(0, 7) : `${filters.year}-01`;
  const months =
    view === "month"
      ? [`${filters.year}-${month}`]
      : Array.from({ length: 12 }, (_, index) => shiftedMonth(first, index));
  const lastMonth = months[months.length - 1];
  const lastDay = new Date(
    Date.UTC(Number(lastMonth.slice(0, 4)), Number(lastMonth.slice(5, 7)), 0),
  )
    .toISOString()
    .slice(0, 10);
  const workspace = usePeopleWorkspace({
    from: `${months[0]}-01`,
    to: lastDay,
    cell: filters.cells,
    shift: filters.shifts,
    capacity: false, goals: false, detail: false,
    enabled: !filters.invalid && !filters.sectorMismatch,
  });
  const data = workspace.data || {};
  const dayWorkspace = usePeopleWorkspace({ from: selectedDay || `${months[0]}-01`, to: selectedDay || `${months[0]}-01`, cell: filters.cells, shift: filters.shifts, enabled: !!selectedDay && !filters.invalid && !filters.sectorMismatch });
  const events = useMemo(() => {
    return calendarEvents(data).filter((item) =>
      employmentMatches(data, item.employment_id, filters, {
        employee_id: item.employee_id,
        from: item.starts,
        to: item.ends || lastDay,
      }),
    );
  }, [data, filters.query, lastDay]);
  const conflicts = useMemo(() => vacationConflicts(events, registeredPeopleTeam(data, filters), { from: `${months[0]}-01`, to: lastDay }), [events, data, filters.query, lastDay, months[0]]);
  const selectedEvents = selectedDay ? eventsForDay(events, selectedDay) : [];
  const selectedCapacity = (dayWorkspace.data?.capacity?.rows || []).filter(
    (item) => item.date === selectedDay && rowMatches(item, filters),
  );
  return (
    <PeoplePageShell
      title="Calendário de pessoas"
      description="Visualize o ano, os próximos doze meses ou um mês. Planejamento e lançamentos aprovados permanecem distintos."
      icon={CalendarDays}
      filters={<PeopleFilters
        filters={filters}
        cells={getWorkspaceContext()?.cells || []}
        annual
      />}
      workspace={workspace}
    >

      <div className="people-calendar-toolbar flex flex-wrap items-center gap-3"><Button variant="outline" onClick={() => { const today = civilToday(); filters.setFilter('year', today.slice(0, 4)); setMonth(today.slice(5, 7)); setView('month'); }}>Hoje · {civilDate(civilToday())}</Button><span className="text-xs text-muted-foreground">O dia atual aparece contornado no calendário.</span></div>
      <div
        role="tablist"
        aria-label="Visão do calendário"
        className="people-tabs"
      >
        {[
          ["annual", "Ano completo"],
          ["rolling", "Próximos 12 meses"],
          ["month", "Mês"],
          ["people", "Faixa por colaborador"],
        ].map(([value, label]) => (
          <button
            type="button"
            role="tab"
            aria-selected={view === value}
            key={value}
            onClick={() => setView(value)}
          >
            {label}
          </button>
        ))}
      </div>
      <div className="flex flex-wrap items-center gap-4 text-xs">
        <span className="inline-flex items-center gap-1.5">
          <Umbrella className="size-4 text-amber-600" />
          Planejadas
        </span>
        <span className="inline-flex items-center gap-1.5">
          <Umbrella className="size-4 text-emerald-600" />
          Confirmadas na equipe / em gozo
        </span>
        <span className="inline-flex items-center gap-1.5">
          <Clock3 className="size-4 text-violet-600" />
          Indisponibilidade
        </span>
        <span>Toque em um dia para consultar a cobertura</span>
      </div>
      {view === "month" && (
        <div className="flex items-center justify-between gap-2">
          <Button
            variant="outline"
            className="people-button-outline"
            aria-label="Mês anterior"
            onClick={() => {
              const next = shiftedMonth(`${filters.year}-${month}`, -1);
              filters.setFilter("year", next.slice(0, 4));
              setMonth(next.slice(5, 7));
            }}
          >
            <ChevronLeft className="size-4" />
          </Button>
          <select
            aria-label="Mês do calendário"
            className="people-field max-w-64"
            value={month}
            onChange={(event) => setMonth(event.target.value)}
          >
            {Array.from({ length: 12 }, (_, index) =>
              String(index + 1).padStart(2, "0"),
            ).map((value) => (
              <option key={value} value={value}>
                {monthName(`${filters.year}-${value}`)}
              </option>
            ))}
          </select>
          <Button
            variant="outline"
            className="people-button-outline"
            aria-label="Próximo mês"
            onClick={() => {
              const next = shiftedMonth(`${filters.year}-${month}`, 1);
              filters.setFilter("year", next.slice(0, 4));
              setMonth(next.slice(5, 7));
            }}
          >
            <ChevronRight className="size-4" />
          </Button>
        </div>
      )}
      {view === "people" ? (
        <PeoplePanel
          title="Disponibilidade por colaborador"
          description="O nome permanece fixo durante a navegação. Uma simulação não muda registros oficiais."
          actions={
            <div className="flex gap-2">
              <Button
                size="sm"
                variant="outline"
                aria-label="Mover calendário para a esquerda"
                onClick={() =>
                  scroll.current?.scrollBy({ left: -360, behavior: "smooth" })
                }
              >
                <ChevronLeft className="size-4" />
              </Button>
              <Button
                size="sm"
                variant="outline"
                aria-label="Mover calendário para a direita"
                onClick={() =>
                  scroll.current?.scrollBy({ left: 360, behavior: "smooth" })
                }
              >
                <ChevronRight className="size-4" />
              </Button>
            </div>
          }
        >
          <div ref={scroll} className="overflow-x-auto">
            <table className="people-table min-w-[1100px]">
              <thead>
                <tr>
                  <th className="sticky left-0 z-10 min-w-44">Colaborador</th>
                  {months.map((item) => (
                    <th key={item} className="min-w-24 capitalize">
                      {monthName(item)}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {(data.employees || []).map((person) => (
                  <tr key={person.id}>
                    <td className="sticky left-0 z-10 bg-white font-semibold dark:bg-slate-900">
                      {person.name}
                    </td>
                    {months.map((item) => {
                      const personEvents = events.filter(
                        (event) =>
                          event.employee_id === person.id &&
                          event.starts < `${shiftedMonth(item, 1)}-01` &&
                          (!event.ends || event.ends >= `${item}-01`),
                      );
                      return (
                        <td key={item}>
                          {personEvents.length ? (
                            <Button
                              size="sm"
                              variant="outline"
                              className="gap-1 text-xs"
                              onClick={() =>
                                setSelectedDay(
                                  personEvents[0].starts < `${item}-01`
                                    ? `${item}-01`
                                    : personEvents[0].starts,
                                )
                              }
                            >
                              <CalendarDays className="size-3" />
                              {personEvents.length} intervalos
                            </Button>
                          ) : (
                            <span className="text-xs text-muted-foreground">
                              Sem evento
                            </span>
                          )}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {!data.employees?.length && (
            <div className="people-empty">
              Nenhum colaborador disponível nesta base.
            </div>
          )}
        </PeoplePanel>
      ) : (
        <div
          className={`grid gap-4 ${view === "month" ? "mx-auto w-full max-w-3xl" : "sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4"}`}
        >
          {months.map((item) => (
            <CalendarMonth
              key={item}
              month={item}
              events={events}
              selectedDay={selectedDay}
              onDay={setSelectedDay}
              expanded={view === "month"}
            />
          ))}
        </div>
      )}

      <details className="people-secondary-section"><summary>Conflitos de férias · {conflicts.length} coincidências no período</summary>
      <PeoplePanel title={`Conflitos de férias · ${conflicts.length}`} description="Pessoas da mesma célula e turno com períodos sobrepostos. Confira a cobertura antes de aprovar.">
        <PeopleTable rows={conflicts} columns={[
          { key: 'names', label: 'Colaboradores' }, { key: 'cell', label: 'Célula' }, { key: 'shift', label: 'Turno' },
          { key: 'start', label: 'Coincidência', render: row => `${civilDate(row.start)} a ${civilDate(row.end)}` },
          { key: 'stage', label: 'Etapas' },
        ]} empty="Nenhum conflito de férias nesta equipe e período." />
      </PeoplePanel>
      </details>
      {selectedDay && (
        <Dialog
          open
          onOpenChange={(open) => {
            if (!open) setSelectedDay(null);
          }}
        >
          <DialogContent className="people-dialog">
            <DialogHeader>
              <DialogTitle>
                {civilDate(selectedDay)} · disponibilidade e cobertura
              </DialogTitle>
              <DialogDescription>
                Dados autorizados do setor. Motivos médicos e documentos não
                aparecem na visão produtiva.
              </DialogDescription>
            </DialogHeader>
            <PeopleTable
              rows={selectedEvents}
              columns={[
                { key: "name", label: "Colaborador" },
                {
                  key: "label",
                  label: "Intervalo",
                  render: (row) => (
                    <span className="inline-flex items-center gap-1.5">
                      {row.category === "vacation" ? (
                        <Umbrella className="size-4" />
                      ) : (
                        <Clock3 className="size-4" />
                      )}
                      {row.label}
                    </span>
                  ),
                },
                {
                  key: "ends",
                  label: "Último dia / fim",
                  render: (row) =>
                    row.ends ? civilDate(row.ends) : "Em aberto",
                },
              ]}
              empty="Sem intervalos cadastrados neste dia."
            />
            {dayWorkspace.isLoading && <p role="status">Consultando a cobertura deste dia…</p>}
            <PeopleTable
              rows={selectedCapacity}
              columns={[
                { key: "cell", label: "Célula" },
                { key: "shift", label: "Turno" },
                {
                  key: "available_hours",
                  label: "Horas disponíveis",
                  numeric: true,
                  render: (row) => fmtNumber(row.available_hours),
                },
                {
                  key: "estimated_capacity",
                  label: "Capacidade prevista",
                  numeric: true,
                  render: (row) => fmtNumber(row.estimated_capacity),
                },
                {
                  key: "status",
                  label: "Base",
                  render: (row) => (
                    <PeopleStatus
                      status={row.coverage_complete ? "validated" : "pending"}
                    />
                  ),
                },
              ]}
              empty="Sem jornada ou modelo suficiente para estimar a cobertura deste dia."
            />
          </DialogContent>
        </Dialog>
      )}
    </PeoplePageShell>
  );
}
function CalendarMonth({ month, events, selectedDay, onDay, expanded }) {
  const first = new Date(`${month}-01T12:00Z`);
  const days = new Date(
    Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0),
  ).getUTCDate();
  return (
    <section className="people-month">
      <h2>{monthName(month)}</h2>
      <div className="people-month-grid">
        {["D", "S", "T", "Q", "Q", "S", "S"].map((label, index) => (
          <span
            key={index}
            className="pb-1 text-center text-[10px] font-semibold text-slate-400"
          >
            {label}
          </span>
        ))}
        {Array.from({ length: first.getUTCDay() }, (_, index) => (
          <span key={`empty-${index}`} />
        ))}
        {Array.from({ length: days }, (_, index) => {
          const date = `${month}-${String(index + 1).padStart(2, "0")}`;
          const found = eventsForDay(events, date);
          const vacation = found.some((item) => item.category === "vacation");
          const absence = found.some((item) => item.category === "absence");
          const approved = found.some(
            (item) =>
              item.category === "vacation" &&
              (item.control_confirmed || ["approved", "in_progress"].includes(item.status)),
          );
          return (
            <button
              type="button"
              key={date}
              className={`people-day ${expanded ? "min-h-16" : ""}`}
              aria-label={`${civilDate(date)}, ${found.length} intervalos cadastrados`}
              aria-current={date === civilToday() ? "date" : undefined}
              data-today={date === civilToday()}
              data-selected={selectedDay === date}
              data-events={found.length > 0}
              onClick={() => onDay(date)}
            >
              <span>{index + 1}</span>
              <span className="mt-0.5 flex min-h-1 gap-0.5" aria-hidden="true">
                {vacation && (
                  <span
                    className={`size-1 rounded-full ${approved ? "bg-emerald-500" : "bg-amber-500"}`}
                  />
                )}
                {absence && (
                  <span className="size-1 rounded-full bg-violet-500" />
                )}
              </span>
              {expanded && found.length > 0 && (
                <span className="mt-1 text-[10px]">
                  {found.length} intervalos
                </span>
              )}
            </button>
          );
        })}
      </div>
    </section>
  );
}
