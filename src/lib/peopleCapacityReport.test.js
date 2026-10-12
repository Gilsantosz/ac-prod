import { beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ context: null }));
vi.mock("@/lib/sectorWorkspaceRuntime.mjs", () => ({
  getWorkspaceContext: () => mocks.context,
  workspaceError: (message) =>
    Object.assign(new Error(message), { code: "SECTOR_CONTEXT_CHANGED" }),
}));
import { createPeopleCapacityReport } from "./peopleCapacityReport";

const date = "2026-10-05";
const scope = () => ({ id: "lsm", generation: 1, accountId: "account-rh" });
function projection() {
  return {
    sector_id: "lsm",
    revision: 3,
    updated_at: "2026-10-05T15:00:00Z",
    permissions: { view_capacity: true, manage_hr_records: true },
    workspace_scope: scope(),
    employees: [{ name: "DATO_RH_SECRET", registration: "CREDENCIAL_SECRET" }],
    employments: [{ health: "DOCUMENTO_MEDICO_SECRET" }],
    documents: [{ url: "DOCUMENTO_PRIVADO_SECRET" }],
    capacity: {
      methodology: "people-capacity/1",
      incomplete: false,
      projection_horizon: { from: date, to: date },
      rows: [
        {
          date,
          cell: "Corte",
          shift: "1º Turno",
          unit: "pieces",
          machine_id: null,
          scheduled_hours: 80,
          available_hours: 60,
          unavailable_hours: 20,
          vacation_hours: 16,
          absence_hours: 4,
          nominal_capacity: 1000,
          estimated_capacity: 600,
          goal: 750,
          risk: 150,
          coverage_complete: true,
          employee_id: "UUID_RH_SECRET",
          employee_name: "DATO_RH_SECRET",
          credential: "CREDENCIAL_SECRET",
          diagnosis: "DIAGNOSTICO_SECRET",
          document: "DOCUMENTO_PRIVADO_SECRET",
          issues: ["TEXTO_MEDICO_SECRET"],
        },
      ],
    },
  };
}
const exportReport = (data = projection(), overrides = {}) =>
  createPeopleCapacityReport(data, {
    from: date,
    to: date,
    generatedBy: "Gestão operacional",
    ...overrides,
  });
beforeEach(() => {
  mocks.context = scope();
});

describe("exportação da projeção operacional sem detalhes de RH", () => {
  it("whitelist remove dados pessoais, credenciais, saúde, documentos e texto livre daslinhas", () => {
    const report = exportReport();
    const serialized = JSON.stringify(report);
    expect(serialized).not.toMatch(
      /DATO_RH_SECRET|CREDENCIAL_SECRET|DOCUMENTO_MEDICO_SECRET|DOCUMENTO_PRIVADO_SECRET|UUID_RH_SECRET|DIAGNOSTICO_SECRET|TEXTO_MEDICO_SECRET/,
    );
    const row = report.tables[0].rows[0];
    expect(Object.keys(row).sort()).toEqual(
      report.tables[0].columns.map((column) => column.key).sort(),
    );
    expect(row).toMatchObject({
      available_hours: 60,
      estimated_capacity: 600,
      goal: 750,
      risk: 150,
      completeness: "Estimativa com base validada",
    });
    expect(report.metadata).not.toHaveProperty("employees");
  });
  it("perfil operacional exporta indisponibilidade, nuncaclassificação privadade faltas", () => {
    const data = projection();
    data.permissions.manage_hr_records = false;
    const row = exportReport(data).tables[0].rows[0];
    expect(row).toMatchObject({
      available_hours: 60,
      unavailable_hours: 20,
      vacation_hours: 16,
      absence_hours: null,
    });
  });
  it("base/erro de metas incompleta não aparece confirmada, nem ésubstituída porzero", () => {
    const data = projection();
    data.goalError = "Metas indisponíveis";
    data.capacity.incomplete = true;
    data.capacity.rows[0].goal = null;
    data.capacity.rows[0].risk = null;
    const report = exportReport(data);
    expect(report.summary[0].value).toMatch(/Incompleta/);
    expect(report.tables[0].rows[0]).toMatchObject({
      available_hours: 60,
      estimated_capacity: 600,
      goal: null,
      risk: null,
      completeness: "Base insuficiente: confira a tela de capacidade",
    });
  });
  it("filtros string/array preservam células, turnos, recurso, unidade e período daslinhas", () => {
    const data = projection();
    data.capacity.rows.push({
      ...data.capacity.rows[0],
      cell: "Bordo",
      shift: "2º Turno",
      unit: "meters",
      machine_id: "resource-2",
      available_hours: 8,
      estimated_capacity: 100,
    });
    const report = exportReport(data, { cells: ["Bordo"], shifts: ["2"] });
    expect(report.tables[0].rows).toHaveLength(1);
    expect(report.tables[0].rows[0]).toMatchObject({
      cell: "Bordo",
      shift: "2º Turno",
      unit: "meters",
      machine_id: "resource-2",
    });
    expect(report.filters.Célula).toBe("Bordo");
    expect(report.filters.Turno).toBe("2");
    expect(
      exportReport(data, { cell: "Corte", shift: "1" }).tables[0].rows,
    ).toHaveLength(1);
    expect(report.summary).not.toContainEqual(
      expect.objectContaining({ key: "total_capacity" }),
    );
  });
  it("sem permissão não exporta e método técnico do relatório não transporta extras", () => {
    const data = projection();
    data.permissions.view_capacity = false;
    expect(() => exportReport(data)).toThrow(/Sem autorização/);
    data.permissions.view_capacity = true;
    data.capacity.methodology = "DIAGNOSTICO_SECRET";
    expect(JSON.stringify(exportReport(data))).not.toContain(
      "DIAGNOSTICO_SECRET",
    );
  });
  it("troca LSM→CS, mesmaIDnovageração ou identidade diferente descarta exportação antiga", () => {
    const data = projection();
    for (const current of [
      { ...scope(), id: "cs", generation: 2 },
      { ...scope(), generation: 2 },
      { ...scope(), accountId: "account-other" },
    ]) {
      mocks.context = current;
      expect(() => exportReport(data)).toThrow(/setor ou a identidade mudou/);
    }
  });
  it("snapshot sem escopo capturado ou período diferente ébloqueado, evitandoexportstale", () => {
    const data = projection();
    delete data.workspace_scope;
    expect(() => exportReport(data)).toThrow(/setor ou a identidade mudou/);
    expect(() => exportReport(projection(), { to: "2026-10-06" })).toThrow(
      /período do relatório mudou/,
    );
  });
});
