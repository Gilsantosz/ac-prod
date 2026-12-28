import { describe, expect, it, vi } from "vitest";
vi.mock("@/lib/supabaseClient", () => ({ supabase: {} }));
const workspace = vi.hoisted(() => ({ current: { id: "LSM", generation: 1, name: "LSM" } }));
vi.mock("@/lib/sectorWorkspaceRuntime.mjs", async (original) => ({ ...(await original()), getWorkspaceContext: () => workspace.current }));
import { EXTRA, absenceKinds, explainChanges, reasonText, simulatedBoard, simulationBase, suggestChanges } from "./capacitySimulation";
import { lineFlow } from "./capacityImpact";
import { applyChanges, assemblyCoverage, assemblyStages, assemblyText, shiftAssembly } from "./shiftAssembly";
import { createShiftAssemblyReport } from "./shiftAssemblyReport";

// Embalagem passa 957 de 1.500 porque Renato (falta) e Rita (atestado) são do Projepack; Bianca sobra na montagem e Heitor está sem posto.
const machine = (machine_id, stage_code, crew_required, coverage, nominal) => ({ machine_id, machine_name: machine_id, machine_type_id: `t-${stage_code}`, stage_code, crew_required, coverage, scheduled_minutes: 513,
  nominal_capacity: nominal, available_capacity: nominal * coverage, rate_source: "capacidade_real" });
const board = {
  date: "2026-12-28", shift_code: "T1", by_lot: true,
  machines: [machine("Bancada", "montagem_de_modulo", 3, 1, 600), machine("Projepack", "embalagem", 4, 0.5, 1914), machine("Manual", "embalagem", 2, 0, 500)],
  stages: [{ stage_code: "montagem_de_modulo", unit: "pecas", per_piece: 0.3, fraction: 0.3, target: 600, available: 600, nominal: 600, line_equivalent: 2000, comparable: true },
    { stage_code: "embalagem", unit: "pecas", per_piece: 1, fraction: 1, target: 1500, available: 957, nominal: 2414, line_equivalent: 957, comparable: true }],
};
const staff = (operator_id, machine_id) => ({ id: `s-${operator_id}`, operator_id, machine_id, shift_code: "T1", fraction: 1, valid_from: "2026-01-01", valid_until: null });
const skill = (operator_id, stage, level) => ({ operator_id, machine_type_id: `t-${stage}`, machine_id: null, level, valid_until: null });
const setup = {
  workspace: { id: "LSM", generation: 1 }, permissions: { view: true },
  operators: ["Bianca", "Igor", "Juliana", "Kaua", "Renato", "Rita", "Luana", "Mateus", "Heitor"].map((name) => ({ id: name.toLowerCase(), name, shift_code: "T1" })),
  staffing: [staff("bianca", "Bancada"), staff("igor", "Bancada"), staff("juliana", "Bancada"), staff("kaua", "Bancada"), staff("renato", "Projepack"), staff("rita", "Projepack"), staff("luana", "Projepack"), staff("mateus", "Projepack")],
  skills: [skill("bianca", "embalagem", 4), skill("heitor", "embalagem", 3), skill("luana", "embalagem", 3)],
  machine_types: [{ id: "t-embalagem", stage_code: "embalagem" }, { id: "t-montagem_de_modulo", stage_code: "montagem_de_modulo" }],
};
const base = simulationBase({ board, setup, absent: new Set(["renato", "rita"]) });
const kinds = new Map([["renato", "falta"], ["rita", "atestado"]]);

describe("motivo de cada troca do plano", () => {
  it("lê o tipo da ausência do calendário só dentro do turno, sem inventar quando ele não manda", () => {
    const absences = [{ operator_id: "renato", kind: "falta", status: "confirmada", starts_at: "2026-12-28T09:00:00Z", ends_at: "2026-12-28T18:00:00Z" },
      { operator_id: "rita", kind: "ausencia", status: "confirmada", starts_at: "2026-12-28T09:00:00Z", ends_at: "2026-12-28T18:00:00Z" },
      { operator_id: "luana", kind: "ferias", status: "confirmada", starts_at: "2026-12-29T09:00:00Z", ends_at: "2026-12-30T18:00:00Z" }];
    expect([...absenceKinds({ absences, template: { starts: "06:00", ends: "15:48" }, date: "2026-12-28" })]).toEqual([["renato", "falta"], ["rita", "ausencia"]]);
  });

  it("diz que a sugestão vem da ausência lançada e por que a pessoa foi escolhida", () => {
    const changes = suggestChanges(base);
    expect(changes.map((change) => [change.person, change.from, change.to])).toEqual([["bianca", "Bancada", "Projepack"], ["heitor", null, "Projepack"]]);
    const [first, second] = explainChanges(base, changes, { staffing: setup.staffing, kinds });
    expect(first).toMatchObject({ cause: "absent", absentees: [{ id: "renato", kind: "falta" }, { id: "rita", kind: "atestado" }],
      post: { name: "Projepack", crew: 4, scheduled: 4, people: 2, peopleAfter: 3 }, stage: { code: "embalagem", pieces: 957, goal: 1500, weakest: true },
      person: { level: 4, free: false, origin: { name: "Bancada", people: 4, crew: 3, spare: true }, candidates: 2 } });
    const text = reasonText(first, { shift: "T1" });
    expect(text.post).toBe("Renato (falta) e Rita (atestado) estão ausentes neste turno (ausências lançadas no calendário) e são da escala de Projepack. Embalagem passa 957 de 1.500 peças e é a etapa mais fraca da linha. Com a troca, Projepack fica com 3 pessoas de 4.");
    expect(text.person).toBe("Nível 4 em Projepack (ensina). Sai de Bancada, que tem 4 pessoas para 3 vagas: Montagem de módulo não perde produção. Entre 2 pessoas do turno com nível para o posto, é a que mais ajuda a linha sem abrir outro buraco.");
    const next = reasonText(second, { shift: "T1" });
    expect(next.post).toContain("Depois da troca anterior, Embalagem passa 1.436 de 1.500 peças");
    expect(next.person).toBe("Nível 3 em Projepack (autônomo). Estava sem posto hoje: a troca não tira ninguém de outra etapa.");
  });

  it("sem ausência, aponta o posto sem ninguém na escala ou com gente a menos", () => {
    const value = simulationBase({ board, setup: { ...setup, staffing: setup.staffing.filter((row) => row.machine_id !== "Projepack") }, absent: new Set() });
    const [reason] = explainChanges(value, [{ id: "x", person: "heitor", from: null, to: "Manual", fraction: 1 }], { staffing: [], kinds });
    expect(reasonText(reason, { shift: "T1" }).post).toMatch(/^Ninguém da escala padrão do 1º turno trabalha em Manual\./);
    const [short] = explainChanges(base, [{ id: "y", person: "heitor", from: null, to: "Projepack", fraction: 1 }], { staffing: [staff("luana", "Projepack")], kinds });
    expect(reasonText(short).post).toMatch(/^A escala tem 1 pessoa para 4 vagas em Projepack\./);
  });
});

describe("montagem do turno", () => {
  const plan = { staffing: setup.staffing, moves: [{ operator_id: "igor", from_machine_id: "Bancada", to_machine_id: "Manual" }] };
  it("parte da escala do dia: remanejamentos gravados, ausentes à parte e quem está sem posto", () => {
    const assembly = shiftAssembly(base, plan);
    expect(assembly.slots.get("Bancada").map((entry) => entry.person)).toEqual(["bianca", "juliana", "kaua"]);
    expect(assembly.slots.get("Manual")).toEqual([{ person: "igor", fraction: 1, source: "remanejado" }]);
    expect(assembly.absent.map((entry) => [entry.person, entry.machine])).toEqual([["renato", "Projepack"], ["rita", "Projepack"]]);
    expect(assembly.free.map((entry) => entry.person)).toEqual(["heitor"]);
    expect(assemblyStages(board)).toEqual(["montagem_de_modulo", "embalagem"]);
  });

  it("aplica as mudanças na ordem: troca, pessoa a mais e quem fica sem posto", () => {
    const changes = [{ id: "a", person: "bianca", from: "Bancada", to: "Projepack", fraction: 1 }, { id: "b", person: EXTRA, from: null, to: "Manual", fraction: 1 },
      { id: "c", person: "heitor", from: null, to: "Projepack", fraction: 1 }, { id: "d", person: "kaua", from: "Bancada", to: null, fraction: 1 }];
    const after = applyChanges(shiftAssembly(base, plan), changes);
    expect(after.slots.get("Projepack").map((entry) => [entry.person, entry.source])).toEqual([["luana", "escala"], ["mateus", "escala"], ["bianca", "simulado"], ["heitor", "simulado"]]);
    expect(after.slots.get("Manual").map((entry) => entry.person)).toEqual(["igor", `${EXTRA}:b`]);
    expect(after.free.map((entry) => entry.person)).toEqual(["kaua"]);
  });

  it("recalcula a linha com as mesmas leituras do painel e prefere o número do banco", () => {
    const changes = suggestChanges(base);
    const local = simulatedBoard(board, base, changes);
    expect(local.machines.find((item) => item.machine_id === "Projepack")).toMatchObject({ coverage: 1, available_capacity: 1914 });
    expect(lineFlow(local).stages.map((stage) => [stage.stage_code, Math.round(stage.pieces)])).toEqual([["montagem_de_modulo", 2000], ["embalagem", 1914]]);
    expect(assemblyCoverage(board)).toMatchObject({ posts: 3, covered: 1 });
    expect(assemblyCoverage(local)).toMatchObject({ posts: 3, covered: 2 });
    const checked = simulatedBoard(board, base, changes, [{ stage_code: "embalagem", available: 1800, line_equivalent: 1800 }]);
    expect(checked.stages.find((stage) => stage.stage_code === "embalagem")).toMatchObject({ available: 1800, line_equivalent: 1800 });
    expect(simulatedBoard(board, base, [])).toBe(board);
  });

  it("monta a mensagem no padrão do LeoFlow, sem o tipo da ausência", () => {
    const changes = suggestChanges(base), assembly = applyChanges(shiftAssembly(base, { staffing: setup.staffing }), changes);
    const names = new Map(setup.operators.map((item) => [item.id, item.name])), machineNames = new Map(board.machines.map((item) => [item.machine_id, item.machine_id]));
    const text = assemblyText({ sectorName: "LSM", board: simulatedBoard(board, base, changes), flowBefore: lineFlow(board), flowAfter: lineFlow(simulatedBoard(board, base, changes)), assembly, changes, names, machineNames, simulated: true, generatedAt: new Date("2026-12-28T13:30:00Z") });
    expect(text).toContain("🏭 *MONTAGEM DO TURNO* · LSM · 28/12/2026 · 1º turno\n_Simulação: nada foi gravado na escala_");
    expect(text).toContain("📊 Linha: 957 → 1.914 peças (meta 1.500) · gargalo Embalagem");
    expect(text).toContain("▪️ Bianca: Bancada → Projepack\n▪️ Heitor: sem posto → Projepack");
    expect(text).toContain("🟢 Projepack: Luana, Mateus, Bianca e Heitor (4 de 4)");
    expect(text).toContain("🔴 Manual: ninguém (0 de 2)");
    expect(text).toContain("🚫 Ausentes: Renato e Rita");
    expect(text).not.toMatch(/falta|atestado/i);
  });

  it("gera o relatório da montagem simulada e da definitiva, uma linha por pessoa", () => {
    const changes = suggestChanges(base), original = shiftAssembly(base, { staffing: setup.staffing });
    const names = new Map(setup.operators.map((item) => [item.id, item.name])), machineNames = new Map(board.machines.map((item) => [item.machine_id, item.machine_id]));
    const after = simulatedBoard(board, base, changes);
    const common = { setup, base, names, machineNames, flowToday: lineFlow(board), changes, generatedAt: "2026-12-28T13:30:00Z" };
    const simulated = createShiftAssemblyReport({ ...common, kind: "simulada", board: after, assembly: applyChanges(original, changes), flow: lineFlow(after) });
    expect(simulated.title).toBe("Montagem do turno (simulação)");
    expect(simulated.tables.map((table) => table.id)).toEqual(["posts", "changes", "stages"]);
    expect(simulated.tables[0].rows.filter((row) => row.post === "Projepack").map((row) => [row.person, row.situation])).toEqual([["Luana", "Na escala"], ["Mateus", "Na escala"],
      ["Bianca", "Mudança simulada"], ["Heitor", "Mudança simulada"], ["Renato", "Ausente hoje"], ["Rita", "Ausente hoje"]]);
    expect(simulated.tables[1].rows).toEqual([{ person: "Bianca", from: "Bancada", to: "Projepack", level: "Nível 4" }, { person: "Heitor", from: "Sem posto", to: "Projepack", level: "Nível 3" }]);
    expect(simulated.summary.find((item) => item.key === "line").value).toBe(1914);
    const definitive = createShiftAssemblyReport({ ...common, kind: "definitiva", board, assembly: original, flow: lineFlow(board) });
    expect(definitive.tables.map((table) => table.id)).toEqual(["posts", "stages"]);
    expect(definitive.tables[0].rows.filter((row) => row.post === "Manual").map((row) => row.situation)).toEqual(["Vaga sem ninguém", "Vaga sem ninguém"]);
    expect(definitive.tables[0].rows.at(-1)).toMatchObject({ post: "Sem posto hoje", person: "Heitor" });
    expect(JSON.stringify(definitive)).not.toMatch(/atestado|\(falta\)/i);
    workspace.current = { id: "OUTRO", generation: 1 };
    expect(() => createShiftAssemblyReport({ ...common, kind: "definitiva", board, assembly: original, flow: lineFlow(board) })).toThrow(/setor mudou/);
    workspace.current = { id: "LSM", generation: 1, name: "LSM" };
  });
});
