import { analyzeGoalProgress } from '../../supabase/functions/_shared/productionReports/goalProgress.js';
import { normalizeProductionUnit } from "@/lib/productionUnitRules";
import { splitCollectiveGoal } from '@/lib/peopleGoalDistribution';
import { isManualReportAbsence, manualAbsenceMatchesSchedule, manualAbsenceIntervals } from '@/lib/manualReportAbsenceProjection';
import {
  civilDate,
  addCivilDays,
  civilVacationInterval,
  computeEmployeeAvailability,
  computePeopleCapacity,
  instantMs,
  normalizeInterval,
  unionIntervals,
} from "@/lib/peopleCapacityDomain";

const idKey = (date, cell, shift, resource = "", unit = null) =>
  JSON.stringify([date, cell, shift, resource || "", unit]);
const number = (value) =>
  value == null || value === "" || !Number.isFinite(Number(value))
    ? null
    : Number(value);
const unitOf = (value) => normalizeProductionUnit(value, null);
const label = (issue) =>
  typeof issue === "string"
    ? issue
    : issue?.message || issue?.code || "Base incompleta";
const dayAt = (instant, zone) =>
  new Intl.DateTimeFormat("sv-SE", { timeZone: zone }).format(
    new Date(instant),
  );
const overlapDay = (from, until, day) =>
  (!from || from <= day) && (!until || until >= day);
const overlapRange = (start, end, from, to) =>
  (!start || start <= to) && (!end || end >= from);
const shiftOf = (value) =>
  /^[123](?:\b|º)/.test(String(value).trim())
    ? String(value).trim()[0] + "º Turno"
    : value || null;
const activeVacations = new Set(["approved", "in_progress", "completed"]);
const matchesSelection = (value, filter, normalize = (value) => value) => {
  const list = Array.isArray(filter) ? filter : filter ? [filter] : [];
  return (
    !list.length ||
    list.includes("all") ||
    list.some((item) => normalize(item) === normalize(value))
  );
};
const breaksOf = (row) =>
  (row.break_intervals || []).map((interval) => ({
    start: interval.starts_at ?? interval.start,
    end: interval.ends_at ?? interval.end,
  }));
const groupBy = (rows, keyOf) => {
  const groups = new Map();
  for (const row of rows) {
    const key = keyOf(row);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(row);
  }
  return groups;
};

function scheduleIssue(row) {
  const breaks = breaksOf(row);
  const minutes = number(row.break_minutes) ?? 0;
  if (minutes > 0 && !breaks.length)
    return "Informe os horários das pausas para intersectar corretamente a jornada.";
  try {
    const shift = normalizeInterval({ start: row.starts_at, end: row.ends_at });
    const intervals = breaks.map(normalizeInterval);
    if (
      intervals.some(
        (interval) =>
          interval.startMs < shift.startMs || interval.endMs > shift.endMs,
      )
    )
      return "Pausa fora da jornada informada.";
    const elapsed = intervals.reduce(
      (sum, interval) => sum + (interval.endMs - interval.startMs) / 60_000,
      0,
    );
    const unionMinutes = unionIntervals(intervals).reduce(
      (sum, interval) => sum + (interval.endMs - interval.startMs) / 60_000,
      0,
    );
    if (elapsed !== unionMinutes || Math.abs(elapsed - minutes) > 0.0001)
      return "Duração ou sobreposição de pausas não confere com a jornada.";
  } catch {
    return "Intervalo da escala ou da pausa inválido.";
  }
  return null;
}

/** Canonical, read-only projection. Physical output is never totaled across serial cells/resources. */
export function buildPeopleCapacitySnapshot(
  data,
  {
    from,
    to,
    goalContext = {},
    goalError = null,
    cell,
    cells: selectedCells,
    shift,
    shifts: selectedShifts,
  } = {},
) {
  const startDay = civilDate(from),
    endDay = civilDate(to);
  const days = endDay.dayNumber - startDay.dayNumber + 1;
  if (days < 1 || days > 366)
    throw new Error(
      "Selecione um intervalo de até 366 dias para pessoas e capacidade.",
    );
  const zone = data.timezone || "America/Sao_Paulo";
  const baseHorizon = civilVacationInterval(from, to, zone);
  const issues = goalError ? [goalError] : [];
  const cells = data.cells || [];
  const cellsById = new Map();
  for (const item of cells)
    if (!cellsById.has(item.id)) cellsById.set(item.id, item);
  const cellName = (id) => cellsById.get(id)?.name;
  const byName = new Map(cells.map((item) => [item.name, item.id]));
  const selected = (row) =>
    matchesSelection(row.cell_id || row.cell || row.cell_name, selectedCells ?? cell, (value) => byName.get(value) || value) &&
    matchesSelection(row.shift, selectedShifts ?? shift, shiftOf);
  const inDateRange = (row) => row.date >= from && row.date <= to;
  const allocations = data.allocations || [];
  const allocationsById = groupBy(allocations, (row) => row.id);
  const modelSource = (data.capacity_models || []).filter((model) => model.planning_active !== false);
  const inSector = (row) => !row.sector_id || row.sector_id === data.sector_id;

  // Scoped projections may omit sector_id. Attach only the captured sector to absent IDs;
  // explicit foreign-sector rows remain filtered by the canonical goal engine.
  const scopedGoalContext = {
    ...goalContext,
    goals: (goalContext.goals || []).map((row) => ({
      ...row,
      sector_id: row.sector_id || data.sector_id,
      shift: shiftOf(row.shift),
    })),
    calendar: (goalContext.calendar || []).map((row) => ({
      ...row,
      sector_id: row.sector_id || data.sector_id,
      ...(row.shift ? { shift: shiftOf(row.shift) } : {}),
    })),
  };
  const buckets = goalError
    ? []
    : analyzeGoalProgress([], scopedGoalContext, {
        period: { from, to },
        cellNames: cells.map((item) => item.name),
        filters: { sector_id: data.sector_id },
        includeInsights: false,
      }).goalBuckets || [];
  const goalByContext = new Map();
  for (const bucket of buckets) {
    const key = idKey(bucket.date, bucket.cell, shiftOf(bucket.shift));
    if (!goalByContext.has(key)) goalByContext.set(key, []);
    goalByContext.get(key).push(bucket);
  }
  const goalAt = (date, name, shift) => {
    const goals = goalByContext.get(idKey(date, name, shift)) || [];
    return goals.length === 1 ? goals[0] : null;
  };
  const modelKey = (name, shift, machineId) =>
    JSON.stringify([name, shift, machineId || ""]);
  const modelsByContext = groupBy(modelSource.filter(inSector), (model) =>
    modelKey(
      model.cell_name || cellName(model.cell_id),
      shiftOf(model.shift),
      model.machine_id,
    ),
  );
  const applicableModels = (date, name, shift, machineId) =>
    (modelsByContext.get(modelKey(name, shift, machineId)) || []).filter(
      (model) => overlapDay(model.valid_from, model.valid_until, date),
    );
  const schedules = (data.schedules || [])
    .filter(inSector)
    .map((raw) => {
      const date = raw.work_date || dayAt(raw.starts_at, zone);
      const allocation = (allocationsById.get(raw.allocation_id) || []).find(
        (item) =>
          item.id === raw.allocation_id &&
          item.employee_id === raw.employee_id &&
          (item.cell_id || item.cell_name) === (raw.cell_id || raw.cell_name) &&
          shiftOf(item.shift) === shiftOf(raw.shift) &&
          inSector(item) &&
          overlapDay(item.valid_from, item.valid_until, date),
      );
      const name = raw.cell_name || cellName(raw.cell_id);
      const shift = shiftOf(raw.shift);
      const machineId = raw.machine_id || allocation?.machine_id || null;
      const models = applicableModels(date, name, shift, machineId);
      const units = [
        ...new Set(
          models.map((model) => unitOf(model.metric_unit)).filter(Boolean),
        ),
      ];
      // A scale has no physical unit. Multiple models need disambiguation; invalid units
      // cannot silently become pieces, even when a goal exists for the same cell.
      const unit = models.length
        ? units.length === 1 &&
          models.every((model) => unitOf(model.metric_unit))
          ? units[0]
          : null
        : unitOf(goalAt(date, name, shift)?.metric_unit);
      const allocationProblem =
        raw.allocation_id && !allocation
          ? "Vínculo de alocação da escala não confere com pessoa, célula, turno ou vigência."
          : raw.machine_id &&
              allocation?.machine_id &&
              raw.machine_id !== allocation.machine_id
            ? "Recurso da escala diverge da alocação vigente."
            : null;
      return {
        ...raw,
        date,
        cell_name: name,
        shift,
        machine_id: machineId,
        unit,
        key: idKey(date, name, shift, machineId, unit),
        problem: allocationProblem || scheduleIssue(raw),
      };
    })
    .filter(inDateRange);
  const manualAbsences = (data.absences || []).filter(row => inSector(row) && isManualReportAbsence(row));
  for (const row of schedules) {
    if (manualAbsences.some(absence => manualAbsenceMatchesSchedule(absence, row) &&
      (!absence.employee_id || absence.interval_basis === 'reported_hours'))) {
      row.problem ||= 'Há ausência de relatório manual com vínculo ou horário individual pendente; confira o lançamento de origem.';
    }
  }
  const selectedSchedules = schedules.filter(selected);
  const schedulesByPerson = groupBy(schedules, (row) => row.employee_id);
  const schedulesByContext = groupBy(schedules, (row) => row.key);
  const selectedSchedulesByPerson = groupBy(
    selectedSchedules,
    (row) => row.employee_id,
  );
  const selectedKeys = new Set(selectedSchedules.map((row) => row.key));
  const selectedPersonIds = new Set(
    selectedSchedules.map((row) => row.employee_id),
  );
  const personIds = new Set(schedules.map((row) => row.employee_id));
  const classificationKnown =
    data.permissions?.manage_hr_records !== false &&
    !(data.absences || []).some((row) => row.type === "ausencia");
  const scopedAllocations = allocations.filter(
    (row) =>
      inSector(row) &&
      overlapRange(row.valid_from, row.valid_until, from, to) &&
      selected({
        cell: row.cell_name || cellName(row.cell_id),
        shift: shiftOf(row.shift),
      }),
  );
  const missingSchedule = scopedAllocations.filter(
    (row) =>
      !(selectedSchedulesByPerson.get(row.employee_id) || []).some(
        (schedule) =>
          schedule.employee_id === row.employee_id &&
          schedule.cell_name === (row.cell_name || cellName(row.cell_id)) &&
          schedule.shift === shiftOf(row.shift) &&
          overlapDay(row.valid_from, row.valid_until, schedule.date),
      ),
  );
  // work_date owns its entire night shift. The inclusive civil vacation boundary
  // still ends at the following midnight, preserving availability after that instant.
  const horizon = {
    start: new Date(
      Math.min(
        instantMs(baseHorizon.start),
        ...schedules.map((row) => instantMs(row.starts_at)),
      ),
    ).toISOString(),
    end: new Date(
      Math.max(
        instantMs(baseHorizon.end),
        ...schedules.map((row) => instantMs(row.ends_at)),
      ),
    ).toISOString(),
  };
  const contexts = new Map();
  const ensure = (date, name, shift, resource = "", unit = null) => {
    const key = idKey(date, name, shift, resource, unit);
    if (!contexts.has(key))
      contexts.set(key, {
        key,
        date,
        cell: name,
        shift,
        machine_id: resource || null,
        unit,
      });
    return contexts.get(key);
  };
  for (const bucket of buckets)
    ensure(
      bucket.date,
      bucket.cell,
      shiftOf(bucket.shift),
      "",
      unitOf(bucket.metric_unit),
    ).goal = bucket;
  for (const row of schedules)
    ensure(row.date, row.cell_name, row.shift, row.machine_id, row.unit);
  for (let index = 0; index < days; index += 1) {
    const date = addCivilDays(from, index);
    for (const model of modelSource)
      if (
        inSector(model) &&
        overlapDay(model.valid_from, model.valid_until, date)
      ) {
        const context = ensure(
          date,
          model.cell_name || cellName(model.cell_id),
          shiftOf(model.shift),
          model.machine_id,
          unitOf(model.metric_unit),
        );
        if (context.model) {
          context.duplicateModel = true;
          continue;
        }
        context.model = model;
      }
  }
  const absencesByPerson = groupBy(
    (data.absences || []).filter(inSector),
    (row) => row.employee_id,
  );
  const vacationsByPerson = groupBy(
    (data.vacations || []).filter(
      (row) => inSector(row) && (activeVacations.has(row.status) || row.control_confirmed === true && !['cancelled', 'rejected'].includes(row.status)),
    ),
    (row) => row.employee_id,
  );
  const skillsByPerson = groupBy(
    (data.employee_skills || []).filter(inSector),
    (row) => row.employee_id,
  );
  const inputs = [...personIds].map((id) => {
    const ownSchedules = schedulesByPerson.get(id) || [];
    const absences = (absencesByPerson.get(id) || []).flatMap((row) => isManualReportAbsence(row) ? manualAbsenceIntervals(row, ownSchedules) : [{
      start: row.starts_at,
      end: row.ends_at,
      kind:
        row.type === "afastamento"
          ? "leave"
          : row.type === "falta_parcial"
            ? "partial"
            : "full",
      status: row.status,
    }]);
    for (const vacation of vacationsByPerson.get(id) || [])
      absences.push({
        ...civilVacationInterval(
          vacation.start_date,
          vacation.end_date,
          vacation.timezone || zone,
        ),
        kind: "vacation",
        status: vacation.control_confirmed && !activeVacations.has(vacation.status) ? 'confirmed' : vacation.status,
      });
    return {
      id,
      schedule: ownSchedules.map((row) => ({
        start: row.starts_at,
        end: row.ends_at,
        key: row.key,
        breaks: row.problem ? [] : breaksOf(row),
      })),
      absences,
      skills: (skillsByPerson.get(id) || []).map((row) => ({
        code: row.skill_id,
        validated: row.validation_status === "validated" && !!row.validated_by,
        ...(row.valid_from
          ? {
              start: civilVacationInterval(row.valid_from, row.valid_from, zone)
                .start,
            }
          : {}),
        ...(row.valid_until
          ? {
              end: civilVacationInterval(row.valid_until, row.valid_until, zone)
                .end,
            }
          : {}),
      })),
    };
  });
  const inputSchedulesByPersonAndKey = new Map(
    inputs.map((person) => [
      person.id,
      groupBy(person.schedule, (row) => row.key),
    ]),
  );
  const peopleByContext = new Map();
  for (const person of inputs)
    for (const key of inputSchedulesByPersonAndKey.get(person.id).keys()) {
      if (!peopleByContext.has(key)) peopleByContext.set(key, []);
      peopleByContext.get(key).push(person);
    }
  const allContexts = [...contexts.values()];
  const models = allContexts.map((row) => {
    const model = row.model;
    return {
      key: row.key,
      unit: row.unit,
      kind: model?.model_type || null,
      validated:
        model?.validation_status === "validated" && !row.duplicateModel,
      ratePerLaborHour: number(model?.rate_per_labor_hour),
      minTeam: number(model?.min_staff),
      requiredSkills: model?.required_skill_ids || [],
      curve: (model?.team_curve || []).map((point) => ({
        teamSize: number(point.staff ?? point.teamSize),
        unitsPerResourceHour: number(
          point.units_per_hour ?? point.capacity ?? point.unitsPerResourceHour,
        ),
      })),
      nominalCapacity: number(model?.nominal_capacity),
      resourceCapacity: number(model?.resource_capacity),
      materialCapacity: number(model?.material_capacity),
    };
  });
  // Cell-level goals are not copied to each machine. Resource demand stays unknown
  // unless the canonical goal contract explicitly identifies that resource.
  const demand = allContexts
    .filter((row) => row.goal?.target != null)
    .map((row) => ({
      key: row.key,
      unit: unitOf(row.goal.metric_unit),
      target: row.goal.target,
    }));
  const result = computePeopleCapacity({
    employees: inputs,
    models,
    demand,
    horizon,
  });
  const availability = new Map(
    result.employees.map((row) => [row.employeeId, row]),
  );
  const rows = allContexts
    .map((context, index) => {
      const computed = result.rows[index];
      const people = peopleByContext.get(context.key) || [];
      const metrics = people.map((person) =>
        computeEmployeeAvailability({
          employeeId: person.id,
          schedule: inputSchedulesByPersonAndKey
            .get(person.id)
            .get(context.key),
          absences: person.absences,
          horizon,
        }),
      );
      const rowSchedules = schedulesByContext.get(context.key) || [];
      const rowIssues = computed.issues.map(label);
      if (!context.model)
        rowIssues.push(
          "Cadastre e valide o modelo de produtividade desta célula, turno e unidade.",
        );
      if (!people.length)
        rowIssues.push(
          "Não há jornada de pessoas confirmada para este recorte.",
        );
      const missingAllocation = missingSchedule.some(
        (row) =>
          (row.cell_name || cellName(row.cell_id)) === context.cell &&
          shiftOf(row.shift) === context.shift &&
          overlapDay(row.valid_from, row.valid_until, context.date),
      );
      if (missingAllocation)
        rowIssues.push(
          "Há pessoa alocada nesta célula e turno sem jornada confirmada.",
        );
      rowIssues.push(...rowSchedules.map((row) => row.problem).filter(Boolean));
      const hoursKnown =
        people.length > 0 &&
        !missingAllocation &&
        !rowSchedules.some((row) => row.problem) &&
        metrics.every((row) => row.complete) &&
        people.every((person) => availability.get(person.id)?.complete);
      const complete =
        computed.complete && rowIssues.length === 0 && hoursKnown;
      const sum = (field) =>
        metrics.reduce((total, row) => total + row[field], 0);
      const distribution=context.model?.goal_distribution==='equal'&&hoursKnown
        ? splitCollectiveGoal(computed.target,computed.unit,people.filter((person,index)=>metrics[index].availableHours>0).map(person=>(data.employees||[]).find(employee=>employee.id===person.id)||{id:person.id}))
        : null;
      return {
        id: context.key,
        date: context.date,
        cell: context.cell,
        cell_name: context.cell,
        cell_id: byName.get(context.cell),
        shift: context.shift,
        machine_id: context.machine_id,
        unit: computed.unit,
        scheduled_people: people.length,
        available_people: hoursKnown
          ? metrics.filter((row) => row.availableHours > 0).length
          : null,
        scheduled_hours: hoursKnown ? sum("baseHours") : null,
        expected_hours: hoursKnown ? sum('expectedHours') : null,
        available_hours: hoursKnown ? sum("availableHours") : null,
        vacation_hours: hoursKnown ? sum("vacationHours") : null,
        absence_hours:
          hoursKnown && classificationKnown ? sum("absenceHours") : null,
        leave_hours:
          hoursKnown && classificationKnown ? sum("leaveHours") : null,
        unavailable_hours: hoursKnown
          ? sum("baseHours") - sum("availableHours")
          : null,
        nominal_capacity:
          computed.nominalCapacity ?? number(context.goal?.capacity),
        estimated_capacity: complete ? computed.predictedCapacity : null,
        base_capacity: complete ? computed.baseCapacity : null,
        goal: goalError ? null : computed.target,
        risk: complete ? computed.targetRisk : null,
        estimated_impact: complete ? computed.estimatedImpact : null,
        availability_complete: hoursKnown,
        coverage_complete: complete,
        missing_skills: computed.missingSkills,
        issues: [...new Set(rowIssues)],
        projected: computed.projected,
        model_revision: context.model?.revision ?? null,
        goal_id: context.goal?.goal_id ?? null,
        goal_date: context.goal?.goal_date ?? null,
        goal_distribution: context.model?.goal_distribution || 'collective',
        person_goals: distribution?.rows || [],
        goal_distribution_complete: distribution?.complete ?? (context.model?.goal_distribution!=='equal'),
        methodology: computed.version,
      };
    })
    .filter(selected);
  if (missingSchedule.length)
    issues.push(
      "Há colaboradores alocados sem jornada no período; a cobertura da base precisa ser conferida.",
    );
  if (!selectedSchedules.length)
    issues.push(
      "Cadastre a escala individual antes de calcular horas disponíveis.",
    );
  if (
    !modelSource.some((model) =>
      selected({
        cell: model.cell_name || cellName(model.cell_id),
        shift: shiftOf(model.shift),
      }),
    )
  )
    issues.push(
      "Cadastre e valide os modelos de capacidade; a capacidade nominal não é convertida automaticamente em taxa por pessoa.",
    );
  const selectedInputs = inputs
    .filter((person) => selectedPersonIds.has(person.id))
    .map((person) => ({
      ...person,
      schedule: person.schedule.filter((item) => selectedKeys.has(item.key)),
    }));
  const selectedMetrics = selectedInputs.map((person) =>
    // A full selection reuses the exact global interval projection. Filtered selections
    // still recompute their own union and retain global conflict checks below.
    person.schedule.length === schedulesByPerson.get(person.id)?.length
      ? availability.get(person.id)
      : computeEmployeeAvailability({
          employeeId: person.id,
          schedule: person.schedule,
          absences: person.absences,
          horizon,
        }),
  );
  const hoursKnown =
    selectedInputs.length > 0 &&
    selectedMetrics.every((row) => row.complete) &&
    selectedInputs.every((person) => availability.get(person.id)?.complete) &&
    !missingSchedule.length &&
    !selectedSchedules.some((row) => row.problem);
  const sum = (field) =>
    hoursKnown
      ? selectedMetrics.reduce((total, row) => total + row[field], 0)
      : null;
  const expectedHours = sum("expectedHours");
  const absenceHours = sum("absenceHours");
  const totals = {
    scheduled_people: selectedPersonIds.size || null,
    available_people: hoursKnown
      ? selectedMetrics.filter((row) => row.availableHours > 0).length
      : null,
    scheduled_hours: sum("baseHours"),
    expected_hours: expectedHours,
    available_hours: sum("availableHours"),
    vacation_hours: sum("vacationHours"),
    absence_hours: classificationKnown ? absenceHours : null,
    leave_hours: classificationKnown ? sum("leaveHours") : null,
    unavailable_hours: hoursKnown
      ? sum("baseHours") - sum("availableHours")
      : null,
    absenteeism_pct:
      classificationKnown && expectedHours > 0
        ? (absenceHours / expectedHours) * 100
        : null,
    estimated_capacity: null,
    goal: null,
  };
  const groups = new Map();
  for (const row of rows) {
    const key = JSON.stringify([row.cell_id || row.cell, row.unit]);
    if (!groups.has(key))
      groups.set(key, {
        cell: row.cell,
        cell_id: row.cell_id,
        unit: row.unit,
        rows: [],
      });
    groups.get(key).rows.push(row);
  }
  return {
    rows,
    totals,
    // Empty compatibility field replaces invalid serial-cell physical sums.
    by_unit: [],
    by_cell_unit: [...groups.values()],
    incomplete: issues.length > 0 || rows.some((row) => !row.coverage_complete),
    issues: [...new Set(issues)],
    methodology: result.version,
    projection_horizon: {
      from,
      to,
      timezone: zone,
      starts_at: horizon.start,
      ends_at: horizon.end,
    },
    updated_at: data.updated_at,
  };
}

