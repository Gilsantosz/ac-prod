import React from "react";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider, focusManager } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  user: null,
  scope: null,
  rpc: vi.fn(),
  goals: vi.fn(),
  project: vi.fn(),
  production: vi.fn(),
  pcp: vi.fn(),
}));
vi.mock("@/lib/AuthContext", () => ({ useAuth: () => ({ user: mocks.user }) }));
vi.mock("@/lib/supabaseClient", () => ({ supabase: { rpc: mocks.rpc } }));
vi.mock("@/lib/sectorWorkspaceRuntime.mjs", () => ({
  getWorkspaceContext: () => mocks.scope,
  workspaceError: () =>
    Object.assign(new Error("Contexto mudou"), {
      code: "SECTOR_CONTEXT_CHANGED",
    }),
}));
vi.mock("@/lib/goalProgress", async (original) => ({
  ...(await original()),
  fetchGoalProgressContext: mocks.goals,
}));
vi.mock("@/lib/peopleCapacitySnapshot", async (original) => {
  const module = await original();
  return {
    ...module,
    buildPeopleCapacitySnapshot: (...args) => {
      mocks.project(...args);
      return module.buildPeopleCapacitySnapshot(...args);
    },
  };
});
vi.mock("@/lib/peopleDashboardSources", async (original) => ({
  ...(await original()),
  fetchPeopleDashboardProduction: mocks.production,
  fetchPeopleDashboardPcp: mocks.pcp,
}));
import { usePeopleWorkspace } from "./usePeopleWorkspace";
import { usePeopleDashboardSources } from "./usePeopleDashboardSources";
import { peopleQueryKey } from "@/lib/peopleWorkspaceService";

const date = "2026-10-05";
const clients = new Set();
const arrays = [
  "employments",
  "employers",
  "calendars",
  "allocations",
  "skills",
  "employee_skills",
  "vacation_periods",
  "vacations",
  "absences",
  "scenarios",
];
function workspace(day = date, patch = {}) {
  return {
    ...Object.fromEntries(arrays.map((key) => [key, []])),
    sector_id: mocks.scope.id,
    revision: 1,
    config: { pilot_enabled: true },
    permissions: { view_capacity: true, manage_hr_records: true },
    employees: [{ id: "synthetic-p1", name: "Pessoa sintética" }],
    schedules: [
      {
        employee_id: "synthetic-p1",
        cell_id: "cut",
        cell_name: "Corte",
        shift: "1º Turno",
        work_date: day,
        starts_at: day + "T06:00:00-03:00",
        ends_at: day + "T14:00:00-03:00",
        break_minutes: 0,
        break_intervals: [],
      },
    ],
    capacity_models: [
      {
        cell_id: "cut",
        cell_name: "Corte",
        shift: "1º Turno",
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
    ...patch,
  };
}
const goals = () => ({
  goals: [
    {
      date,
      sector_id: mocks.scope.id,
      cell_name: "Corte",
      shift: "1º Turno",
      metric_unit: "pieces",
      target: 90,
      capacity: 100,
    },
  ],
  calendar: [],
});
function abortable(promise) {
  promise.abortSignal = vi.fn(() => promise); // Deliberately ignored by fake transport.
  return promise;
}
function response(data = workspace(), error = null) {
  return abortable(Promise.resolve({ data, error }));
}
function deferred() {
  let resolve;
  const promise = abortable(
    new Promise((yes) => {
      resolve = yes;
    }),
  );
  return { promise, resolve };
}
function cached(patch = {}) {
  return {
    ...workspace(),
    from: date,
    to: date,
    cells: mocks.scope.cells,
    workspace_scope: {
      id: mocks.scope.id,
      accountId: mocks.scope.accountId,
      generation: mocks.scope.generation,
    },
    ...patch,
  };
}
function setup(options = {}, { client, both = false, double = false } = {}) {
  const cache =
    client ||
    new QueryClient({
      defaultOptions: { queries: { retry: false, retryDelay: 0 } },
    });
  clients.add(cache);
  const wrapper = ({ children }) => (
    <QueryClientProvider client={cache}>{children}</QueryClientProvider>
  );
  const hook = both
    ? (props) => ({
        workspace: usePeopleWorkspace(props),
        extra: usePeopleDashboardSources(props),
      })
    : double
      ? (props) => ({
          first: usePeopleWorkspace(props),
          second: usePeopleWorkspace({
            ...props,
            capacity: false,
            goals: false,
          }),
        })
      : (props) => usePeopleWorkspace(props);
  return {
    client: cache,
    ...renderHook(hook, {
      wrapper,
      initialProps: { from: date, to: date, ...options },
    }),
  };
}
beforeEach(() => {
  mocks.user = {
    id: "account-a",
    role: "manager",
    active: true,
    permission_version: 1,
    cell: "Corte",
    managed_cells: ["Corte"],
    permissions: {
      view_people_capacity: true,
      manage_hr_records: true,
      view_pcp: true,
    },
  };
  mocks.scope = {
    id: "lsm",
    accountId: "account-a",
    active: true,
    generation: 1,
    cells: [{ id: "cut", name: "Corte" }],
  };
  mocks.project.mockReset();
  mocks.rpc
    .mockReset()
    .mockImplementation((_name, parameters) =>
      response(workspace(parameters.p_from)),
    );
  mocks.goals.mockReset().mockImplementation(async () => goals());
  mocks.production
    .mockReset()
    .mockImplementation(async ({ readGoals, from, to }) => {
      const goalContext = await readGoals();
      return {
        state: "ready",
        sector_id: mocks.scope.id,
        from,
        to,
        complete: true,
        rows: [],
        goalContext,
      };
    });
  mocks.pcp.mockReset().mockImplementation(async ({ from, to }) => ({
    state: "ready",
    sector_id: mocks.scope.id,
    from,
    to,
    complete: true,
    rows: [],
  }));
});
afterEach(() => {
  cleanup();
  for (const client of clients) client.clear();
  clients.clear();
});

describe("cadastro de pessoas independente das comparações", () => {
  it('refreshes a fresh phone snapshot on returning to the app after a save on another device', async () => {
    const { result } = setup({ capacity: false, goals: false });
    await waitFor(() => expect(result.current.data?.revision).toBe(1));
    const vacation = { id: 'saved-on-pc', employee_id: 'synthetic-p1', start_date: '2027-01-11', end_date: '2027-01-30', control_confirmed: true, status: 'draft' };
    mocks.rpc.mockImplementation((_name, parameters) => response(workspace(parameters.p_from, { revision: 2, vacations: [vacation] })));
    try {
      await act(async () => { focusManager.setFocused(false); focusManager.setFocused(true); });
      await waitFor(() => expect(result.current.data?.vacations).toEqual([vacation]));
      expect(result.current.data.revision).toBe(2);
      expect(mocks.rpc).toHaveBeenCalledTimes(2);
    } finally { focusManager.setFocused(undefined); }
  });
  it("devolve cadastro enquanto metas estão pendentes, com capacidade sem meta inventada", async () => {
    const pending = deferred();
    mocks.goals.mockReturnValue(pending.promise);
    const { result } = setup();
    await waitFor(() => expect(result.current.data?.employees).toHaveLength(1));
    expect(result.current.isLoading).toBe(false);
    expect(result.current.goalsState).toBe("loading");
    expect(result.current.data.goalContext).toBeNull();
    expect(result.current.data.capacity.rows[0]).toMatchObject({
      available_hours: 8,
      estimated_capacity: 80,
      goal: null,
      risk: null,
    });
    pending.resolve(goals());
    await waitFor(() => expect(result.current.goalsState).toBe("ready"));
    expect(result.current.data.capacity.rows[0].goal).toBe(90);
    expect(mocks.rpc).toHaveBeenCalledTimes(1);
  });
  it("modo Visão geral não consulta metas nem projeta capacidade no serviço ou hook", async () => {
    const { result } = setup({ capacity: false, goals: false });
    await waitFor(() => expect(result.current.data?.employees).toHaveLength(1));
    expect(result.current.data.capacity).toBeUndefined();
    expect(result.current.data.goalContext).toBeNull();
    expect(result.current.goalsState).toBe("disabled");
    expect(mocks.goals).not.toHaveBeenCalled();
    expect(mocks.project).not.toHaveBeenCalled();
    expect(mocks.rpc).toHaveBeenCalledTimes(1);
  });
  it("dois consumidores compartilham um DTO bruto e a mesma consulta de metas", async () => {
    const { result } = setup({}, { double: true });
    await waitFor(() => expect(result.current.first.goalsState).toBe("ready"));
    expect(result.current.second.data.employees).toEqual(
      result.current.first.data.employees,
    );
    expect(mocks.rpc).toHaveBeenCalledTimes(1);
    expect(mocks.goals).toHaveBeenCalledTimes(1);
    expect(result.current.second.data.capacity).toBeUndefined();
  });
  it("dashboard e capacidade compartilham a consulta vigente de metas sem bloqueio por PCP", async () => {
    const pending = deferred();
    mocks.pcp.mockReturnValue(pending.promise);
    const { result } = setup({}, { both: true });
    await waitFor(() =>
      expect(result.current.workspace.goalsState).toBe("ready"),
    );
    await waitFor(() =>
      expect(result.current.extra.production.state).toBe("ready"),
    );
    expect(result.current.extra.pcp.state).toBe("loading");
    expect(mocks.goals).toHaveBeenCalledTimes(1);
    expect(mocks.rpc).toHaveBeenCalledTimes(1);
    pending.resolve({
      state: "ready",
      complete: true,
      sector_id: "lsm",
      from: date,
      to: date,
      rows: [],
    });
    await waitFor(() => expect(result.current.extra.pcp.state).toBe("ready"));
  });
  it("produção não confirma metas retidas após atualização de metas falhar", async () => {
    const { result, client } = setup({}, { both: true });
    await waitFor(() =>
      expect(result.current.workspace.goalsState).toBe("ready"),
    );
    await waitFor(() =>
      expect(result.current.extra.production.state).toBe("ready"),
    );
    mocks.goals.mockRejectedValue(new Error("Falha recente"));
    await act(async () => {
      await result.current.workspace.refetch();
    });
    await waitFor(() =>
      expect(result.current.workspace.goalsState).toBe("unavailable"),
    );
    const previousReads = mocks.goals.mock.calls.length;
    await act(async () => {
      await client.invalidateQueries({
        queryKey: ["people-dashboard-sources", "production"],
      });
    });
    await waitFor(() =>
      expect(result.current.extra.production.state).toBe("unavailable"),
    );
    expect(mocks.goals).toHaveBeenCalledTimes(previousReads + 1);
    expect(result.current.extra.production.rows).toEqual([]);
  });
  it("cache fresco sobrevive a navegação sem novos RPCs ou leituras de metas", async () => {
    const first = setup();
    await waitFor(() => expect(first.result.current.goalsState).toBe("ready"));
    first.unmount();
    const next = setup({}, { client: first.client });
    expect(next.result.current.data?.employees).toHaveLength(1);
    expect(next.result.current.goalsState).toBe("ready");
    await act(async () => {
      await Promise.resolve();
    });
    expect(mocks.rpc).toHaveBeenCalledTimes(1);
    expect(mocks.goals).toHaveBeenCalledTimes(1);
    const raw = first.client
      .getQueryCache()
      .getAll()
      .find((query) => query.queryKey[0] === "people-workspace");
    expect(raw.options.gcTime).toBe(600000);
    expect(raw.options.refetchInterval({ state: {} })).toBe(30000);
    expect(raw.options.refetchInterval({ state: { error: new Error('offline') } })).toBe(false);
    expect(raw.options.refetchIntervalInBackground).toBe(false);
  });
  it("arrays de filtros equivalentes e rerender de toolbar não refazem a projeção", async () => {
    const { result, rerender } = setup({
      cell: ["Corte"],
      shift: ["1º Turno"],
    });
    await waitFor(() => expect(result.current.goalsState).toBe("ready"));
    const current = result.current.data,
      count = mocks.project.mock.calls.length;
    rerender({
      from: date,
      to: date,
      cell: ["Corte", "Corte"],
      shift: ["1º Turno"],
    });
    expect(result.current.data).toBe(current);
    expect(mocks.project).toHaveBeenCalledTimes(count);
  });
  it("fontes de dashboard preservam referência em rerender sem nova evidência", async () => {
    const { result, rerender } = setup(
      { capacity: false, goals: false },
      { both: true },
    );
    await waitFor(() => expect(result.current.extra.isLoading).toBe(false));
    const previous = result.current.extra.sources;
    rerender({
      from: date,
      to: date,
      capacity: false,
      goals: false,
      cell: ["Corte"],
    });
    expect(result.current.extra.sources).toBe(previous);
  });
  it("nova janela inicia novo RPC e não apresenta o cadastro da janela anterior", async () => {
    const { result, rerender } = setup({ capacity: false, goals: false });
    await waitFor(() => expect(result.current.data?.employees).toHaveLength(1));
    const pending = deferred();
    mocks.rpc.mockReturnValue(pending.promise);
    const nextDate = "2026-10-06";
    rerender({ from: nextDate, to: nextDate, capacity: false, goals: false });
    expect(result.current.data).toBeUndefined();
    expect(result.current.isLoading).toBe(true);
    expect(mocks.rpc).toHaveBeenCalledTimes(2);
    pending.resolve({
      data: workspace(nextDate, { employees: [] }),
      error: null,
    });
    await waitFor(() => expect(result.current.isLoading).toBe(false));
    expect(result.current.data.employees).toEqual([]);
    expect(result.current.data.from).toBe(nextDate);
  });
  it("refresh de rede falho preserva a última consulta do mesmo setor com erro explícito", async () => {
    const { result, client } = setup({ capacity: false, goals: false });
    await waitFor(() => expect(result.current.data?.employees).toHaveLength(1));
    mocks.rpc.mockImplementation(() =>
      response(null, new Error("Servidor indisponível")),
    );
    await act(async () => {
      await result.current.refetch();
    });
    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(result.current.data.employees).toHaveLength(1);
    expect(
      client.getQueryData(
        peopleQueryKey("people-workspace", mocks.scope, mocks.user, date, date),
      ).employees,
    ).toHaveLength(1);
  });
  it("falha de metas preserva cadastro e horas, sem meta zero ou contexto antigo", async () => {
    const { result } = setup();
    await waitFor(() => expect(result.current.goalsState).toBe("ready"));
    mocks.goals.mockRejectedValue(new Error("Acesso negado"));
    await act(async () => {
      await result.current.refetch();
    });
    expect(result.current.data.employees).toHaveLength(1);
    await waitFor(() => expect(result.current.goalsState).toBe("unavailable"));
    expect(result.current.data.goalContext).toBeNull();
    expect(result.current.data.capacity.rows[0]).toMatchObject({
      available_hours: 8,
      goal: null,
      risk: null,
    });
  });
  it.each([
    ["desativado", () => {}, false],
    [
      "setor inativo",
      () => {
        mocks.scope = { ...mocks.scope, active: false };
      },
      true,
    ],
    [
      "conta divergente",
      () => {
        mocks.scope = { ...mocks.scope, accountId: "account-b" };
      },
      true,
    ],
    [
      "usuário inativo",
      () => {
        mocks.user = { ...mocks.user, active: false };
      },
      true,
    ],
    [
      "sessão ausente",
      () => {
        mocks.user = null;
      },
      true,
    ],
  ])(
    "oculta dados e impede refetch quando %s",
    async (_label, change, enabled) => {
      const { result, rerender } = setup({ capacity: false, goals: false });
      await waitFor(() =>
        expect(result.current.data?.employees).toHaveLength(1),
      );
      change();
      rerender({
        from: date,
        to: date,
        capacity: false,
        goals: false,
        enabled,
      });
      expect(result.current.data).toBeUndefined();
      await act(async () => {
        expect(await result.current.refetch()).toBeUndefined();
      });
      expect(mocks.rpc).toHaveBeenCalledTimes(1);
    },
  );
  it.each([
    [
      "permissões",
      () => {
        mocks.user = {
          ...mocks.user,
          permissions: { ...mocks.user.permissions, manage_hr_records: false },
        };
      },
    ],
    [
      "células",
      () => {
        mocks.user = { ...mocks.user, managed_cells: ["Bordo"] };
      },
    ],
    [
      "papel",
      () => {
        mocks.user = { ...mocks.user, role: "operator" };
      },
    ],
    [
      "geração",
      () => {
        mocks.scope = { ...mocks.scope, generation: 2 };
      },
    ],
    [
      "setor",
      () => {
        mocks.scope = { ...mocks.scope, id: "cs", generation: 2 };
      },
    ],
    [
      "conta",
      () => {
        mocks.user = { ...mocks.user, id: "account-b" };
        mocks.scope = { ...mocks.scope, accountId: "account-b" };
      },
    ],
  ])(
    "mudança de %s limpa autoridade anterior e não recicla pessoas",
    async (_label, change) => {
      const { result, client, rerender } = setup({
        capacity: false,
        goals: false,
      });
      await waitFor(() =>
        expect(result.current.data?.employees).toHaveLength(1),
      );
      const previousKey = peopleQueryKey(
        "people-workspace",
        mocks.scope,
        mocks.user,
        date,
        date,
      );
      const pending = deferred();
      mocks.rpc.mockReturnValue(pending.promise);
      change();
      rerender({ from: date, to: date, capacity: false, goals: false });
      expect(result.current.data).toBeUndefined();
      expect(client.getQueryData(previousKey)).toBeUndefined();
      expect(mocks.rpc).toHaveBeenCalledTimes(2);
      pending.resolve({
        data: workspace(date, { employees: [] }),
        error: null,
      });
      await waitFor(() => expect(result.current.data?.employees).toEqual([]));
    },
  );
  it("resposta tardia não restaura dados após revogação na mesma geração", async () => {
    const pending = deferred();
    mocks.rpc.mockReturnValue(pending.promise);
    const { result, client, rerender } = setup({
      capacity: false,
      goals: false,
    });
    await waitFor(() => expect(mocks.rpc).toHaveBeenCalledTimes(1));
    const previousKey = peopleQueryKey(
      "people-workspace",
      mocks.scope,
      mocks.user,
      date,
      date,
    );
    mocks.user = {
      ...mocks.user,
      permissions: { view_people_capacity: false, manage_hr_records: false },
    };
    rerender({
      from: date,
      to: date,
      enabled: false,
      capacity: false,
      goals: false,
    });
    pending.resolve({ data: workspace(), error: null });
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(result.current.data).toBeUndefined();
    expect(client.getQueryData(previousKey)).toBeUndefined();
    expect(mocks.goals).not.toHaveBeenCalled();
  });
  it.each([
    { sector_id: "cs" },
    { workspace_scope: { id: "lsm", accountId: "account-b", generation: 1 } },
    { workspace_scope: { id: "lsm", accountId: "account-a", generation: 9 } },
    { from: "2026-10-04" },
  ])(
    "máscara impede resposta de contexto divergente no cache: %j",
    async (patch) => {
      const client = new QueryClient();
      clients.add(client);
      client.setQueryData(
        peopleQueryKey("people-workspace", mocks.scope, mocks.user, date, date),
        cached(patch),
      );
      const { result } = setup({ capacity: false, goals: false }, { client });
      expect(result.current.data).toBeUndefined();
      expect(mocks.rpc).not.toHaveBeenCalled();
    },
  );
});

