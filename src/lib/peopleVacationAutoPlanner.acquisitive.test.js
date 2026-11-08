import { describe, expect, it } from "vitest";
import { generateVacationPlan } from "./peopleVacationAutoPlanner";
const person = (id, name) => ({ id, name, active: true, source_details: { cell_name: "Corte", shift: "1º Turno" } });
const data = {
  sector_id: "s", employees: [person("p1", "Ana"), person("p2", "Bia"), person("p3", "Caio")],
  employments: [
    { id: "e1", employee_id: "p1", admission_date: "2025-03-10", status: "active" },
    { id: "e2", employee_id: "p2", admission_date: "2025-03-17", status: "active" },
    { id: "e3", employee_id: "p3", admission_date: null, status: "active" },
  ], vacations: [], absences: [],
};
describe("gerador pelo período aquisitivo", () => {
  it("sugere o saldo dentro do prazo, sem sobrepor a equipe, iniciando seg-qua", () => {
    const r = generateVacationPlan({ data, from: "2026-11-08", to: "2027-11-07", mode: "acquisitive", today: "2026-11-08" });
    expect(r.suggestions.map(s => s.name).sort()).toEqual(["Ana", "Bia"]);
    for (const s of r.suggestions) {
      expect(s.days).toBe(30);
      expect([1, 2, 3]).toContain(new Date(s.start_date + "T12:00:00Z").getUTCDay());
      expect(s.start_date >= "2026-12-08").toBe(true);
      expect(s.end_date <= s.deadline).toBe(true);
      expect(s.approval_kind).toBe("regular");
    }
    const [a, b] = r.suggestions;
    expect(a.end_date < b.start_date || b.end_date < a.start_date).toBe(true);
    expect(r.skipped.find(x => x.name === "Caio").reason).toMatch(/admissão/);
  });
});
