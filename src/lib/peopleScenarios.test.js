import { describe, it, expect, vi } from "vitest";
vi.mock("@/lib/supabaseClient", () => ({ supabase: {} }));
import {
  simulatePeopleScenario,
  scenarioInputsCurrent,
} from "./peopleScenarios";
const date = "2026-10-05";
const filters = { from: date, to: date };
function fixture() {
  return {
    sector_id: "LSM",
    revision: 10,
    permissions: { manage_schedules: true },
    cells: [{ id: "cut", name: "Corte" }],
    employees: [{ id: "p1" }, { id: "p2" }],
    allocations: [
      {
        id: "a1",
        employee_id: "p1",
        employment_id: "e1",
        sector_id: "LSM",
        cell_id: "cut",
        cell_name: "Corte",
        shift: "1º Turno",
        valid_from: date,
        valid_until: date,
      },
    ],
    schedules: ["p1", "p2"].map((id) => ({
      id: "s" + id,
      employee_id: id,
      sector_id: "LSM",
      cell_id: "cut",
      cell_name: "Corte",
      shift: "1º Turno",
      work_date: date,
      starts_at: date + "T06:00:00-03:00",
      ends_at: date + "T14:00:00-03:00",
      break_minutes: 0,
      break_intervals: [],
      revision: 1,
    })),
    vacations: [
      {
        id: "vac",
        employee_id: "p2",
        start_date: "2026-11-01",
        end_date: "2026-11-01",
        status: "draft",
        revision: 1,
      },
    ],
    absences: [],
    employee_skills: [],
    capacity_models: [
      {
        id: "m",
        cell_id: "cut",
        cell_name: "Corte",
        shift: "1º Turno",
        metric_unit: "pieces",
        model_type: "linear",
        rate_per_labor_hour: 10,
        min_staff: 1,
        valid_from: date,
        validation_status: "validated",
        calibration_source: "synthetic",
        revision: 1,
      },
    ],
    goalContext: {
      goals: [
        {
          id: "g",
          date,
          cell_name: "Corte",
          shift: "1º Turno",
          metric_unit: "pieces",
          target: 150,
          capacity: 200,
        },
      ],
      calendar: [],
    },
  };
}
describe("scenario changes only a forecast copy", () => {
  it("compares each day to its own baseline row rather than the first day", () => {
    const data = fixture();
    const next = "2026-10-06";
    data.schedules.push(
      ...data.schedules.map((row) => ({
        ...row,
        id: row.id + "-next",
        work_date: next,
        starts_at: next + "T06:00:00-03:00",
        ends_at: next + "T10:00:00-03:00",
      })),
    );
    const scenario = simulatePeopleScenario(data, { from: date, to: next }, {});
    expect(scenario.results.rows).toHaveLength(2);
    expect(scenario.results.rows.map((row) => row.estimated_capacity)).toEqual([
      160, 80,
    ]);
    expect(scenario.results.rows.map((row) => row.delta_capacity)).toEqual([
      0, 0,
    ]);
    expect(
      scenario.results.rows.map((row) => row.delta_available_hours),
    ).toEqual([0, 0]);
  });
  it("simulates planned vacation by civil duration and leaves the official record unchanged", () => {
    const data = fixture();
    const before = JSON.stringify(data);
    const result = simulatePeopleScenario(data, filters, {
      vacation_id: "vac",
      proposed_start_date: date,
    });
    expect(result.results.rows[0]).toMatchObject({
      estimated_capacity: 80,
      delta_capacity: -80,
      risk: 70,
    });
    expect(result.results.official_approval).toBe(false);
    expect(JSON.stringify(data)).toBe(before);
  });
  it("calculates exact additional intervals instead of a generic monthly hours discount", () => {
    const data = fixture();
    const result = simulatePeopleScenario(data, filters, {
      additional_schedules: [
        {
          allocation_id: "a1",
          work_date: date,
          starts_at: date + "T14:00:00-03:00",
          ends_at: date + "T18:00:00-03:00",
        },
      ],
    });
    expect(result.results.rows[0]).toMatchObject({
      estimated_capacity: 200,
      delta_available_hours: 4,
      delta_capacity: 40,
    });
    expect(data.schedules).toHaveLength(2);
  });
  it("rejects allocation mismatches and overlapping shifts of the same person", () => {
    expect(() =>
      simulatePeopleScenario(fixture(), filters, {
        additional_schedules: [{ allocation_id: "foreign" }],
      }),
    ).toThrow(/alocação autorizada/);
    expect(() =>
      simulatePeopleScenario(fixture(), filters, {
        additional_schedules: [
          {
            allocation_id: "a1",
            work_date: date,
            starts_at: date + "T12:00:00-03:00",
            ends_at: date + "T16:00:00-03:00",
          },
        ],
      }),
    ).toThrow(/sobrepõe/);
  });
  it("keeps generic overtime unknown, not a false productive forecast", () => {
    const result = simulatePeopleScenario(fixture(), filters, {
      extra_hours: 20,
    });
    expect(result.results.incomplete).toBe(true);
    expect(result.results.rows[0].estimated_capacity).toBeNull();
    expect(result.results.rows[0].risk).toBeNull();
    expect(result.results.by_cell_unit).toEqual([]);
  });
  it("invalidates scenarios after roster, goals, calendar or filter changes", () => {
    const data = fixture();
    const scenario = simulatePeopleScenario(data, filters, {});
    expect(scenarioInputsCurrent(scenario, data, filters)).toBe(true);
    expect(
      scenarioInputsCurrent(scenario, data, { ...filters, to: "2026-10-06" }),
    ).toBe(false);
    data.goalContext.goals[0].target = 200;
    expect(scenarioInputsCurrent(scenario, data, filters)).toBe(false);
    const current = fixture();
    current.schedules[0].revision = 2;
    expect(scenarioInputsCurrent(scenario, current, filters)).toBe(false);
  });
  it("never gives a technical administrator an implicit planning permission", () => {
    const data = fixture();
    data.permissions = {};
    expect(() => simulatePeopleScenario(data, filters, {})).toThrow(
      /autorização/,
    );
  });
});
