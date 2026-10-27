import React from "react";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  user: null,
  scope: null,
  rpc: vi.fn(),
  signals: [],
}));

vi.mock("@/lib/AuthContext", () => ({ useAuth: () => ({ user: mocks.user }) }));
vi.mock("@/lib/supabaseClient", () => ({ supabase: { rpc: mocks.rpc } }));
vi.mock("@/lib/sectorWorkspaceRuntime.mjs", () => ({
  getWorkspaceContext: () => mocks.scope,
  workspaceError: (message = "O contexto autorizado mudou.") =>
    Object.assign(new Error(message), { code: "SECTOR_CONTEXT_CHANGED" }),
}));

import { fetchPeopleLsmSource, usePeopleLsmSource } from "./usePeopleLsmSource";
import { profileAuthorizationRevision } from "@/lib/profileAuthorizationRevision";

const ACCOUNT = "11111111-1111-4111-8111-111111111111";
const NEXT_ACCOUNT = "22222222-2222-4222-8222-222222222222";
const SECTOR = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const NEXT_SECTOR = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const CELL = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const SOURCE = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
const clients = new Set();

function source(patch = {}) {
  return {
    id: SOURCE,
    sector_id: mocks.scope?.id || SECTOR,
    available: true,
    revision: 1,
    data: {
      capacity: [{ cell_id: CELL, name: "Referência sintética", value: 8 }],
    },
    ...patch,
  };
}

function abortable(promise) {
  promise.abortSignal = vi.fn((signal) => {
    mocks.signals.push(signal);
    // Deliberately ignore the abort: the post-response identity guard must still reject.
    return promise;
  });
  return promise;
}

function response(data = source(), error = null) {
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

function setup({ client, enabled = true, deferMs = 0 } = {}) {
  const cache =
    client ||
    new QueryClient({
      defaultOptions: { queries: { retry: false, retryDelay: 0 } },
    });
  clients.add(cache);
  const wrapper = ({ children }) => (
    <QueryClientProvider client={cache}>{children}</QueryClientProvider>
  );
  return {
    client: cache,
    ...renderHook(
      (props) => usePeopleLsmSource(props.enabled, { deferMs: props.deferMs }),
      {
        wrapper,
        initialProps: { enabled, deferMs },
      },
    ),
  };
}

beforeEach(() => {
  mocks.user = {
    id: ACCOUNT,
    role: "manager",
    active: true,
    permission_version: 1,
    cell: "Célula sintética",
    managed_cells: ["Célula sintética"],
    permissions: { view_people_capacity: true, manage_hr_records: true },
  };
  mocks.scope = {
    id: SECTOR,
    accountId: ACCOUNT,
    generation: 1,
    active: true,
    cells: [{ id: CELL, name: "Célula sintética" }],
  };
  mocks.signals = [];
  mocks.rpc.mockReset().mockImplementation(() => response());
});

afterEach(() => {
  cleanup();
  for (const client of clients) client.clear();
  clients.clear();
  vi.useRealTimers();
});

describe("referência LSM autorizada e cache limitado", () => {
  it("usa conta, setor, geração e revisão completa na chave e retém apenas cache limitado", async () => {
    const { client, result } = setup();
    await waitFor(() => expect(result.current.data?.id).toBe(SOURCE));
    const query = client
      .getQueryCache()
      .getAll()
      .find((item) => item.queryKey[0] === "people-lsm-source");
    expect(query.queryKey).toEqual([
      "people-lsm-source",
      ACCOUNT,
      SECTOR,
      1,
      ACCOUNT,
      profileAuthorizationRevision(mocks.user, mocks.user.permissions),
    ]);
    expect(query.options.staleTime).toBe(60000);
    expect(query.options.gcTime).toBeGreaterThanOrEqual(query.options.staleTime);
    expect(query.options.gcTime).toBeLessThanOrEqual(600000);
    expect(result.current.data.workspace_scope).toMatchObject({
      accountId: ACCOUNT,
      id: SECTOR,
      generation: 1,
    });
    expect(mocks.rpc).toHaveBeenCalledWith("get_hr_lsm_source_v1", {
      p_archive: false,
    });
  });

  it("reutiliza cache fresco após desmontar e remontar a mesma identidade sem novo RPC", async () => {
    const first = setup();
    await waitFor(() => expect(first.result.current.data?.id).toBe(SOURCE));
    const saved = first.result.current.data;
    first.unmount();
    await new Promise((resolve) => setTimeout(resolve, 0));
    const second = setup({ client: first.client });
    expect(second.result.current.data).toEqual(saved);
    expect(mocks.rpc).toHaveBeenCalledTimes(1);
    await act(async () => {
      await Promise.resolve();
    });
    expect(mocks.rpc).toHaveBeenCalledTimes(1);
  });

  it("não inicia RPC nem refetch manual quando estiver desativado", async () => {
    const { result } = setup({ enabled: false });
    expect(result.current.data).toBeUndefined();
    let refreshed;
    await act(async () => {
      refreshed = await result.current.refetch();
    });
    expect(refreshed).toBeUndefined();
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it("desativar uma fonte já carregada oculta o cache e impede refetch manual", async () => {
    const { result, rerender } = setup();
    await waitFor(() => expect(result.current.data?.id).toBe(SOURCE));
    rerender({ enabled: false, deferMs: 0 });
    expect(result.current.data).toBeUndefined();
    await act(async () => {
      expect(await result.current.refetch()).toBeUndefined();
    });
    expect(mocks.rpc).toHaveBeenCalledTimes(1);
  });

  it.each([
    [
      "setor inativo",
      () => {
        mocks.scope = { ...mocks.scope, active: false };
      },
    ],
    [
      "usuário inativo",
      () => {
        mocks.user = { ...mocks.user, active: false };
      },
    ],
    [
      "conta divergente",
      () => {
        mocks.scope = { ...mocks.scope, accountId: NEXT_ACCOUNT };
      },
    ],
    [
      "sessão ausente",
      () => {
        mocks.user = null;
      },
    ],
    [
      "RH revogado",
      () => {
        mocks.user = {
          ...mocks.user,
          permissions: { manage_hr_records: false },
        };
      },
    ],
    [
      "sem permissão explícita de RH",
      () => {
        mocks.user = {
          ...mocks.user,
          permissions: { view_people_capacity: true },
        };
      },
    ],
  ])("%s não consulta nem expõe referências", async (_, change) => {
    change();
    const { result } = setup();
    expect(result.current.data).toBeUndefined();
    await act(async () => {
      expect(await result.current.refetch()).toBeUndefined();
    });
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it.each([
    [
      "setor",
      () => {
        mocks.scope = { ...mocks.scope, id: NEXT_SECTOR, generation: 2 };
      },
    ],
    [
      "geração",
      () => {
        mocks.scope = { ...mocks.scope, generation: 2 };
      },
    ],
    [
      "conta",
      () => {
        mocks.user = { ...mocks.user, id: NEXT_ACCOUNT };
        mocks.scope = {
          ...mocks.scope,
          accountId: NEXT_ACCOUNT,
          generation: 2,
        };
      },
    ],
    [
      "permissões sem alterar versão escalar",
      () => {
        mocks.user = {
          ...mocks.user,
          permissions: { ...mocks.user.permissions, manage_hr_records: false },
        };
      },
    ],
    [
      "células gerenciadas sem alterar versão escalar",
      () => {
        mocks.user = { ...mocks.user, managed_cells: [] };
      },
    ],
  ])(
    "troca de %s mascara os dados e remove a query da identidade anterior",
    async (_, change) => {
      const { client, result, rerender } = setup();
      await waitFor(() => expect(result.current.data?.id).toBe(SOURCE));
      const prior = client
        .getQueryCache()
        .getAll()
        .find((item) => item.queryKey[0] === "people-lsm-source").queryKey;
      const pending = deferred();
      mocks.rpc.mockReturnValue(pending.promise);
      change();
      rerender({ enabled: true, deferMs: 0 });
      expect(result.current.data).toBeUndefined();
      await waitFor(() =>
        expect(
          client.getQueryCache().find({ queryKey: prior, exact: true }),
        ).toBeUndefined(),
      );
      if (mocks.user.permissions.manage_hr_records === true) {
        pending.resolve({ data: source({ revision: 2 }), error: null });
        await waitFor(() => expect(result.current.data?.revision).toBe(2));
      } else {
        await act(async () => {
          pending.resolve({ data: source({ revision: 2 }), error: null });
        });
        expect(result.current.data).toBeUndefined();
        expect(mocks.rpc).toHaveBeenCalledTimes(1);
      }
      expect(
        client.getQueryCache().find({ queryKey: prior, exact: true }),
      ).toBeUndefined();
    },
  );

  it("falha no refetch oculta a referência antiga, mesmo que o Query Core ainda a retenha", async () => {
    const { client, result } = setup();
    await waitFor(() => expect(result.current.data?.id).toBe(SOURCE));
    mocks.rpc.mockImplementation(() =>
      response(null, {
        code: "42501",
        message: "Falha sintética de autorização.",
      }),
    );
    await act(async () => {
      await result.current.refetch();
    });
    await waitFor(() => expect(result.current.error).toBeTruthy());
    expect(result.current.data).toBeUndefined();
    const query = client
      .getQueryCache()
      .getAll()
      .find((item) => item.queryKey[0] === "people-lsm-source");
    expect(query.state.data?.id).toBe(SOURCE);
  });

  it("resposta de outro setor permanece indisponível, sem exibir a referência", async () => {
    mocks.rpc.mockImplementation(() =>
      response(source({ sector_id: NEXT_SECTOR })),
    );
    const { result } = setup();
    await waitFor(() => expect(result.current.error).toBeTruthy());
    expect(result.current.data).toBeUndefined();
  });

  it.each([
    ["setor", { sector_id: NEXT_SECTOR }],
    [
      "geração",
      { workspace_scope: { id: SECTOR, accountId: ACCOUNT, generation: 0 } },
    ],
    [
      "conta",
      {
        workspace_scope: { id: SECTOR, accountId: NEXT_ACCOUNT, generation: 1 },
      },
    ],
  ])(
    "mascara um cache fresco cujo DTO pertence a outro contexto de %s",
    async (_, patch) => {
      const client = new QueryClient({
        defaultOptions: { queries: { retry: false } },
      });
      client.setQueryData(
        [
          "people-lsm-source",
          ACCOUNT,
          SECTOR,
          1,
          ACCOUNT,
          profileAuthorizationRevision(mocks.user, mocks.user.permissions),
        ],
        source({
          workspace_scope: { id: SECTOR, accountId: ACCOUNT, generation: 1 },
          ...patch,
        }),
      );
      const { result } = setup({ client });
      expect(result.current.data).toBeUndefined();
      await act(async () => {
        await Promise.resolve();
      });
      expect(mocks.rpc).not.toHaveBeenCalled();
    },
  );
});

describe("consulta LSM secundária adiada e barreira de resposta", () => {
  it("aguarda 150 ms antes de iniciar a consulta secundária", async () => {
    vi.useFakeTimers();
    setup({ deferMs: 150 });
    expect(mocks.rpc).not.toHaveBeenCalled();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(149);
    });
    expect(mocks.rpc).not.toHaveBeenCalled();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1);
    });
    expect(mocks.rpc).toHaveBeenCalledTimes(1);
  });

  it("desativar antes do atraso terminar cancela a consulta pendente", async () => {
    vi.useFakeTimers();
    const { result, rerender } = setup({ deferMs: 150 });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(100);
    });
    rerender({ enabled: false, deferMs: 150 });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(200);
    });
    expect(mocks.rpc).not.toHaveBeenCalled();
    expect(result.current.data).toBeUndefined();
  });

  it("descarta RPC antigo durante troca de setor mesmo se o transporte ignorar abort", async () => {
    const old = deferred();
    const next = deferred();
    mocks.rpc.mockReturnValueOnce(old.promise).mockReturnValue(next.promise);
    const { client, result, rerender } = setup();
    await waitFor(() => expect(mocks.rpc).toHaveBeenCalledTimes(1));
    const prior = client
      .getQueryCache()
      .getAll()
      .find((item) => item.queryKey[0] === "people-lsm-source").queryKey;
    mocks.scope = { ...mocks.scope, id: NEXT_SECTOR, generation: 2 };
    rerender({ enabled: true, deferMs: 0 });
    await waitFor(() => expect(mocks.rpc).toHaveBeenCalledTimes(2));
    expect(mocks.signals[0].aborted).toBe(true);
    await act(async () => {
      old.resolve({
        data: source({ sector_id: SECTOR, revision: 41 }),
        error: null,
      });
    });
    expect(result.current.data).toBeUndefined();
    expect(
      client.getQueryCache().find({ queryKey: prior, exact: true }),
    ).toBeUndefined();
    next.resolve({
      data: source({ sector_id: NEXT_SECTOR, revision: 2 }),
      error: null,
    });
    await waitFor(() =>
      expect(result.current.data).toMatchObject({
        sector_id: NEXT_SECTOR,
        revision: 2,
      }),
    );
  });

  it("a função de leitura também rejeita a conclusão de um setor anterior", async () => {
    const pending = deferred();
    mocks.rpc.mockReturnValue(pending.promise);
    const requested = fetchPeopleLsmSource({
      user: mocks.user,
      getUser: () => mocks.user,
    });
    mocks.scope = { ...mocks.scope, generation: 2 };
    pending.resolve({ data: source(), error: null });
    await expect(requested).rejects.toMatchObject({
      code: "SECTOR_CONTEXT_CHANGED",
    });
  });

  it("revogação no perfil em curso não é aceita com a mesma versão escalar", async () => {
    const pending = deferred();
    mocks.rpc.mockReturnValue(pending.promise);
    const requested = fetchPeopleLsmSource({
      user: mocks.user,
      getUser: () => mocks.user,
    });
    mocks.user = {
      ...mocks.user,
      permissions: { ...mocks.user.permissions, manage_hr_records: false },
    };
    pending.resolve({ data: source(), error: null });
    await expect(requested).rejects.toMatchObject({
      code: "SECTOR_CONTEXT_CHANGED",
    });
  });
});

describe("arquivo LSM completo por ação autorizada", () => {
  it("consulta arquivo apenas na ação explícita com RH, sem polling ou download prévio", async () => {
    const { result } = setup();
    await waitFor(() => expect(result.current.data?.id).toBe(SOURCE));
    expect(mocks.rpc).toHaveBeenCalledTimes(1);
    let archive;
    await act(async () => {
      archive = await result.current.fetchArchive();
    });
    expect(mocks.rpc).toHaveBeenLastCalledWith("get_hr_lsm_source_v1", {
      p_archive: true,
    });
    expect(archive.workspace_scope).toMatchObject({
      id: SECTOR,
      accountId: ACCOUNT,
      generation: 1,
    });
  });
  it("ação desativada não consulta arquivo completo", async () => {
    const { result } = setup({ enabled: false });
    await expect(result.current.fetchArchive()).rejects.toMatchObject({
      code: "SECTOR_CONTEXT_CHANGED",
    });
    expect(mocks.rpc).not.toHaveBeenCalled();
  });
  it("revogação de RH no mesmo setor impede expor resposta tardia de arquivo", async () => {
    const { result, rerender } = setup();
    await waitFor(() => expect(result.current.data?.id).toBe(SOURCE));
    const pending = deferred();
    mocks.rpc.mockReturnValue(pending.promise);
    const read = result.current.fetchArchive();
    const rejected = expect(read).rejects.toMatchObject({
      code: "SECTOR_CONTEXT_CHANGED",
    });
    mocks.user = { ...mocks.user, permissions: { manage_hr_records: false } };
    rerender({ enabled: true, deferMs: 0 });
    pending.resolve({ data: source(), error: null });
    await rejected;
    expect(result.current.data).toBeUndefined();
  });
  it("callback antigo não pode iniciar arquivo de outro setor após troca de contexto", async () => {
    const { result } = setup();
    await waitFor(() => expect(result.current.data?.id).toBe(SOURCE));
    const oldAction = result.current.fetchArchive;
    mocks.scope = { ...mocks.scope, id: NEXT_SECTOR, generation: 2 };
    await expect(oldAction()).rejects.toMatchObject({
      code: "SECTOR_CONTEXT_CHANGED",
    });
    expect(mocks.rpc).toHaveBeenCalledTimes(1);
  });
});
