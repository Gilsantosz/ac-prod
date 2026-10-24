import { describe, expect, it, vi } from "vitest";
vi.mock("@/lib/supabaseClient", () => ({ supabase: {} }));
import { buildPeopleCapacitySnapshot } from "./peopleCapacitySnapshot";
import { analyzeGoalProgress } from "./goalProgress";

const sector = "lsm";
const date = "2026-10-05";
const cells = [
  { id: "corte", name: "Corte" },
  { id: "embalagem", name: "Embalagem" },
  { id: "bordo", name: "Bordo" },
];
const schedule = (employeeId, overrides = {}) => ({
  id: "s-" + employeeId,
  sector_id: sector,
  employee_id: employeeId,
  cell_id: "corte",
  cell_name: "Corte",
  shift: "1",
  work_date: date,
  starts_at: date + "T06:00:00-03:00",
  ends_at: date + "T14:00:00-03:00",
  break_minutes: 0,
  break_intervals: [],
  ...overrides,
});
const model = (overrides = {}) => ({
  id: "model-corte",
  sector_id: sector,
  cell_id: "corte",
  cell_name: "Corte",
  shift: "1",
  metric_unit: "peças",
  model_type: "linear",
  rate_per_labor_hour: "10",
  min_staff: 1,
  nominal_capacity: "1000",
  required_skill_ids: [],
  valid_from: "2026-07-01",
  valid_until: null,
  validation_status: "validated",
  calibration_source: "Estudo sintético",
  revision: 3,
  ...overrides,
});
const goals = (overrides = {}) => ({
  goals: [
    {
      id: "goal-corte",
      date: "2026-07-01",
      cell_name: "Corte",
      shift: "1º Turno",
      metric_unit: "pieces",
      target: "750",
      capacity: "1000",
      ...overrides,
    },
  ],
  calendar: [],
});
function base() {
  return {
    sector_id: sector,
    timezone: "America/Sao_Paulo",
    cells,
    employees: Array.from({ length: 10 }, (_, index) => ({ id: "p" + index })),
    schedules: Array.from({ length: 10 }, (_, index) => schedule("p" + index)),
    allocations: [],
    absences: [
      {
        employee_id: "p2",
        type: "falta_parcial",
        starts_at: date + "T06:00:00-03:00",
        ends_at: date + "T10:00:00-03:00",
        status: "confirmed",
      },
    ],
    vacations: [
      {
        employee_id: "p0",
        start_date: date,
        end_date: date,
        status: "approved",
      },
      {
        employee_id: "p1",
        start_date: date,
        end_date: date,
        status: "approved",
      },
    ],
    employee_skills: [],
    capacity_models: [model()],
  };
}
const snapshot = (data = base(), options = {}) =>
  buildPeopleCapacitySnapshot(data, {
    from: date,
    to: date,
    goalContext: goals(),
    ...options,
  });

describe("projeção RH com DTO real e motor canônico de metas", () => {
  const manual = extra => ({ source: 'manual_daily_report', employee_id: 'p2', type: 'falta', interval_basis: 'work_date', cell_name: 'Corte', shift: '1º Turno', started_on: date, ended_on: '2026-10-06', status: 'confirmed', ...extra });
  it('counts a manual day against its schedule and unions a duplicate HR interval', () => {
    const data = base();
    data.absences.push(manual());
    expect(snapshot(data).totals.absence_hours).toBe(8);
    expect(snapshot(data).totals.available_hours).toBe(56);
  });
  it.each([{ employee_id: null }, { interval_basis: 'reported_hours', reported_hours: 2 }])('does not turn an unresolved manual fact into zero absence or available hours: %o', extra => {
    const data = base(); data.absences = [manual(extra)];
    expect(snapshot(data).totals.available_hours).toBeNull();
    expect(snapshot(data).totals.absence_hours).toBeNull();
    expect(snapshot(data).rows[0].issues.some(issue => issue.includes('relatório manual'))).toBe(true);
  });
  it('includes an internally confirmed control period in projected hours and excludes a draft plan', () => {
    const data = base();
    data.vacations = [{ employee_id: 'p0', start_date: date, end_date: date, status: 'draft', control_confirmed: true }];
    expect(snapshot(data).totals.vacation_hours).toBe(8);
    data.vacations[0].control_confirmed = false;
    expect(snapshot(data).totals.vacation_hours).toBe(0);
  });
  it.each([
    ["Pacific/Auckland", 66, 10],
    ["Pacific/Honolulu", 61, 15],
  ])(
    "interpreta gozo no fuso civil de cada DTO %s, preservando a jornada de Brasília",
    (timezone, available, vacationHours) => {
      const data = base();
      data.vacations[0].timezone = timezone;
      const result = snapshot(data);
      expect(result.totals.available_hours).toBe(available);
      expect(result.totals.vacation_hours).toBe(vacationHours);
      expect(result.rows[0].estimated_capacity).toBe(available * 10);
      expect(result.rows[0].availability_complete).toBe(true);
    },
  );
  it("80/60h e 800/600 peças com meta750 mantém disponibilidade e valores originais", () => {
    const result = snapshot();
    expect(result.rows).toHaveLength(1);
    expect(result.rows[0]).toMatchObject({
      shift: "1º Turno",
      unit: "pieces",
      scheduled_people: 10,
      available_people: 8,
      scheduled_hours: 80,
      available_hours: 60,
      vacation_hours: 16,
      absence_hours: 4,
      nominal_capacity: 1000,
      base_capacity: 800,
      estimated_capacity: 600,
      goal: 750,
      risk: 150,
      estimated_impact: 200,
      coverage_complete: true,
      model_revision: 3,
    });
    expect(result.totals).toMatchObject({
      scheduled_hours: 80,
      available_hours: 60,
      vacation_hours: 16,
      absence_hours: 4,
      absenteeism_pct: 6.25,
      estimated_capacity: null,
      goal: null,
    });
    expect(result.incomplete).toBe(false);
  });
  it("modelo ausente não transforma nominal em taxa nem apaga horas conhecidas", () => {
    const data = base();
    data.capacity_models = [];
    const result = snapshot(data);
    expect(result.rows[0]).toMatchObject({
      available_hours: 60,
      scheduled_hours: 80,
      nominal_capacity: 1000,
      estimated_capacity: null,
      base_capacity: null,
      availability_complete: true,
      coverage_complete: false,
    });
    expect(result.totals.available_hours).toBe(60);
    expect(result.incomplete).toBe(true);
  });
  it("sem unidade conhecida não inventa pieces por fallback", () => {
    const data = base();
    data.capacity_models = [];
    const result = snapshot(data, { goalContext: { goals: [], calendar: [] } });
    expect(result.rows[0]).toMatchObject({
      unit: null,
      estimated_capacity: null,
      goal: null,
      available_hours: 60,
    });
    data.capacity_models = [model({ metric_unit: "kg" })];
    const malformed = snapshot(data, {
      goalContext: { goals: [], calendar: [] },
    });
    expect(
      malformed.rows.every(
        (row) => row.unit === null && row.estimated_capacity === null,
      ),
    ).toBe(true);
  });
  it("pendência de modelo preserva horas e calibração nunca é presumida", () => {
    const data = base();
    data.capacity_models = [
      model({ validation_status: "pending", rate_per_labor_hour: null }),
    ];
    expect(snapshot(data).rows[0]).toMatchObject({
      available_hours: 60,
      estimated_capacity: null,
      coverage_complete: false,
    });
    expect(snapshot(data).totals.available_hours).toBe(60);
  });
  it("meta histórica usa última revisão, mudança de unidade e calendário do motor do painel", () => {
    const data = base();
    data.capacity_models = [model({ metric_unit: "meters" })];
    const context = {
      goals: [
        ...goals().goals,
        {
          id: "new",
          date: "2026-10-01",
          cell_name: "Corte",
          shift: "1º Turno",
          metric_unit: "meters",
          target: 900,
          capacity: 1200,
        },
      ],
      calendar: [],
    };
    const canonical = analyzeGoalProgress(
      [],
      {
        ...context,
        goals: context.goals.map((row) => ({ ...row, sector_id: sector })),
      },
      {
        period: { from: date, to: date },
        cellNames: cells.map((row) => row.name),
        filters: { sector_id: sector },
      },
    );
    const result = snapshot(data, { goalContext: context });
    expect(result.rows).toHaveLength(1);
    expect(result.rows[0].goal).toBe(canonical.goalBuckets[0].target);
    expect(result.rows[0].unit).toBe("meters");
    expect(result.rows[0].goal).toBe(900);
    const stopped = snapshot(data, {
      goalContext: {
        ...context,
        calendar: [{ date, cell: "Corte", shift: "1", is_workday: false }],
      },
    });
    expect(stopped.rows[0].goal).toBeNull();
    expect(stopped.rows[0].available_hours).toBe(60);
  });
  it("metas de outro setor com mesma célula/turno nunca sobrescrevem o contexto", () => {
    const context = goals();
    context.goals.push({
      ...context.goals[0],
      id: "cs-foreign",
      date: "2026-10-04",
      sector_id: "cs",
      target: 999999,
    });
    expect(snapshot(base(), { goalContext: context }).rows[0].goal).toBe(750);
    const calendar = [
      { sector_id: "cs", date, cell: "Corte", shift: "1", is_workday: false },
    ];
    expect(
      snapshot(base(), { goalContext: { ...context, calendar } }).rows[0].goal,
    ).toBe(750);
  });
  it("erro na fonte de metas suspende meta, sem converter falta de fonte emzero", () => {
    const result = snapshot(base(), { goalError: "Metas indisponíveis" });
    expect(result.rows[0]).toMatchObject({
      goal: null,
      estimated_capacity: 600,
      available_hours: 60,
    });
    expect(result.issues).toContain("Metas indisponíveis");
    expect(result.incomplete).toBe(true);
  });
});

describe("jornada canônica, pausas, datas e alocação", () => {
  it("break_minutes sem posição de pausa deixa horas/forecast incompletos", () => {
    const data = base();
    data.schedules[0].break_minutes = 60;
    const result = snapshot(data);
    expect(result.rows[0]).toMatchObject({
      available_hours: null,
      scheduled_hours: null,
      estimated_capacity: null,
      availability_complete: false,
    });
    expect(result.totals.available_hours).toBeNull();
    expect(result.rows[0].issues.join(" ")).toMatch(/horários das pausas/);
  });
  it("pausa DTO starts_at/ends_at intersecta ausência parcial e não se soma duas vezes", () => {
    const data = base();
    data.schedules = [
      schedule("p2", {
        break_minutes: 60,
        break_intervals: [
          {
            starts_at: date + "T09:00:00-03:00",
            ends_at: date + "T10:00:00-03:00",
          },
        ],
      }),
    ];
    const result = snapshot(data);
    expect(result.rows[0]).toMatchObject({
      scheduled_hours: 7,
      absence_hours: 3,
      available_hours: 4,
      estimated_capacity: 40,
      coverage_complete: true,
    });
  });
  it("pausas com duração divergente ou fora da escala nunca parecemhorasválidas", () => {
    const data = base();
    data.schedules[0] = schedule("p0", {
      break_minutes: 60,
      break_intervals: [
        {
          starts_at: date + "T09:00:00-03:00",
          ends_at: date + "T09:30:00-03:00",
        },
      ],
    });
    expect(snapshot(data).totals.available_hours).toBeNull();
    data.schedules[0].break_intervals = [
      {
        starts_at: date + "T05:00:00-03:00",
        ends_at: date + "T06:00:00-03:00",
      },
    ];
    expect(snapshot(data).rows[0].issues.join(" ")).toMatch(/fora da jornada/);
  });
  it("alocação termina antes de to mas esteve vigente no intervalo e sem escala épendente", () => {
    const data = base();
    data.allocations.push({
      employee_id: "p-missing",
      cell_name: "Corte",
      shift: "1",
      valid_from: "2026-10-05",
      valid_until: "2026-10-06",
    });
    const result = snapshot(data, { to: "2026-10-10" });
    expect(result.totals.available_hours).toBeNull();
    expect(result.issues.join(" ")).toMatch(/alocados sem jornada/);
    expect(result.rows[0].estimated_capacity).toBeNull();
  });
  it("turno noturno pertence à data operacional inteira, férias acabam no fim civil", () => {
    const data = base();
    data.schedules = [
      schedule("p0", {
        starts_at: date + "T22:00:00-03:00",
        ends_at: "2026-10-06T06:00:00-03:00",
      }),
    ];
    data.absences = [];
    const result = snapshot(data);
    expect(result.rows[0]).toMatchObject({
      scheduled_hours: 8,
      vacation_hours: 2,
      available_hours: 6,
      estimated_capacity: 60,
    });
    expect(result.projection_horizon.ends_at).toBe("2026-10-06T09:00:00.000Z");
  });
  it("afastamento aberto é projeção por horizonte declarado e retorno fechado recalcula", () => {
    const data = base();
    data.schedules = [schedule("p2")];
    data.absences = [
      {
        employee_id: "p2",
        type: "afastamento",
        starts_at: date + "T06:00:00-03:00",
        ends_at: null,
        status: "confirmed",
      },
    ];
    expect(snapshot(data).rows[0]).toMatchObject({
      leave_hours: 8,
      available_hours: 0,
      absence_hours: 0,
      projected: true,
    });
    data.absences[0].ends_at = date + "T10:00:00-03:00";
    data.absences[0].status = "closed";
    expect(snapshot(data).rows[0]).toMatchObject({
      leave_hours: 4,
      available_hours: 4,
      projected: false,
    });
  });
  it("projeção operacional não classifica motivo oculto como falta nem divulga métrica de RH", () => {
    const data = base();
    data.permissions = { manage_hr_records: false };
    data.absences[0].type = "ausencia";
    const result = snapshot(data);
    expect(result.totals).toMatchObject({
      available_hours: 60,
      unavailable_hours: 20,
      vacation_hours: 16,
      absence_hours: null,
      leave_hours: null,
      absenteeism_pct: null,
    });
    expect(result.rows[0]).toMatchObject({
      estimated_capacity: 600,
      available_hours: 60,
      unavailable_hours: 20,
      absence_hours: null,
      leave_hours: null,
    });
  });
  it("resource deriva de allocation_id vigente e a meta da célula não duplica por máquina", () => {
    const data = base();
    data.schedules = [schedule("p2", { allocation_id: "a-p2" })];
    data.absences = [];
    data.allocations = [
      {
        id: "a-p2",
        employee_id: "p2",
        cell_id: "corte",
        cell_name: "Corte",
        shift: "1",
        valid_from: "2026-07-01",
        machine_id: "machine-1",
      },
    ];
    data.capacity_models = [model({ machine_id: "machine-1" })];
    const result = snapshot(data);
    expect(
      result.rows.find((row) => row.machine_id === "machine-1"),
    ).toMatchObject({ scheduled_hours: 8, estimated_capacity: 80, goal: null });
    expect(result.rows.filter((row) => row.goal === 750)).toHaveLength(1);
    expect(result.totals.available_hours).toBe(8);
  });
  it("escala com vínculo antigo ou de outra célula não adquire recurso implicitamente", () => {
    const data = base();
    data.schedules[0].allocation_id = "mismatched";
    data.allocations = [
      {
        id: "mismatched",
        employee_id: "p0",
        cell_id: "embalagem",
        cell_name: "Embalagem",
        shift: "1",
        valid_from: date,
        machine_id: "machine-other",
      },
    ];
    const result = snapshot(data);
    expect(result.rows[0].estimated_capacity).toBeNull();
    expect(result.rows[0].issues.join(" ")).toMatch(/Vínculo de alocação/);
  });
});

describe("unidades, recursos e filtros sem somar saída serial", () => {
  it("Corte e Embalagem em peças continuam linhas separadas sem total físico de unidade", () => {
    const data = base();
    data.schedules.push(
      schedule("other", { cell_id: "embalagem", cell_name: "Embalagem" }),
    );
    data.capacity_models.push(
      model({ id: "m-emb", cell_id: "embalagem", cell_name: "Embalagem" }),
    );
    const result = snapshot(data);
    expect(result.by_unit).toEqual([]);
    expect(result.by_cell_unit.map((row) => [row.cell, row.unit])).toEqual([
      ["Corte", "pieces"],
      ["Embalagem", "pieces"],
    ]);
    expect(
      result.by_cell_unit.every((row) => !("estimated_capacity" in row)),
    ).toBe(true);
    expect(result.totals.estimated_capacity).toBeNull();
  });
  it("modelos de unidades distintas não compartilham horas físicas ou colidem na chave", () => {
    const data = base();
    data.capacity_models.push(model({ id: "m-metros", metric_unit: "meters" }));
    const result = snapshot(data);
    expect(new Set(result.rows.map((row) => row.id)).size).toBe(
      result.rows.length,
    );
    expect(
      result.rows
        .filter((row) => row.unit)
        .map((row) => row.unit)
        .sort(),
    ).toEqual(["meters", "pieces"]);
    expect(result.rows.every((row) => row.estimated_capacity === null)).toBe(
      true,
    );
    expect(result.totals.available_hours).toBe(60);
  });
  it("filtro de célula/turno altera linhas e horas com o mesmo recorte", () => {
    const data = base();
    data.schedules.push(
      schedule("other", {
        cell_id: "embalagem",
        cell_name: "Embalagem",
        shift: "2",
      }),
    );
    data.capacity_models.push(
      model({
        id: "m-emb",
        cell_id: "embalagem",
        cell_name: "Embalagem",
        shift: "2",
      }),
    );
    const result = snapshot(data, { cell: "Embalagem", shift: "2º Turno" });
    expect(result.rows).toHaveLength(1);
    expect(result.rows[0]).toMatchObject({
      cell: "Embalagem",
      shift: "2º Turno",
      available_hours: 8,
    });
    expect(result.totals).toMatchObject({
      scheduled_people: 1,
      available_hours: 8,
      vacation_hours: 0,
    });
    expect(
      snapshot(data, { cells: ["Corte"], shifts: ["1"] }).totals
        .available_hours,
    ).toBe(60);
  });
  it("filtro de uma célula não esconde a dupla alocação da mesma pessoa", () => {
    const data = base();
    data.schedules.push(
      schedule("p2", {
        id: "overlap",
        cell_id: "embalagem",
        cell_name: "Embalagem",
      }),
    );
    const result = snapshot(data, { cell: "Corte" });
    expect(result.rows[0].coverage_complete).toBe(false);
    expect(result.rows[0].available_hours).toBeNull();
    expect(result.totals.available_hours).toBeNull();
  });
  it("curva DTO e validação de competência vigente têm efeitos de produção verificáveis", () => {
    const data = base();
    data.schedules = [schedule("p2")];
    data.absences = [];
    data.capacity_models = [
      model({
        model_type: "team_curve",
        team_curve: [{ staff: 1, capacity: 100 }],
        required_skill_ids: ["cnc"],
      }),
    ];
    data.employee_skills = [
      {
        employee_id: "p2",
        skill_id: "cnc",
        valid_from: "2026-07-01",
        valid_until: "2026-10-05",
        validated_by: "rh",
        validation_status: "pending",
      },
    ];
    expect(snapshot(data).rows[0]).toMatchObject({
      estimated_capacity: 0,
      missing_skills: ["cnc"],
    });
    data.employee_skills[0].validation_status = "validated";
    expect(snapshot(data).rows[0].estimated_capacity).toBe(800);
  });
});
