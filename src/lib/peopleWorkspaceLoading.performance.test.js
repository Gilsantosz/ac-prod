import { describe, expect, it, vi } from "vitest";
const state = vi.hoisted(() => ({
  scope: null,
  goals: vi.fn(),
  count: 0,
  computeMs: 0,
}));
vi.mock("@/lib/supabaseClient", () => ({ supabase: {} }));
vi.mock("@/lib/sectorWorkspaceRuntime.mjs", () => ({
  getWorkspaceContext: () => state.scope,
  workspaceError: () => new Error("scope changed"),
}));
vi.mock("@/lib/goalProgress", async (original) => ({
  ...(await original()),
  fetchGoalProgressContext: state.goals,
}));
vi.mock("@/lib/peopleCapacitySnapshot", async (original) => {
  const module = await original();
  return {
    ...module,
    buildPeopleCapacitySnapshot: (...args) => {
      state.count++;
      const start = performance.now();
      const result = module.buildPeopleCapacitySnapshot(...args);
      state.computeMs += performance.now() - start;
      return result;
    },
  };
});
import { fetchPeopleWorkspace } from "./peopleWorkspaceService";
import { buildPeopleCapacitySnapshot } from "./peopleCapacitySnapshot";
const from = "2026-10-01",
  to = "2026-10-30";
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
function fixture() {
  const employees = Array.from({ length: 43 }, (_, i) => ({
    id: `synthetic-person-${i}`,
  }));
  return {
    ...Object.fromEntries(
      [
        "employments",
        "employers",
        "calendars",
        "allocations",
        "skills",
        "employee_skills",
        "vacation_periods",
        "vacations",
        "absences",
        "scenarios",
      ].map((key) => [key, []]),
    ),
    sector_id: "lsm",
    revision: 1,
    config: { pilot_enabled: true },
    permissions: { view_capacity: true },
    employees,
    schedules: employees.flatMap((person) =>
      Array.from({ length: 30 }, (_, i) => {
        const date = `2026-10-${String(i + 1).padStart(2, "0")}`;
        return {
          employee_id: person.id,
          cell_id: "cut",
          cell_name: "Corte",
          shift: "1º Turno",
          work_date: date,
          starts_at: `${date}T06:00:00-03:00`,
          ends_at: `${date}T14:00:00-03:00`,
          break_minutes: 0,
          break_intervals: [],
        };
      }),
    ),
    capacity_models: [
      {
        cell_id: "cut",
        cell_name: "Corte",
        shift: "1º Turno",
        metric_unit: "pieces",
        model_type: "linear",
        rate_per_labor_hour: 10,
        min_staff: 1,
        required_skill_ids: [],
        valid_from: from,
        validation_status: "validated",
        nominal_capacity: 4000,
        calibration_source: "Fixture sintética",
      },
    ],
  };
}

describe("controlled People loading path measurement", () => {
  it("records registration and projection work with 43 people ×30 days, without real requests", async () => {
    state.scope = {
      id: "lsm",
      active: true,
      generation: 1,
      accountId: "account-a",
      cells: [{ id: "cut", name: "Corte" }],
    };
    const rows = fixture();
    const goals = {
      goals: [
        {
          date: from,
          cell_name: "Corte",
          shift: "1º Turno",
          metric_unit: "pieces",
          target: 4000,
          capacity: 4000,
        },
      ],
      calendar: [],
    };
    const runs = [];
    for (let i = 0; i < 3; i++) {
      state.count = 0;
      state.computeMs = 0;
      state.goals.mockReset().mockImplementation(async () => {
        await pause(80);
        return goals;
      });
      const rpc = vi.fn(async () => {
        await pause(20);
        return { data: rows, error: null };
      });
      const start = performance.now();
      const snapshot = await fetchPeopleWorkspace({
        from,
        to,
        client: { rpc },
        capacity: false,
        goals: false,
      });
      const registrationMs = performance.now() - start;
      // The old path projected in service, hook, and Overview. In raw mode only
      // the Overview projection remains; real hooks have separate regression tests.
      if (snapshot.capacity)
        buildPeopleCapacitySnapshot(snapshot, {
          from,
          to,
          goalContext: snapshot.goalContext,
        });
      const final = buildPeopleCapacitySnapshot(snapshot, {
        from,
        to,
        goalContext: goals,
      });
      expect(snapshot.employees).toHaveLength(43);
      expect(rows.schedules).toHaveLength(1290);
      expect(final.totals.scheduled_hours).toBe(10320);
      runs.push({
        registration_ms: registrationMs,
        projection_calls: state.count,
        projection_ms: state.computeMs,
        goal_reads_before_registration: state.goals.mock.calls.length,
        rpc_reads: rpc.mock.calls.length,
      });
    }
    if (process.env.PEOPLE_LOADING_MEASURE_OUTPUT) {
      const { writeFile } = await import("node:fs/promises");
      await writeFile(
        process.env.PEOPLE_LOADING_MEASURE_OUTPUT,
        JSON.stringify(
          {
            fixture: {
              people: 43,
              schedules: 1290,
              days: 30,
              scheduled_hours: 10320,
              rpc_delay_ms: 20,
              goal_delay_ms: 80,
            },
            runs,
          },
          null,
          2,
        ),
      );
    }
    expect(runs.every((run) => run.rpc_reads === 1)).toBe(true);
    expect(runs.every((run) => run.goal_reads_before_registration === 0)).toBe(
      true,
    );
    expect(runs.every((run) => run.projection_calls === 1)).toBe(true);
  }, 20000);
});
