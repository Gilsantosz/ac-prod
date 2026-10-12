import {
  addCivilDays,
  daysInclusive,
  civilDate,
} from "@/lib/peopleCapacityDomain";
import { buildPeopleCapacitySnapshot } from "@/lib/peopleCapacitySnapshot";

/** A scenario is a reversible forecast. Its intervals never write to the roster or vacation ledger. */
export function simulatePeopleScenario(snapshot, filters, assumptions = {}) {
  if (
    !snapshot?.permissions?.manage_schedules &&
    !snapshot?.permissions?.manage_hr_records
  )
    throw new Error("A simulação exige autorização para planejar pessoas.");
  const data = {
    ...snapshot,
    vacations: (snapshot.vacations || []).map((row) => ({ ...row })),
    schedules: (snapshot.schedules || []).map((row) => ({ ...row })),
  };
  const options = {
    ...filters,
    goalContext: snapshot.goalContext,
    goalError: snapshot.goalError,
  };
  civilDate(filters.from);
  civilDate(filters.to);
  const pending = [];
  if (assumptions.vacation_id) {
    const vacation = data.vacations.find(
      (row) => row.id === assumptions.vacation_id,
    );
    if (!vacation || vacation.status !== "draft")
      throw new Error("Selecione uma solicitação ainda em planejamento.");
    if (!assumptions.proposed_start_date)
      throw new Error("Informe o início proposto das férias.");
    const duration = daysInclusive(vacation.start_date, vacation.end_date);
    vacation.start_date = civilDate(assumptions.proposed_start_date).date;
    vacation.end_date = addCivilDays(vacation.start_date, duration - 1);
    vacation.status = "approved"; // Simulation copy only, never an approval command.
    vacation.projected = true;
    pending.push(
      "As datas simuladas de férias ainda exigem validação e aprovação do RH.",
    );
  }
  for (const [index, row] of (
    assumptions.additional_schedules || []
  ).entries()) {
    const allocation = (snapshot.allocations || []).find(
      (a) => a.id === row.allocation_id,
    );
    if (
      !allocation ||
      !snapshot.employees.some((p) => p.id === allocation.employee_id)
    )
      throw new Error(
        "A jornada adicional precisa identificar uma alocação autorizada.",
      );
    const date = civilDate(row.work_date).date;
    if (
      date < allocation.valid_from ||
      (allocation.valid_until && date > allocation.valid_until)
    )
      throw new Error(
        "A jornada adicional precisa respeitar a vigência da alocação.",
      );
    if (
      !row.starts_at ||
      !row.ends_at ||
      Date.parse(row.ends_at) <= Date.parse(row.starts_at)
    )
      throw new Error("Informe um intervalo válido para a jornada adicional.");
    if (
      data.schedules.some(
        (existing) =>
          existing.employee_id === allocation.employee_id &&
          Date.parse(existing.starts_at) < Date.parse(row.ends_at) &&
          Date.parse(existing.ends_at) > Date.parse(row.starts_at),
      )
    )
      throw new Error(
        "A jornada adicional sobrepõe outra jornada da mesma pessoa.",
      );
    data.schedules.push({
      id: `scenario-${index}`,
      sector_id: snapshot.sector_id,
      employment_id: allocation.employment_id,
      employee_id: allocation.employee_id,
      allocation_id: allocation.id,
      cell_id: allocation.cell_id,
      cell_name: allocation.cell_name,
      shift: allocation.shift,
      work_date: date,
      starts_at: row.starts_at,
      ends_at: row.ends_at,
      break_minutes: row.break_minutes || 0,
      break_intervals: row.break_intervals || [],
      source: "scenario",
    });
    pending.push(
      "A jornada adicional é uma hipótese; não autoriza horas extras nem altera a escala registrada.",
    );
  }
  if (
    Number(assumptions.extra_hours) > 0 &&
    !assumptions.additional_schedules?.length
  )
    pending.push(
      "Horas genéricas não podem ser convertidas em produção sem pessoa, alocação e intervalo.",
    );
  const baseline = buildPeopleCapacitySnapshot(snapshot, options);
  const result = buildPeopleCapacitySnapshot(data, options);
  const genericHours =
    Number(assumptions.extra_hours) > 0 &&
    !assumptions.additional_schedules?.length;
  const rows = result.rows.map((row) => {
    const before = baseline.rows.find((base) => base.id === row.id);
    return {
      ...row,
      delta_capacity:
        row.estimated_capacity != null && before?.estimated_capacity != null
          ? row.estimated_capacity - before.estimated_capacity
          : null,
      delta_available_hours:
        row.available_hours != null && before?.available_hours != null
          ? row.available_hours - before.available_hours
          : null,
      ...(genericHours
        ? { estimated_capacity: null, risk: null, coverage_complete: false }
        : {}),
    };
  });
  const entities = [
    "employees",
    "employments",
    "employers",
    "calendars",
    "schedules",
    "allocations",
    "vacations",
    "absences",
    "capacity_models",
    "employee_skills",
  ];
  const inputs = Object.fromEntries(
    entities.map((key) => [
      key,
      (snapshot[key] || [])
        .map((row) => [row.id, row.revision])
        .sort((a, b) => String(a[0]).localeCompare(String(b[0]))),
    ]),
  );
  return {
    results: {
      ...result,
      rows,
      by_cell_unit: [],
      employees: undefined,
      input: undefined,
      scenario: true,
      official_approval: false,
      incomplete: result.incomplete || genericHours,
      issues: [...result.issues, ...pending],
      filters: {
        from: filters.from,
        to: filters.to,
        cell: filters.cell || "",
        shift: filters.shift || "",
      },
    },
    input_versions: {
      workspace_revision: snapshot.revision,
      records: inputs,
      from: filters.from,
      to: filters.to,
      goal_signature: JSON.stringify(
        (snapshot.goalContext?.goals || []).map((g) => [
          g.id,
          g.date,
          g.shift,
          g.cell_name,
          g.metric_unit,
          g.target,
          g.capacity,
        ]),
      ),
      goal_calendar_signature: JSON.stringify(
        snapshot.goalContext?.calendar || [],
      ),
    },
    requires_approval: true,
  };
}

export function scenarioInputsCurrent(scenario, snapshot, filters) {
  const versions = scenario?.input_versions;
  if (!versions?.records) return false;
  if (
    filters &&
    (filters.from !== versions.from ||
      filters.to !== versions.to ||
      (filters.cell || "") !== (scenario.results?.filters?.cell || "") ||
      (filters.shift || "") !== (scenario.results?.filters?.shift || ""))
  )
    return false;
  for (const [key, prior] of Object.entries(versions.records)) {
    const current = (snapshot[key] || [])
      .map((row) => [row.id, row.revision])
      .sort((a, b) => String(a[0]).localeCompare(String(b[0])));
    if (JSON.stringify(prior) !== JSON.stringify(current)) return false;
  }
  const goals = JSON.stringify(
    (snapshot.goalContext?.goals || []).map((g) => [
      g.id,
      g.date,
      g.shift,
      g.cell_name,
      g.metric_unit,
      g.target,
      g.capacity,
    ]),
  );
  return (
    !snapshot.goalError &&
    versions.goal_signature === goals &&
    versions.goal_calendar_signature ===
      JSON.stringify(snapshot.goalContext?.calendar || [])
  );
}
