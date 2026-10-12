import { describe, expect, it } from "vitest";
import {
  inputInstant,
  localInstantInput,
  civilDate,
  fmtNumber,
  employmentMatches,
  calendarEvents,
  eventsForDay,
  personForEmployment,
} from "./peoplePresentation";
describe("people presentation boundaries", () => {
  it("keeps employee UUID filtering without exposing private employment records", () => {
    const operational = { employments: [] };
    const filters = { employee: "person-a", cells: [], shifts: [] };
    expect(employmentMatches(operational, "private-contract", filters, { employee_id: "person-a" })).toBe(true);
    expect(employmentMatches(operational, "private-contract", filters, { employee_id: "person-b" })).toBe(false);
    expect(employmentMatches(operational, "private-contract", filters)).toBe(false);
    const linked = { ...operational, employees: [{ id: "person-a", operator_id: "operator-a" }] };
    expect(employmentMatches(linked, "private-contract", { operator: "operator-a" }, { employee_id: "person-a" })).toBe(true);
    expect(employmentMatches(linked, "private-contract", { operator: "operator-b" }, { employee_id: "person-a" })).toBe(false);
  });
  it("preserves unknown and zero without inventing entitlements or capacity", () => {
    expect(fmtNumber(null)).toBe("—");
    expect(fmtNumber(undefined)).toBe("—");
    expect(fmtNumber(0)).toBe("0");
    expect(civilDate(null)).toBe("Pendente");
  });
  it("converts named business-zone time and rejects historical DST gaps", () => {
    expect(inputInstant("2026-10-05T06:30")).toBe("2026-10-05T09:30:00.000Z");
    expect(localInstantInput("2026-10-05T09:30:00Z")).toBe("2026-10-05T06:30");
    expect(() => inputInstant("2018-11-04T00:30")).toThrow();
  });
  it("applies historical cell allocation intervals rather than current authorizations", () => {
    const data = {
      allocations: [
        {
          employment_id: "contract",
          cell_name: "Corte",
          shift: "1º Turno",
          valid_from: "2025-01-01",
          valid_until: "2025-12-31",
        },
      ],
    };
    expect(
      employmentMatches(data, "contract", {
        cell: "Corte",
        shift: "",
        from: "2026-10-01",
        to: "2026-10-31",
      }),
    ).toBe(false);
    expect(
      employmentMatches(data, "contract", {
        cell: "Corte",
        shift: "",
        from: "2025-10-01",
        to: "2025-10-31",
      }),
    ).toBe(true);
  });
  it("does not extend an absence past its exclusive midnight end in the civil calendar", () => {
    const events = calendarEvents({
      absences: [
        {
          id: "absence",
          employment_id: "contract",
          starts_at: "2026-10-05T03:00:00Z",
          ends_at: "2026-10-06T03:00:00Z",
          status: "confirmed",
        },
      ],
    });
    expect(eventsForDay(events, "2026-10-05")).toHaveLength(1);
    expect(eventsForDay(events, "2026-10-06")).toHaveLength(0);
  });
  it("uses the authorized employee UUID when private employment details are absent", () => {
    const data = {
      employees: [{ id: "authorized", name: "Ana Silva" }],
      vacations: [
        {
          id: "vacation",
          employee_id: "authorized",
          employment_id: "private",
          start_date: "2026-10-05",
          end_date: "2026-10-09",
          status: "approved",
        },
      ],
    };
    expect(personForEmployment(data, "private", "authorized").name).toBe(
      "Ana Silva",
    );
    expect(calendarEvents(data)[0]).toMatchObject({
      employee_id: "authorized",
      name: "Ana Silva",
    });
    expect(personForEmployment(data, "private", "not-authorized").name).toBe(
      "Colaborador indisponível",
    );
  });
});
