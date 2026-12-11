import { describe, expect, it } from "vitest";
import {
  buildSetupDraft,
  buildSetupItems,
  capacityErrorMessage,
  currentShiftCode,
  proposeMachineTypes,
  shiftWorkMinutes,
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
    const types = proposeMachineTypes([...freshState.machines, M("m5", "Projepack", "Embalagem"), M("m6", "X", "Célula Nova")]);
    expect(types.map((t) => [t.name, t.stage_code, t.stage_order])).toEqual([
      ["Corte", "corte", 1],
      ["Coladeira de borda", "colagem", 2],
      ["Furação", "furacao", 3],
      ["Usinagem CNC", "usinagem", 4],
      ["Embalagem", "embalagem", 6],
      ["Célula Nova", "celula_nova", 15],
    ]);
    expect(types.find((t) => t.stage_code === "usinagem").unit).toBe("metros");
    expect(stageCodeFor("É")).toBe("etapa");
  });

  it("monta o rascunho com turnos propostos, pausa de 45 min e quem já opera como nível 3", () => {
    const draft = buildSetupDraft(freshState);
    expect(draft.shifts.map((s) => [s.code, s.starts, s.ends, s.break_minutes])).toEqual([
      ["T1", "06:00", "14:00", 45],
      ["T2", "14:30", "22:30", 45],
    ]);
    expect(shiftWorkMinutes(draft.shifts[0])).toBe(435);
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
    expect(byEntity("shift_template").map((i) => i.payload.breaks)).toEqual([[{ minutes: 45 }], [{ minutes: 45 }]]);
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
    expect(validateSetupDraft(draft)).toEqual(["A pausa do turno T1 é maior que o turno.", "Escolha o tipo da máquina Biesse 1."]);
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
