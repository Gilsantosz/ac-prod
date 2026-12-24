import { describe, expect, it } from "vitest";
import {
  buildSetupDraft,
  buildSetupItems,
  capacityErrorMessage,
  currentShiftCode,
  proposeMachineTypes,
  shiftWorkMinutes,
  splitShiftBreaks,
  stageCodeFor,
  validateSetupDraft,
} from "./capacityEngineService";

const M = (id, name, cell, extra = {}) => ({ machine_id: id, name, cell_name: cell, unit: "pecas", configured: false, ...extra });
const freshState = {
  sector_id: "s1",
  permissions: { view: true, configure: true, manage: true },
  configured: false,
  settings: null,
  shift_templates: [],
  machine_types: [],
  machines: [M("m1", "Biesse 1", "Corte"), M("m2", "Homag", "Bordo"), M("m3", "Nanshing", "Furação"), M("m4", "BHX", "Usinagem CNC", { unit: "metros" })],
  operators: [{ id: "o1", name: "Ana", shift_code: "T1" }, { id: "o2", name: "Bruno", shift_code: "T2" }],
  skills: [],
  staffing: [],
  proposal: {
    shift_templates: [{ code: "T1", starts: "06:00", ends: "14:00" }, { code: "T2", starts: "14:30", ends: "22:30" }],
    staffing: [{ operator_id: "o1", machine_id: "m2", shift_code: "T1", source: "operator_machine_assignments" }],
  },
};

describe("motor de capacidade: proposta do assistente", () => {
  it("propõe um tipo por célula, na ordem do roteiro", () => {
    const types = proposeMachineTypes([...freshState.machines, M("m5", "Projepack", "Embalagem"), M("m6", "X", "Célula Nova"), M("m7", "Mesa", "Montagem de módulo")]);
    expect(types.map((t) => [t.name, t.stage_code, t.stage_order])).toEqual([
      ["Corte", "corte", 1],
      ["Coladeira de borda", "colagem", 2],
      ["Furação", "furacao", 3],
      ["Usinagem CNC", "usinagem", 4],
      ["Montagem de módulo", "montagem_de_modulo", 6],
      ["Embalagem", "embalagem", 7],
      ["Célula Nova", "celula_nova", 15],
    ]);
    expect(types.find((t) => t.stage_code === "usinagem").unit).toBe("metros");
    expect(stageCodeFor("É")).toBe("etapa");
  });

  it("monta o rascunho com turnos propostos, refeição de 45 min, DS/DQ de 15 min e quem já opera como nível 3", () => {
    const draft = buildSetupDraft(freshState);
    expect(draft.shifts.map((s) => [s.code, s.starts, s.ends, s.break_minutes, s.dsdq_minutes])).toEqual([
      ["T1", "06:00", "14:00", 45, 15],
      ["T2", "14:30", "22:30", 45, 15],
    ]);
    expect(shiftWorkMinutes(draft.shifts[0])).toBe(420);
    // Jornada oficial: 06:00–14:45 com refeição e DS/DQ = 7 h 45 min produtivas.
    expect(shiftWorkMinutes({ starts: "06:00", ends: "14:45", break_minutes: 45, dsdq_minutes: 15 })).toBe(465);
    expect(draft.machines.every((m) => m.included)).toBe(true);
    expect(draft.staffing).toHaveLength(1);
    expect(draft.skills.get("o1|cell:Bordo")).toMatchObject({ level: 3 });
    expect(validateSetupDraft(draft)).toEqual([]);
  });

  it("gera os itens do cap_setup_v1 ligando máquinas, habilidades e escala aos tipos novos", () => {
    const draft = buildSetupDraft(freshState);
    const items = buildSetupItems(draft, { staffing: [], today: "2026-12-11" });
    const byEntity = (entity) => items.filter((i) => i.entity === entity);
    expect(byEntity("settings")[0]).toMatchObject({ payload: { pieces_per_cover: 380, default_efficiency: 0.85 }, expected_revision: null });
    const breaks = [{ minutes: 45, kind: "refeicao" }, { minutes: 15, kind: "ds_dq" }];
    expect(byEntity("shift_template").map((i) => i.payload.breaks)).toEqual([breaks, breaks]);
    const types = byEntity("machine_type");
    expect(types).toHaveLength(4);
    const bordo = types.find((t) => t.payload.stage_code === "colagem").payload.id;
    expect(byEntity("machine").find((i) => i.payload.machine_id === "m2").payload.machine_type_id).toBe(bordo);
    expect(byEntity("skill")[0].payload).toMatchObject({ operator_id: "o1", machine_type_id: bordo, level: 3 });
    expect(byEntity("staffing")[0].payload).toMatchObject({
      operator_id: "o1", machine_id: "m2", shift_code: "T1", fraction: 1, valid_from: "2026-12-11", source: "proposta:operator_machine_assignments",
    });
  });

  it("não manda tipo sem máquina e aponta o que falta antes de salvar", () => {
    const draft = buildSetupDraft(freshState);
    draft.machines = draft.machines.map((m) => (m.machine_id === "m4" ? { ...m, included: false } : m));
    expect(buildSetupItems(draft).filter((i) => i.entity === "machine_type")).toHaveLength(3);
    draft.machines[0].type_key = null;
    draft.shifts[0].break_minutes = 600;
    expect(validateSetupDraft(draft)).toEqual(["Refeição e DS/DQ do turno T1 somam mais que o turno.", "Escolha o tipo da máquina Biesse 1."]);
  });

  it("reabre o que já foi salvo e remove da escala quem saiu, antes de gravar as novas linhas", () => {
    const saved = {
      ...freshState,
      configured: true,
      settings: { pieces_per_cover: 400, default_efficiency: 0.8, show_own_absences_in_collection: false, revision: 2 },
      shift_templates: [{ id: "t1", code: "T1", name: "1º turno", starts: "06:00:00", ends: "14:00:00", breaks: [{ minutes: 45 }], weekdays: [1, 2, 3, 4, 5], active: true, revision: 1 }],
      machine_types: [{ id: "ty1", name: "Coladeira", stage_code: "colagem", stage_order: 2, unit: "pecas", rate_per_hour: 105, crew_required: 1, revision: 3 }],
      machines: [M("m2", "Homag", "Bordo", { configured: true, active: true, machine_type_id: "ty1", revision: 1 }), M("m1", "Biesse 1", "Corte")],
      skills: [{ id: "k1", operator_id: "o1", machine_type_id: "ty1", machine_id: null, level: 3, revision: 1 }],
      staffing: [{ id: "st1", operator_id: "o1", machine_id: "m2", shift_code: "T1", fraction: 1, revision: 4 }],
    };
    const draft = buildSetupDraft(saved);
    // Pausa salva antes do DS/DQ (sem tipo) continua como refeição; o DS/DQ começa zerado até o líder informar.
    expect(draft.shifts[0]).toMatchObject({ break_minutes: 45, dsdq_minutes: 0 });
    expect(draft.machines.find((m) => m.machine_id === "m1").included).toBe(false);
    expect(draft.settings).toMatchObject({ pieces_per_cover: 400, exists: true, revision: 2 });
    draft.staffing = [{ key: "n", id: null, operator_id: "o2", machine_id: "m2", shift_code: "T1", fraction: 1, revision: 0 }];
    draft.skills.set("o1|id:ty1", { ...draft.skills.get("o1|id:ty1"), level: 4 });
    const items = buildSetupItems(draft, { staffing: saved.staffing, today: "2026-12-11" });
    expect(items.find((i) => i.entity === "settings").expected_revision).toBe(2);
    expect(items.find((i) => i.entity === "machine_type")).toMatchObject({ payload: { id: "ty1" }, expected_revision: 3 });
    expect(items.find((i) => i.entity === "skill")).toMatchObject({ payload: { id: "k1", level: 4 }, expected_revision: 1 });
    const staffing = items.filter((i) => i.entity === "staffing");
    expect(staffing[0]).toEqual({ entity: "staffing", operation: "delete", payload: { id: "st1" }, expected_revision: 4 });
    expect(staffing[1].payload).toMatchObject({ operator_id: "o2", machine_id: "m2" });
  });
});

describe("motor de capacidade: refeição e DS/DQ", () => {
  it("separa as pausas salvas e grava só as que têm minutos", () => {
    expect(splitShiftBreaks([{ minutes: 45 }])).toEqual({ meal: 45, dsdq: 0 });
    expect(splitShiftBreaks([{ minutes: 45, kind: "refeicao" }, { minutes: 15, kind: "ds_dq" }])).toEqual({ meal: 45, dsdq: 15 });
    expect(splitShiftBreaks(null)).toEqual({ meal: 0, dsdq: 0 });
    const draft = buildSetupDraft({ ...freshState, shift_templates: [{ id: "t1", code: "T1", name: "1º turno", starts: "06:00:00", ends: "14:45:00",
      breaks: [{ minutes: 45, kind: "refeicao" }, { minutes: 15, kind: "ds_dq" }], weekdays: [1, 2, 3, 4, 5], active: true, revision: 4 }] });
    expect(draft.shifts[0]).toMatchObject({ break_minutes: 45, dsdq_minutes: 15 });
    expect(shiftWorkMinutes(draft.shifts[0])).toBe(465);
    draft.shifts[0].dsdq_minutes = 0;
    expect(buildSetupItems(draft).find((i) => i.entity === "shift_template").payload.breaks).toEqual([{ minutes: 45, kind: "refeicao" }]);
  });
});

describe("motor de capacidade: turno atual e mensagens", () => {
  const shifts = [{ code: "T1", starts: "06:00", ends: "14:00" }, { code: "T2", starts: "14:30", ends: "22:30" }];
  it("abre no turno em andamento, ou no próximo", () => {
    expect(currentShiftCode(shifts, new Date("2026-12-11T10:00:00-03:00"))).toBe("T1");
    expect(currentShiftCode(shifts, new Date("2026-12-11T16:00:00-03:00"))).toBe("T2");
    expect(currentShiftCode(shifts, new Date("2026-12-11T14:10:00-03:00"))).toBe("T2");
    expect(currentShiftCode(shifts, new Date("2026-12-11T23:30:00-03:00"))).toBe("T1");
    expect(currentShiftCode([], new Date())).toBe("T1");
  });

  it("traduz os erros do banco", () => {
    expect(capacityErrorMessage({ message: "CAP_STALE_REVISION" })).toMatch(/Outra pessoa alterou/);
    expect(capacityErrorMessage({ message: "x", details: "CAP_STAFFING_OVERLAP" })).toMatch(/mais de 100%/);
    expect(capacityErrorMessage({ message: "duplicate key value violates unique constraint" })).toMatch(/Já existe um cadastro igual/);
    expect(capacityErrorMessage({})).toBe("Não foi possível concluir. Tente novamente.");
  });
});

describe("calendário de ausências", () => {
  it("converte data e hora locais do setor em instante, inclusive em outro fuso", async () => {
    const { zonedIso, localDay } = await import("./capacityEngineService");
    expect(zonedIso("2027-05-10", "06:00")).toBe("2027-05-10T09:00:00.000Z");
    expect(zonedIso("2027-01-10", "06:00", "Europe/Lisbon")).toBe("2027-01-10T06:00:00.000Z");
    expect(zonedIso("2027-07-10", "06:00", "Europe/Lisbon")).toBe("2027-07-10T05:00:00.000Z");
    expect(localDay("2027-05-11T02:59:00Z")).toBe("2027-05-10");
  });

  it("espalha cada ausência nos dias que ela toca (fim exclusivo)", async () => {
    const { absencesByOperatorDay, dayRange } = await import("./capacityEngineService");
    const days = dayRange("2027-05-03", 7);
    const map = absencesByOperatorDay([
      { id: "v", operator_id: "o1", starts_at: "2027-05-03T03:00:00Z", ends_at: "2027-05-08T03:00:00Z" },
      { id: "a", operator_id: "o2", starts_at: "2027-05-04T09:00:00Z", ends_at: "2027-05-04T09:30:00Z" },
    ], days);
    expect(days.filter((d) => map.has(`o1|${d}`))).toEqual(["2027-05-03", "2027-05-04", "2027-05-05", "2027-05-06", "2027-05-07"]);
    expect([...map.keys()].filter((k) => k.startsWith("o2"))).toEqual(["o2|2027-05-04"]);
  });

  it("monta o comando: dias para férias e falta, minutos no turno para atraso, falta parcial e saída", async () => {
    const { buildAbsencePayload } = await import("./capacityEngineService");
    const shift = { starts: "14:30:00", ends: "22:30:00" };
    expect(buildAbsencePayload({ operatorId: "o1", kind: "ferias", date: "2027-05-03", days: "30", note: " " }))
      .toEqual({ id: undefined, operator_id: "o1", kind: "ferias", start_date: "2027-05-03", days: 30 });
    expect(buildAbsencePayload({ operatorId: "o1", kind: "atraso", date: "2027-05-04", minutes: 30, shift }))
      .toMatchObject({ starts_at: "2027-05-04T17:30:00.000Z", ends_at: "2027-05-04T18:00:00.000Z" });
    expect(buildAbsencePayload({ operatorId: "o1", kind: "saida_antecipada", date: "2027-05-04", minutes: 60, shift }))
      .toMatchObject({ starts_at: "2027-05-05T00:30:00.000Z", ends_at: "2027-05-05T01:30:00.000Z" });
    expect(buildAbsencePayload({ operatorId: "o1", kind: "falta_parcial", date: "2027-05-04", minutes: 120, time: "16:00", shift }))
      .toMatchObject({ starts_at: "2027-05-04T19:00:00.000Z", ends_at: "2027-05-04T21:00:00.000Z" });
    expect(() => buildAbsencePayload({ operatorId: "o1", kind: "falta", date: "2027-05-04", days: 0 })).toThrow(/dias/);
    expect(() => buildAbsencePayload({ operatorId: "o1", kind: "atraso", date: "2027-05-04", minutes: "" })).toThrow(/minutos/);
  });

  it("calcula o impacto como peças a menos por dia e turno", async () => {
    const { calendarImpact } = await import("./capacityEngineService");
    expect(calendarImpact(
      [{ date: "2027-05-04", shift_code: "T1", line_capacity: 2500 }, { date: "2027-05-04", shift_code: "T2", line_capacity: 2400 }],
      [{ date: "2027-05-04", shift_code: "T1", line_capacity: 1875 }, { date: "2027-05-04", shift_code: "T2", line_capacity: 2400 }],
    )).toEqual([{ date: "2027-05-04", shift_code: "T1", loss: 625 }]);
  });

  it("agrupa as pessoas pela etapa da máquina na escala de hoje", async () => {
    const { groupOperatorsByStage } = await import("@/components/people/capacity/AbsenceCalendar");
    const groups = groupOperatorsByStage({
      machine_types: [{ id: "t1", stage_code: "corte", stage_order: 1 }, { id: "t2", stage_code: "colagem", stage_order: 2 }],
      machines: [{ machine_id: "m1", machine_type_id: "t1" }, { machine_id: "m2", machine_type_id: "t2" }],
      staffing: [{ operator_id: "o2", machine_id: "m2", valid_from: "2026-01-01" }, { operator_id: "o1", machine_id: "m1", valid_from: "2026-01-01", valid_until: "2026-02-01" }],
      operators: [{ id: "o1", name: "Ana" }, { id: "o2", name: "Bruno" }, { id: "o3", name: "Carla" }],
    }, "2026-12-11");
    expect(groups.map((g) => [g.label, g.operators.map((o) => o.name)])).toEqual([["Colagem de borda", ["Bruno"]], ["Sem máquina na escala", ["Ana", "Carla"]]]);
  });
});

describe("versão do banco", () => {
  const client = (data) => ({ rpc: () => Promise.resolve({ data, error: null }) });
  it("reconhece versões novas pelo número da migração, não pelo nome", async () => {
    const { fetchCapacityRelease } = await import("./capacityEngineService");
    // etapa 4 (escala espelhada nas alocações antigas): "single_page_v4" vem antes de "setup_state_v2" no alfabeto
    expect(await fetchCapacityRelease({ client: client({ schema_ready: true, migration_version: "20261212160000", release_version: "20261212_capacity_engine_single_page_v4" }) }))
      .toMatchObject({ ready: true, calendarReady: true });
    expect(await fetchCapacityRelease({ client: client({ schema_ready: true, migration_version: "20261211200000", release_version: "20261211_capacity_engine_absences_v3" }) }))
      .toMatchObject({ ready: true, calendarReady: true });
    expect(await fetchCapacityRelease({ client: client({ schema_ready: true, migration_version: "20261211160000", release_version: "20261211_capacity_engine_setup_state_v2" }) }))
      .toMatchObject({ ready: true, calendarReady: false });
    expect(await fetchCapacityRelease({ client: client({ schema_ready: true, migration_version: "20261210230000", release_version: "20261210_capacity_engine_foundation_v1" }) }))
      .toMatchObject({ ready: false });
    expect(await fetchCapacityRelease({ client: client({ schema_ready: false, migration_version: "20261211200000" }) })).toMatchObject({ ready: false });
  });
});
