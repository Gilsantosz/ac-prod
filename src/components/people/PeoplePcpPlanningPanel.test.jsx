import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import PeoplePcpPlanningPanel from "./PeoplePcpPlanningPanel";

const state = vi.hoisted(() => ({
  data: null,
  error: null,
  isLoading: false,
  scope: null,
}));
vi.mock("@/hooks/usePeopleWorkspace", () => ({
  usePeopleWorkspace: () => state,
}));
const tasks = [
  {
    id: "task-a",
    orderId: "order-a",
    orderLabel: "Pedido sintético",
    stage: "cut",
    unit: "pieces",
    date: "2026-10-05",
    machineId: "machine-a",
    shift: "1º Turno",
    quantity: 120,
    sequence: 1,
    priority: 1,
    snapshot_token: "source-revision-1",
  },
];
const stations = [
  {
    id: "machine-a",
    cell_id: "cut",
    cell_name: "Corte",
    metric_unit: "pieces",
    shifts: ["1º Turno"],
  },
];
const tree = (props = {}) => (
  <MemoryRouter>
    <PeoplePcpPlanningPanel
      tasks={tasks}
      stations={stations}
      canEdit
      revisionStatus="draft"
      onApply={vi.fn()}
      {...props}
    />
  </MemoryRouter>
);
const openPreview = async (user) => {
  await user.click(
    screen.getByRole("button", { name: "Simular redistribuição" }),
  );
  expect(screen.getByRole("dialog")).toHaveTextContent(
    "Prévia de revisão da programação",
  );
  expect(
    screen.getByRole("button", { name: "Aplicar ao rascunho" }),
  ).toBeEnabled();
};
beforeEach(() => {
  state.scope = { id: "lsm", generation: 1, accountId: "account-a" };
  state.error = null;
  state.isLoading = false;
  state.data = {
    revision: 1,
    updated_at: "2026-10-05T09:00:00Z",
    permissions: { manage_schedules: true, manage_hr_records: false },
    config: { pilot_enabled: true },
    capacity: {
      methodology: "people-capacity/1",
      incomplete: false,
      projection_horizon: { from: "2026-10-05", to: "2026-10-19" },
      rows: ["2026-10-05", "2026-10-06"].map((date) => ({
        date,
        cell_id: "cut",
        cell: "Corte",
        shift: "1º Turno",
        unit: "pieces",
        machine_id: null,
        estimated_capacity: 100,
        coverage_complete: true,
        model_revision: 1,
      })),
    },
  };
  let next = 0;
  vi.stubGlobal("crypto", {
    randomUUID: () =>
      `00000000-0000-4000-8000-${String(++next).padStart(12, "0")}`,
  });
});

describe("PCP people proposal validity and application", () => {
  it("revokes the apply action immediately when permissions change without changing the revision", async () => {
    const user = userEvent.setup();
    const onApply = vi.fn();
    const app = render(tree({ onApply }));
    await openPreview(user);
    state.data = {
      ...state.data,
      permissions: { manage_schedules: false, manage_hr_records: false },
    };
    app.rerender(tree({ onApply }));
    const apply = screen.getByRole("button", { name: "Aplicar ao rascunho" });
    expect(apply).toBeDisabled();
    await user.click(apply);
    expect(onApply).not.toHaveBeenCalled();
    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });
  it("does not accept cached capacity while its latest query has failed", async () => {
    const user = userEvent.setup();
    const onApply = vi.fn();
    const app = render(tree({ onApply }));
    await openPreview(user);
    state.error = new Error("Consulta falhou; há um snapshot em cache.");
    app.rerender(tree({ onApply }));
    expect(
      screen.getByText(
        "Não foi possível confirmar a disponibilidade de pessoas.",
      ),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Aplicar ao rascunho" }),
    ).toBeDisabled();
    expect(
      screen.getByRole("button", {
        name: "Simular redistribuição",
        hidden: true,
      }),
    ).toBeDisabled();
    expect(onApply).not.toHaveBeenCalled();
  });
  it.each([
    [
      "workspace revision",
      () => {
        state.data = { ...state.data, revision: 2 };
      },
      {},
    ],
    [
      "capacity timestamp",
      () => {
        state.data = { ...state.data, updated_at: "2026-10-05T09:01:00Z" };
      },
      {},
    ],
    [
      "projection horizon",
      () => {
        state.data = {
          ...state.data,
          capacity: {
            ...state.data.capacity,
            projection_horizon: { from: "2026-10-01", to: "2026-10-31" },
          },
        };
      },
      {},
    ],
    [
      "account",
      () => {
        state.scope = { ...state.scope, accountId: "account-b" };
      },
      {},
    ],
    [
      "sector",
      () => {
        state.scope = { ...state.scope, id: "cs" };
      },
      {},
    ],
    [
      "sector generation",
      () => {
        state.scope = { ...state.scope, generation: 2 };
      },
      {},
    ],
    ["task dates", () => {}, { tasks: [{ ...tasks[0], date: "2026-10-06" }] }],
  ])(
    "requires a new proposal after a change to %s",
    async (_, change, props) => {
      const user = userEvent.setup();
      const onApply = vi.fn();
      const app = render(tree({ onApply }));
      await openPreview(user);
      change();
      app.rerender(tree({ onApply, ...props }));
      expect(
        screen.getByRole("button", { name: "Aplicar ao rascunho" }),
      ).toBeDisabled();
      expect(onApply).not.toHaveBeenCalled();
    },
  );
  it("blocks application while refreshing or after the parent edit permission is revoked", async () => {
    const user = userEvent.setup();
    const onApply = vi.fn();
    const app = render(tree({ onApply }));
    await openPreview(user);
    state.isLoading = true;
    app.rerender(tree({ onApply }));
    expect(
      screen.getByRole("button", { name: "Aplicar ao rascunho" }),
    ).toBeDisabled();
    state.isLoading = false;
    app.rerender(tree({ onApply, canEdit: false }));
    expect(
      screen.getByRole("button", { name: "Aplicar ao rascunho" }),
    ).toBeDisabled();
    expect(onApply).not.toHaveBeenCalled();
  });
  it("keeps the preview open and busy until onApply confirms success", async () => {
    const user = userEvent.setup();
    let confirm;
    const result = new Promise((resolve) => {
      confirm = resolve;
    });
    const onApply = vi.fn(() => result);
    render(tree({ onApply }));
    await openPreview(user);
    await user.click(
      screen.getByRole("button", { name: "Aplicar ao rascunho" }),
    );
    expect(onApply).toHaveBeenCalledTimes(1);
    expect(onApply.mock.calls[0][0]).toMatchObject({
      complete: true,
      changes: [expect.objectContaining({ taskId: "task-a" })],
    });
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Aplicar ao rascunho" }),
    ).toBeDisabled();
    expect(
      screen.getByRole("button", { name: "Fechar prévia" }),
    ).toBeDisabled();
    confirm({ revision: 2 });
    await waitFor(() =>
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
    );
  });
  it("retains the proposal and reports a failed apply callback without claiming success", async () => {
    const user = userEvent.setup();
    const onApply = vi
      .fn()
      .mockRejectedValue(new Error("A revisão mudou no servidor."));
    render(tree({ onApply }));
    await openPreview(user);
    await user.click(
      screen.getByRole("button", { name: "Aplicar ao rascunho" }),
    );
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "A revisão mudou no servidor.",
    );
    expect(screen.getByRole("dialog")).toHaveTextContent("Pedido sintético");
    expect(
      screen.getByRole("button", { name: "Aplicar ao rascunho" }),
    ).toBeEnabled();
    expect(onApply).toHaveBeenCalledTimes(1);
  });
});
