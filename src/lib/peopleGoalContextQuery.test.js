import { QueryClient } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  scope: null,
  user: null,
  goals: vi.fn(),
}));

vi.mock("@/lib/supabaseClient", () => ({ supabase: {} }));
vi.mock("@/lib/sectorWorkspaceRuntime.mjs", () => ({
  getWorkspaceContext: () => mocks.scope,
  workspaceError: (message = "O contexto autorizado mudou.") =>
    Object.assign(new Error(message), { code: "SECTOR_CONTEXT_CHANGED" }),
}));
vi.mock("@/lib/goalProgress", async (importOriginal) => ({
  ...(await importOriginal()),
  fetchGoalProgressContext: mocks.goals,
}));

import {
  fetchPeopleGoals,
  peopleGoalQueryOptions,
  PEOPLE_GOALS_TIMEOUT_MS,
} from "./peopleWorkspaceService";

const ACCOUNT = "11111111-1111-4111-8111-111111111111";
const NEXT_ACCOUNT = "22222222-2222-4222-8222-222222222222";
const SECTOR = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const NEXT_SECTOR = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const GOAL = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const NEXT_GOAL = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
const DATE = "2026-10-12";
const clients = new Set();

function context(patch = {}) {
  return {
    goals: [{ id: GOAL, sector_id: SECTOR, date: DATE, target: 80 }],
    calendar: [
      {
        id: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee",
        sector_id: SECTOR,
        date: DATE,
        is_workday: true,
      },
    ],
    ...patch,
  };
}

function deferred() {
  let resolve;
  const promise = new Promise((yes) => {
    resolve = yes;
  });
  return { promise, resolve };
}

function request(patch = {}) {
  return {
    from: DATE,
    to: DATE,
    user: mocks.user,
    getUser: () => mocks.user,
    ...patch,
  };
}

function cache() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  clients.add(client);
  return client;
}

beforeEach(() => {
  mocks.scope = {
    id: SECTOR,
    accountId: ACCOUNT,
    generation: 1,
    active: true,
    cells: [],
  };
  mocks.user = {
    id: ACCOUNT,
    active: true,
    role: "manager",
    permission_version: 1,
    cell: "Célula sintética",
    managed_cells: ["Célula sintética"],
    permissions: { view_people_capacity: true, manage_hr_records: true },
  };
  mocks.goals.mockReset().mockResolvedValue(context());
});

afterEach(() => {
  for (const client of clients) client.clear();
  clients.clear();
  vi.useRealTimers();
});

describe("prazo e cancelamento da consulta compartilhada de metas", () => {
  it("encerra no prazo de 20 segundos e aborta até um transporte que ignora o sinal", async () => {
    vi.useFakeTimers();
    const pending = deferred();
    mocks.goals.mockReturnValue(pending.promise);
    const requested = fetchPeopleGoals(request()).catch((error) => error);
    const signal = mocks.goals.mock.calls[0][2];
    expect(PEOPLE_GOALS_TIMEOUT_MS).toBe(20000);
    await vi.advanceTimersByTimeAsync(19999);
    expect(signal.aborted).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(await requested).toMatchObject({ name: "TimeoutError" });
    expect(signal.aborted).toBe(true);
    pending.resolve(context());
    await Promise.resolve();
    expect(await requested).toMatchObject({ name: "TimeoutError" });
  });

  it("libera a promessa em cache após timeout, permite retry e ignora o resultado atrasado", async () => {
    vi.useFakeTimers();
    const client = cache();
    const old = deferred();
    const confirmed = context({
      goals: [{ id: NEXT_GOAL, sector_id: SECTOR, date: DATE, target: 100 }],
    });
    mocks.goals
      .mockReturnValueOnce(old.promise)
      .mockResolvedValueOnce(confirmed);
    const options = peopleGoalQueryOptions({
      ...request(),
      scope: mocks.scope,
    });
    const first = client.fetchQuery(options).catch((error) => error);
    await vi.advanceTimersByTimeAsync(PEOPLE_GOALS_TIMEOUT_MS);
    expect(await first).toMatchObject({ name: "TimeoutError" });
    expect(client.getQueryState(options.queryKey)).toMatchObject({
      status: "error",
      fetchStatus: "idle",
      data: undefined,
    });
    expect(mocks.goals).toHaveBeenCalledTimes(1);
    expect(await client.fetchQuery(options)).toEqual(confirmed);
    expect(mocks.goals).toHaveBeenCalledTimes(2);
    old.resolve(context());
    await Promise.resolve();
    await Promise.resolve();
    expect(client.getQueryData(options.queryKey)).toEqual(confirmed);
    expect(client.getQueryState(options.queryKey).status).toBe("success");
  });

  it("sinal já cancelado rejeita antes de consultar as metas", async () => {
    const controller = new AbortController();
    controller.abort();
    await expect(
      fetchPeopleGoals(request({ signal: controller.signal })),
    ).rejects.toMatchObject({ name: "AbortError" });
    expect(mocks.goals).not.toHaveBeenCalled();
  });

  it("cancelamento em curso termina imediatamente sem aguardar o transporte atrasado", async () => {
    const pending = deferred();
    const controller = new AbortController();
    mocks.goals.mockReturnValue(pending.promise);
    const requested = fetchPeopleGoals(
      request({ signal: controller.signal }),
    ).catch((error) => error);
    const forwarded = mocks.goals.mock.calls[0][2];
    controller.abort();
    expect(await requested).toMatchObject({ name: "AbortError" });
    expect(forwarded.aborted).toBe(true);
    pending.resolve(context());
    await Promise.resolve();
    expect(await requested).toMatchObject({ name: "AbortError" });
  });

  it("uma conclusão válida remove o timer e o listener de cancelamento", async () => {
    vi.useFakeTimers();
    const controller = new AbortController();
    const removeListener = vi.spyOn(controller.signal, "removeEventListener");
    expect(
      await fetchPeopleGoals(request({ signal: controller.signal })),
    ).toEqual(context());
    expect(removeListener).toHaveBeenCalledWith("abort", expect.any(Function));
    expect(vi.getTimerCount()).toBe(0);
    controller.abort();
    await vi.advanceTimersByTimeAsync(PEOPLE_GOALS_TIMEOUT_MS);
    expect(mocks.goals).toHaveBeenCalledTimes(1);
  });
});

describe("barreira de autorização das metas compartilhadas", () => {
  it.each([
    [
      "setor",
      () => {
        mocks.scope = { ...mocks.scope, id: NEXT_SECTOR, generation: 2 };
      },
    ],
    [
      "geração do mesmo setor",
      () => {
        mocks.scope = { ...mocks.scope, generation: 2 };
      },
    ],
    [
      "conta do setor",
      () => {
        mocks.scope = { ...mocks.scope, accountId: NEXT_ACCOUNT };
      },
    ],
    [
      "setor removido",
      () => {
        mocks.scope = null;
      },
    ],
    [
      "identidade do perfil",
      () => {
        mocks.user = { ...mocks.user, id: NEXT_ACCOUNT };
      },
    ],
    [
      "logout",
      () => {
        mocks.user = null;
      },
    ],
    [
      "permissão sem nova versão escalar",
      () => {
        mocks.user = {
          ...mocks.user,
          permissions: {
            ...mocks.user.permissions,
            view_people_capacity: false,
          },
        };
      },
    ],
    [
      "perfil inativo sem nova versão escalar",
      () => {
        mocks.user = { ...mocks.user, active: false };
      },
    ],
    [
      "células gerenciadas sem nova versão escalar",
      () => {
        mocks.user = { ...mocks.user, managed_cells: [] };
      },
    ],
  ])("rejeita a resposta após mudança de %s", async (_, change) => {
    const pending = deferred();
    mocks.goals.mockReturnValue(pending.promise);
    const requested = fetchPeopleGoals(request());
    change();
    pending.resolve(context());
    await expect(requested).rejects.toMatchObject({
      code: "SECTOR_CONTEXT_CHANGED",
    });
  });

  it("detecta também a revogação quando o mesmo objeto de perfil é atualizado", async () => {
    const pending = deferred();
    mocks.goals.mockReturnValue(pending.promise);
    const requested = fetchPeopleGoals(request());
    mocks.user.permissions.view_people_capacity = false;
    pending.resolve(context());
    await expect(requested).rejects.toMatchObject({
      code: "SECTOR_CONTEXT_CHANGED",
    });
  });

  it("conta divergente não inicia a leitura", async () => {
    mocks.scope = { ...mocks.scope, accountId: NEXT_ACCOUNT };
    await expect(fetchPeopleGoals(request())).rejects.toMatchObject({
      code: "SECTOR_CONTEXT_CHANGED",
    });
    expect(mocks.goals).not.toHaveBeenCalled();
  });
});

describe("completude e setor da fonte compartilhada", () => {
  it("preserva uma resposta completa vazia como consulta confirmada", async () => {
    const empty = { goals: [], calendar: [] };
    mocks.goals.mockResolvedValue(empty);
    expect(await fetchPeopleGoals(request())).toEqual(empty);
  });

  it.each([
    ["resposta ausente", null],
    ["metas ausentes", { calendar: [] }],
    ["calendário ausente", { goals: [] }],
    ["metas sem array", { goals: {}, calendar: [] }],
    ["calendário sem array", { goals: [], calendar: {} }],
  ])(
    "%s rejeita sem converter a fonte incompleta em zero",
    async (_, value) => {
      mocks.goals.mockResolvedValue(value);
      await expect(fetchPeopleGoals(request())).rejects.toThrow(
        "Metas vigentes indisponíveis",
      );
    },
  );

  it.each([
    ["meta", { goals: [{ id: GOAL, sector_id: NEXT_SECTOR }], calendar: [] }],
    [
      "calendário",
      { goals: [], calendar: [{ date: DATE, sector_id: NEXT_SECTOR }] },
    ],
  ])("rejeita %s com setor estrangeiro", async (_, value) => {
    mocks.goals.mockResolvedValue(value);
    await expect(fetchPeopleGoals(request())).rejects.toMatchObject({
      code: "SECTOR_CONTEXT_CHANGED",
    });
  });
});
