import { describe, expect, it } from "vitest";
import {
  assessPcpPeopleCapacity,
  proposePcpPeopleRevision,
} from "./peoplePcpCapacity";
const date = "2026-10-05";
const stations = [
  {
    id: "machine-a",
    cell_id: "cut",
    cell_name: "Corte",
    metric_unit: "pieces",
    shifts: ["1º Turno"],
  },
  {
    id: "machine-b",
    cell_id: "cut",
    cell_name: "Corte",
    metric_unit: "pieces",
    shifts: ["1º Turno"],
  },
  {
    id: "machine-edge",
    cell_id: "edge",
    cell_name: "Bordo",
    metric_unit: "meters",
    shifts: ["1º Turno"],
  },
  {
    id: "machine-pack",
    cell_id: "pack",
    cell_name: "Embalagem",
    metric_unit: "pieces",
    shifts: ["1º Turno"],
  },
];
const task = (id, quantity = 60, overrides = {}) => ({
  id,
  orderId: "order-1",
  stage: "cut",
  unit: "pieces",
  date,
  machineId: "machine-a",
  shift: "1º Turno",
  quantity,
  sequence: 1,
  priority: 5,
  snapshot_token: "ledger-version-9",
  ...overrides,
});
const row = (overrides = {}) => ({
  date,
  cell: "Corte",
  cell_id: "cut",
  shift: "1º Turno",
  unit: "pieces",
  machine_id: null,
  estimated_capacity: 100,
  coverage_complete: true,
  model_revision: 3,
  ...overrides,
});
const capacity = (rows = [row()]) => ({
  rows,
  methodology: "people-capacity/1",
  incomplete: false,
  projection_horizon: { from: date, to: "2026-10-08" },
});
const assess = (tasks, source = capacity()) =>
  assessPcpPeopleCapacity({ tasks, stations, capacity: source });
const idFactory = ({ originalId, part, date: next }) =>
  "00000000-0000-4000-8000-" +
  String(
    Number(next.slice(-2)) * 100 + part + (originalId === "b" ? 10 : 0),
  ).padStart(12, "0");
const propose = (tasks, source = capacity(), overrides = {}) =>
  proposePcpPeopleRevision({
    tasks,
    stations,
    capacity: source,
    makeTaskId: idFactory,
    ...overrides,
  });

describe("PCP versus capacidade de pessoas sem duplicar pools", () => {
  it("duas máquinas compartilham capacidade de célula100 para120, risco20", () => {
    const result = assess([
      task("a"),
      task("b", 60, { machineId: "machine-b" }),
    ]);
    expect(result.groups).toHaveLength(1);
    expect(result.groups[0]).toMatchObject({
      scopeType: "shared_cell",
      machineId: null,
      quantity: 120,
      capacity: 100,
      excess: 20,
      utilization: 120,
      complete: true,
    });
    expect(result).not.toHaveProperty("total_capacity");
  });
  it("previsões específicas de recurso permanecem separadas", () => {
    const source = capacity([
      row({ machine_id: "machine-a", estimated_capacity: 50 }),
      row({ machine_id: "machine-b", estimated_capacity: 80 }),
    ]);
    const result = assess(
      [task("a"), task("b", 60, { machineId: "machine-b" })],
      source,
    );
    expect(result.groups).toHaveLength(2);
    expect(
      result.groups.map((group) => [
        group.machineId,
        group.capacity,
        group.excess,
      ]),
    ).toEqual([
      ["machine-a", 50, 10],
      ["machine-b", 80, 0],
    ]);
  });
  it("modelo de célula e máquina sobrepostos não viramcapacidade independente", () => {
    const result = assess(
      [task("a")],
      capacity([
        row(),
        row({ machine_id: "machine-a", estimated_capacity: 80 }),
      ]),
    );
    expect(result.groups[0]).toMatchObject({
      complete: false,
      capacity: null,
      excess: null,
    });
    expect(result.groups[0].issues).toContainEqual(
      expect.objectContaining({ code: "CAPACITY_SCOPE_AMBIGUOUS" }),
    );
  });
  it("zero confirmado representa risco real; desconhecido ou unidade incompatível énull", () => {
    expect(
      assess([task("a")], capacity([row({ estimated_capacity: 0 })])).groups[0],
    ).toMatchObject({ capacity: 0, excess: 60, complete: true });
    expect(
      assess(
        [task("a")],
        capacity([row({ estimated_capacity: null, coverage_complete: false })]),
      ).groups[0],
    ).toMatchObject({ capacity: null, excess: null, complete: false });
    expect(
      assess([task("a")], capacity([row({ unit: "meters" })])).groups[0]
        .capacity,
    ).toBeNull();
  });
  it("etapas seriais e metros/peças não se somam num total", () => {
    const tasks = [
      task("cut"),
      task("pack", 60, { machineId: "machine-pack", stage: "packaging" }),
      task("edge", 20.5, {
        machineId: "machine-edge",
        stage: "edge",
        unit: "meters",
      }),
    ];
    const result = assess(
      tasks,
      capacity([
        row(),
        row({ cell: "Embalagem", cell_id: "pack" }),
        row({ cell: "Bordo", cell_id: "edge", unit: "meters" }),
      ]),
    );
    expect(result.groups).toHaveLength(3);
    expect(result.groups.map((group) => [group.stage, group.unit])).toEqual([
      ["cut", "pieces"],
      ["packaging", "pieces"],
      ["edge", "meters"],
    ]);
    expect(result).not.toHaveProperty("total_quantity");
  });
  it("origem/quantidade/posto/operação/turno incompletos bloqueiam avaliação", () => {
    expect(assess([task("a", 1.5)]).groups[0].complete).toBe(false);
    expect(
      assess([task("a", 10, { snapshot_token: "" })]).groups[0].complete,
    ).toBe(false);
    expect(assess([task("a", 10, { stage: "edge" })]).groups[0].complete).toBe(
      false,
    );
    expect(
      assess([task("a", 10, { shift: "2º Turno" })]).groups[0].complete,
    ).toBe(false);
    expect(
      assess([task("a", 10, { machineId: "unknown" })]).groups[0].complete,
    ).toBe(false);
  });
  it("IDs duplicados, previsão duplicada e tarefa fora horizonte não são válidos", () => {
    expect(assess([task("a"), task("a")]).incomplete).toBe(true);
    expect(
      assess([task("a")], capacity([row(), row()])).groups[0].complete,
    ).toBe(false);
    expect(
      assess([task("a", 10, { date: "2026-10-09" })]).groups[0].complete,
    ).toBe(false);
    expect(() =>
      assessPcpPeopleCapacity({
        tasks: [],
        stations,
        capacity: capacity(),
        from: date,
        to: "2026-10-09",
      }),
    ).toThrow(/fora da previsão/);
  });
});

describe("proposta conservadora de revisão existente, sem publicar", () => {
  it("divide excedente só em data posterior conhecida, preserva identidade/roteiro/token e volume", () => {
    const original = task("a", 150);
    const result = propose(
      [original],
      capacity([row(), row({ date: "2026-10-06", estimated_capacity: 100 })]),
    );
    expect(result.complete).toBe(true);
    expect(result.tasks.map((item) => [item.date, item.quantity])).toEqual([
      [date, 100],
      ["2026-10-06", 50],
    ]);
    expect(result.tasks.reduce((sum, item) => sum + item.quantity, 0)).toBe(
      150,
    );
    expect(
      result.tasks.every(
        (item) =>
          item.orderId === original.orderId &&
          item.machineId === original.machineId &&
          item.stage === original.stage &&
          item.unit === original.unit &&
          item.shift === original.shift &&
          item.snapshot_token === original.snapshot_token,
      ),
    ).toBe(true);
    expect(result).toMatchObject({
      published: false,
      requiresServerValidation: true,
    });
    expect(original.quantity).toBe(150);
  });
  it("reserva tarefas já programadas no destino antes de realocar excedente", () => {
    const original = [task("a", 150), task("b", 80, { date: "2026-10-06" })];
    const source = capacity([
      row(),
      row({ date: "2026-10-06" }),
      row({ date: "2026-10-07" }),
    ]);
    const result = propose(original, source);
    expect(result.complete).toBe(true);
    expect(result.tasks.filter((item) => item.id === "b")).toEqual([
      original[1],
    ]);
    expect(
      result.changes
        .find((change) => change.taskId === "a")
        .after.map((item) => [item.date, item.quantity]),
    ).toEqual([
      [date, 100],
      ["2026-10-06", 20],
      ["2026-10-07", 30],
    ]);
    const sequences = result.tasks
      .filter((item) => item.date === "2026-10-06")
      .map((item) => item.sequence);
    expect(new Set(sequences).size).toBe(sequences.length);
  });
  it("não passa do horizonte, não reduz volume e mantém original inteiro se há pendência", () => {
    const tasks = [task("a", 150)];
    const result = propose(tasks);
    expect(result.complete).toBe(false);
    expect(result.tasks).toEqual(tasks);
    expect(result.changes).toEqual([]);
    expect(result.pending).toContainEqual(
      expect.objectContaining({
        code: "HORIZON_CAPACITY_INSUFFICIENT",
        quantity: 50,
      }),
    );
  });
  it("capacidade original desconhecida fica pendente mesmo com previsão futura", () => {
    const tasks = [task("a", 50)];
    const result = propose(
      tasks,
      capacity([
        row({ estimated_capacity: null, coverage_complete: false }),
        row({ date: "2026-10-06" }),
      ]),
    );
    expect(result.complete).toBe(false);
    expect(result.tasks).toEqual(tasks);
    expect(result.pending[0].code).toBe("CURRENT_BASE_UNKNOWN");
  });
  it("não usa outra máquina, turno ou unidade para resolver um déficit", () => {
    const tasks = [task("a", 150)];
    const source = capacity([
      row(),
      row({ date: "2026-10-06", machine_id: "machine-b" }),
      row({ date: "2026-10-07", shift: "2º Turno" }),
      row({ date: "2026-10-08", unit: "meters" }),
    ]);
    expect(propose(tasks, source).tasks).toEqual(tasks);
    expect(propose(tasks, source).complete).toBe(false);
  });
  it("divisão sem UUIDfactory ou com IDs duplicados não gera rascunho inválido", () => {
    const tasks = [task("a", 150)];
    const source = capacity([row(), row({ date: "2026-10-06" })]);
    const result = propose(tasks, source, { makeTaskId: undefined });
    expect(result.tasks).toEqual(tasks);
    expect(
      result.pending.some((item) => item.code === "SPLIT_ID_REQUIRED"),
    ).toBe(true);
    expect(propose(tasks, source, { makeTaskId: () => "a" }).complete).toBe(
      false,
    );
  });
  it("movimento integral de tarefa preserva UUID sem precisar de split", () => {
    const result = propose(
      [task("a", 80)],
      capacity([row({ estimated_capacity: 0 }), row({ date: "2026-10-06" })]),
      { makeTaskId: undefined },
    );
    expect(result.complete).toBe(true);
    expect(result.tasks).toEqual([{ ...task("a", 80), date: "2026-10-06" }]);
  });
  it("tarefas já seguras permanecem integralmente iguais, sem mudanças ou publicação", () => {
    const tasks = [task("a", 30), task("b", 40, { sequence: 2 })];
    const result = propose(tasks);
    expect(result.tasks).toEqual(tasks);
    expect(result.changes).toEqual([]);
    expect(result.complete).toBe(true);
    expect(result.published).toBe(false);
  });
  it("metros mantém3 casas e peças não arredonda capacidade fracionária para cima", () => {
    const meterTask = task("edge", 0.003, {
      machineId: "machine-edge",
      stage: "edge",
      unit: "meters",
    });
    const source = capacity([
      row({
        cell: "Bordo",
        cell_id: "edge",
        unit: "meters",
        estimated_capacity: 0.0015,
      }),
      row({
        date: "2026-10-06",
        cell: "Bordo",
        cell_id: "edge",
        unit: "meters",
        estimated_capacity: 0.002,
      }),
    ]);
    const result = propose([meterTask], source);
    expect(result.tasks.map((item) => item.quantity)).toEqual([0.001, 0.002]);
    const pieces = propose(
      [task("a", 101)],
      capacity([
        row({ estimated_capacity: 100.9 }),
        row({ date: "2026-10-06" }),
      ]),
    );
    expect(pieces.tasks.map((item) => item.quantity)).toEqual([100, 1]);
  });
});
