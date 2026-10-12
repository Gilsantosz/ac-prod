import { beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ context: null, goals: vi.fn() }));
vi.mock("@/lib/supabaseClient", () => ({ supabase: {} }));
vi.mock("@/lib/sectorWorkspaceRuntime.mjs", () => ({
  getWorkspaceContext: () => mocks.context,
  workspaceError: (message = "Setor mudou") =>
    Object.assign(new Error(message), { code: "SECTOR_CONTEXT_CHANGED" }),
}));
vi.mock("@/lib/goalProgress", async (importOriginal) => ({
  ...(await importOriginal()),
  fetchGoalProgressContext: mocks.goals,
}));
import {
  assertPeopleSnapshot,
  executePeopleCommand,
  fetchPeopleWorkspace,
} from "./peopleWorkspaceService";

const date = "2026-10-05";
const scope = () => ({
  id: "lsm",
  generation: 1,
  accountId: "account-rh",
  cells: [{ id: "corte", name: "Corte" }],
});
function workspace() {
  const data = Object.fromEntries(
    [
      "employees",
      "employments",
      "employers",
      "calendars",
      "allocations",
      "schedules",
      "skills",
      "employee_skills",
      "vacation_periods",
      "vacations",
      "absences",
      "capacity_models",
      "scenarios",
    ].map((key) => [key, []]),
  );
  return {
    ...data,
    sector_id: "lsm",
    revision: 1,
    config: { pilot_enabled: true },
    permissions: { view_capacity: true, manage_hr_records: true },
    employees: [{ id: "p1" }],
    schedules: [
      {
        employee_id: "p1",
        cell_id: "corte",
        cell_name: "Corte",
        shift: "1",
        work_date: date,
        starts_at: date + "T06:00:00-03:00",
        ends_at: date + "T14:00:00-03:00",
        break_minutes: 0,
        break_intervals: [],
      },
    ],
    capacity_models: [
      {
        cell_id: "corte",
        cell_name: "Corte",
        shift: "1",
        metric_unit: "pieces",
        model_type: "linear",
        rate_per_labor_hour: 10,
        min_staff: 1,
        required_skill_ids: [],
        valid_from: date,
        validation_status: "validated",
        nominal_capacity: 100,
        calibration_source: "Teste sintético",
      },
    ],
  };
}
const goalContext = () => ({
  goals: [
    {
      date,
      cell_name: "Corte",
      shift: "1º Turno",
      metric_unit: "pieces",
      target: 90,
      capacity: 100,
    },
  ],
  calendar: [],
});
function deferred() {
  let resolve, reject;
  const promise = new Promise((yes, no) => {
    resolve = yes;
    reject = no;
  });
  promise.abortSignal = vi.fn(() => promise);
  return { promise, resolve, reject };
}
const clientFor = (promise) => ({ rpc: vi.fn(() => promise) });
const command = (client) => ({
  entity: "absence",
  payload: { employee_id: "p1" },
  requestId: "request-1",
  sectorId: "lsm",
  generation: 1,
  client,
});

beforeEach(() => {
  mocks.context = scope();
  mocks.goals.mockReset().mockResolvedValue(goalContext());
});

describe("leitura de pessoas com barreiras de contexto e cancelamento", () => {
  it("retorna somente resposta completa e registra o contexto capturado do snapshot", async () => {
    const client = clientFor(
      Promise.resolve({ data: workspace(), error: null }),
    );
    const result = await fetchPeopleWorkspace({ from: date, to: date, client });
    expect(client.rpc).toHaveBeenCalledWith("get_hr_workspace_v1", {
      p_from: date,
      p_to: date,
    });
    expect(result.workspace_scope).toEqual({
      id: "lsm",
      generation: 1,
      accountId: "account-rh",
    });
    expect(result.capacity.rows[0]).toMatchObject({
      available_hours: 8,
      estimated_capacity: 80,
      goal: 90,
    });
    expect(result.capacity.incomplete).toBe(false);
  });
  it("troca LSM→CS durante RPC descarta resultado antigo e nem consulta metas", async () => {
    const pending = deferred();
    const result = fetchPeopleWorkspace({
      from: date,
      to: date,
      client: clientFor(pending.promise),
    });
    mocks.context = { ...scope(), id: "cs", generation: 2 };
    pending.resolve({ data: workspace(), error: null });
    await expect(result).rejects.toMatchObject({
      code: "SECTOR_CONTEXT_CHANGED",
    });
    expect(mocks.goals).not.toHaveBeenCalled();
  });
  it("troca de setor enquanto metas carregam descarta a composição inteira", async () => {
    const pendingGoals = deferred();
    mocks.goals.mockReturnValue(pendingGoals.promise);
    const result = fetchPeopleWorkspace({
      from: date,
      to: date,
      client: clientFor(Promise.resolve({ data: workspace(), error: null })),
    });
    await vi.waitFor(() => expect(mocks.goals).toHaveBeenCalled());
    mocks.context = { ...scope(), id: "cs", generation: 2 };
    pendingGoals.resolve(goalContext());
    await expect(result).rejects.toMatchObject({
      code: "SECTOR_CONTEXT_CHANGED",
    });
  });
  it("reativação do mesmo setor ou nova identidade também invalida resposta em curso", async () => {
    const pending = deferred();
    const result = fetchPeopleWorkspace({
      from: date,
      to: date,
      client: clientFor(pending.promise),
    });
    mocks.context = { ...scope(), generation: 2 };
    pending.resolve({ data: workspace(), error: null });
    await expect(result).rejects.toMatchObject({
      code: "SECTOR_CONTEXT_CHANGED",
    });
    const second = deferred();
    mocks.context = scope();
    const next = fetchPeopleWorkspace({
      from: date,
      to: date,
      client: clientFor(second.promise),
    });
    mocks.context = { ...scope(), accountId: "another-account" };
    second.resolve({ data: workspace(), error: null });
    await expect(next).rejects.toMatchObject({
      code: "SECTOR_CONTEXT_CHANGED",
    });
  });
  it("falha de metas não vira meta zero nem snapshot totalmente confirmado", async () => {
    mocks.goals.mockRejectedValue(new Error("Meta: acesso negado"));
    const result = await fetchPeopleWorkspace({
      from: date,
      to: date,
      client: clientFor(Promise.resolve({ data: workspace(), error: null })),
    });
    expect(result.goalError).toMatch(/Metas vigentes indisponíveis/);
    expect(result.capacity.incomplete).toBe(true);
    expect(result.capacity.rows[0]).toMatchObject({
      estimated_capacity: 80,
      available_hours: 8,
      goal: null,
      risk: null,
    });
    expect(result.goalContext).toEqual({ goals: [], calendar: [] });
  });
  it("consulta já cancelada nem inicia RPC", async () => {
    const controller = new AbortController();
    controller.abort();
    const client = clientFor(Promise.resolve({ data: workspace() }));
    await expect(
      fetchPeopleWorkspace({
        from: date,
        to: date,
        signal: controller.signal,
        client,
      }),
    ).rejects.toMatchObject({ name: "AbortError" });
    expect(client.rpc).not.toHaveBeenCalled();
  });
  it("promessa ignorando abort durante RPC não pode devolver salvo/carregado", async () => {
    const pending = deferred();
    const controller = new AbortController();
    const result = fetchPeopleWorkspace({
      from: date,
      to: date,
      signal: controller.signal,
      client: clientFor(pending.promise),
    });
    expect(pending.promise.abortSignal).toHaveBeenCalledWith(controller.signal);
    controller.abort();
    pending.resolve({ data: workspace(), error: null });
    await expect(result).rejects.toMatchObject({ name: "AbortError" });
  });
  it("cancelamento na segunda consulta continua AbortError, sem fallback de metas", async () => {
    const pending = deferred();
    const controller = new AbortController();
    mocks.goals.mockReturnValue(pending.promise);
    const result = fetchPeopleWorkspace({
      from: date,
      to: date,
      signal: controller.signal,
      client: clientFor(
        Object.assign(Promise.resolve({ data: workspace(), error: null }), {
          abortSignal: vi.fn(function () {
            return this;
          }),
        }),
      ),
    });
    await vi.waitFor(() => expect(mocks.goals).toHaveBeenCalled());
    controller.abort();
    pending.resolve(goalContext());
    await expect(result).rejects.toMatchObject({ name: "AbortError" });
  });
  it("projeção incompleta ou de outro setor nunca ébase vazia válida", () => {
    const data = workspace();
    delete data.calendars;
    expect(() => assertPeopleSnapshot(data, scope())).toThrow(/calendars/);
    expect(() =>
      assertPeopleSnapshot({ ...workspace(), sector_id: "cs" }, scope()),
    ).toThrow(/base completa/);
    expect(() =>
      assertPeopleSnapshot({ ...workspace(), complete: false }, scope()),
    ).toThrow(/base completa/);
  });
  it("piloto desativado ou sem permissão de capacidade não consulta metas", async () => {
    const data = workspace();
    data.config.pilot_enabled = false;
    await fetchPeopleWorkspace({
      from: date,
      to: date,
      client: clientFor(Promise.resolve({ data, error: null })),
    });
    expect(mocks.goals).not.toHaveBeenCalled();
    data.config.pilot_enabled = true;
    data.permissions.view_capacity = false;
    await fetchPeopleWorkspace({
      from: date,
      to: date,
      client: clientFor(Promise.resolve({ data, error: null })),
    });
    expect(mocks.goals).not.toHaveBeenCalled();
  });
});

describe("comandos de RH não confirmam resultado de outro contexto", () => {
  it("envia request_id, revisão esperada e payload exatos", async () => {
    const client = clientFor(
      Promise.resolve({ data: { id: "saved", revision: 2 }, error: null }),
    );
    await expect(
      executePeopleCommand({ ...command(client), expectedRevision: 1 }),
    ).resolves.toEqual({ id: "saved", revision: 2 });
    expect(client.rpc).toHaveBeenCalledWith("hr_command_v1", {
      p_request_id: "request-1",
      p_entity: "absence",
      p_operation: "save",
      p_payload: { employee_id: "p1" },
      p_expected_revision: 1,
    });
  });
  it("formulário de geração antiga érejeitado antes do comando", async () => {
    mocks.context = { ...scope(), generation: 2 };
    const client = clientFor(Promise.resolve({ data: {} }));
    await expect(executePeopleCommand(command(client))).rejects.toMatchObject({
      code: "SECTOR_CONTEXT_CHANGED",
    });
    expect(client.rpc).not.toHaveBeenCalled();
  });
  it("mudança durante gravação impede confirmação falsa de salvamento no novo setor", async () => {
    const pending = deferred();
    const result = executePeopleCommand(command(clientFor(pending.promise)));
    mocks.context = { ...scope(), id: "cs", generation: 2 };
    pending.resolve({ data: { id: "server-commit" }, error: null });
    await expect(result).rejects.toMatchObject({
      code: "SECTOR_CONTEXT_CHANGED",
    });
  });
  it("resposta sem confirmação e erro de revisão não viramsucesso", async () => {
    await expect(
      executePeopleCommand(
        command(clientFor(Promise.resolve({ data: null, error: null }))),
      ),
    ).rejects.toThrow(/não confirmou/);
    await expect(
      executePeopleCommand(
        command(
          clientFor(
            Promise.resolve({
              data: null,
              error: { message: "HR_STALE_REVISION" },
            }),
          ),
        ),
      ),
    ).rejects.toMatchObject({
      message:
        "Este registro mudou em outro acesso. Atualize os dados antes de salvar.",
      cause: { message: "HR_STALE_REVISION" },
    });
  });
});
