import { beforeEach, describe, expect, it, vi } from "vitest";
const rpc = vi.hoisted(() => vi.fn());
vi.mock("@/lib/supabaseClient", () => ({ supabase: {} }));
vi.mock("@/lib/capacityEngineService", async (original) => ({ ...(await original()), readOtherSector: rpc }));
import { absentOperators, estimateStages, extraChanges, fetchSectorSnapshot, joinSectors, levelFor, lineBalance, makeChange, missingPeople, sectorBalance, simulateShift, simulationBase, simulationEvents, stagesWithoutRate, suggestChanges } from "./capacitySimulation";

const machine = (id, stage, coverage, nominal, extra = {}) => ({ machine_id: id, machine_name: id, machine_type_id: `t-${stage}`, stage_code: stage, crew_required: 1, scheduled_minutes: 465, coverage, nominal_capacity: nominal, ...extra });
const stage = (code, per_piece, line_equivalent, extra = {}) => ({ stage_code: code, per_piece, line_equivalent, comparable: true, unit: "pecas", target: 1000, ...extra });
const board = {
  date: "2026-12-28", shift_code: "T1", by_lot: true,
  machines: [machine("furadeira", "furacao", 1, 800), machine("cnc1", "usinagem", 0, 300), machine("cnc2", "usinagem", 0, 300), machine("mesa", "embalagem", 0, 1000, { crew_required: 2 }),
    machine("serra", "corte", 1, null), machine("adm", "adm", 0, 50)],
  stages: [stage("corte", 0.1, null, { unit: "chapas", target: null }), stage("furacao", 0.5, 1600), stage("usinagem", 0.4, 0), stage("embalagem", 1, 0), stage("adm", null, null, { comparable: false, target: null })],
};
const staff = (operator_id, machine_id, extra = {}) => ({ id: `s-${operator_id}`, operator_id, machine_id, shift_code: "T1", fraction: 1, valid_from: "2026-01-01", valid_until: null, ...extra });
const skill = (operator_id, stageCode, level, extra = {}) => ({ operator_id, machine_type_id: `t-${stageCode}`, machine_id: null, level, valid_until: null, ...extra });
const setup = {
  operators: [["ana", "T1"], ["bia", "T1"], ["caio", "T1"], ["davi", "T1"], ["eva", "T2"]].map(([id, shift_code]) => ({ id, name: id, shift_code })),
  staffing: [staff("ana", "furadeira"), staff("bia", "furadeira"), staff("davi", "cnc1"), staff("eva", "mesa", { shift_code: "T2" }), staff("caio", "mesa", { valid_until: "2026-12-01" })],
  skills: [skill("ana", "usinagem", 1), skill("bia", "usinagem", 3), skill("bia", "embalagem", 2), skill("caio", "embalagem", 4), skill("davi", "usinagem", 3, { valid_until: "2026-12-01" })],
};
const base = (absent = ["davi"]) => simulationBase({ board, setup, absent: new Set(absent) });

describe("equilíbrio da linha", () => {
  it("vai de 0 a 100% e ignora o que passa da meta", () => {
    const even = [stage("a", 1, 1000), stage("b", 1, 1000)];
    expect(lineBalance(even, 1000)).toMatchObject({ index: 1, line: 1000 });
    expect(lineBalance([stage("a", 1, 4000), stage("b", 1, 1000)], 1000).index).toBe(1);
    expect(lineBalance([stage("a", 1, 1000), stage("b", 1, 500)], 1000)).toMatchObject({ index: 500 / 750, line: 500, weakest: "b" });
    expect(lineBalance([stage("a", 1, 1000), stage("b", 1, 0)], 1000)).toMatchObject({ index: 0, line: 0, weakest: "b" });
    expect(lineBalance([stage("a", 1, null)], 1000).index).toBeNull();
  });
  it("aponta a etapa da linha que não tem meta, sem tratá-la como zero", () => {
    expect(stagesWithoutRate(board.stages)).toEqual(["corte"]);
    expect(lineBalance(board.stages, 1000).rows.map((row) => row.stage_code)).toEqual(["furacao", "usinagem", "embalagem"]);
  });
});

describe("retrato do turno", () => {
  it("lê só a escala válida do turno, o nível vigente e a ausência confirmada", () => {
    const value = base();
    expect(value.goal).toBe(1000);
    expect(value.people.map((person) => [person.id, person.machineId, person.absent])).toEqual([["ana", "furadeira", false], ["bia", "furadeira", false], ["caio", null, false], ["davi", "cnc1", true]]);
    expect(value.machines.find((item) => item.id === "furadeira").people).toBe(2);
    expect(levelFor(value, "davi", { id: "cnc1", type: "t-usinagem" })).toBe(2);
    expect(value.fractions).toEqual({ corte: 0.1, furacao: 0.5, usinagem: 0.4, embalagem: 1 });
  });
  it("considera ausente quem falta dentro do horário do turno, inclusive virando a noite", () => {
    const absence = (operator_id, starts_at, ends_at, status = "confirmada") => ({ operator_id, starts_at, ends_at, status });
    const list = [absence("a", "2026-12-28T09:00:00Z", "2026-12-28T17:45:00Z"), absence("b", "2026-12-28T17:45:00Z", "2026-12-29T00:00:00Z"), absence("c", "2026-12-28T09:00:00Z", "2026-12-28T12:00:00Z", "previa")];
    expect([...absentOperators({ absences: list, template: { starts: "06:00:00", ends: "14:45:00" }, date: "2026-12-28" })]).toEqual(["a"]);
    expect([...absentOperators({ absences: list, template: { starts: "17:00", ends: "02:00" }, date: "2026-12-28" })]).toEqual(["b"]);
  });
});

describe("mudanças simuladas", () => {
  beforeEach(() => rpc.mockReset());
  it("monta troca, pessoa a mais e falta com os minutos do posto", () => {
    const value = base();
    const changes = [makeChange(value, "bia", "cnc1"), makeChange(value, "extra", "mesa"), makeChange(value, "ana", null)];
    expect(simulationEvents(value, changes)).toEqual([
      { type: "move", work_date: "2026-12-28", shift_code: "T1", operator_id: "bia", from_machine_id: "furadeira", to_machine_id: "cnc1", minutes: 465 },
      { type: "move", work_date: "2026-12-28", shift_code: "T1", to_machine_id: "mesa", minutes: 465 },
      { type: "move", work_date: "2026-12-28", shift_code: "T1", operator_id: "ana", from_machine_id: "furadeira", minutes: 465 },
    ]);
  });
  it("mostra o número do banco, do turno pedido, e só lê", async () => {
    rpc.mockResolvedValue({ days: [{ shift_code: "T2" }, { shift_code: "T1", before: { line_capacity: 0 }, after: { line_capacity: 500 } }] });
    const value = base();
    expect(await simulateShift({ sector: "lsm", base: value, changes: [makeChange(value, "extra", "mesa")] })).toEqual({ before: { line_capacity: 0 }, after: { line_capacity: 500 } });
    expect(rpc.mock.calls.map(([call]) => [call.name, call.sector])).toEqual([["cap_simulate_v1", "lsm"]]);
    expect(rpc.mock.calls[0][0].params).toMatchObject({ p_from: "2026-12-28", p_to: "2026-12-28", p_fractions: value.fractions });
  });
});

describe("sugestão automática", () => {
  it("usa quem está livre e quem sobra, respeita o nível e não abre outro buraco", () => {
    const value = base();
    const changes = suggestChanges(value);
    const moves = changes.map((change) => [change.person, change.from, change.to]);
    expect(moves).toContainEqual(["caio", null, "mesa"]);
    expect(moves.find(([person]) => person === "bia")[1]).toBe("furadeira");
    expect(moves.some(([person]) => ["ana", "davi", "eva"].includes(person))).toBe(false);
    // a Furação continua coberta: só saiu a pessoa que sobrava
    expect(estimateStages(value, changes).get("furacao")).toBe(1600);
    const before = estimateStages(value), after = estimateStages(value, changes);
    expect(Math.min(...after.values())).toBeGreaterThan(Math.min(...before.values()));
  });
  it("diz quantas pessoas ainda faltam e, com elas, a linha chega aonde a meta permite", () => {
    const value = base();
    const changes = suggestChanges(value);
    const needs = missingPeople(value, changes);
    const full = [...changes, ...extraChanges(value, needs)];
    expect(needs.length).toBeGreaterThan(0);
    expect(missingPeople(value, full)).toEqual([]);
    expect(estimateStages(value, full).get("embalagem")).toBe(1000);
    expect(estimateStages(value, full).get("usinagem")).toBe(1500);
  });
  it("não tira gente de etapa da linha sem meta: o buraco não apareceria na conta", () => {
    const value = simulationBase({ board, setup: { ...setup, operators: [...setup.operators, { id: "gil", name: "gil", shift_code: "T1" }], staffing: [staff("gil", "serra")], skills: [skill("gil", "embalagem", 4)] } });
    expect(suggestChanges(value)).toEqual([]);
  });
  it("sem ninguém habilitado não inventa troca", () => {
    const value = simulationBase({ board, setup: { ...setup, skills: [] }, absent: new Set() });
    expect(suggestChanges(value)).toEqual([]);
  });
});

describe("vários setores", () => {
  // CS: metade do tamanho, embalagem parada e ninguém sobrando.
  const csBoard = { date: "2026-12-28", shift_code: "T1", by_lot: false, machines: [{ ...machine("cs-corte", "corte", 1, 200), machine_type_id: "cs-t-corte" }, { ...machine("cs-mesa", "embalagem", 0, 200), machine_type_id: "cs-t-embalagem" }],
    stages: [stage("corte", null, 200, { target: 200 }), stage("embalagem", null, 0, { target: 200 })] };
  const csSetup = { machine_types: [{ id: "cs-t-corte", stage_code: "corte" }, { id: "cs-t-embalagem", stage_code: "embalagem" }], operators: [{ id: "rui", name: "rui", shift_code: "T1" }], staffing: [staff("rui", "cs-corte")], skills: [] };
  const lsmBoard = { ...board, machines: [machine("mesa1", "embalagem", 1, 1000)], stages: [stage("embalagem", 1, 1000)] };
  const lsmSetup = { machine_types: [{ id: "t-embalagem", stage_code: "embalagem" }], operators: [{ id: "ana", name: "ana", shift_code: "T1" }, { id: "caio", name: "caio", shift_code: "T1" }], staffing: [staff("ana", "mesa1")], skills: [skill("ana", "embalagem", 4), skill("caio", "embalagem", 3)] };
  const sectors = [{ id: "lsm", name: "LSM", board: lsmBoard, base: simulationBase({ board: lsmBoard, setup: lsmSetup }) }, { id: "cs", name: "CS", board: csBoard, base: simulationBase({ board: csBoard, setup: csSetup }) }];
  beforeEach(() => rpc.mockReset());

  it("mede o equilíbrio pela parte da própria meta que cada setor atende", () => {
    expect(sectorBalance([{ id: "a", line: 800, goal: 1600 }, { id: "b", line: 300, goal: 300 }])).toMatchObject({ index: 0.5 / 0.75, weakest: "a" });
    expect(sectorBalance([{ id: "a", line: 1600, goal: 1600 }, { id: "b", line: 900, goal: 300 }])).toMatchObject({ index: 1, weakest: null });
    expect(sectorBalance([{ id: "a", line: 1600, goal: 1600 }, { id: "b", line: null, goal: null }]).index).toBeNull();
  });
  it("empresta quem está livre em um setor para a mesma etapa do outro", () => {
    const joined = joinSectors(sectors);
    expect(levelFor(joined, "caio", joined.machines.find((item) => item.id === "cs-mesa"))).toBe(3);
    const changes = suggestChanges(joined);
    expect(changes.map((change) => [change.person, change.from, change.to])).toEqual([["caio", null, "cs-mesa"]]);
    expect(missingPeople(joined, changes)).toEqual([]);
  });
  it("leva para cada setor só a parte dele da troca", () => {
    const joined = joinSectors(sectors);
    const changes = [makeChange(joined, "ana", "cs-mesa")];
    expect(simulationEvents(sectors[0].base, changes)).toEqual([expect.objectContaining({ operator_id: "ana", from_machine_id: "mesa1" })]);
    expect(simulationEvents(sectors[0].base, changes)[0]).not.toHaveProperty("to_machine_id");
    expect(simulationEvents(sectors[1].base, changes)[0]).toMatchObject({ to_machine_id: "cs-mesa" });
    expect(simulationEvents(sectors[1].base, changes)[0]).not.toHaveProperty("from_machine_id");
  });
  it("quem trabalha nos dois setores não é movido sozinho", () => {
    const both = [sectors[0], { ...sectors[1], base: simulationBase({ board: csBoard, setup: { ...csSetup, operators: [{ id: "ana", name: "ana", shift_code: "T1" }], staffing: [staff("ana", "cs-corte")] } }) }];
    const joined = joinSectors(both);
    expect(joined.people.filter((person) => person.id === "ana")).toHaveLength(1);
    expect(joined.people.find((person) => person.id === "ana").split).toBe(true);
  });
  it("lê o outro setor pelo identificador dele e reconhece setor sem capacidade configurada", async () => {
    rpc.mockImplementation(async ({ name }) => (name === "cap_setup_state_v1" ? { sector_id: "cs", configured: false } : null));
    expect(await fetchSectorSnapshot({ sector: "cs", date: "2026-12-28", shift: "T1", lotsReady: true })).toMatchObject({ board: null });
    expect(rpc).toHaveBeenCalledTimes(1);
    rpc.mockImplementation(async ({ name }) => (name === "cap_setup_state_v1" ? { sector_id: "cs", configured: true } : { name }));
    await fetchSectorSnapshot({ sector: "cs", date: "2026-12-28", shift: "T1", lotsReady: true });
    expect(rpc.mock.calls.slice(1).map(([call]) => [call.sector, call.name])).toEqual([["cs", "cap_setup_state_v1"], ["cs", "cap_board_v2"], ["cs", "cap_calendar_v1"]]);
    rpc.mockResolvedValue({ sector_id: "lsm", configured: true });
    await expect(fetchSectorSnapshot({ sector: "cs", date: "2026-12-28", shift: "T1" })).rejects.toThrow("não confirmou o setor");
  });
});
