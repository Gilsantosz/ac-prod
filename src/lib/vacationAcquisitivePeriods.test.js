import { describe, expect, it } from "vitest";
import * as m from "./vacationAcquisitivePeriods";
const emp = { id: "e1", employee_id: "p1", admission_date: "2024-12-16", status: "active" };
describe("períodos aquisitivos", () => {
  it("deriva períodos e prazos pela admissão", () => {
    const p = m.derivePeriodsFromAdmission(emp, "2026-12-31");
    expect(p.map(x => [x.acquisition_start, x.acquisition_end, x.concession_end])).toEqual([
      ["2024-12-16", "2025-12-15", "2026-12-15"], ["2025-12-16", "2026-12-15", "2027-12-15"], ["2026-12-16", "2027-12-15", "2028-12-15"]]);
  });
  it("abate férias gozadas do período mais antigo (FIFO)", () => {
    const data = { employments: [emp], vacations: [{ employee_id: "p1", start_date: "2025-12-22", end_date: "2026-01-04", status: "completed" }] };
    const b = m.vacationBalances(data, "p1", { today: "2026-11-08", until: "2027-11-08" });
    expect(b[0].consumed).toBe(14); expect(b[0].balance).toBe(16); expect(b[1].balance).toBe(30);
  });
  it("planeja o saldo do período mais antigo com aviso de 30 dias e prazo legal", () => {
    const data = { employments: [emp], vacations: [{ employee_id: "p1", start_date: "2025-12-22", end_date: "2026-01-04", status: "completed" }] };
    const need = m.acquisitiveVacationNeed(data, { id: "p1" }, { from: "2026-11-08", to: "2027-11-07", today: "2026-11-08" });
    expect(need.days).toBe(16); expect(need.deadline).toBe("2026-12-15"); expect(need.windowStart).toBe("2026-12-08");
    // 16 dias não cabem entre o aviso (08/12) e o fim do prazo (15/12): proposta emergencial nas 4 semanas seguintes.
    expect(need.approval_kind).toBe("emergency"); expect(need.windowEnd).toBe("2027-01-20");
  });
  it("período com folga fica dentro do prazo legal", () => {
    const data = { employments: [{ ...emp, admission_date: "2025-06-02" }], vacations: [] };
    const need = m.acquisitiveVacationNeed(data, { id: "p1" }, { from: "2026-11-08", to: "2027-11-07", today: "2026-11-08" });
    expect(need.days).toBe(30); expect(need.windowStart).toBe("2026-12-08"); expect(need.deadline).toBe("2027-06-01");
    expect(need.approval_kind).toBe("regular"); expect(need.windowEnd).toBe("2027-06-01");
  });
  it("início só de segunda a quarta", () => {
    expect(m.isAllowedVacationStart("2026-11-09")).toBe(true); // segunda
    expect(m.isAllowedVacationStart("2026-11-13")).toBe(false); // sexta
  });
  it("sem admissão não inventa período", () => {
    expect(m.acquisitiveVacationNeed({ employments: [] }, { id: "p1" }, { from: "2026-11-08", to: "2027-11-07", today: "2026-11-08" }).skip).toMatch(/admissão/);
  });
});
