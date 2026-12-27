import { describe, expect, it, vi } from "vitest";
vi.mock("@/lib/supabaseClient", () => ({ supabase: {} }));
import { lineActions, lineFlow, stageStaff, stagesOutsideLine } from "./capacityImpact";

const machine = (id, stage_code, coverage, extra = {}) => ({ machine_id: id, machine_name: id, stage_code, coverage, crew_required: 1, scheduled_minutes: 465, rate_source: "meta_celula", ...extra });
const stage = (stage_code, per_piece, available, target, extra = {}) => ({ stage_code, per_piece, available, nominal: target, target, unit: "pecas", comparable: per_piece != null, ...extra });
const board = { by_lot: true, pieces_per_cover: 380, lots: { lots: [] },
  machines: [machine("s1", "corte", 1, { rate_source: "sem_taxa" }), machine("f1", "furacao", 1), machine("f2", "furacao", 0), machine("f3", "furacao", 0, { rate_source: "sem_equipe" }), machine("u1", "usinagem", 0), machine("m1", "montagem", 1), machine("e1", "embalagem", 1)],
  stages: [stage("corte", 0.1, null, null, { unit: "chapas" }), stage("furacao", 0.5, 400, 800), stage("usinagem", 0.4, 0, 640), stage("montagem", 1, 900, 900), stage("embalagem", 1, 1000, 1000), stage("adm", null, null, null)] };

describe("impacto da linha", () => {
  it("separa falta de máquina de falta de gente", () => {
    const flow = lineFlow(board);
    expect(flow.goal).toBe(1000);
    expect(flow.stages.map((item) => [item.stage_code, item.reason])).toEqual([["corte", "no_rate"], ["furacao", "staff"], ["usinagem", "unstaffed"], ["montagem", "machine"], ["embalagem", "ok"]]);
    expect(flow.line).toBe(0);
    expect(stagesOutsideLine(board).map((item) => item.stage_code)).toEqual(["adm"]);
  });
  it("posto sem equipe não conta como posto parado", () => {
    expect(stageStaff(board).get("furacao")).toMatchObject({ posts: 2, covered: 1, waiting: 1, crew: 2, people: 1 });
  });
  it("ordena pelo que mais segura e diz até onde a linha vai ao resolver cada uma", () => {
    const { actions, noRate } = lineActions(lineFlow(board));
    expect(actions.map((item) => [item.stage_code, item.missingPeople, item.lineIfFixed, item.gain])).toEqual([["usinagem", 1, 800, 800], ["furacao", 1, 900, 100], ["montagem", 0, 1000, 100]]);
    expect(noRate.map((item) => item.stage_code)).toEqual(["corte"]);
  });
  it("pede só a gente que falta para a meta da linha, não a lotação de todos os postos", () => {
    const seven = { ...board, machines: Array.from({ length: 7 }, (_, index) => machine(`u${index}`, "usinagem", 0)), stages: [stage("usinagem", 0.4, 0, 1400), stage("embalagem", 1, 0, 1600)] };
    seven.machines.push(machine("e1", "embalagem", 0));
    const { actions, people, reached } = lineActions(lineFlow(seven));
    // 1.600 × 0,4 = 640 de 1.400 possíveis: 4 dos 7 postos.
    expect(actions.map((item) => [item.stage_code, item.missingPeople, item.gain])).toEqual([["usinagem", 4, 0], ["embalagem", 1, 1600]]);
    expect([people, reached]).toEqual([5, 1600]);
  });
  it("o possível é a capacidade das máquinas, não a meta da etapa", () => {
    const value = { ...board, stages: [stage("montagem", 1, 700, 1200, { nominal: 700 }), stage("embalagem", 1, 1000, 1000)] };
    const montagem = lineFlow(value).stages[0];
    expect(montagem).toMatchObject({ possible: 700, stageGoal: 1200, reason: "machine", machineShort: true, goalShort: false });
    const lowGoal = { ...board, stages: [stage("montagem", 1, 1000, 600, { nominal: 1000 }), stage("embalagem", 1, 1000, 1000)] };
    expect(lineFlow(lowGoal).stages[0]).toMatchObject({ reason: "ok", goalShort: true, machineShort: false });
  });
  it("linha que bate a meta não pede nada", () => {
    const full = { ...board, stages: [stage("embalagem", 1, 1000, 1000)] };
    expect(lineActions(lineFlow(full)).actions).toEqual([]);
  });
});
