import { describe, expect, it, vi } from "vitest";
vi.mock("@/lib/supabaseClient", () => ({ supabase: {} }));
import { buildPeopleCapacitySnapshot } from "./peopleCapacitySnapshot";
import { buildPeopleDashboardInsights } from "./peopleDashboardInsights";

const DAY = "2026-10-05";
const SECTOR = "synthetic-lsm";
const schedule = (id, date = DAY, extra = {}) => ({
  id: `schedule-${id}-${date}`,
  employee_id: id,
  sector_id: SECTOR,
  cell_id: "cut",
  cell_name: "Corte",
  shift: "1",
  work_date: date,
  starts_at: `${date}T06:00:00-03:00`,
  ends_at: `${date}T14:00:00-03:00`,
  break_minutes: 0,
  break_intervals: [],
  revision: 1,
  ...extra,
});
const model = (extra = {}) => ({
  id: "cut-model",
  sector_id: SECTOR,
  cell_id: "cut",
  cell_name: "Corte",
  shift: "1",
  metric_unit: "pieces",
  model_type: "linear",
  rate_per_labor_hour: 10,
  min_staff: 8,
  nominal_capacity: 1000,
  required_skill_ids: [],
  valid_from: "2026-01-01",
  valid_until: null,
  validation_status: "validated",
  calibration_source: "Synthetic calibrated reference",
  revision: 4,
  ...extra,
});
const goals = {
  goals: [
    {
      id: "goal",
      sector_id: SECTOR,
      date: "2026-01-01",
      cell_name: "Corte",
      shift: "1º Turno",
      metric_unit: "pieces",
      target: 750,
      capacity: 1000,
    },
  ],
  calendar: [],
};
function base(extra = {}) {
  const data = {
    sector_id: SECTOR,
    from: DAY,
    to: DAY,
    complete: true,
    workspace_scope: {
      id: SECTOR,
      generation: 1,
      accountId: "synthetic-admin",
    },
    timezone: "America/Sao_Paulo",
    revision: 1,
    updated_at: "2026-10-05T18:00:00Z",
    config: { pilot_enabled: true, balances_homologated: true },
    permissions: { view_capacity: true, manage_hr_records: true },
    cells: [
      { id: "cut", name: "Corte" },
      { id: "edge", name: "Bordo" },
    ],
    employees: Array.from({ length: 10 }, (_, index) => ({
      id: `p${index}`,
      name: `Pessoa sintética ${index}`,
      sector_id: SECTOR,
      active: true,
      revision: 1,
    })),
    schedules: Array.from({ length: 10 }, (_, index) => schedule(`p${index}`)),
    allocations: [],
    employments: [],
    employers: [],
    calendars: [],
    absences: [
      {
        id: "absence",
        employee_id: "p2",
        starts_at: `${DAY}T06:00:00-03:00`,
        ends_at: `${DAY}T10:00:00-03:00`,
        type: "falta_parcial",
        status: "confirmed",
        revision: 1,
      },
    ],
    vacations: [0, 1].map((index) => ({
      id: `vacation-${index}`,
      employee_id: `p${index}`,
      start_date: DAY,
      end_date: DAY,
      status: "approved",
      revision: 1,
    })),
    vacation_periods: [],
    employee_skills: [],
    skills: [],
    capacity_models: [model()],
    ...extra,
  };
  data.capacity = buildPeopleCapacitySnapshot(data, {
    from: data.from,
    to: data.to,
    goalContext: goals,
  });
  return data;
}
const source = (rows = [], extra = {}) => ({
  state: "ready",
  sector_id: SECTOR,
  from: DAY,
  to: DAY,
  complete: true,
  rows,
  gaps: [],
  updated_at: "2026-10-05T18:00:00Z",
  ...extra,
});
const sources = (extra = {}) => ({
  comparison: source([]),
  pcp: source([], { stations: [], revisionIds: ["published-revision"] }),
  ...extra,
});
const build = (data = base(), extra = {}) =>
  buildPeopleDashboardInsights({
    data,
    filters: { from: data.from, to: data.to },
    today: DAY,
    sources: sources(),
    ...extra,
  });
const decision = (result, id) => result.cards.find((row) => row.id === id);
const registryCard = (result, id) =>
  result.registry.cards.find((row) => row.id === id);
const skill = (id, extra = {}) => ({
  id: `qualification-${id}`,
  employee_id: id,
  skill_id: "critical-cut",
  valid_from: "2026-01-01",
  valid_until: null,
  validation_status: "validated",
  validated_by: "synthetic-validator",
  revision: 1,
  ...extra,
});

describe("six scoped people decisions and transparent registry states", () => {
  it("keeps six decision IDs and six distinct registry cards", () => {
    const result = build();
    expect(result.cards.map((row) => row.id)).toEqual([
      "outside",
      "coverage",
      "indispensable_skill",
      "exposed_plan",
      "concession_limit",
      "forecast_actual",
    ]);
    expect(result.registry.cards.map((row) => row.id)).toEqual([
      "registered_people",
      "planned_vacations",
      "requested_vacations",
      "approved_vacations",
      "completed_vacations",
      "pending_validation",
    ]);
    expect(result.metadata).toMatchObject({
      sector_id: SECTOR,
      from: DAY,
      to: DAY,
      today: DAY,
      timezone: "America/Sao_Paulo",
    });
  });

  it.each(["pilot", "permission", "scope", "period"])(
    "an unconfirmed %s never becomes six zeroes",
    (kind) => {
      const data = base();
      const filters = { from: DAY, to: DAY };
      if (kind === "pilot") data.config.pilot_enabled = false;
      if (kind === "permission") data.permissions.view_capacity = false;
      if (kind === "scope") data.workspace_scope.id = "synthetic-cs";
      if (kind === "period") filters.to = "invalid-date";
      const result = build(data, { filters });
      expect(
        result.cards.every(
          (row) => row.state === "unavailable" && row.value === null,
        ),
      ).toBe(true);
      expect(result.registry.cards.every((row) => row.rows.length === 0)).toBe(
        true,
      );
    },
  );

  it("retains confirmed vacation dates without inventing scheduled hours", () => {
    const data = base({ schedules: [], capacity_models: [] });
    const result = build(data, { today: "2026-10-04" });
    expect(decision(result, "outside")).toMatchObject({
      value: 3,
      state: "estimate",
    });
    expect(
      decision(result, "outside").rows.every(
        (row) => row.has_schedule === false,
      ),
    ).toBe(true);
    expect(decision(result, "coverage")).toMatchObject({
      value: null,
      state: "unavailable",
    });
    expect(decision(result, "coverage").metrics.available_hours).toBeNull();
  });

  it("counts a person once and keeps draft planning separate from confirmed absence", () => {
    const data = base({
      absences: [
        {
          id: "duplicate",
          employee_id: "p0",
          starts_at: `${DAY}T06:00:00-03:00`,
          ends_at: `${DAY}T10:00:00-03:00`,
          status: "confirmed",
        },
      ],
      vacations: [
        {
          id: "approved",
          employee_id: "p0",
          start_date: DAY,
          end_date: DAY,
          status: "approved",
        },
        {
          id: "draft",
          employee_id: "p1",
          start_date: DAY,
          end_date: DAY,
          status: "draft",
        },
      ],
    });
    const result = build(data);
    expect(decision(result, "outside")).toMatchObject({
      value: 1,
      metrics: { confirmed_people: 1, planned_people: 1 },
    });
    expect(data.capacity.totals.available_hours).toBe(72);
    expect(registryCard(result, "planned_vacations")).toMatchObject({
      value: 1,
    });
    expect(registryCard(result, "approved_vacations")).toMatchObject({
      value: 1,
    });
  });

  it("evaluates civil day windows in São Paulo while honoring a vacation's own timezone", () => {
    const data = base({
      from: "2026-10-04",
      to: "2026-10-04",
      schedules: [],
      absences: [],
      vacations: [
        {
          id: "auckland",
          employee_id: "p0",
          start_date: DAY,
          end_date: DAY,
          timezone: "Pacific/Auckland",
          status: "approved",
        },
      ],
      capacity_models: [],
    });
    const result = build(data, { today: "2026-10-04" });
    expect(decision(result, "outside").value).toBe(1);
    expect(decision(result, "outside").rows[0].starts_at).toBe(
      "2026-10-04T11:00:00.000Z",
    );
  });

  it("marks week/next months unknown when the fetched horizon does not contain them", () => {
    const outside = decision(build(), "outside");
    expect(
      outside.metrics.windows.find((row) => row.id === "today")
        .confirmed_people,
    ).toBe(3);
    expect(
      outside.metrics.windows.find((row) => row.id === "week"),
    ).toMatchObject({ confirmed_people: null, state: "unavailable" });
    expect(
      outside.metrics.windows.find((row) => row.id === "months")
        .confirmed_people,
    ).toBeNull();
  });

  it("evaluates 80/60 hours at exact interval boundaries and counts one threatened shift", () => {
    const coverage = decision(build(), "coverage");
    expect(coverage).toMatchObject({
      value: 1,
      state: "estimate",
      metrics: { available_hours: 60, scheduled_hours: 80, confirmed_risks: 1 },
    });
    expect(coverage.rows[0]).toMatchObject({
      scheduled_people: 10,
      available_people: 8,
      min_available_people: 7,
      employee_ids: Array.from({ length: 10 }, (_, index) => `p${index}`),
    });
    expect(coverage.rows[0].shortage_intervals).toEqual([
      {
        starts_at: "2026-10-05T09:00:00.000Z",
        ends_at: "2026-10-05T13:00:00.000Z",
        available_people: 7,
        min_staff: 8,
        missing_skill_ids: [],
      },
    ]);
    expect(
      decision(
        build(base({ capacity_models: [model({ min_staff: 7 })] })),
        "coverage",
      ).value,
    ).toBe(0);
  });

  it("multiple physical units do not duplicate people, hours or threatened shifts", () => {
    const data = base();
    data.capacity.rows.push({
      ...data.capacity.rows[0],
      id: "other-unit",
      unit: "meters",
    });
    const coverage = decision(build(data), "coverage");
    expect(coverage.value).toBe(1);
    expect(coverage.rows).toHaveLength(1);
    expect(coverage.metrics.available_hours).toBe(60);
    expect(coverage.rows[0].scheduled_people).toBe(10);
  });

  it.each(["model", "minimum", "break", "overlap"])(
    "unknown %s cannot be presented as complete coverage",
    (kind) => {
      const data = base();
      if (kind === "model") data.capacity_models = [];
      if (kind === "minimum") data.capacity_models[0].min_staff = null;
      if (kind === "break") {
        data.schedules[0].break_minutes = 30;
        data.vacations = [];
      }
      if (kind === "overlap")
        data.schedules.push(
          schedule("p3", DAY, {
            id: "overlap",
            cell_id: "edge",
            cell_name: "Bordo",
          }),
        );
      const coverage = decision(build(data), "coverage");
      expect(coverage.value).toBeNull();
      expect(coverage.state).toBe("unavailable");
      if (["break", "overlap"].includes(kind))
        expect(
          coverage.rows.find((row) => row.cell_id === "cut").risk,
        ).toBeNull();
    },
  );

  it("requires an available, validated substitute on the same exact work interval", () => {
    const data = base({
      skills: [{ id: "critical-cut", name: "Operação crítica" }],
      employee_skills: [skill("p0"), skill("p2")],
      capacity_models: [model({ required_skill_ids: ["critical-cut"] })],
    });
    const result = build(data);
    const risk = decision(result, "indispensable_skill");
    expect(risk.gaps).toEqual([]);
    expect(risk.value).toBe(1);
    expect(risk.rows[0]).toMatchObject({
      risk_kind: "uncovered",
      holder_ids: ["p0", "p2"],
      available_holder_ids: [],
    });
    expect(risk.rows.at(-1)).toMatchObject({
      risk_kind: "single_holder",
      available_holder_ids: ["p2"],
    });
    data.employee_skills.push(skill("p3"));
    const withSubstitute = decision(build(data), "indispensable_skill");
    expect(
      withSubstitute.rows.some((row) => row.risk_kind === "uncovered"),
    ).toBe(false);
    expect(withSubstitute.rows.at(-1).ends_at).toBe("2026-10-05T13:00:00.000Z");
  });

  it("does not infer a substitute from another cell or an unvalidated qualification", () => {
    const data = base({
      skills: [{ id: "critical-cut", name: "Operação crítica" }],
      employee_skills: [
        skill("p0"),
        skill("p3", { validation_status: "pending" }),
        skill("p9"),
      ],
      capacity_models: [model({ required_skill_ids: ["critical-cut"] })],
    });
    data.schedules = data.schedules.map((row) =>
      row.employee_id === "p9"
        ? { ...row, cell_id: "edge", cell_name: "Bordo" }
        : row,
    );
    data.capacity.rows = data.capacity.rows.filter(
      (row) => row.cell_id === "cut",
    );
    const risk = decision(
      build(data, {
        filters: { from: DAY, to: DAY, cells: ["Corte"], shifts: ["1"] },
      }),
      "indispensable_skill",
    );
    expect(risk.rows.every((row) => row.risk_kind === "uncovered")).toBe(true);
    expect(
      risk.rows.every(
        (row) =>
          !row.available_holder_ids.includes("p3") &&
          !row.available_holder_ids.includes("p9"),
      ),
    ).toBe(true);
  });

  it("a missing skill catalog or invalid validated skill date stays unknown", () => {
    const data = base({
      skills: [],
      employee_skills: [skill("p3")],
      capacity_models: [model({ required_skill_ids: ["critical-cut"] })],
    });
    expect(decision(build(data), "indispensable_skill")).toMatchObject({
      state: "unavailable",
      value: null,
    });
    data.skills = [{ id: "critical-cut", name: "Operação crítica" }];
    data.employee_skills[0].valid_until = "invalid";
    expect(() => build(data)).not.toThrow();
    expect(decision(build(data), "indispensable_skill").value).toBeNull();
  });

  it("preserves repeated cell/shift filters and excludes explicit foreign-sector data", () => {
    const data = base();
    data.employees.push({
      id: "foreign-person",
      name: "FOREIGN PRIVATE",
      sector_id: "synthetic-cs",
    });
    data.vacations.push({
      id: "foreign-vacation",
      sector_id: "synthetic-cs",
      employee_id: "foreign-person",
      start_date: DAY,
      end_date: DAY,
      status: "approved",
    });
    const result = build(data, {
      filters: {
        from: DAY,
        to: DAY,
        cells: ["Corte", "Bordo"],
        shifts: ["1", "2º Turno"],
      },
      sources: sources({
        comparison: source(
          [{ date: DAY, cell: "FOREIGN PRIVATE", sector_id: "synthetic-cs" }],
          { sector_id: "synthetic-cs" },
        ),
      }),
    });
    expect(result.metadata.cells).toEqual(["Corte", "Bordo"]);
    expect(result.metadata.shifts).toEqual(["1º Turno", "2º Turno"]);
    expect(JSON.stringify(result)).not.toContain("FOREIGN PRIVATE");
    expect(decision(result, "forecast_actual").value).toBeNull();
  });

  it("registry status counts and details share the same selected interval", () => {
    const vacations = Array.from({ length: 47 }, (_, index) => ({
      id: `draft-${index}`,
      employee_id: `p${index % 10}`,
      start_date: index < 7 ? DAY : "2026-11-01",
      end_date: index < 7 ? DAY : "2026-11-10",
      status: "draft",
    }));
    vacations.push({
      id: "completed",
      employee_id: "p0",
      start_date: DAY,
      end_date: DAY,
      status: "completed",
    });
    const result = build(base({ vacations }));
    expect(registryCard(result, "planned_vacations")).toMatchObject({
      value: 7,
    });
    expect(registryCard(result, "planned_vacations").rows).toHaveLength(7);
    expect(registryCard(result, "approved_vacations").value).toBe(0);
    expect(registryCard(result, "completed_vacations").value).toBe(1);
    expect(result.registry.statusCounts).toMatchObject({
      draft: 7,
      approved: 0,
      completed: 1,
    });
  });

  it("operational access cannot reveal planned records, legal balances or private fields", () => {
    const data = base();
    data.permissions.manage_hr_records = false;
    data.vacations.push({
      id: "secret-draft",
      employee_id: "p3",
      start_date: DAY,
      end_date: DAY,
      status: "draft",
      source: "PRIVATE SOURCE",
    });
    data.absences[0].reason = "PRIVATE MEDICAL REASON";
    data.employees[0].corporate_id = "PRIVATE CORPORATE ID";
    const result = build(data);
    expect(registryCard(result, "planned_vacations").value).toBeNull();
    expect(registryCard(result, "pending_validation").value).toBeNull();
    expect(registryCard(result, "approved_vacations").value).toBe(2);
    expect(decision(result, "concession_limit").rows).toEqual([]);
    for (const text of [
      "PRIVATE SOURCE",
      "PRIVATE MEDICAL REASON",
      "PRIVATE CORPORATE ID",
      "secret-draft",
    ])
      expect(JSON.stringify(result)).not.toContain(text);
  });

  it("takes concession dates and balances only from homologated validated references", () => {
    const data = base({
      employments: [
        {
          id: "employment",
          employee_id: "p0",
          admission_date: "2024-01-02",
          validation_status: "validated",
          regime: "clt",
          rules_version: "validated-rule",
        },
      ],
      vacation_periods: [
        {
          id: "period",
          employee_id: "p0",
          employment_id: "employment",
          acquisition_start: "2024-01-02",
          acquisition_end: "2025-01-01",
          concession_end: "2026-10-25",
          entitlement_days: 30,
          available_days: 10,
          reserved_days: 5,
          source: "Synthetic official reference",
          rules_version: "validated-rule",
          validation_status: "validated",
          legal_context_complete: true,
        },
      ],
    });
    expect(decision(build(data), "concession_limit")).toMatchObject({
      value: 1,
      state: "measurement",
      rows: [
        {
          id: "period",
          available_days: 10,
          reserved_days: 5,
          days_until_deadline: 20,
          risk: true,
        },
      ],
    });
    data.config.balances_homologated = false;
    expect(decision(build(data), "concession_limit").value).toBeNull();
    data.config.balances_homologated = true;
    data.vacation_periods[0].available_days = null;
    expect(
      decision(build(data), "concession_limit").rows[0].available_days,
    ).toBeNull();
    data.vacation_periods[0].available_days = 0;
    data.vacation_periods[0].reserved_days = 0;
    expect(decision(build(data), "concession_limit").value).toBe(0);
    data.vacation_periods[0].legal_context_complete = false;
    expect(decision(build(data), "concession_limit").value).toBeNull();
  });

  it("exposure uses published tasks and a shared cell capacity only once", () => {
    const data = base({ capacity_models: [model({ min_staff: 1 })] });
    const tasks = [300, 400].map((quantity, index) => ({
      id: `task-${index}`,
      orderId: `order-${index}`,
      snapshot_token: "synthetic-origin",
      date: DAY,
      machineId: `station-${index}`,
      cell_id: "cut",
      cell: "Corte",
      shift: "1",
      stage: "cut",
      unit: "pieces",
      quantity,
      sequence: 1,
      revision_status: "published",
      plan_id: `plan-${index}`,
      revision_id: `revision-${index}`,
      revision_number: index + 1,
      source_batch_id: `batch-${index}`,
    }));
    const stations = tasks.map((row) => ({
      id: row.machineId,
      cell_id: "cut",
      cell_name: "Corte",
      metric_unit: "pieces",
      stage_code: "cut",
      shifts: ["1"],
      active: true,
    }));
    const result = build(data, {
      sources: sources({
        pcp: source(tasks, {
          stations,
          draftTasks: [
            {
              ...tasks[0],
              id: "draft-only",
              quantity: 9999,
              revision_status: "draft",
            },
          ],
        }),
        comparison: source([], { gaps: ["Sem apontamentos na data"] }),
      }),
    });
    const exposure = decision(result, "exposed_plan");
    expect(exposure).toMatchObject({
      value: 1,
      state: "estimate",
      metrics: { published_tasks: 2, pcp_task_risks: 2 },
    });
    expect(exposure.rows.find((row) => row.kind === "pcp")).toMatchObject({
      quantity: 700,
      estimated_capacity: 600,
      gap: 100,
      task_ids: ["task-0", "task-1"],
    });
    expect(JSON.stringify(exposure)).not.toContain("draft-only");
    expect(exposure.rows.find((row) => row.kind === "pcp").source_refs).toEqual(
      [0, 1].map((index) => ({
        plan_id: `plan-${index}`,
        revision_id: `revision-${index}`,
        revision_number: index + 1,
        source_batch_id: `batch-${index}`,
      })),
    );
  });

  it("a failed production or PCP source leaves the overall exposure unknown while retaining known goal risk", () => {
    const data = base({ capacity_models: [model({ min_staff: 1 })] });
    const result = build(data, {
      sources: sources({
        pcp: source([], {
          state: "unavailable",
          complete: false,
          issue: { code: "READ_FAILED", message: "synthetic read error" },
        }),
      }),
    });
    expect(decision(result, "exposed_plan")).toMatchObject({
      value: null,
      state: "unavailable",
      metrics: { goal_risks: 1 },
    });
    expect(decision(result, "exposed_plan").rows[0]).toMatchObject({
      risk: true,
      quantity: 750,
      estimated_capacity: 600,
    });
    expect(decision(result, "exposed_plan").gaps).toContain(
      "synthetic read error",
    );
  });

  it.each([0, 1])(
    "measurementPending=%i uses observed evidence and never converts absent data to zero",
    (pending) => {
      const data = base({ capacity_models: [model({ min_staff: 1 })] });
      const row = {
        date: DAY,
        cell_id: "cut",
        cell: "Corte",
        shift: "1",
        metric_unit: "pieces",
        produced: 0,
        count: pending ? 1 : 0,
        measurementPending: pending,
        observed: true,
        hasProduction: true,
      };
      const result = build(data, {
        today: "2026-10-06",
        sources: sources({ comparison: source([row]) }),
      });
      expect(decision(result, "forecast_actual").rows[0].produced).toBeNull();
      expect(decision(result, "forecast_actual").value).toBeNull();
    },
  );

  it("an explicitly observed zero is preserved, current day remains partial and future is never measured", () => {
    const data = base({ capacity_models: [model({ min_staff: 1 })] });
    const row = {
      date: DAY,
      cell_id: "cut",
      cell: "Corte",
      shift: "1",
      metric_unit: "pieces",
      produced: 0,
      count: 1,
      measurementPending: 0,
      observed: true,
    };
    const options = { sources: sources({ comparison: source([row]) }) };
    expect(
      decision(
        build(data, { ...options, today: "2026-10-06" }),
        "forecast_actual",
      ).rows[0],
    ).toMatchObject({ produced: 0, difference: -600, comparable: true });
    expect(
      decision(build(data, options), "forecast_actual").rows[0],
    ).toMatchObject({ produced: 0, partial_today: true, comparable: false });
    expect(
      decision(
        build(data, { ...options, today: "2026-10-04" }),
        "forecast_actual",
      ).rows[0].produced,
    ).toBeNull();
  });

  it("a trend needs three closed observed dates in the same cell, shift, resource, unit and model version", () => {
    const dates = ["2026-10-01", "2026-10-02", "2026-10-03"];
    const data = base({
      from: dates[0],
      to: dates[2],
      schedules: [],
      vacations: [],
      absences: [],
      capacity_models: [],
    });
    data.capacity = {
      rows: dates.map((date) => ({
        id: date,
        date,
        cell_id: "cut",
        cell: "Corte",
        shift: "1º Turno",
        machine_id: null,
        unit: "pieces",
        coverage_complete: true,
        estimated_capacity: 100,
        goal: 120,
        model_revision: 4,
        methodology: "people-capacity/1",
      })),
      totals: {},
      incomplete: false,
    };
    const measured = [50, 70, 90].map((produced, index) => ({
      date: dates[index],
      cell_id: "cut",
      cell: "Corte",
      shift: "1",
      metric_unit: "pieces",
      count: 1,
      measurementPending: 0,
      hasProduction: true,
      produced,
    }));
    const options = {
      today: DAY,
      sources: sources({
        comparison: source(measured, { from: dates[0], to: dates[2] }),
        pcp: source([], { from: dates[0], to: dates[2] }),
      }),
    };
    const trend = decision(build(data, options), "forecast_actual");
    expect(trend).toMatchObject({
      value: 1,
      state: "estimate",
      metrics: {
        trends: [
          {
            observations: 3,
            trend: "closer",
            slope_pct_per_day: -20,
            mean_absolute_error_pct: 30,
          },
        ],
      },
    });
    expect(
      trend.rows.every((row) => row.prediction_kind === "reconstructed"),
    ).toBe(true);
    expect(trend.hint).toContain("não é uma previsão arquivada");
    data.capacity.rows[2].unit = "meters";
    measured[2].metric_unit = "meters";
    expect(decision(build(data, options), "forecast_actual").value).toBeNull();
    data.capacity.rows[2].unit = "pieces";
    measured[2].metric_unit = "pieces";
    data.capacity.rows[2].model_revision = 5;
    expect(decision(build(data, options), "forecast_actual").value).toBeNull();
  });

  it("metadata changes with factual revisions and remains independent of names or input order", () => {
    const data = base();
    const original = build(data).metadata.source_revision.reference;
    data.schedules.reverse();
    data.employees[0].name = "A name is not a revision token";
    expect(build(data).metadata.source_revision.reference).toBe(original);
    data.absences[0].revision += 1;
    expect(build(data).metadata.source_revision.reference).not.toBe(original);
  });

  it("canonical goals without a capacity context remain exposed and unknown, never absent", () => {
    const data = base({ schedules: [], capacity_models: [] });
    data.capacity.rows = [];
    const result = build(data, {
      sources: sources({
        comparison: source([
          {
            date: DAY,
            cell: "Corte",
            cell_id: "cut",
            shift: "1",
            metric_unit: "pieces",
            target: 100,
            count: 0,
            measurementPending: 0,
            hasProduction: false,
          },
        ]),
      }),
    });
    expect(decision(result, "exposed_plan")).toMatchObject({
      value: null,
      state: "unavailable",
      rows: [
        { kind: "goal", quantity: 100, estimated_capacity: null, risk: null },
      ],
    });
  });

  it("employee and operator filters constrain records, while team coverage preserves other people's absence", () => {
    const data = base();
    data.employees[0].operator_id = "synthetic-operator";
    for (const focus of [
      { employee: "p0" },
      { operator: "synthetic-operator" },
      { query: "operator=synthetic-operator" },
    ]) {
      const result = build(data, { filters: { from: DAY, to: DAY, ...focus } });
      expect(decision(result, "outside").value).toBe(1);
      expect(registryCard(result, "registered_people")).toMatchObject({
        value: 1,
        rows: [{ employee_id: "p0" }],
      });
      expect(decision(result, "coverage")).toMatchObject({
        value: 1,
        metrics: { scheduled_hours: 80, available_hours: 60 },
      });
    }
  });

  it("the HR query must contain the selected horizon; an annual filter cannot reuse one-day facts", () => {
    const result = build(base(), {
      filters: { from: "2026-10-01", to: "2026-10-31" },
    });
    expect(
      result.cards.every(
        (row) => row.value === null && row.state === "unavailable",
      ),
    ).toBe(true);
    expect(decision(result, "outside").gaps).toContain(
      "A consulta de pessoas não cobre o período selecionado.",
    );
  });

  it.each(["unavailable", "incomplete", "invalid_dates"])(
    "comparison rows cannot claim success from a %s source",
    (kind) => {
      const data = base({ capacity_models: [model({ min_staff: 1 })] });
      const comparison = source([
        {
          date: DAY,
          cell: "Corte",
          cell_id: "cut",
          shift: "1",
          metric_unit: "pieces",
          produced: 600,
          count: 1,
          measurementPending: 0,
          observed: true,
        },
      ]);
      if (kind === "unavailable") comparison.state = "unavailable";
      if (kind === "incomplete") comparison.complete = false;
      if (kind === "invalid_dates") {
        comparison.from = "0000-00-00";
        comparison.to = "9999-99-99";
      }
      const forecast = decision(
        build(data, { today: "2026-10-06", sources: sources({ comparison }) }),
        "forecast_actual",
      );
      expect(forecast).toMatchObject({
        value: null,
        state: "unavailable",
        rows: [{ comparable: false, difference: null, attainment_pct: null }],
      });
      expect(forecast.rows[0].gaps.length).toBeGreaterThan(0);
    },
  );

  it("future open leave is a projection, not a malformed interval ending at today's midnight", () => {
    const data = base({
      absences: [
        {
          id: "future-leave",
          employee_id: "p0",
          status: "confirmed",
          starts_at: "2026-10-06T06:00:00-03:00",
          ends_at: null,
        },
      ],
    });
    const outside = decision(build(data), "outside");
    expect(outside.gaps).toEqual([]);
    expect(outside.value).toBe(2);
  });
});

describe("análise detalhada em um horizonte de 12 meses", () => {
  it("compares a year of goals with capacity without pairwise scans", () => {
    const FROM = "2026-11-01", TO = "2027-10-31", days = [];
    for (let day = new Date(`${FROM}T12:00:00Z`); day <= new Date(`${TO}T12:00:00Z`); day.setUTCDate(day.getUTCDate() + 1)) days.push(day.toISOString().slice(0, 10));
    const capacity = [], production = [];
    for (const date of days) for (const cell of ["Corte", "Bordo", "Embalagem", "Marcenaria"]) for (const shift of ["1º Turno", "2º Turno", "3º Turno"]) {
      capacity.push({ id: `${date}:${cell}:${shift}`, sector_id: SECTOR, date, cell, cell_name: cell, shift, unit: "pieces", goal: 100, estimated_capacity: 90, coverage_complete: true });
      production.push({ sector_id: SECTOR, date, cell, shift, metric_unit: "pieces", target: 100, count: 0, measurementPending: 0 });
    }
    const data = { ...base(), from: FROM, to: TO };
    data.capacity = { rows: capacity };
    const started = performance.now();
    const result = buildPeopleDashboardInsights({ data, filters: { from: FROM, to: TO }, today: "2026-11-07",
      sources: { comparison: source(production, { from: FROM, to: TO }), pcp: source([], { from: FROM, to: TO, stations: [] }) } });
    expect(performance.now() - started).toBeLessThan(3000);
    expect(result.cards).toHaveLength(6);
  });
});
