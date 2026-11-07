import {
  addCivilDays,
  civilDate,
  civilVacationInterval,
  computeEmployeeAvailability,
  instantMs,
  normalizeInterval,
  subtractIntervals,
  unionIntervals,
} from "@/lib/peopleCapacityDomain";
import { assessPcpPeopleCapacity } from "@/lib/peoplePcpCapacity";
import { normalizeProductionUnit } from "@/lib/productionUnitRules";

const ZONE = "America/Sao_Paulo";
const CONFIRMED_VACATIONS = new Set(["approved", "in_progress", "completed"]);
const CONFIRMED_ABSENCES = new Set(["confirmed", "closed"]);
const PLANNED = new Set(["draft", "requested", "under_review", "in_review"]);
const VACATION_STATUS_LABELS = {
  draft: "planejadas como rascunho",
  requested: "solicitadas",
  under_review: "em análise",
  in_review: "em análise",
  approved: "aprovadas",
  in_progress: "em gozo",
  completed: "concluídas",
};
const TITLES = {
  outside: "Quem está fora?",
  coverage: "Como está a cobertura?",
  indispensable_skill: "Qual competência ficou sem substituto?",
  exposed_plan: "Quais metas e tarefas estão expostas?",
  concession_limit: "Quais férias se aproximam do limite?",
  forecast_actual: "A previsão acompanha a realização?",
  registered_people: "Pessoas cadastradas",
  planned_vacations: "Férias planejadas",
  requested_vacations: "Férias solicitadas",
  approved_vacations: "Férias aprovadas / em gozo",
  completed_vacations: "Férias concluídas",
  pending_validation: "Referências pendentes",
};
const number = (value) =>
  value === null ||
  value === undefined ||
  value === "" ||
  !Number.isFinite(Number(value))
    ? null
    : Number(value);
const unique = (values) => [
  ...new Set(
    values.filter(
      (value) => value !== null && value !== undefined && value !== "",
    ),
  ),
];
const shiftOf = (value) =>
  /^[123](?:\b|º)/.test(String(value).trim())
    ? String(value).trim()[0] + "º Turno"
    : value || null;
const unitOf = (value) => normalizeProductionUnit(value, null);
const groupBy = (rows, key) => {
  const result = new Map();
  for (const row of rows) {
    const id = key(row);
    if (!result.has(id)) result.set(id, []);
    result.get(id).push(row);
  }
  return result;
};
const contextKey = (row) =>
  JSON.stringify([
    row.date,
    row.cell_id || row.cell || row.cell_name,
    shiftOf(row.shift),
  ]);
const dateAt = (value) =>
  new Intl.DateTimeFormat("sv-SE", { timeZone: ZONE }).format(new Date(value));
const overlap = (start, end, from, to) =>
  (!start || start <= to) && (!end || end >= from);
const covers = (intervals, start, end) =>
  intervals.some((row) => row.startMs <= start && row.endMs >= end);
const card = (id, fields = {}) => ({
  id,
  title: TITLES[id],
  value: null,
  state: "unavailable",
  hint: "Base ainda não confirmada.",
  gaps: [],
  rows: [],
  ...fields,
});
const issueText = (value) =>
  typeof value === "string"
    ? value
    : value?.message || value?.code || "Referência incompleta.";
const selectors = (value) =>
  (Array.isArray(value) ? value : value ? [value] : []).filter(
    (item) => item && item !== "all",
  );
const validDay = (value) => {
  try {
    civilDate(value);
    return true;
  } catch {
    return false;
  }
};
const serialRevision = (data, sources) => {
  // A compact stale-detail fingerprint, not an authorization token or a hash of names.
  const versions = [
    "employees",
    "employments",
    "allocations",
    "schedules",
    "vacations",
    "absences",
    "vacation_periods",
    "capacity_models",
    "skills",
    "employee_skills",
    "calendars",
  ].map((key) => [
    key,
    (data[key] || [])
      .map((row) => [row.id, row.revision, row.updated_at])
      .sort((a, b) => String(a[0]).localeCompare(String(b[0]))),
  ]);
  const text = JSON.stringify([
    data.revision,
    data.updated_at,
    versions,
    sources.pcp?.revisionIds,
    sources.pcp?.updated_at,
    sources.pcp?.source_revision,
    (sources.comparison || sources.production)?.updated_at,
    (sources.comparison || sources.production)?.source_revision,
  ]);
  let hash = 2166136261;
  for (let i = 0; i < text.length; i += 1)
    hash = Math.imul(hash ^ text.charCodeAt(i), 16777619);
  return {
    workspace_revision: data.revision ?? null,
    workspace_updated_at: data.updated_at ?? null,
    reference: (hash >>> 0).toString(16),
    pcp_revision_ids: sources.pcp?.revisionIds || [],
  };
};

function sourceInfo(source, sector, from, to, title) {
  const scoped = !!source && source.sector_id === sector;
  const validHorizon =
    scoped &&
    validDay(source.from) &&
    validDay(source.to) &&
    source.from <= source.to;
  const gaps = unique([
    ...(!scoped ? [`${title}: fonte não confirmada para este setor.`] : []),
    ...(scoped && source.state !== "ready"
      ? [
          source.issue
            ? issueText(source.issue)
            : `${title}: consulta indisponível.`,
        ]
      : []),
    ...(scoped && source.complete !== true
      ? [`${title}: consulta incompleta.`]
      : []),
    ...(scoped && (!validHorizon || source.from > from || source.to < to)
      ? [`${title}: horizonte não cobre o período selecionado.`]
      : []),
  ]);
  return {
    scoped,
    ready:
      scoped &&
      source.state === "ready" &&
      source.complete === true &&
      validHorizon &&
      source.from <= from &&
      source.to >= to &&
      !gaps.length,
    gaps,
    metadata: {
      state: source?.state || "unavailable",
      complete: scoped && source.complete === true,
      sector_id: scoped ? sector : null,
      from: source?.from || null,
      to: source?.to || null,
      updated_at: scoped ? source.updated_at || null : null,
      fetched_at: scoped ? source.fetched_at || null : null,
      reference_ids: scoped ? source.revisionIds || [] : [],
      source_revision: scoped
        ? source.source_revision ||
          source.revisionIds ||
          source.updated_at ||
          null
        : null,
      gaps: scoped ? (source.gaps || []).map(issueText) : [],
    },
  };
}

function makeScope(data, filters, today) {
  const from = filters.from || data.from;
  const to = filters.to || data.to;
  const gaps = [];
  if (
    !validDay(from) ||
    !validDay(to) ||
    from > to ||
    civilDate(to).dayNumber - civilDate(from).dayNumber > 365
  )
    gaps.push("Selecione um período civil válido de até 366 dias.");
  if (!validDay(today)) gaps.push("Data civil de referência não confirmada.");
  if (
    !data.sector_id ||
    (data.workspace_scope?.id && data.workspace_scope.id !== data.sector_id)
  )
    gaps.push("O setor da base não foi confirmado.");
  if (data.permissions?.view_capacity !== true)
    gaps.push("Acesso à base de pessoas e capacidade não autorizado.");
  if (data.config?.pilot_enabled !== true)
    gaps.push("A base de pessoas deste setor ainda está em preparação.");
  if (data.complete === false)
    gaps.push("A consulta de pessoas está incompleta.");
  if (
    (data.from || data.to) &&
    (!validDay(data.from) ||
      !validDay(data.to) ||
      data.from > from ||
      data.to < to)
  )
    gaps.push("A consulta de pessoas não cobre o período selecionado.");
  const cells = selectors(filters.cells ?? filters.cell);
  const shifts = selectors(filters.shifts ?? filters.shift).map(shiftOf);
  const employees = selectors(filters.employees ?? filters.employee);
  const operators = selectors(
    filters.operators ??
      filters.operator ??
      new URLSearchParams(filters.query || "").getAll("operator"),
  );
  const inSector = (row) => !row.sector_id || row.sector_id === data.sector_id;
  const selected = (row) =>
    (!cells.length ||
      cells.some((value) =>
        [row.cell_id, row.cell, row.cell_name].includes(value),
      )) &&
    (!shifts.length || shifts.includes(shiftOf(row.shift)));
  const inRange = (row) =>
    validDay(row.date) && row.date >= from && row.date <= to;
  const personRows = (data.employees || []).filter(inSector);
  const people = new Map(personRows.map((row) => [row.id, row]));
  const connections = [
    ...(data.allocations || []).filter(
      (row) =>
        inSector(row) && overlap(row.valid_from, row.valid_until, from, to),
    ),
    ...(data.schedules || []).filter(
      (row) => inSector(row) && row.work_date >= from && row.work_date <= to,
    ),
  ];
  const selectedIds = new Set(
    connections.filter(selected).map((row) => row.employee_id),
  );
  const visiblePerson = (row) =>
    people.has(row.employee_id || row.id) &&
    ((!cells.length && !shifts.length) ||
      selectedIds.has(row.employee_id || row.id) ||
      (row.cell_id && selected(row)));
  const selectedPerson = (row) =>
    visiblePerson(row) &&
    (!employees.length || employees.includes(row.employee_id || row.id)) &&
    (!operators.length ||
      operators.includes(people.get(row.employee_id || row.id)?.operator_id));
  const focusedContext = (row) =>
    (!employees.length && !operators.length) ||
    connections.some(
      (connection) =>
        selectedPerson(connection) &&
        (connection.cell_id && row.cell_id
          ? connection.cell_id === row.cell_id
          : connection.cell_name === (row.cell || row.cell_name)) &&
        shiftOf(connection.shift) === shiftOf(row.shift) &&
        (connection.work_date
          ? connection.work_date === row.date
          : overlap(
              connection.valid_from,
              connection.valid_until,
              row.date,
              row.date,
            )),
    );
  return {
    data,
    from,
    to,
    today,
    cells,
    shifts,
    employees,
    operators,
    gaps,
    people,
    personRows,
    inSector,
    selected,
    inRange,
    selectedPerson,
    visiblePerson,
    focusedContext,
    projected: validDay(to) && validDay(today) && to > today,
  };
}

function absenceRecords(scope) {
  const { data, from, to, people, inSector, selectedPerson } = scope;
  const rows = [],
    gaps = [];
  for (const [kind, source] of [
    ["vacation", data.vacations],
    ["absence", data.absences],
  ]) {
    if (!Array.isArray(source)) {
      gaps.push(
        `Cadastro de ${kind === "vacation" ? "férias" : "ausências"} não confirmado.`,
      );
      continue;
    }
    for (const raw of source) {
      if (
        !inSector(raw) ||
        !selectedPerson(raw) ||
        ["cancelled", "rejected"].includes(raw.status)
      )
        continue;
      const confirmed = (
        kind === "vacation" ? CONFIRMED_VACATIONS : CONFIRMED_ABSENCES
      ).has(raw.status);
      if (!confirmed && data.permissions?.manage_hr_records !== true) continue;
      if (!confirmed && !PLANNED.has(raw.status)) {
        gaps.push(
          "Há intervalo de indisponibilidade com situação não confirmada.",
        );
        continue;
      }
      try {
        const openEndDay =
          kind === "absence" && raw.ends_at == null
            ? [to, data.to, dateAt(instantMs(raw.starts_at))]
                .filter(validDay)
                .sort()
                .at(-1)
            : to;
        const interval =
          kind === "vacation"
            ? normalizeInterval(
                civilVacationInterval(
                  raw.start_date,
                  raw.end_date,
                  raw.timezone || data.timezone || ZONE,
                ),
              )
            : normalizeInterval({
                start: raw.starts_at,
                end:
                  raw.ends_at ||
                  civilVacationInterval(openEndDay, openEndDay, ZONE).end,
              });
        const start_date =
          kind === "vacation" ? raw.start_date : dateAt(interval.startMs);
        const end_date =
          kind === "vacation"
            ? raw.end_date
            : raw.ends_at
              ? dateAt(interval.endMs - 1)
              : null;
        rows.push({
          id: raw.id,
          employee_id: raw.employee_id,
          employee_name:
            people.get(raw.employee_id)?.name || "Pessoa cadastrada",
          kind,
          status: raw.status,
          confirmation: confirmed ? "confirmed" : "planned",
          start_date,
          end_date,
          starts_at: new Date(interval.startMs).toISOString(),
          ends_at:
            raw.ends_at == null && kind === "absence"
              ? null
              : new Date(interval.endMs).toISOString(),
          projected:
            !confirmed ||
            (!raw.ends_at && kind === "absence") ||
            start_date > scope.today,
          has_schedule: (data.schedules || []).some(
            (row) =>
              inSector(row) &&
              row.employee_id === raw.employee_id &&
              row.work_date >= from &&
              row.work_date <= to,
          ),
          interval,
        });
      } catch {
        gaps.push(
          "Há intervalo cadastrado inválido; confira as datas de férias ou ausência.",
        );
      }
    }
  }
  return { rows, gaps };
}
const publicAbsenceRow = ({ interval: _interval, ...row }) => row;
const rowsOverWindow = (records, from, to) => {
  const horizon = normalizeInterval(civilVacationInterval(from, to, ZONE));
  return records.filter(
    (row) =>
      row.interval.startMs < horizon.endMs &&
      (row.ends_at === null || row.interval.endMs > horizon.startMs),
  );
};

function outsideCard(scope, records) {
  const { from, to, today, data } = scope;
  const selected = rowsOverWindow(records.rows, from, to);
  const confirmed = selected.filter((row) => row.confirmation === "confirmed");
  const planned = selected.filter((row) => row.confirmation === "planned");
  const weekDay = new Date(`${today}T12:00:00Z`).getUTCDay();
  const weekFrom = addCivilDays(today, -((weekDay + 6) % 7));
  const monthDate = new Date(`${today}T12:00:00Z`);
  const monthTo = new Date(
    Date.UTC(monthDate.getUTCFullYear(), monthDate.getUTCMonth() + 3, 0),
  )
    .toISOString()
    .slice(0, 10);
  const windows = [
    ["today", today, today],
    ["week", weekFrom, addCivilDays(weekFrom, 6)],
    ["months", today, monthTo],
  ].map(([id, start, end]) => {
    const complete = (data.from || from) <= start && (data.to || to) >= end;
    const own = rowsOverWindow(records.rows, start, end);
    return {
      id,
      from: start,
      to: end,
      confirmed_people: complete
        ? new Set(
            own
              .filter((row) => row.confirmation === "confirmed")
              .map((row) => row.employee_id),
          ).size
        : null,
      planned_people:
        complete && data.permissions?.manage_hr_records === true
          ? new Set(
              own
                .filter((row) => row.confirmation === "planned")
                .map((row) => row.employee_id),
            ).size
          : null,
      state: complete
        ? end > today
          ? "estimate"
          : "measurement"
        : "unavailable",
    };
  });
  return card("outside", {
    value: records.gaps.length
      ? null
      : new Set(confirmed.map((row) => row.employee_id)).size,
    state: records.gaps.length
      ? "unavailable"
      : scope.projected || confirmed.some((row) => row.projected)
        ? "estimate"
        : "measurement",
    unit: "pessoas",
    hint: "Intervalos confirmados no cadastro; não comprovam presença nem horas trabalhadas. Rascunhos ficam separados.",
    gaps: records.gaps,
    rows: selected.map(publicAbsenceRow),
    metrics: {
      confirmed_people: new Set(confirmed.map((row) => row.employee_id)).size,
      planned_people:
        data.permissions?.manage_hr_records === true
          ? new Set(planned.map((row) => row.employee_id)).size
          : null,
      windows,
    },
  });
}

function roster(scope, records) {
  const { data, inSector, from, to } = scope;
  const gaps = [];
  if (!Array.isArray(data.schedules)) gaps.push("Escalas não confirmadas.");
  if (!Array.isArray(data.employee_skills) || !Array.isArray(data.skills))
    gaps.push("Referências de competências não confirmadas.");
  const schedules = [];
  for (const raw of data.schedules || []) {
    if (!inSector(raw)) continue;
    try {
      const date = raw.work_date || dateAt(instantMs(raw.starts_at));
      if (date < from || date > to) continue;
      const key = contextKey({ ...raw, date });
      const interval = normalizeInterval({
        start: raw.starts_at,
        end: raw.ends_at,
      });
      const breaks = (raw.break_intervals || []).map((row) =>
        normalizeInterval({
          start: row.starts_at ?? row.start,
          end: row.ends_at ?? row.end,
        }),
      );
      const elapsed = breaks.reduce(
        (sum, row) => sum + (row.endMs - row.startMs) / 60_000,
        0,
      );
      const union = unionIntervals(breaks).reduce(
        (sum, row) => sum + (row.endMs - row.startMs) / 60_000,
        0,
      );
      const problem =
        number(raw.break_minutes) === null ||
        Math.abs(elapsed - Number(raw.break_minutes)) > 0.0001 ||
        elapsed !== union ||
        breaks.some(
          (row) => row.startMs < interval.startMs || row.endMs > interval.endMs,
        );
      const allocation = raw.allocation_id
        ? (data.allocations || []).find(
            (row) =>
              row.id === raw.allocation_id &&
              row.employee_id === raw.employee_id &&
              row.cell_id === raw.cell_id &&
              shiftOf(row.shift) === shiftOf(raw.shift) &&
              inSector(row) &&
              overlap(row.valid_from, row.valid_until, date, date),
          )
        : null;
      const allocationProblem =
        (raw.allocation_id && !allocation) ||
        (raw.machine_id &&
          allocation?.machine_id &&
          raw.machine_id !== allocation.machine_id);
      schedules.push({
        ...raw,
        machine_id: raw.machine_id || allocation?.machine_id || null,
        date,
        shift: shiftOf(raw.shift),
        key,
        interval,
        breaks,
        problem:
          problem || !!allocationProblem || !scope.people.has(raw.employee_id),
        productive: subtractIntervals([interval], breaks),
      });
    } catch {
      gaps.push("Há escala ou pausa com intervalo inválido.");
    }
  }
  const byPerson = groupBy(schedules, (row) => row.employee_id);
  const conflicts = new Set();
  for (const [id, own] of byPerson) {
    const intervals = own
      .flatMap((row) =>
        row.productive.map((interval) => ({
          ...interval,
          key: row.key + "/" + (row.machine_id || ""),
        })),
      )
      .sort((a, b) => a.startMs - b.startMs);
    const active = [];
    for (const interval of intervals) {
      for (let index = active.length - 1; index >= 0; index -= 1)
        if (active[index].endMs <= interval.startMs) active.splice(index, 1);
      if (active.some((row) => row.key !== interval.key)) conflicts.add(id);
      active.push(interval);
    }
  }
  const horizon = normalizeInterval(civilVacationInterval(from, to, ZONE));
  for (const row of schedules)
    horizon.endMs = Math.max(horizon.endMs, row.interval.endMs);
  const absences = groupBy(
    records.rows.filter((row) => row.confirmation === "confirmed"),
    (row) => row.employee_id,
  );
  const cache = new Map();
  const metrics = (id, own) => {
    const cacheKey = JSON.stringify([
      id,
      own.map((row) => row.id || [row.starts_at, row.ends_at, row.key]),
    ]);
    if (!cache.has(cacheKey)) {
      const result = computeEmployeeAvailability({
        employeeId: id,
        schedule: own.map((row) => ({
          start: row.starts_at,
          end: row.ends_at,
          breaks: row.breaks,
          key: row.key + "/" + (row.machine_id || ""),
        })),
        absences: (absences.get(id) || []).map((row) => ({
          start: row.starts_at,
          end: row.ends_at,
          status: row.kind === "vacation" ? "approved" : "confirmed",
          kind: row.kind === "vacation" ? "vacation" : "full",
        })),
        horizon,
      });
      result.complete &&= !conflicts.has(id) && !own.some((row) => row.problem);
      cache.set(cacheKey, result);
    }
    return cache.get(cacheKey);
  };
  return { schedules, metrics, gaps, conflicts };
}

function coverageCards(scope, records) {
  const { data, inSector, selected, inRange, focusedContext } = scope;
  const rosterData = roster(scope, records);
  const capacityRows = (data.capacity?.rows || []).filter(
    (row) =>
      inSector(row) && selected(row) && inRange(row) && focusedContext(row),
  );
  const contextRows = groupBy(capacityRows, contextKey);
  for (const row of rosterData.schedules.filter(
    (row) => selected(row) && focusedContext(row),
  ))
    if (!contextRows.has(row.key)) contextRows.set(row.key, []);
  const scheduleGroups = groupBy(rosterData.schedules, (row) => row.key);
  const qualifications = groupBy(
    (data.employee_skills || []).filter(inSector).map((row) => {
      if (row.validation_status !== "validated") return row;
      try {
        return {
          ...row,
          bounds: {
            startMs: instantMs(
              civilVacationInterval(
                row.valid_from,
                row.valid_from,
                data.timezone || ZONE,
              ).start,
            ),
            endMs: row.valid_until
              ? instantMs(
                  civilVacationInterval(
                    row.valid_until,
                    row.valid_until,
                    data.timezone || ZONE,
                  ).end,
                )
              : Infinity,
          },
        };
      } catch {
        return { ...row, invalid: true };
      }
    }),
    (row) => row.employee_id,
  );
  const skillNames = new Map(
    (data.skills || []).filter(inSector).map((row) => [row.id, row.name]),
  );
  const models = (data.capacity_models || []).filter(inSector);
  const coverage = [],
    skills = [],
    globalGaps = [...rosterData.gaps, ...records.gaps];
  for (const [key, rows] of contextRows) {
    const [date, cellIdentity, shift] = JSON.parse(key);
    const own = scheduleGroups.get(key) || [];
    const reference = rows[0] || own[0] || {};
    const name =
      reference.cell ||
      reference.cell_name ||
      (data.cells || []).find((row) => row.id === cellIdentity)?.name;
    const personSchedules = groupBy(own, (row) => row.employee_id);
    const people = [...personSchedules].map(([id, schedules]) => ({
      id,
      schedules,
      metric: rosterData.metrics(id, schedules),
    }));
    const gaps = [];
    const applicable = models.filter(
      (model) =>
        (model.cell_id === cellIdentity || model.cell_name === name) &&
        shiftOf(model.shift) === shift &&
        overlap(model.valid_from, model.valid_until, date, date),
    );
    if (!own.length) gaps.push("Não há jornada confirmada para este turno.");
    if (!applicable.length)
      gaps.push(
        "Equipe mínima e competências obrigatórias não possuem modelo confirmado.",
      );
    if (people.some((row) => !row.metric.complete))
      gaps.push("Escala, pausa ou alocação simultânea precisa de conferência.");
    const missingAllocation = (data.allocations || []).some(
      (row) =>
        inSector(row) &&
        (row.cell_id === cellIdentity || row.cell_name === name) &&
        shiftOf(row.shift) === shift &&
        overlap(row.valid_from, row.valid_until, date, date) &&
        !personSchedules.has(row.employee_id),
    );
    if (missingAllocation)
      gaps.push("Há pessoa alocada sem jornada confirmada neste turno.");
    if (
      people.some((person) =>
        (qualifications.get(person.id) || []).some((row) => row.invalid),
      )
    )
      gaps.push(
        "A vigência de uma habilitação validada precisa de conferência.",
      );
    if (
      new Set(
        applicable.map((model) =>
          JSON.stringify([model.machine_id || "", unitOf(model.metric_unit)]),
        ),
      ).size !== applicable.length
    )
      gaps.push("Há modelos simultâneos para o mesmo recurso e unidade.");
    const shortage = [],
      modelIds = [];
    let minAvailable = null;
    for (const model of applicable) {
      modelIds.push(model.id);
      const required = model.required_skill_ids;
      const min = number(model.min_staff);
      if (
        model.validation_status !== "validated" ||
        !model.calibration_source ||
        min === null ||
        !Number.isInteger(min) ||
        min < 0 ||
        !Array.isArray(required)
      ) {
        gaps.push("Modelo de cobertura ou equipe mínima ainda não homologado.");
        continue;
      }
      const pool = people
        .map((person) => ({
          ...person,
          metric: rosterData.metrics(
            person.id,
            person.schedules.filter(
              (row) => (row.machine_id || null) === (model.machine_id || null),
            ),
          ),
        }))
        .filter((person) => person.metric.baseHours > 0);
      if (!pool.length) {
        gaps.push("O recurso do modelo não tem jornada de pessoas confirmada.");
        continue;
      }
      const ownSkills = (person, skill, start, end) =>
        (qualifications.get(person.id) || []).some((row) => {
          if (
            row.skill_id !== skill ||
            row.validation_status !== "validated" ||
            !row.validated_by ||
            !row.bounds
          )
            return false;
          return row.bounds.startMs <= start && row.bounds.endMs >= end;
        });
      const boundaries = unique(
        pool
          .flatMap((person) =>
            person.metric.baseIntervals
              .concat(person.metric.availableIntervals)
              .flatMap((row) => [row.startMs, row.endMs]),
          )
          .concat(
            pool.flatMap((person) =>
              (qualifications.get(person.id) || []).flatMap((row) =>
                row.bounds
                  ? [row.bounds.startMs, row.bounds.endMs].filter(
                      Number.isFinite,
                    )
                  : [],
              ),
            ),
          ),
      ).sort((a, b) => a - b);
      if (required.some((id) => !skillNames.has(id)))
        gaps.push("Há competência obrigatória ausente do catálogo autorizado.");
      for (let index = 1; index < boundaries.length; index += 1) {
        const start = boundaries[index - 1],
          end = boundaries[index];
        const scheduled = pool.filter((person) =>
          covers(person.metric.baseIntervals, start, end),
        );
        if (!scheduled.length) continue;
        const available = pool.filter((person) =>
          covers(person.metric.availableIntervals, start, end),
        );
        minAvailable =
          minAvailable === null
            ? available.length
            : Math.min(minAvailable, available.length);
        const missing = [];
        for (const skill of required) {
          if (!skillNames.has(skill)) continue;
          const holders = scheduled.filter((person) =>
            ownSkills(person, skill, start, end),
          );
          const availableHolders = available.filter((person) =>
            ownSkills(person, skill, start, end),
          );
          if (!availableHolders.length) missing.push(skill);
          if (availableHolders.length <= 1)
            skills.push({
              id: JSON.stringify([
                key,
                model.machine_id || "",
                skill,
                start,
                end,
              ]),
              date,
              cell: name,
              cell_id: reference.cell_id || model.cell_id,
              shift,
              machine_id: model.machine_id || null,
              skill_id: skill,
              skill_name: skillNames.get(skill),
              holder_ids: holders.map((person) => person.id),
              available_holder_ids: availableHolders.map((person) => person.id),
              holder_names: holders.map(
                (person) =>
                  scope.people.get(person.id)?.name || "Pessoa cadastrada",
              ),
              available_holder_names: availableHolders.map(
                (person) =>
                  scope.people.get(person.id)?.name || "Pessoa cadastrada",
              ),
              starts_at: new Date(start).toISOString(),
              ends_at: new Date(end).toISOString(),
              risk_kind: availableHolders.length
                ? "single_holder"
                : "uncovered",
              gaps: [],
            });
        }
        if (available.length < min || missing.length)
          shortage.push({
            starts_at: new Date(start).toISOString(),
            ends_at: new Date(end).toISOString(),
            available_people: available.length,
            min_staff: min,
            missing_skill_ids: missing,
          });
      }
    }
    const complete = !gaps.length && !globalGaps.length;
    const knownHours =
      own.length > 0 && people.every((person) => person.metric.complete);
    coverage.push({
      id: key,
      date,
      cell: name,
      cell_id: reference.cell_id || own[0]?.cell_id,
      shift,
      risk: complete
        ? shortage.length > 0
        : shortage.length &&
            knownHours &&
            !missingAllocation &&
            !globalGaps.length
          ? true
          : null,
      scheduled_people: people.length,
      available_people: knownHours
        ? people.filter((person) => person.metric.availableHours > 0).length
        : null,
      min_available_people: complete ? minAvailable : null,
      scheduled_hours: knownHours
        ? people.reduce((sum, person) => sum + person.metric.baseHours, 0)
        : null,
      available_hours: knownHours
        ? people.reduce((sum, person) => sum + person.metric.availableHours, 0)
        : null,
      employee_ids: people.map((person) => person.id),
      available_employee_ids: knownHours
        ? people
            .filter((person) => person.metric.availableHours > 0)
            .map((person) => person.id)
        : [],
      model_ids: unique(modelIds),
      shortage_intervals: shortage,
      gaps: unique(gaps),
    });
  }
  const gaps = unique([
    ...globalGaps,
    ...coverage.flatMap((row) => row.gaps),
    ...(!coverage.length
      ? ["Não há turnos com escala e modelo de cobertura no período."]
      : []),
  ]);
  const skillRows = [...new Map(skills.map((row) => [row.id, row])).values()];
  const selectedSchedulesByPerson = groupBy(
    rosterData.schedules.filter((row) => selected(row) && focusedContext(row)),
    (row) => row.employee_id,
  );
  let scheduledHours = 0,
    availableHours = 0;
  let totalHoursKnown =
    selectedSchedulesByPerson.size > 0 &&
    !coverage.some((row) =>
      row.gaps.some((gap) => gap.includes("alocada sem jornada")),
    );
  for (const [employeeId, own] of selectedSchedulesByPerson) {
    const metrics = [...groupBy(own, (row) => row.key).values()].map(
      (schedules) => rosterData.metrics(employeeId, schedules),
    );
    totalHoursKnown &&= metrics.every((metric) => metric.complete);
    scheduledHours += unionIntervals(
      metrics.flatMap((metric) => metric.baseIntervals),
    ).reduce(
      (sum, interval) => sum + (interval.endMs - interval.startMs) / 3_600_000,
      0,
    );
    availableHours += unionIntervals(
      metrics.flatMap((metric) => metric.availableIntervals),
    ).reduce(
      (sum, interval) => sum + (interval.endMs - interval.startMs) / 3_600_000,
      0,
    );
  }
  const riskCount = coverage.filter((row) => row.risk === true).length;
  const state = gaps.length ? "unavailable" : "estimate";
  return [
    card("coverage", {
      value: gaps.length ? null : riskCount,
      state,
      unit: "turnos em risco",
      hint: `Cobertura calculada da escala, sem comprovar presença física. Turnos distintos por data, célula e turno; a equipe mínima é conferida a cada intervalo da jornada.${scope.employees.length || scope.operators.length ? " O filtro de pessoa seleciona seus contextos; a equipe inteira desses contextos participa do cálculo." : ""}`,
      gaps,
      rows: coverage,
      metrics: {
        confirmed_risks: riskCount,
        assessed_contexts: coverage.length,
        scheduled_hours: totalHoursKnown ? scheduledHours : null,
        available_hours: totalHoursKnown ? availableHours : null,
      },
    }),
    card("indispensable_skill", {
      value: gaps.length
        ? null
        : new Set(
            skillRows.map((row) =>
              JSON.stringify([
                row.date,
                row.cell_id || row.cell,
                row.shift,
                row.machine_id,
                row.skill_id,
              ]),
            ),
          ).size,
      state,
      unit: "competências expostas",
      hint: "Somente habilitações validadas e pessoas disponíveis na jornada do mesmo recurso contam como substitutas. Um único habilitado disponível continua sem redundância.",
      gaps,
      rows: skillRows,
      metrics: {
        uncovered_intervals: skillRows.filter(
          (row) => row.risk_kind === "uncovered",
        ).length,
        single_holder_intervals: skillRows.filter(
          (row) => row.risk_kind === "single_holder",
        ).length,
      },
    }),
  ];
}

function concessionCard(scope) {
  const { data, today, selectedPerson, inSector } = scope;
  if (data.permissions?.manage_hr_records !== true)
    return card("concession_limit", {
      hint: "Direitos e saldos exigem acesso específico de RH.",
      gaps: ["Permissão de RH não disponível para consultar saldos e prazos."],
    });
  const threshold =
    Number.isInteger(Number(scope.deadlineDays)) &&
    Number(scope.deadlineDays) >= 0
      ? Number(scope.deadlineDays)
      : 90;
  const rows = [],
    gaps = [];
  if (!Array.isArray(data.vacation_periods) || !Array.isArray(data.employments))
    gaps.push("Períodos aquisitivos e vínculos não confirmados.");
  if (data.config?.balances_homologated !== true)
    gaps.push("Saldos oficiais ainda não homologados.");
  for (const period of data.vacation_periods || []) {
    if (!inSector(period) || !selectedPerson(period)) continue;
    const employment = (data.employments || []).find(
      (row) =>
        inSector(row) &&
        row.id === period.employment_id &&
        row.employee_id === period.employee_id,
    );
    const ownGaps = [];
    const available = number(period.available_days),
      reserved = number(period.reserved_days),
      entitlement = number(period.entitlement_days);
    if (
      period.validation_status !== "validated" ||
      !period.source ||
      !period.rules_version ||
      period.legal_context_complete !== true ||
      entitlement === null ||
      entitlement < 0 ||
      available === null ||
      available < 0 ||
      reserved === null ||
      reserved < 0 ||
      available + reserved > entitlement
    )
      ownGaps.push("Direito ou saldo do período ainda precisa de conferência.");
    if (
      !employment ||
      employment.validation_status !== "validated" ||
      !employment.rules_version ||
      employment.rules_version !== period.rules_version ||
      !employment.regime ||
      employment.regime === "pending" ||
      !validDay(employment.admission_date)
    )
      ownGaps.push("Vínculo e regra aplicável ao período não foram validados.");
    if (
      !validDay(period.acquisition_start) ||
      !validDay(period.acquisition_end) ||
      !validDay(period.concession_end) ||
      period.acquisition_end < period.acquisition_start ||
      period.concession_end <= period.acquisition_end
    )
      ownGaps.push("Datas aquisitivas e concessivas não conferidas.");
    const days = validDay(period.concession_end)
      ? civilDate(period.concession_end).dayNumber - civilDate(today).dayNumber
      : null;
    const known = !ownGaps.length && data.config?.balances_homologated === true;
    const risk = known ? available + reserved > 0 && days <= threshold : null;
    if (risk || ownGaps.length)
      rows.push({
        id: period.id,
        employee_id: period.employee_id,
        employee_name:
          scope.people.get(period.employee_id)?.name || "Pessoa cadastrada",
        concession_end: validDay(period.concession_end)
          ? period.concession_end
          : null,
        available_days: known ? available : null,
        reserved_days: known ? reserved : null,
        days_until_deadline: known ? days : null,
        risk,
        validation_status: period.validation_status,
        gaps: ownGaps,
      });
    gaps.push(...ownGaps);
  }
  return card("concession_limit", {
    value: gaps.length ? null : rows.filter((row) => row.risk).length,
    state: gaps.length ? "unavailable" : "measurement",
    unit: "períodos",
    hint: `Períodos validados com saldo e limite concessivo em até ${threshold} dias civis, incluindo os vencidos. O prazo é o cadastro homologado; nenhuma data legal é criada por aproximação.`,
    rows,
    gaps: unique(gaps),
    metrics: {
      deadline_days: threshold,
      confirmed_risks: rows.filter((row) => row.risk).length,
    },
  });
}

function productionCards(scope, sources) {
  const { data, from, to, inRange, selected, inSector, focusedContext } = scope;
  const production = sources.comparison || sources.production;
  const productionInfo = sourceInfo(
    production,
    data.sector_id,
    from,
    to,
    "Metas e realização",
  );
  const pcpInfo = sourceInfo(
    sources.pcp,
    data.sector_id,
    from,
    to,
    "PCP publicado",
  );
  const capacityRows = (data.capacity?.rows || []).filter(
    (row) =>
      inSector(row) && selected(row) && inRange(row) && focusedContext(row),
  );
  const targetKey = (row) =>
    JSON.stringify([
      contextKey(row),
      unitOf(row.unit || row.metric_unit),
      row.machine_id || "",
    ]);
  const canonicalTargets = productionInfo.scoped
    ? (production.rows || [])
        .filter(
          (row) =>
            inSector(row) &&
            selected(row) &&
            inRange(row) &&
            focusedContext(row) &&
            number(row.target) !== null,
        )
        .map((row) => ({
          ...row,
          id: row.goal_id || targetKey(row),
          goal: number(row.target),
          unit: unitOf(row.metric_unit || row.unit),
        }))
    : [];
  const targetKeys = new Set(canonicalTargets.map(targetKey));
  const capacityByTarget = new Map();
  for (const item of capacityRows) {
    const key = targetKey(item);
    if (!capacityByTarget.has(key)) capacityByTarget.set(key, []);
    capacityByTarget.get(key).push(item);
  }
  const goalRows = [
    ...canonicalTargets,
    ...capacityRows.filter(
      (row) => number(row.goal) !== null && !targetKeys.has(targetKey(row)),
    ),
  ].map((row) => {
    // Indexed once: comparing every goal with every capacity row (12 months × cells ×
    // shifts) serialized ~10^8 keys and froze the detailed analysis.
    const matches = capacityByTarget.get(targetKey(row)) || [];
    const prediction =
      matches.length === 1 && matches[0].coverage_complete === true
        ? number(matches[0].estimated_capacity)
        : null;
    return {
      id: "goal:" + row.id,
      kind: "goal",
      date: row.date,
      cell: row.cell,
      cell_id: row.cell_id,
      shift: shiftOf(row.shift),
      machine_id: row.machine_id || null,
      unit: unitOf(row.unit),
      quantity: number(row.goal),
      estimated_capacity: prediction,
      gap:
        prediction === null ? null : Math.max(number(row.goal) - prediction, 0),
      risk:
        prediction === null || !unitOf(row.unit)
          ? null
          : prediction < number(row.goal),
      goal_id: row.goal_id || null,
      gaps:
        prediction === null || !unitOf(row.unit)
          ? [
              "A meta não possui previsão de pessoas completa para este recorte.",
            ]
          : [],
    };
  });
  const tasks = pcpInfo.scoped
    ? (sources.pcp.rows || sources.pcp.tasks || []).filter(
        (row) =>
          inSector(row) &&
          selected({
            ...row,
            cell: row.cell || row.cell_name,
            shift: row.shift,
          }) &&
          row.date >= from &&
          row.date <= to &&
          focusedContext(row) &&
          (!row.revision_status || row.revision_status === "published"),
      )
    : [];
  const assessment = pcpInfo.ready
    ? assessPcpPeopleCapacity({
        tasks,
        stations: sources.pcp.stations || [],
        capacity: { ...data.capacity, rows: capacityRows },
        from,
        to,
      })
    : { groups: [] };
  const taskIdSets = new Map(assessment.groups.map((row) => [row, new Set(row.taskIds)]));
  const pcpRows = assessment.groups.map((row) => ({
    id: "pcp:" + row.key,
    kind: "pcp",
    date: row.date,
    cell: row.cell,
    cell_id: row.cell_id,
    shift: shiftOf(row.shift),
    machine_id: row.machineId || null,
    unit: row.unit,
    quantity: row.quantity,
    estimated_capacity: row.capacity,
    gap: row.excess,
    risk: row.complete ? row.excess > 0 : null,
    task_ids: row.taskIds,
    source_refs: [
      ...new Map(
        tasks
          .filter((task) => taskIdSets.get(row).has(task.id))
          .map((task) => [
            JSON.stringify([
              task.plan_id,
              task.revision_id,
              task.source_batch_id,
            ]),
            {
              plan_id: task.plan_id || null,
              revision_id: task.revision_id || null,
              revision_number: task.revision_number ?? null,
              source_batch_id: task.source_batch_id || null,
            },
          ]),
      ).values(),
    ],
    gaps: (row.issues || []).map(issueText),
  }));
  const exposedRows = [...goalRows, ...pcpRows];
  const exposureGaps = unique([
    ...productionInfo.gaps,
    ...pcpInfo.gaps,
    ...exposedRows.flatMap((row) => row.gaps),
    ...(data.goalError ? [data.goalError] : []),
    ...(!Array.isArray(data.capacity?.rows)
      ? ["Previsão de capacidade não confirmada."]
      : []),
  ]);
  const risks = new Set(
    exposedRows.filter((row) => row.risk === true).map(contextKey),
  );
  const exposed = card("exposed_plan", {
    value: exposureGaps.length ? null : risks.size,
    state: exposureGaps.length ? "unavailable" : "estimate",
    unit: "recortes expostos",
    hint: "Metas e tarefas das revisões publicadas são comparadas à previsão do mesmo recorte. Células seriais, máquinas e unidades não são somadas em um volume geral.",
    gaps: exposureGaps,
    rows: exposedRows,
    metrics: {
      confirmed_risks: risks.size,
      goal_risks: goalRows.filter((row) => row.risk).length,
      pcp_task_risks: pcpRows
        .filter((row) => row.risk)
        .reduce((sum, row) => sum + row.task_ids.length, 0),
      published_tasks: tasks.length,
    },
  });
  const capacityByContext = new Map();
  for (const item of capacityRows) {
    const key = JSON.stringify([contextKey(item), unitOf(item.unit), item.machine_id || null]);
    if (!capacityByContext.has(key)) capacityByContext.set(key, []);
    capacityByContext.get(key).push(item);
  }
  const comparisonRows = productionInfo.scoped
    ? [...(production.rows || []), ...(production.resourceRows || [])]
        .filter(
          (row) =>
            inSector(row) &&
            selected(row) &&
            inRange(row) &&
            focusedContext(row),
        )
        .map((row) => {
          const unit = unitOf(row.metric_unit || row.unit);
          const matches = capacityByContext.get(JSON.stringify([contextKey(row), unit, row.machine_id || null])) || [];
          const prediction =
            matches.length === 1 && matches[0].coverage_complete === true
              ? number(matches[0].estimated_capacity)
              : null;
          const measured =
            number(row.measurementPending) === 0 &&
            (row.hasProduction === true || row.observed === true) &&
            number(row.count) > 0 &&
            row.date <= scope.today;
          const produced = measured
            ? number(row.realized_quantity ?? row.produced)
            : null;
          const partial = row.date === scope.today;
          const gaps = unique([
            ...productionInfo.gaps,
            ...(!unit ? ["Unidade da realização não confirmada."] : []),
            ...(prediction === null
              ? [
                  "Não há previsão única e completa na mesma célula, turno, recurso e unidade.",
                ]
              : []),
            ...(produced === null
              ? [
                  row.date > scope.today
                    ? "A realização é futura."
                    : "Sem apontamentos de produção; não é uma observação de zero.",
                ]
              : []),
            ...(row.unavailable
              ? ["Realização indisponível na fonte canônica."]
              : []),
            ...(partial
              ? [
                  "Dia atual parcial; não entra na tendência de jornadas encerradas.",
                ]
              : []),
          ]);
          return {
            id: JSON.stringify([
              row.date,
              row.cell_id || row.cell,
              shiftOf(row.shift),
              row.machine_id || "",
              unit,
            ]),
            date: row.date,
            cell: row.cell,
            cell_id: row.cell_id,
            shift: shiftOf(row.shift),
            machine_id: row.machine_id || null,
            unit,
            estimated_capacity: prediction,
            prediction_kind: "reconstructed",
            model_revision:
              matches.length === 1 ? (matches[0].model_revision ?? null) : null,
            methodology:
              matches.length === 1 ? matches[0].methodology || null : null,
            partial_today: partial,
            produced,
            difference: !gaps.length ? produced - prediction : null,
            attainment_pct:
              !gaps.length && prediction > 0
                ? (produced / prediction) * 100
                : null,
            comparable: !gaps.length,
            measurement_count: number(row.count),
            gaps,
          };
        })
    : [];
  const trendGroups = groupBy(
    comparisonRows.filter(
      (row) =>
        row.comparable && !row.partial_today && row.estimated_capacity > 0,
    ),
    (row) =>
      JSON.stringify([
        row.cell_id || row.cell,
        row.shift,
        row.machine_id,
        row.unit,
        row.model_revision,
      ]),
  );
  const minimum =
    Number.isInteger(Number(scope.minimumComparisons)) &&
    Number(scope.minimumComparisons) >= 2
      ? Number(scope.minimumComparisons)
      : 3;
  const trends = [];
  const sampleGaps = [];
  for (const own of trendGroups.values()) {
    const ordered = [...own].sort((a, b) => a.date.localeCompare(b.date));
    if (
      ordered.length < minimum ||
      new Set(ordered.map((row) => row.date)).size !== ordered.length ||
      ordered[0].model_revision === null
    ) {
      sampleGaps.push(
        "A tendência exige observações de datas distintas e a versão confirmada do mesmo modelo.",
      );
      continue;
    }
    const firstDay = civilDate(ordered[0].date).dayNumber;
    const points = ordered.map((row) => ({
      x: civilDate(row.date).dayNumber - firstDay,
      y:
        (Math.abs(row.produced - row.estimated_capacity) /
          row.estimated_capacity) *
        100,
    }));
    const meanX =
      points.reduce((sum, point) => sum + point.x, 0) / points.length;
    const meanY =
      points.reduce((sum, point) => sum + point.y, 0) / points.length;
    const denominator = points.reduce(
      (sum, point) => sum + (point.x - meanX) ** 2,
      0,
    );
    const slope =
      denominator > 0
        ? points.reduce(
            (sum, point) => sum + (point.x - meanX) * (point.y - meanY),
            0,
          ) / denominator
        : null;
    trends.push({
      cell: ordered[0].cell,
      cell_id: ordered[0].cell_id,
      shift: ordered[0].shift,
      machine_id: ordered[0].machine_id,
      unit: ordered[0].unit,
      model_revision: ordered[0].model_revision,
      prediction_kind: "reconstructed",
      observations: ordered.length,
      from: ordered[0].date,
      to: ordered.at(-1).date,
      mean_absolute_error_pct: meanY,
      slope_pct_per_day: slope,
      trend:
        slope < -0.000001 ? "closer" : slope > 0.000001 ? "farther" : "stable",
    });
  }
  const comparisonGaps = unique([
    ...productionInfo.gaps,
    ...comparisonRows.flatMap((row) => row.gaps),
    ...sampleGaps,
    ...(!trends.length
      ? [
          `São necessárias ao menos ${minimum} observações encerradas comparáveis na mesma célula, turno, recurso, unidade e versão do modelo.`,
        ]
      : []),
  ]);
  const trendKnown =
    productionInfo.ready && trends.length > 0 && !sampleGaps.length;
  const comparison = card("forecast_actual", {
    value: trendKnown
      ? trends.filter((row) => row.trend === "closer").length
      : null,
    state: trendKnown ? "estimate" : "unavailable",
    unit: "tendências de aproximação",
    hint: "Previsão reconstituída com o modelo e a escala cadastrados, identificada por versão; não é uma previsão arquivada antes da execução. A tendência usa o erro absoluto percentual de datas encerradas do mesmo recorte. Dados futuros, dias parciais e intervalos sem apontamentos ficam fora da amostra.",
    gaps: comparisonGaps,
    rows: comparisonRows,
    metrics: {
      comparable_contexts: comparisonRows.filter((row) => row.comparable)
        .length,
      trends,
      minimum_observations: minimum,
      partial_contexts: comparisonRows.filter((row) => row.partial_today)
        .length,
    },
  });
  return {
    cards: [exposed, comparison],
    metadata: { production: productionInfo.metadata, pcp: pcpInfo.metadata },
  };
}

function registry(scope, records) {
  const { data, from, to, selectedPerson, inSector } = scope;
  const hr = data.permissions?.manage_hr_records === true;
  const vacations = rowsOverWindow(
    records.rows.filter((row) => row.kind === "vacation"),
    from,
    to,
  ).map(publicAbsenceRow);
  const statuses = [
    "draft",
    "requested",
    "under_review",
    "in_review",
    "approved",
    "in_progress",
    "completed",
  ];
  const statusCounts = Object.fromEntries(
    statuses.map((status) => [
      status,
      hr || CONFIRMED_VACATIONS.has(status)
        ? vacations.filter((row) => row.status === status).length
        : null,
    ]),
  );
  const people = scope.personRows
    .filter((row) => selectedPerson(row))
    .map((row) => ({
      id: row.id,
      employee_id: row.id,
      employee_name: row.name,
      name: row.name,
      active: row.active !== false,
      status: row.active === false ? "inactive" : "active",
      cells: unique(
        [...(data.allocations || []), ...(data.schedules || [])]
          .filter(
            (item) =>
              inSector(item) &&
              item.employee_id === row.id &&
              scope.selected(item) &&
              (item.work_date
                ? item.work_date >= from && item.work_date <= to
                : overlap(item.valid_from, item.valid_until, from, to)),
          )
          .map((item) => item.cell_name || item.cell_id),
      ),
      shifts: unique(
        [...(data.allocations || []), ...(data.schedules || [])]
          .filter(
            (item) =>
              inSector(item) &&
              item.employee_id === row.id &&
              scope.selected(item) &&
              (item.work_date
                ? item.work_date >= from && item.work_date <= to
                : overlap(item.valid_from, item.valid_until, from, to)),
          )
          .map((item) => shiftOf(item.shift)),
      ),
    }));
  const cards = [
    card("registered_people", {
      value: Array.isArray(data.employees) ? people.length : null,
      state: Array.isArray(data.employees) ? "measurement" : "unavailable",
      unit: "pessoas",
      rows: people,
      hint:
        scope.employees.length || scope.operators.length
          ? "Pessoas selecionadas por vínculos explícitos de UUID; nenhuma associação por nome ou credencial."
          : scope.cells.length || scope.shifts.length
            ? "Pessoas do cadastro autorizado com vínculo na célula/turno no período selecionado."
            : "Todo o cadastro autorizado deste setor; pessoas não têm um período de férias implícito.",
    }),
  ];
  for (const [id, desired, restricted] of [
    ["planned_vacations", ["draft"], true],
    ["requested_vacations", ["requested", "under_review", "in_review"], true],
    ["approved_vacations", ["approved", "in_progress"], false],
    ["completed_vacations", ["completed"], false],
  ]) {
    const own = vacations.filter((row) => desired.includes(row.status));
    const allowed = !restricted || hr;
    cards.push(
      card(id, {
        value: allowed && !records.gaps.length ? own.length : null,
        state: !allowed || records.gaps.length ? "unavailable" : "measurement",
        unit: "registros",
        hint: `Férias ${unique(desired.map((status) => VACATION_STATUS_LABELS[status])).join(" ou ")} que se sobrepõem ao período, à célula e ao turno do detalhe. O cadastro não comprova a realização.`,
        rows: allowed ? own : [],
        gaps: !allowed
          ? [
              "Consulta da situação de planejamento exige acesso específico de RH.",
            ]
          : records.gaps,
      }),
    );
  }
  const pending = [];
  if (hr)
    for (const [entity, key] of [
      ["employment", "employments"],
      ["vacation_period", "vacation_periods"],
      ["capacity_model", "capacity_models"],
      ["employee_skill", "employee_skills"],
      ["calendar", "calendars"],
    ])
      for (const row of data[key] || []) {
        if (
          !inSector(row) ||
          (row.validation_status === "validated" &&
            !(
              entity === "vacation_period" &&
              row.legal_context_complete !== true
            ))
        )
          continue;
        if (row.employee_id && !selectedPerson(row)) continue;
        if (row.cell_id && !scope.selected(row)) continue;
        if (
          (entity === "employment" &&
            !overlap(row.admission_date, row.termination_date, from, to)) ||
          (["capacity_model", "employee_skill"].includes(entity) &&
            !overlap(row.valid_from, row.valid_until, from, to))
        )
          continue;
        pending.push({
          id: `${entity}:${row.id}`,
          entity,
          entity_id: row.id,
          employee_id: row.employee_id || null,
          employee_name: scope.people.get(row.employee_id)?.name || null,
          name: row.name || row.cell_name || null,
          status:
            row.validation_status === "validated"
              ? "pending"
              : row.validation_status || "pending",
          gaps: [
            entity === "vacation_period" && row.legal_context_complete !== true
              ? "Contexto legal do período precisa de conferência."
              : "Referência ainda não validada.",
          ],
        });
      }
  cards.push(
    card("pending_validation", {
      value: hr ? pending.length : null,
      state: hr ? "measurement" : "unavailable",
      unit: "referências",
      hint: "Vínculos, períodos, modelos, habilitações e calendários pendentes no cadastro autorizado; a pendência não é uma férias aprovada.",
      rows: pending,
      gaps: hr
        ? []
        : ["Validação de referências exige acesso específico de RH."],
    }),
  );
  return { cards, statusCounts };
}

/** Pure, scoped decisions. Unknown sources stay null; no private justification is copied. */
export function buildPeopleDashboardInsights({
  data = {},
  filters = {},
  today,
  sources = {},
} = {}) {
  const scope = makeScope(data, filters, today);
  scope.deadlineDays = filters.deadlineDays;
  scope.minimumComparisons = filters.minimumComparisons;
  const metadata = {
    sector_id: data.sector_id || null,
    workspace_scope: data.workspace_scope
      ? {
          id: data.workspace_scope.id,
          generation: data.workspace_scope.generation,
          accountId: data.workspace_scope.accountId,
        }
      : null,
    from: scope.from || null,
    to: scope.to || null,
    today: validDay(today) ? today : null,
    timezone: ZONE,
    cells: scope.cells,
    shifts: scope.shifts,
    employees: scope.employees,
    operators: scope.operators,
    updated_at: data.updated_at || null,
    source_revision: serialRevision(data, sources),
  };
  if (scope.gaps.length)
    return {
      cards: [
        "outside",
        "coverage",
        "indispensable_skill",
        "exposed_plan",
        "concession_limit",
        "forecast_actual",
      ].map((id) => card(id, { gaps: scope.gaps })),
      registry: {
        cards: [
          "registered_people",
          "planned_vacations",
          "requested_vacations",
          "approved_vacations",
          "completed_vacations",
          "pending_validation",
        ].map((id) => card(id, { gaps: scope.gaps })),
        statusCounts: {},
      },
      metadata,
      sourceMetadata: {},
    };
  const records = absenceRecords(scope);
  const teamRecords =
    scope.employees.length || scope.operators.length
      ? absenceRecords({ ...scope, selectedPerson: scope.visiblePerson })
      : records;
  const [coverage, skills] = coverageCards(scope, teamRecords);
  const production = productionCards(scope, sources);
  return {
    cards: [
      outsideCard(scope, records),
      coverage,
      skills,
      production.cards[0],
      concessionCard(scope),
      production.cards[1],
    ],
    registry: registry(scope, records),
    metadata,
    sourceMetadata: production.metadata,
  };
}
