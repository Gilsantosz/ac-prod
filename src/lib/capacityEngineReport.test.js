import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ context: null }));
vi.mock("@/lib/sectorWorkspaceRuntime.mjs", async (importOriginal) => ({
  ...(await importOriginal()),
  getWorkspaceContext: () => mocks.context,
}));

import { createCapacityEngineReport } from "./capacityEngineReport";

const setup = () => ({
  workspace: { id: "s1", generation: 3 },
  permissions: { view: true },
  operators: [
    { id: "o1", name: "Ana", registration: "R1" },
    { id: "o2", name: "Bruno", registration: "R2" },
    { id: "o3", name: "Carla", registration: "R3" },
  ],
  staffing: [
    { id: "st1", operator_id: "o1", machine_id: "m1", shift_code: "T1", fraction: 1, valid_from: "2026-12-01", valid_until: null },
    { id: "st2", operator_id: "o2", machine_id: "m2", shift_code: "T1", fraction: 1, valid_from: "2026-12-01", valid_until: null },
    // Outro turno e escala vencida não aparecem como operador da máquina no T1 de 14/12.
    { id: "st3", operator_id: "o3", machine_id: "m2", shift_code: "T2", fraction: 1, valid_from: "2026-12-01", valid_until: null },
    { id: "st4", operator_id: "o3", machine_id: "m1", shift_code: "T1", fraction: 1, valid_from: "2026-11-01", valid_until: "2026-11-30" },
  ],
});
const board = () => ({
  date: "2026-12-14", shift_code: "T1", pieces_per_cover: 380, line_capacity: 1875, line_covers: 4.93, bottleneck: "colagem",
  stages: [
    { stage_code: "corte", available: 3000, nominal: 3000, machines: 1, fraction: 1, target: 2800, unit: "chapas", comparable: false },
    { stage_code: "colagem", available: 1875, nominal: 2500, machines: 2, fraction: 1, target: null },
  ],
  machines: [
    { machine_id: "m1", machine_name: "Biesse 1", stage_code: "corte", coverage: 1, scheduled_minutes: 435, rate_per_hour: 500, rate_source: "tipo", available_capacity: 3000, nominal_capacity: 3000 },
    { machine_id: "m2", machine_name: "Homag", stage_code: "colagem", coverage: 0, scheduled_minutes: 435, rate_per_hour: 105, rate_source: "sem_taxa", available_capacity: 0, nominal_capacity: 625 },
    { machine_id: "m3", machine_name: "Homag 2", stage_code: "colagem", coverage: 1, scheduled_minutes: 435, rate_per_hour: 300, rate_source: "maquina", available_capacity: 1875, nominal_capacity: 1875 },
  ],
});
const calendar = () => ({
  from: "2026-12-14", to: "2026-12-27", timezone: "America/Sao_Paulo",
  absences: [{ id: "a1", operator_id: "o2", operator_name: "Bruno", kind: "atestado", note: "NOTA_PRIVADA" }],
  days: [
    { date: "2026-12-14", shift_code: "T1", line_capacity: 1875, nominal_line: 2500, target_line: 2000, bottleneck: "colagem" },
    { date: "2026-12-15", shift_code: "T1", line_capacity: 2500, nominal_line: 2500, target_line: null, bottleneck: "colagem" },
  ],
});
const make = (overrides = {}) => createCapacityEngineReport({ board: board(), setup: setup(), generatedBy: "Gil", generatedAt: "2026-12-14T12:00:00Z", ...overrides });

beforeEach(() => {
  mocks.context = { id: "s1", generation: 3, name: "LSM" };
});

describe("relatório da página Capacidade", () => {
  it("leva máquinas, operador escalado, cobertura, capacidade, perda e gargalo do painel", () => {
    const report = make();
    expect(report).toMatchObject({ id: "capacidade", title: "Capacidade", period: { from: "2026-12-14", to: "2026-12-14" } });
    expect(report.filters).toMatchObject({ Setor: "LSM", Dia: "14/12/2026", Turno: "T1", Gargalo: "Colagem de borda" });
    expect(Object.fromEntries(report.summary.map((item) => [item.key, item.value]))).toEqual({ line: 1875, covers: 4.93, loss: 625, uncovered: 1, machines: 3 });

    const [machines, stages] = report.tables;
    expect(machines).toMatchObject({ id: "machines", primary: true, sheet: "data" });
    expect(machines.columns.filter((c) => c.pdf).length).toBeLessThanOrEqual(10);
    expect(machines.rows).toEqual([
      expect.objectContaining({ machine: "Biesse 1", stage: "Corte", operators: "Ana", coverage: 1, available: 3000, nominal: 3000, loss: 0, bottleneck: "Não", rate_source: "taxa do tipo" }),
      expect.objectContaining({ machine: "Homag", stage: "Colagem de borda", operators: "Bruno", coverage: 0, available: 0, nominal: 625, loss: 625, bottleneck: "Sim", rate_source: "sem capacidade" }),
      expect.objectContaining({ machine: "Homag 2", operators: "Sem operador na escala", coverage: 1, loss: 0, bottleneck: "Sim" }),
    ]);
    expect(stages).toMatchObject({ id: "stages", sheet: "analysis" });
    expect(stages.rows).toEqual([
      { stage: "Corte", machines: 1, unit: "chapas", fraction: 1, available: 3000, nominal: 3000, target: 2800, bottleneck: "Não" },
      { stage: "Colagem de borda", machines: 2, unit: "peças", fraction: 1, available: 1875, nominal: 2500, target: null, bottleneck: "Sim" },
    ]);
    expect(report.tables).toHaveLength(2);
    expect(report.filters.Calendário).toMatch(/Não incluído/);
  });

  it("com lotes do PCP, leva o necessário, as peças da etapa e a ocupação da meta, sem mudar a meta", () => {
    const report = make({ board: { ...board(), by_lot: true, lots: { mode: "auto", lots: [{ batch_id: "b1", code: "16191", chosen: true, pending: 100, route_load: { all: 100, cut: 100, edge: 80, packaging: 100 } }] },
      stages: [{ stage_code: "corte", available: 100, nominal: 150, machines: 1, target: 150, unit: "chapas", per_piece: 0.08 },
        { stage_code: "colagem", available: 2000, nominal: 2315, machines: 2, target: 2315, unit: "metros", per_piece: 1.5 },
        { stage_code: "embalagem", available: 1500, nominal: 1500, machines: 1, target: 1500, unit: "pecas", per_piece: 1 }] } });
    const stages = report.tables.find((t) => t.id === "stages");
    expect(stages.columns.map((c) => c.key)).toEqual(["stage", "machines", "unit", "need", "need_pieces", "load", "use", "available", "nominal", "target", "bottleneck"]);
    expect(stages.rows[0]).toMatchObject({ need: 120, need_pieces: 1500, load: 0.8, use: 0.8, target: 150 });
    expect(stages.rows[1]).toMatchObject({ need: 2250, need_pieces: 1200, target: 2315 });
    expect(report.filters["Lotes no cálculo"]).toBe("16191");
  });

  it("com o calendário aberto, inclui linha prevista × meta por dia sem detalhes das ausências", () => {
    const report = make({ calendar: calendar() });
    const table = report.tables.find((t) => t.id === "calendar");
    expect(table.sheet).toBe("analysis");
    expect(table.rows).toEqual([
      { date: "2026-12-14", shift: "T1", line: 1875, nominal_line: 2500, target_line: 2000, gap: -125, loss: 625 },
      { date: "2026-12-15", shift: "T1", line: 2500, nominal_line: 2500, target_line: null, gap: null, loss: 0 },
    ]);
    expect(report.filters.Calendário).toBe("14/12/2026 a 27/12/2026");
    expect(JSON.stringify(report)).not.toMatch(/NOTA_PRIVADA|atestado/);
  });

  it("recusa exportar com setor trocado, sem permissão ou sem o painel calculado", () => {
    mocks.context = { id: "s1", generation: 4 };
    expect(() => make()).toThrow(expect.objectContaining({ code: "SECTOR_CONTEXT_CHANGED" }));
    mocks.context = { id: "s2", generation: 3 };
    expect(() => make()).toThrow(/setor mudou/);
    mocks.context = { id: "s1", generation: 3 };
    expect(() => make({ setup: { ...setup(), permissions: { view: false } } })).toThrow(/permissão/);
    expect(() => make({ board: null })).toThrow(/Aguarde/);
  });

  it("gera PDF, Excel e CSV válidos com o motor de relatórios", async () => {
    const { buildReportFilename } = await import("@/lib/reports/reportDataUtils");
    const { createReportCsv } = await import("@/lib/reports/reportCsvRenderer");
    const { createReportPdfBuffer } = await import("@/lib/reports/reportPdfRenderer");
    const { createReportWorkbook } = await import("@/lib/reports/reportExcelRenderer");
    const report = make({ calendar: calendar() });
    expect(buildReportFilename(report, "pdf")).toBe("leo-flow-relatorio-capacidade-2026-12-14-2026-12-14.pdf");

    const csv = createReportCsv(report);
    expect(csv).toContain("Máquina;Etapa;Operador escalado");
    expect(csv).toContain("Homag;Colagem de borda;Bruno");

    const pdf = await createReportPdfBuffer(report, { includeCharts: false, logoDataUrl: null });
    expect(new TextDecoder().decode(new Uint8Array(pdf).slice(0, 5))).toBe("%PDF-");

    const workbook = await createReportWorkbook(report, { logoDataUrl: null });
    const names = workbook.worksheets.map((sheet) => sheet.name);
    expect(names).toEqual(expect.arrayContaining(["RESUMO", "DADOS", "ANÁLISE"]));
  });
});
