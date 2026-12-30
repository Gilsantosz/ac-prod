import { describe, expect, it } from "vitest";
import {
  EMPTY_FILTERS,
  cellOptions,
  filterMachines,
  filterOperators,
  hasActiveFilters,
  rankOperatorsForMachine,
  shiftLabel,
  shiftOptions,
} from "./capacityEngineFilters";

const draft = {
  shifts: [{ code: "T1", active: true }, { code: "T2", active: true }, { code: "T3", active: false }],
  machines: [
    { machine_id: "m1", name: "Biesse 1", cell_name: "Corte ", type_key: "corte" },
    { machine_id: "m2", name: "Homag", cell_name: "Bordo", type_key: "borda" },
    { machine_id: "m3", name: "Furadeira", cell_name: "Furação", type_key: "furo" },
  ],
  staffing: [
    { operator_id: "a", machine_id: "m1", shift_code: "T1" },
    { operator_id: "c", machine_id: "m2", shift_code: "T2" },
  ],
  skills: new Map([
    ["a|corte", { level: 3 }],
    ["b|borda", { level: 1 }],
    ["c|borda", { level: 4 }],
    ["d|borda", { level: 2 }],
  ]),
};
const types = [{ key: "corte" }, { key: "borda" }, { key: "furo" }];
const operators = [
  { id: "a", name: "Ana Conceição", registration: "1001", shift_code: "T1" },
  { id: "b", name: "Bruno", registration: "2002", shift_code: "T1" },
  { id: "c", name: "Carla", registration: null, shift_code: "T2" },
  { id: "d", name: "Davi", registration: "4004", shift_code: "T2" },
  { id: "e", name: "Edu", registration: "5005", shift_code: null },
];
const ids = (rows) => rows.map((row) => row.id ?? row.machine_id ?? row.operator.id);
const filter = (patch) => ids(filterOperators(operators, { filters: { ...EMPTY_FILTERS, ...patch }, draft, types }));

describe("filtros da matriz de habilidades", () => {
  it("sem filtros mostra todos", () => {
    expect(filter({})).toEqual(["a", "b", "c", "d", "e"]);
    expect(hasActiveFilters(EMPTY_FILTERS)).toBe(false);
    expect(hasActiveFilters({ ...EMPTY_FILTERS, situation: "autonomo" })).toBe(true);
  });

  it("busca por nome sem acento ou pela matrícula", () => {
    expect(filter({ search: "conceicao" })).toEqual(["a"]);
    expect(filter({ search: " 2002 " })).toEqual(["b"]);
  });

  it("filtra pela célula da escala e pelo turno do operador", () => {
    expect(filter({ cell: "Corte" })).toEqual(["a"]);
    expect(filter({ cell: "Bordo" })).toEqual(["c"]);
    expect(filter({ shift: "T2" })).toEqual(["c", "d"]);
    expect(filter({ shift: "T2", cell: "Corte" })).toEqual([]);
  });

  it("filtra pela situação da habilidade e da escala", () => {
    expect(filter({ situation: "sem_habilidade" })).toEqual(["e"]);
    expect(filter({ situation: "autonomo" })).toEqual(["a", "c"]);
    expect(filter({ situation: "em_treino" })).toEqual(["b", "d"]);
    expect(filter({ situation: "fora_escala" })).toEqual(["b", "d", "e"]);
  });
});

describe("filtros da escala padrão", () => {
  const operatorName = new Map(operators.map((o) => [o.id, o.name]));
  const machines = (patch, shift = "T1") => ids(filterMachines(draft.machines, { filters: { ...EMPTY_FILTERS, ...patch }, draft, shift, operatorName }));

  it("separa máquinas com e sem operador no turno escolhido", () => {
    expect(machines({ situation: "sem_operador" })).toEqual(["m2", "m3"]);
    expect(machines({ situation: "com_operador" })).toEqual(["m1"]);
    expect(machines({ situation: "com_operador" }, "T2")).toEqual(["m2"]);
  });

  it("busca pela máquina, pela célula ou por quem está nela", () => {
    expect(machines({ search: "homag" })).toEqual(["m2"]);
    expect(machines({ search: "furacao" })).toEqual(["m3"]);
    expect(machines({ search: "ana" })).toEqual(["m1"]);
    expect(machines({ cell: "Corte" })).toEqual(["m1"]);
  });

  it("ordena quem adicionar: o turno da escala primeiro, do maior nível na máquina para o menor", () => {
    const ranked = rankOperatorsForMachine(operators, { draft, machine: draft.machines[1], shift: "T2" });
    expect(ranked.map((r) => `${r.operator.id}${r.level}${r.sameShift ? "+" : "-"}`)).toEqual(["c4+", "d2+", "e0+", "b1-", "a0-"]);
  });
});

describe("opções dos seletores", () => {
  it("lista células e turnos sem repetir", () => {
    expect(cellOptions(draft.machines)).toEqual(["Bordo", "Corte", "Furação"]);
    expect(shiftOptions(draft, operators)).toEqual(["T1", "T2"]);
    expect(shiftLabel("T2")).toBe("2º turno");
    expect(shiftLabel("X")).toBe("X");
  });
});

describe("cobertura da escala padrão", () => {
  it("conta por turno e por célula as máquinas com alguém, as completas e as vazias", async () => {
    const { machineCrew, staffingCoverage } = await import("./capacityEngineFilters");
    const machines = [{ machine_id: "a", name: "Biesse", cell_name: "Corte", type_key: "t1", crew_required: 2 }, { machine_id: "b", name: "Giben", cell_name: "Corte", type_key: "t1" }, { machine_id: "c", name: "Homag", cell_name: "Bordo", type_key: "t2" }];
    const draft = { types: [{ key: "t1", crew_required: 1 }, { key: "t2", crew_required: 3 }],
      staffing: [{ operator_id: "o1", machine_id: "a", shift_code: "T1" }, { operator_id: "o2", machine_id: "b", shift_code: "T1" }, { operator_id: "o3", machine_id: "c", shift_code: "T2" }, { operator_id: "o4", machine_id: "x", shift_code: "T1" }] };
    expect(machineCrew(machines[0], draft.types)).toBe(2);
    expect(machineCrew(machines[2], draft.types)).toBe(3);
    const [t1, t2] = staffingCoverage({ draft, machines, shifts: ["T1", "T2"] });
    expect(t1).toMatchObject({ code: "T1", posts: 3, staffed: 2, complete: 1, people: 2, links: 2 });
    expect(t1.empty.map((machine) => machine.name)).toEqual(["Homag"]);
    expect(t1.cells.map((cell) => [cell.cell, cell.staffed, cell.posts])).toEqual([["Bordo", 0, 1], ["Corte", 2, 2]]);
    expect(t2).toMatchObject({ staffed: 1, complete: 0, people: 1 });
  });
});
